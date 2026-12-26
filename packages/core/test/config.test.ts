import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig, saveConfig } from "../src/config.js";

const tmpDirs: string[] = [];
function makeTmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vm-cfg-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  delete process.env.VAULT_MEM_VAULT;
  delete process.env.VAULT_MEM_LOCALE;
  delete process.env.VAULT_MEM_EMBED_ENABLED;
});

describe("config", () => {
  it("returns neutral defaults when config file is missing", () => {
    const dir = makeTmp();
    const cfg = loadConfig({ configPath: path.join(dir, "missing.json") });
    expect(cfg.vault).toBe(path.join(os.homedir(), "vault-mem"));
    expect(cfg.locale).toBe("en");
    expect(cfg.embed.enabled).toBe(false);
    expect(cfg.scheduler.label).toBe("dev.vault-mem.tick");
  });

  it("saves and loads config with env overrides", () => {
    const dir = makeTmp();
    const cfgPath = path.join(dir, "config.json");
    const base = loadConfig({ configPath: cfgPath });
    saveConfig({ ...base, vault: path.join(dir, "my-vault"), locale: "ko" }, cfgPath);

    process.env.VAULT_MEM_EMBED_ENABLED = "true";
    const loaded = loadConfig({ configPath: cfgPath });
    expect(loaded.locale).toBe("ko");
    expect(loaded.embed.enabled).toBe(true);
    expect(loaded.vault).toBe(path.join(dir, "my-vault"));
  });
});
