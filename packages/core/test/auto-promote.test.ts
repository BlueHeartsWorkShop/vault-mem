import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { VaultMemConfigSchema } from "../src/config.js";
import { markScheduleRun, readStatus } from "../src/pipeline/events.js";
import { shouldAutoPromote } from "../src/pipeline/runner.js";

const tmpDirs: string[] = [];
function makeTmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vm-auto-promote-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("auto-promote", () => {
  it("uses the default threshold and cooldown", () => {
    const cfg = VaultMemConfigSchema.parse({});
    expect(cfg.pipeline.autoPromoteThreshold).toBe(30);
    expect(cfg.pipeline.autoPromoteCooldownMinutes).toBe(60);
  });

  it("checks threshold, disable value, and cooldown", () => {
    const cfg = VaultMemConfigSchema.parse({ vault: makeTmp() });
    const now = new Date("2026-12-27T12:00:00.000Z");
    expect(shouldAutoPromote(now, cfg, 29)).toBe(false);
    expect(shouldAutoPromote(now, cfg, 30)).toBe(true);

    const recentStatus = readStatus(cfg.vault);
    recentStatus.schedule.autoPromote.lastMs = now.getTime() - 59 * 60_000;
    expect(shouldAutoPromote(now, cfg, 30, recentStatus)).toBe(false);
    recentStatus.schedule.autoPromote.lastMs = now.getTime() - 60 * 60_000;
    expect(shouldAutoPromote(now, cfg, 30, recentStatus)).toBe(true);

    const disabled = VaultMemConfigSchema.parse({ vault: cfg.vault, pipeline: { autoPromoteThreshold: 0 } });
    expect(shouldAutoPromote(now, disabled, 100)).toBe(false);
  });

  it("loads legacy status files without autoPromote", () => {
    const vault = makeTmp();
    fs.mkdirSync(path.join(vault, ".vault-mem"), { recursive: true });
    fs.writeFileSync(path.join(vault, ".vault-mem", "status.json"), JSON.stringify({
      updatedAt: new Date(0).toISOString(), lastJob: null, lastOk: true, lastError: null,
      schedule: { nightly: { day: "", tries: 0, lastIso: null, lastMs: 0, ok: true }, weekly: { day: "", tries: 0, lastIso: null, lastMs: 0, ok: true } },
    }));
    expect(readStatus(vault).schedule.autoPromote).toEqual({
      day: "", tries: 0, lastIso: null, lastMs: 0, ok: true, error: null,
    });
  });

  it("records autoPromote schedule runs with the hyphenated lastJob", () => {
    const vault = makeTmp();
    const status = markScheduleRun(vault, "autoPromote", true);
    expect(status.schedule.autoPromote.tries).toBe(1);
    expect(status.lastJob).toBe("auto-promote");
    expect(readStatus(vault).schedule.autoPromote.ok).toBe(true);
  });
});
