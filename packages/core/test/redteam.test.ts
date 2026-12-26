import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LaunchdScheduler, SystemdScheduler } from "../src/scheduler/index.js";
import { loadConfig, saveConfig } from "../src/config.js";
import { redact } from "../src/redact.js";
import { assertInsideVault } from "../src/vault.js";

const tmpDirs: string[] = [];
function makeTmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vm-rt-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  delete process.env.VAULT_MEM_VAULT;
  delete process.env.VAULT_MEM_LOCALE;
  delete process.env.VAULT_MEM_EMBED_ENABLED;
});

describe("redteam - config", () => {
  it("expands ~ on VAULT_MEM_VAULT", () => {
    const dir = makeTmp();
    try {
      process.env.VAULT_MEM_VAULT = "~/my-vault";
      const cfg = loadConfig({ configPath: path.join(dir, "config.json") });
      expect(cfg.vault).toBe(path.join(os.homedir(), "my-vault"));
    } finally {
      delete process.env.VAULT_MEM_VAULT;
    }
  });

  it("expands ~ on ingestors.markdownDirs", () => {
    const dir = makeTmp();
    const cfgPath = path.join(dir, "config.json");
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({ vault: "~/my-vault", ingestors: { markdownDirs: ["~/docs"] } }),
      "utf8",
    );
    const cfg = loadConfig({ configPath: cfgPath });
    expect(cfg.vault).toBe(path.join(os.homedir(), "my-vault"));
    expect(cfg.ingestors.markdownDirs).toContain(path.join(os.homedir(), "docs"));
  });

  it("sets 0o600 permissions on saveConfig (POSIX)", () => {
    if (process.platform === "win32") return;
    const dir = makeTmp();
    const cfgPath = path.join(dir, "config.json");
    const base = loadConfig({ configPath: cfgPath });
    saveConfig({ ...base, vault: path.join(dir, "my-vault") }, cfgPath);
    const stat = fs.statSync(cfgPath);
    expect(stat.mode & 0o777).toBe(0o600);
  });

  it("rejects writing to a symlink target", () => {
    const dir = makeTmp();
    const cfgPath = path.join(dir, "config.json");
    // Create a symlink that points outside the tmp dir
    const targetOutside = path.join(os.tmpdir(), "outside-config.json");
    fs.writeFileSync(targetOutside, "", "utf8");
    fs.symlinkSync(targetOutside, cfgPath);
    try {
      const base = loadConfig({ configPath: path.join(dir, "unused.json") });
      expect(() => saveConfig({ ...base, vault: dir }, cfgPath)).toThrow();
    } finally {
      fs.unlinkSync(cfgPath);
      fs.unlinkSync(targetOutside);
    }
  });
});

describe("redteam - assertInsideVault", () => {
  it("blocks symlink escape pointing outside the vault", () => {
    const dir = makeTmp();
    try {
      const vaultDir = path.join(dir, "vault");
      fs.mkdirSync(vaultDir, { recursive: true });

      // Create a symlink inside the vault pointing outside
      const outsideDir = path.join(os.tmpdir(), "escape-target");
      fs.mkdirSync(outsideDir, { recursive: true });
      const symlinkPath = path.join(vaultDir, "escape");
      fs.symlinkSync(outsideDir, symlinkPath);

      const targetPath = path.join(symlinkPath, "file.md");
      expect(() => assertInsideVault(vaultDir, targetPath)).toThrow();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("redteam - scheduler", () => {
  describe("LaunchdScheduler", () => {
    it("rejects label containing ../ path traversal", async () => {
      const scheduler = new LaunchdScheduler();
      await expect(
        scheduler.install({
          label: "test../evil",
          intervalSeconds: 900,
          command: "vault-mem",
          args: [],
        }),
      ).rejects.toThrow("Invalid scheduler label");
    });
  });

  describe("SystemdScheduler", () => {
    it("rejects \\n newline injection in command", async () => {
      const scheduler = new SystemdScheduler();
      await expect(
        scheduler.install({
          label: "dev.vault-mem.tick",
          intervalSeconds: 900,
          command: "echo\nmalicious",
          args: [],
        }),
      ).rejects.toThrow("must be single-line strings");
    });

    it("rejects \\n newline injection in args", async () => {
      const scheduler = new SystemdScheduler();
      await expect(
        scheduler.install({
          label: "dev.vault-mem.tick",
          intervalSeconds: 900,
          command: "echo",
          args: ["echo\nmalicious"],
        }),
      ).rejects.toThrow("must be single-line strings");
    });

    it("rejects \\n newline injection in label", async () => {
      const scheduler = new SystemdScheduler();
      await expect(
        scheduler.install({
          label: "dev.vault-mem\ntick",
          intervalSeconds: 900,
          command: "echo",
          args: [],
        }),
      ).rejects.toThrow("Invalid scheduler label");
    });
  });
});

describe("redteam - redact", () => {
  it("scrubs npm_ tokens, AWS_SECRET_ACCESS_KEY, PuTTY, and unclosed PEM keys", () => {
    const npm = `npm_${"a".repeat(36)}`;
    const aws = "secretExampleAccessKey12345";
    const raw = [
      npm,
      `AWS_SECRET_ACCESS_KEY="${aws}"`,
      "PuTTY-User-Key-File-3: ssh-rsa",
      "Private-Lines: 1",
      "PuTTYSecretBase64=",
      "Private-MAC: abc123",
      "-----BEGIN PRIVATE KEY-----",
      "IncompletePemSecret",
    ].join("\n");
    const result = redact(raw);
    for (const secret of [npm, aws, "PuTTYSecretBase64", "IncompletePemSecret"]) {
      expect(result).not.toContain(secret);
    }
  });

  it("scrubs partial PEM private keys", () => {
    const raw = [
      "-----BEGIN RSA PRIVATE KEY-----",
      "MIIEowIBAAKCAQEA",
      "Incomplete key data",
      "-----END RSA PRIVATE KEY-----",
    ].join("\n");
    const result = redact(raw);
    expect(result).not.toContain("MIIEowIBAAKCAQEA");
    expect(result).not.toContain("Incomplete key data");
  });
});
