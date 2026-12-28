import fs from "node:fs";
import path from "node:path";
import type { VaultMemConfig } from "../config.js";
import {
  assertInsideVault,
  safeWikiPath,
  updateFrontmatter,
  writeAtomically,
} from "../vault.js";
import { compile } from "./compile.js";
import { markScheduleRun, readStatus, recordEvent } from "./events.js";
import { lint } from "./lint.js";
import { acquireJobLock } from "./lock.js";
import { collectPendingTurns, promote } from "./promote.js";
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

export async function runNightly(cfg: VaultMemConfig): Promise<{ ok: boolean; busy?: boolean; message: string }> {
  const lock = acquireJobLock(cfg.vault, "nightly");
  if (!lock) {
    return { ok: false, busy: true, message: "Another vault-mem job is already running." };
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

export function shouldAutoPromote(
  now: Date,
  cfg: VaultMemConfig,
  pendingCount: number,
  vaultStatus = readStatus(cfg.vault),
): boolean {
  if (cfg.pipeline.autoPromoteThreshold <= 0 || pendingCount < cfg.pipeline.autoPromoteThreshold) {
    return false;
  }
  const lastMs = vaultStatus.schedule.autoPromote?.lastMs ?? 0;
  const cooldownMs = cfg.pipeline.autoPromoteCooldownMinutes * 60_000;
  if (lastMs > 0 && now.getTime() - lastMs < cooldownMs) return false;
  return true;
}

export async function runAutoPromote(cfg: VaultMemConfig): Promise<{ ok: boolean; busy?: boolean; message: string }> {
  const lock = acquireJobLock(cfg.vault, "auto-promote");
  if (!lock) {
    return { ok: false, busy: true, message: "Another vault-mem job is already running." };
  }
  try {
    const promoted = await promote(cfg);
    await compile(cfg);
    const { git } = await sync(cfg);
    if (git.error) throw new Error(git.error);
    const message = `auto-promote completed (${promoted.processed} turns -> ${promoted.written.length} files)`;
    recordEvent(cfg.vault, { level: "info", job: "auto-promote", message });
    markScheduleRun(cfg.vault, "autoPromote", true);
    return { ok: true, message };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    recordEvent(cfg.vault, { level: "error", job: "auto-promote", message });
    markScheduleRun(cfg.vault, "autoPromote", false, message);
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
  const now = new Date();
  for (const job of dueJobs(now, cfg)) {
    const result = await (job === "nightly" ? runNightly(cfg) : runWeekly(cfg));
    if (result.ok) ran.push(job);
    else errors.push(`${job}: ${result.message}`);
  }
  if (!ran.includes("nightly")) {
    const pendingCount = collectPendingTurns(cfg).length;
    if (shouldAutoPromote(now, cfg, pendingCount)) {
      const result = await runAutoPromote(cfg);
      if (result.ok) ran.push("auto-promote");
      else errors.push(`auto-promote: ${result.message}`);
    }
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
  if (supersededBy !== undefined) {
    if (/[\x00-\x1f\x7f]/.test(supersededBy)) {
      return { ok: false, error: `Invalid supersededBy target: contains control characters` };
    }
    const trimmed = supersededBy.trim();
    if (
      trimmed.startsWith("/") ||
      /^[A-Za-z]:/.test(trimmed) ||
      trimmed.includes("..")
    ) {
      return { ok: false, error: `Invalid supersededBy target: ${supersededBy}` };
    }
  }
  const abs = assertInsideVault(cfg.vault, path.join(cfg.vault, safe));
  if (!fs.existsSync(abs)) {
    return { ok: false, error: `File not found: ${safe}` };
  }
  const raw = fs.readFileSync(abs, "utf8");
  const next: Record<string, string | undefined> = {
    status: "superseded",
    updated: new Date().toLocaleDateString("sv-SE"),
  };
  if (supersededBy) {
    next.superseded_by = supersededBy.trim();
  }
  writeAtomically(abs, updateFrontmatter(raw, next), 0o644);
  recordEvent(cfg.vault, {
    level: "info",
    job: "supersede",
    message: `marked superseded: ${safe}${supersededBy ? ` -> ${supersededBy.trim()}` : ""}`,
  });
  return { ok: true, path: safe };
}
