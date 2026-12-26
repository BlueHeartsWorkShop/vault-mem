import fs from "node:fs";
import path from "node:path";
import type { VaultMemConfig } from "../config.js";
import { assertInsideVault, formatFrontmatter, parseFrontmatter, safeWikiPath } from "../vault.js";
import { compile } from "./compile.js";
import { markScheduleRun, readStatus, recordEvent } from "./events.js";
import { lint } from "./lint.js";
import { acquireJobLock } from "./lock.js";
import { promote } from "./promote.js";
import { gitCommit, sync } from "./sync.js";

export function dueJobs(
  now: Date,
  cfg: VaultMemConfig,
  vaultStatus = readStatus(cfg.vault),
): Array<"nightly" | "weekly"> {
  const due: Array<"nightly" | "weekly"> = [];
  const today = now.toLocaleDateString("sv-SE");
  const hour = now.getHours();

  const nightHour = cfg.pipeline.nightHour;
  if (
    (vaultStatus.schedule.nightly.day !== today || !vaultStatus.schedule.nightly.ok) &&
    hour >= nightHour &&
    hour < nightHour + 6
  ) {
    due.push("nightly");
  }

  const weekHour = cfg.pipeline.weekHour;
  if (
    now.getDay() === 0 &&
    (vaultStatus.schedule.weekly.day !== today || !vaultStatus.schedule.weekly.ok) &&
    hour >= weekHour &&
    hour < weekHour + 6
  ) {
    due.push("weekly");
  }
  return due;
}

export async function runNightly(cfg: VaultMemConfig): Promise<{ ok: boolean; message: string }> {
  const lock = acquireJobLock(cfg.vault, "nightly");
  if (!lock) {
    return { ok: false, message: "Another vault-mem job is already running." };
  }
  try {
    await promote(cfg);
    await compile(cfg);
    const { git } = await sync(cfg);
    if (git.error) throw new Error(git.error);
    recordEvent(cfg.vault, {
      level: "info",
      job: "nightly",
      message: "nightly completed",
    });
    markScheduleRun(cfg.vault, "nightly", true);
    return { ok: true, message: "nightly completed" };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    recordEvent(cfg.vault, {
      level: "error",
      job: "nightly",
      message,
    });
    markScheduleRun(cfg.vault, "nightly", false, message);
    return { ok: false, message };
  } finally {
    lock.release();
  }
}

export async function runWeekly(cfg: VaultMemConfig): Promise<{ ok: boolean; message: string }> {
  const lock = acquireJobLock(cfg.vault, "weekly");
  if (!lock) {
    return { ok: false, message: "Another vault-mem job is already running." };
  }
  try {
    lint(cfg, { writeReport: true });
    if (cfg.pipeline.gitAutoCommit) {
      const git = gitCommit(cfg, `weekly: ${new Date().toLocaleDateString("sv-SE")}`);
      if (git.error) throw new Error(git.error);
    }
    recordEvent(cfg.vault, {
      level: "info",
      job: "weekly",
      message: "weekly completed",
    });
    markScheduleRun(cfg.vault, "weekly", true);
    return { ok: true, message: "weekly completed" };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    recordEvent(cfg.vault, {
      level: "error",
      job: "weekly",
      message,
    });
    markScheduleRun(cfg.vault, "weekly", false, message);
    return { ok: false, message };
  } finally {
    lock.release();
  }
}

export async function runTick(cfg: VaultMemConfig): Promise<{
  ok: boolean;
  ran: string[];
  errors: string[];
}> {
  const ran: string[] = [];
  const errors: string[] = [];
  for (const job of dueJobs(new Date(), cfg)) {
    const result = await (job === "nightly" ? runNightly(cfg) : runWeekly(cfg));
    if (result.ok) ran.push(job);
    else errors.push(`${job}: ${result.message}`);
  }
  return { ok: errors.length === 0, ran, errors };
}

export function supersedePage(
  cfg: VaultMemConfig,
  rel: string,
  supersededBy?: string,
): { ok: boolean; path?: string; error?: string } {
  const safe = safeWikiPath(rel);
  if (!safe) return { ok: false, error: `Invalid wiki path: ${rel}` };
  const abs = assertInsideVault(cfg.vault, path.join(cfg.vault, safe));
  if (!fs.existsSync(abs)) {
    return { ok: false, error: `File not found: ${safe}` };
  }
  const raw = fs.readFileSync(abs, "utf8");
  const { data, body } = parseFrontmatter(raw);
  const next: Record<string, string | string[] | undefined> = {
    ...data,
    status: "superseded",
    updated: new Date().toLocaleDateString("sv-SE"),
  };
  if (supersededBy) {
    next.superseded_by = supersededBy;
  }
  fs.writeFileSync(abs, `${formatFrontmatter(next)}\n${body.trim()}\n`, "utf8");
  recordEvent(cfg.vault, {
    level: "info",
    job: "supersede",
    message: `marked superseded: ${safe}${supersededBy ? ` -> ${supersededBy}` : ""}`,
  });
  return { ok: true, path: safe };
}
