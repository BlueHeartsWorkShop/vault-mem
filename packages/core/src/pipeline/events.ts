import fs from "node:fs";
import path from "node:path";
import { getMetaDir } from "../config.js";
import { assertInsideVault } from "../vault.js";

const MAX_EVENTS = 500;

export type EventLevel = "info" | "warn" | "error";

export interface PipelineEvent {
  timestamp: string;
  level: EventLevel;
  job: string;
  message: string;
  data?: Record<string, unknown>;
}

export interface JobRunRecord {
  day: string;
  tries: number;
  lastIso: string | null;
  lastMs: number;
  ok: boolean;
  error?: string | null;
}

export interface RuntimeStatus {
  updatedAt: string;
  lastJob: string | null;
  lastOk: boolean;
  lastError: {
    timestamp: string;
    job: string;
    message: string;
  } | null;
  schedule: {
    nightly: JobRunRecord;
    weekly: JobRunRecord;
    autoPromote: JobRunRecord;
  };
}

function statusPath(vault: string): string {
  return path.join(getMetaDir(vault), "status.json");
}

function eventsPath(vault: string): string {
  return path.join(getMetaDir(vault), "events.jsonl");
}

function defaultRunRecord(): JobRunRecord {
  return { day: "", tries: 0, lastIso: null, lastMs: 0, ok: true, error: null };
}

export function readStatus(vault: string): RuntimeStatus {
  const fallback: RuntimeStatus = {
    updatedAt: new Date(0).toISOString(),
    lastJob: null,
    lastOk: true,
    lastError: null,
    schedule: {
      nightly: defaultRunRecord(),
      weekly: defaultRunRecord(),
      autoPromote: defaultRunRecord(),
    },
  };
  if (!fs.existsSync(vault)) return fallback;
  const file = assertInsideVault(vault, statusPath(vault));
  if (!fs.existsSync(file)) return fallback;
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<RuntimeStatus>;
    return {
      updatedAt: raw.updatedAt ?? fallback.updatedAt,
      lastJob: raw.lastJob ?? null,
      lastOk: raw.lastOk ?? true,
      lastError: raw.lastError ?? null,
      schedule: {
        nightly: { ...defaultRunRecord(), ...(raw.schedule?.nightly ?? {}) },
        weekly: { ...defaultRunRecord(), ...(raw.schedule?.weekly ?? {}) },
        autoPromote: { ...defaultRunRecord(), ...(raw.schedule?.autoPromote ?? {}) },
      },
    };
  } catch {
    return fallback;
  }
}

export function writeStatus(vault: string, status: RuntimeStatus): void {
  fs.mkdirSync(vault, { recursive: true });
  const file = assertInsideVault(vault, statusPath(vault));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    `${JSON.stringify(status, null, 2)}\n`,
    "utf8",
  );
}

export function recordEvent(
  vault: string,
  event: Omit<PipelineEvent, "timestamp"> & { timestamp?: string },
): PipelineEvent {
  const entry: PipelineEvent = {
    timestamp: event.timestamp ?? new Date().toISOString(),
    level: event.level,
    job: event.job,
    message: event.message,
    ...(event.data ? { data: event.data } : {}),
  };

  fs.mkdirSync(vault, { recursive: true });
  const file = assertInsideVault(vault, eventsPath(vault));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, "utf8");

  // Rotate if over MAX_EVENTS
  try {
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean);
    if (lines.length > MAX_EVENTS) {
      fs.writeFileSync(
        file,
        `${lines.slice(lines.length - MAX_EVENTS).join("\n")}\n`,
        "utf8",
      );
    }
  } catch {}

  const st = readStatus(vault);
  st.updatedAt = entry.timestamp;
  st.lastJob = entry.job;
  if (entry.level === "error") {
    st.lastOk = false;
    st.lastError = {
      timestamp: entry.timestamp,
      job: entry.job,
      message: entry.message,
    };
  } else if (
    entry.level === "info" &&
    entry.message.toLowerCase().includes("completed")
  ) {
    st.lastOk = true;
    st.lastError = null;
  }
  writeStatus(vault, st);
  return entry;
}

export function readEvents(vault: string, limit = 50): PipelineEvent[] {
  if (!fs.existsSync(vault)) return [];
  const file = assertInsideVault(vault, eventsPath(vault));
  if (!fs.existsSync(file)) return [];
  try {
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean);
    const slice = lines.slice(Math.max(0, lines.length - limit));
    const events: PipelineEvent[] = [];
    for (const line of slice) {
      try {
        events.push(JSON.parse(line) as PipelineEvent);
      } catch {}
    }
    return events.reverse();
  } catch {
    return [];
  }
}

export function markScheduleRun(
  vault: string,
  name: "nightly" | "weekly" | "autoPromote",
  ok: boolean,
  error?: string,
): RuntimeStatus {
  const st = readStatus(vault);
  const now = new Date();
  const day = now.toLocaleDateString("sv-SE");
  const prev = st.schedule[name];
  const tries = prev.day === day ? prev.tries + 1 : 1;
  st.schedule[name] = {
    day,
    tries,
    lastIso: now.toISOString(),
    lastMs: now.getTime(),
    ok,
    error: ok ? null : error ?? "failed",
  };
  st.updatedAt = now.toISOString();
  st.lastJob = name === "autoPromote" ? "auto-promote" : name;
  st.lastOk = ok;
  if (ok) {
    st.lastError = null;
  } else {
    st.lastError = {
      timestamp: now.toISOString(),
      job: name,
      message: error ?? `${name} failed`,
    };
  }
  writeStatus(vault, st);
  return st;
}
