import fs from "node:fs";
import path from "node:path";
import { getMetaDir } from "../config.js";

export interface JobLockStatus {
  active: boolean;
  stale: boolean;
  pid: number | null;
  command: string | null;
  startedAt: string | null;
  elapsedSec: number;
}

export interface AcquiredJobLock {
  release(): void;
}

function lockDir(vault: string): string {
  return path.join(getMetaDir(vault), "job.lock");
}

function ownerPath(vault: string): string {
  return path.join(lockDir(vault), "owner.json");
}

export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === "EPERM";
  }
}

export function readJobLock(vault: string): JobLockStatus {
  const file = ownerPath(vault);
  if (!fs.existsSync(file)) {
    return {
      active: false,
      stale: false,
      pid: null,
      command: null,
      startedAt: null,
      elapsedSec: 0,
    };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as {
      pid?: number;
      command?: string;
      at?: number;
    };
    const pid = Number(raw.pid ?? 0);
    const alive = isPidAlive(pid);
    const at = Number(raw.at ?? 0);
    const elapsedSec =
      at > 0 ? Math.max(0, Math.round((Date.now() - at) / 1000)) : 0;
    return {
      active: alive,
      stale: !alive,
      pid: pid || null,
      command: raw.command ?? "unknown",
      startedAt: at > 0 ? new Date(at).toISOString() : null,
      elapsedSec,
    };
  } catch {
    return {
      active: false,
      stale: true,
      pid: null,
      command: null,
      startedAt: null,
      elapsedSec: 0,
    };
  }
}

export function acquireJobLock(
  vault: string,
  command: string,
): AcquiredJobLock | null {
  const dir = lockDir(vault);
  fs.mkdirSync(getMetaDir(vault), { recursive: true });

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.mkdirSync(dir);
      fs.writeFileSync(
        ownerPath(vault),
        JSON.stringify({ pid: process.pid, command, at: Date.now() }),
        "utf8",
      );
      let released = false;
      return {
        release() {
          if (released) return;
          released = true;
          try {
            fs.rmSync(dir, { recursive: true, force: true });
          } catch {}
        },
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== "EEXIST") throw err;
      const status = readJobLock(vault);
      if (status.active) return null;
      // Remove stale lock and retry once
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        return null;
      }
    }
  }
  return null;
}
