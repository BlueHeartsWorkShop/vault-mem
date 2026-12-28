import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getMetaDir } from "../config.js";
import { assertInsideVault } from "../vault.js";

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

function lockDir(vault: string, scope: "job" | "review" = "job"): string {
  return path.join(getMetaDir(vault), `${scope}.lock`);
}

interface LockOwner {
  pid: number;
  token?: string;
  command?: string;
  at?: number;
}

function readOwner(file: string): LockOwner | null {
  try {
    if (!fs.lstatSync(file).isFile()) return null;
    const owner = JSON.parse(fs.readFileSync(file, "utf8")) as LockOwner;
    if (!Number.isInteger(owner.pid) || owner.pid <= 0) return null;
    const name = path.basename(file);
    if (name === "owner.json" ? owner.token !== undefined : name !== `owner-${owner.token}.json`) {
      return null;
    }
    return owner;
  } catch {
    return null;
  }
}

function isOwnerFilename(entry: string): boolean {
  return entry === "owner.json" || /^owner-[0-9a-f-]{36}\.json$/.test(entry);
}

function findOwnerFiles(dir: string): string[] {
  return fs
    .readdirSync(dir)
    .filter(isOwnerFilename)
    .map((entry) => path.join(dir, entry));
}

function cleanCorruptOrJunkEntries(dir: string): void {
  let entries: string[];
  try {
    entries = fs.readdirSync(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
    throw err;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry);
    if (isOwnerFilename(entry)) {
      // Re-check before unlinking so a valid owner file is never removed here.
      if (readOwner(full) === null) {
        try {
          fs.unlinkSync(full);
        } catch {}
      }
    } else {
      try {
        fs.rmSync(full, { recursive: true, force: true });
      } catch {}
    }
  }
  try {
    // Atomic: fails with ENOTEMPTY if a concurrent process published a live owner file.
    fs.rmdirSync(dir);
  } catch {}
}

function removeLock(file: string, expected: LockOwner, stale = false): boolean {
  const owner = readOwner(file);
  if (!owner || owner.pid !== expected.pid || owner.token !== expected.token) return false;
  if (stale && isPidAlive(owner.pid)) return false;

  try {
    // The filename contains the token, so unlink cannot remove a new owner's file.
    fs.unlinkSync(file);
  } catch {
    return false;
  }
  try {
    // A replacement lock always has an owner file, so rmdir leaves it intact.
    fs.rmdirSync(path.dirname(file));
  } catch {}
  return true;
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
  const dir = lockDir(vault);
  const empty = { active: false, stale: false, pid: null, command: null, startedAt: null, elapsedSec: 0 };
  try {
    if (!fs.existsSync(dir)) return empty;
    const files = findOwnerFiles(assertInsideVault(vault, dir));
    if (files.length === 0) return { ...empty, stale: true };
    const owner = files.map((file) => readOwner(file)).find((item) => item !== null);
    if (!owner) return { ...empty, stale: true };
    const active = isPidAlive(owner.pid);
    const at = owner.at ?? 0;
    return {
      active,
      stale: !active,
      pid: owner.pid,
      command: owner.command ?? "unknown",
      startedAt: at > 0 ? new Date(at).toISOString() : null,
      elapsedSec: at > 0 ? Math.max(0, Math.round((Date.now() - at) / 1000)) : 0,
    };
  } catch {
    return { ...empty, stale: true };
  }
}

export function acquireJobLock(
  vault: string,
  command: string,
  scope: "job" | "review" = "job",
): AcquiredJobLock | null {
  fs.mkdirSync(vault, { recursive: true });
  const dir = assertInsideVault(vault, lockDir(vault, scope));
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const token = randomUUID();
  const owner = { pid: process.pid, token, command, at: Date.now() };
  const name = `owner-${token}.json`;
  const staging = fs.mkdtempSync(path.join(path.dirname(dir), ".job-lock-"));
  try {
    fs.writeFileSync(path.join(staging, name), JSON.stringify(owner), "utf8");
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        // Publish a complete lock; rename cannot replace a nonempty lock directory.
        fs.renameSync(staging, dir);
        return { release: () => { removeLock(path.join(dir, name), owner); } };
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === "ENOENT") continue;
        // On Windows NTFS, renameSync onto an existing directory throws EPERM/EACCES instead of EEXIST/ENOTEMPTY.
        const isExistingTarget =
          code === "EEXIST" ||
          code === "ENOTEMPTY" ||
          ((code === "EPERM" || code === "EACCES") && fs.existsSync(dir));
        if (!isExistingTarget) throw err;
        let files: string[];
        try {
          files = findOwnerFiles(dir);
        } catch (readErr) {
          if ((readErr as NodeJS.ErrnoException).code === "ENOENT") continue;
          throw readErr;
        }
        const liveOwners = files
          .map((file) => ({ file, owner: readOwner(file) }))
          .filter((entry): entry is { file: string; owner: LockOwner } => entry.owner !== null);
        if (liveOwners.length === 0) {
          cleanCorruptOrJunkEntries(dir);
          continue;
        }
        const active = liveOwners.some((entry) => isPidAlive(entry.owner.pid));
        if (active) return null;
        let removedAny = false;
        for (const entry of liveOwners) {
          if (removeLock(entry.file, entry.owner, true)) removedAny = true;
        }
        if (!removedAny) return null;
      }
    }
    return null;
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}
