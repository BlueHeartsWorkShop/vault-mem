import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parse as parseYaml } from "yaml";
import {
  formatConfigYaml,
  formatVaultOverrideTemplate,
  getConfigJsonSchema,
  loadConfig,
  MAX_CONFIG_SIZE,
  migrateConfigToYaml,
  redactConfigSecrets,
  resolveConfigDir,
  resolveConfigPath,
  resolveDefaultYamlConfigPath,
  saveConfig,
} from "../src/config.js";

const tmpDirs: string[] = [];
function makeTmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vm-cfg-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  vi.unstubAllEnvs();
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

    vi.stubEnv("VAULT_MEM_EMBED_ENABLED", "true");
    const loaded = loadConfig({ configPath: cfgPath });
    expect(loaded.locale).toBe("ko");
    expect(loaded.embed.enabled).toBe(true);
    expect(loaded.vault).toBe(path.join(dir, "my-vault"));
  });
});

describe("declarative configuration", () => {
  it("writes and loads YAML with section comments, a schema directive, and private permissions", () => {
    const dir = makeTmp();
    const configPath = path.join(dir, "private", "config.yaml");
    const cfg = loadConfig({ configPath, vault: dir });
    saveConfig(cfg, configPath);
    const yaml = fs.readFileSync(configPath, "utf8");
    expect(yaml).toMatch(/^# yaml-language-server: \$schema=https:\/\/.*\/schemas\/config\.schema\.json\n/);
    for (const heading of ["Vault & Language", "LLM Provider", "Embeddings", "Ingestors", "Pipeline", "Scheduler"]) {
      expect(yaml).toContain(`# ${heading}\n`);
    }
    expect(loadConfig({ configPath })).toEqual(cfg);
    if (process.platform !== "win32") {
      expect(fs.statSync(configPath).mode & 0o777).toBe(0o600);
      expect(fs.statSync(path.dirname(configPath)).mode & 0o777).toBe(0o700);
    }
    const schema = fs.readFileSync(new URL("../../../schemas/config.schema.json", import.meta.url), "utf8");
    expect(JSON.parse(schema)).toEqual(getConfigJsonSchema());
  });

  it("selects the first global file in YAML, YML, JSON order", () => {
    vi.stubEnv("XDG_CONFIG_HOME", makeTmp());
    vi.stubEnv("VAULT_MEM_CONFIG", "");
    expect(resolveConfigPath()).toBe(resolveDefaultYamlConfigPath());
    const dir = resolveConfigDir();
    fs.mkdirSync(dir);
    for (const name of ["config.json", "config.yml", "config.yaml"]) {
      const file = path.join(dir, name);
      fs.writeFileSync(file, "{}");
      expect(resolveConfigPath()).toBe(file);
    }
    vi.stubEnv("VAULT_MEM_CONFIG", "./explicit.conf");
    expect(resolveConfigPath()).toBe(path.resolve("explicit.conf"));
  });

  it("validates file shapes and parses JSON strictly", () => {
    const dir = makeTmp();
    for (const [name, contents, error] of [
      ["config.json", "locale: ko", /Failed to read config/],
      ["config.JSON", "locale: ko", /Failed to read config/],
      ["config.yaml", "- ko", /configuration object/],
      ["config.yml", "false", /configuration object/],
    ] as const) {
      const configPath = path.join(dir, name);
      fs.writeFileSync(configPath, contents);
      expect(() => loadConfig({ configPath, vault: dir })).toThrow(error);
    }
    const configPath = path.join(dir, "config.custom");
    fs.writeFileSync(configPath, "null\n");
    expect(loadConfig({ configPath, vault: dir }).locale).toBe("en");
  });

  it("merges partial vault settings before environment and argument overrides", () => {
    const folder = makeTmp();
    const globalVault = makeTmp();
    const envVault = makeTmp();
    const finalVault = makeTmp();
    const configPath = path.join(folder, "config.yaml");
    fs.writeFileSync(configPath, `vault: ${JSON.stringify(globalVault)}
locale: en
llm: { model: global, timeoutMs: 5000 }
embed: { model: retained }
ingestors: { claudeCode: false }
pipeline: { maxPagesPerSource: 9 }
scheduler: { label: retained }
`);
    fs.writeFileSync(path.join(globalVault, "vault-mem.yaml"), `
locale: ko
llm: { model: local, maxTokens: 2048, temperature: 0.3 }
embed: { enabled: true, dimensions: 768, timeoutMs: 500 }
ingestors: { antigravity: false, codex: true, claudeDesktop: false }
pipeline: { maxTurnsPerBatch: 100 }
`);
    fs.writeFileSync(path.join(globalVault, "vault-mem.yml"), "llm: { model: lower-priority }\n");
    const local = loadConfig({ configPath });
    expect(local).toMatchObject({
      vault: globalVault, locale: "ko",
      llm: { model: "local", timeoutMs: 5000, maxTokens: 2048, temperature: 0.3 },
      embed: { model: "retained", enabled: true, dimensions: 768, timeoutMs: 500 },
      ingestors: { claudeCode: false, antigravity: false, codex: true, claudeDesktop: false },
      pipeline: { maxPagesPerSource: 9, maxTurnsPerBatch: 100, gitAutoCommit: false },
      scheduler: { label: "retained", intervalSeconds: 900 },
    });
    fs.mkdirSync(path.join(envVault, ".vault-mem"));
    fs.writeFileSync(path.join(envVault, ".vault-mem", "config.yaml"), "llm: { model: nested }\n");
    vi.stubEnv("VAULT_MEM_VAULT", envVault);
    expect(loadConfig({ configPath }).llm.model).toBe("nested");
    vi.stubEnv("VAULT_MEM_LLM_MODEL", "env");
    expect(loadConfig({ configPath }).llm.model).toBe("env");
    fs.writeFileSync(path.join(finalVault, "vault-mem.yml"), "embed: { enabled: true }\n");
    expect(loadConfig({ configPath, vault: finalVault, llm: { model: "flag" } })).toMatchObject({
      vault: finalVault, llm: { model: "flag", timeoutMs: 5000 }, embed: { enabled: true },
    });
  });

  it.each([
    ["vault: other", "vault"], ["scheduler: {}", "scheduler"], ["unknown: true", "unknown"],
    ["llm: { provider: ollama }", "provider"], ["llm: { url: other }", "url"],
    ["llm: { apiKey: secret }", "apiKey"], ["llm: { apiKeyEnv: SECRET }", "apiKeyEnv"],
    ["llm: { fallbackModel: other }", "fallbackModel"], ["llm: x", "llm"],
    ["embed: { provider: ollama }", "provider"], ["embed: { url: other }", "url"],
    ["embed: { apiKey: secret }", "apiKey"], ["embed: { apiKeyEnv: SECRET }", "apiKeyEnv"],
    ["embed: null", "embed"], ["ingestors: { markdownDirs: [] }", "markdownDirs"],
    ["pipeline: { gitAutoCommit: false }", "gitAutoCommit"],
    ["pipeline: { gitAutoPush: false }", "gitAutoPush"], ["pipeline: { unknown: 1 }", "unknown"],
    ["llm: { __proto__: {} }", "__proto__"],
  ])("rejects the vault override %s", (yaml, key) => {
    const vault = makeTmp();
    fs.writeFileSync(path.join(vault, "vault-mem.yaml"), yaml);
    // Use a configPath outside the vault to ensure vault override is attempted
    expect(() => loadConfig({ configPath: path.join(vault, "config.json"), vault })).toThrow(key);
  });

  it("ships only allowed fields in the commented vault template", () => {
    const vault = makeTmp();
    const file = path.join(vault, "vault-mem.yaml");
    const template = formatVaultOverrideTemplate();
    expect(parseYaml(template)).toBeNull();
    const examples = template.replace(/^# ([\w]+:| {2})/gm, "$1");
    expect(Object.keys(parseYaml(examples))).toEqual(["locale", "tokenizer", "llm", "embed", "ingestors", "pipeline"]);
    fs.writeFileSync(file, examples);
    expect(loadConfig({ configPath: path.join(vault, "missing.yaml"), vault }).llm.maxTokens).toBe(4096);
  });

  it("limits bytes and YAML alias expansion for both config layers", () => {
    const vault = makeTmp();
    const configPath = path.join(vault, "config.yaml");
    const overridePath = path.join(vault, "vault-mem.yaml");
    const read = () => loadConfig({ configPath, vault });
    for (const file of [configPath, overridePath]) {
      fs.writeFileSync(file, " ".repeat(MAX_CONFIG_SIZE));
      expect(read().vault).toBe(vault);
      fs.appendFileSync(file, " ");
      expect(read).toThrow(/maximum 1048576 bytes/);
      fs.writeFileSync(file, `a: &a [0]\nb: [${Array(51).fill("*a").join(", ")}]\n`);
      expect(read).toThrow(/alias count/i);
      fs.unlinkSync(file);
    }
    expect(() => loadConfig({ configPath: vault, vault })).toThrow(/regular file/);
  });

  it("redacts non-empty keys and URL passwords without modifying the config", () => {
    const vault = makeTmp();
    const cfg = loadConfig({
      configPath: path.join(vault, "missing.yaml"),
      vault,
      llm: { url: "https://user:secret@host/v1", apiKey: "token", fallbackUrl: "https://user:pass@host2/v1" },
      embed: { url: "https://other:p%40ss@host/v1", apiKey: "" },
    });
    expect(parseYaml(formatConfigYaml(cfg, { redactApiKeys: true }))).toMatchObject({
      llm: { url: "https://user:***@host/v1", apiKey: "***", fallbackUrl: "https://user:***@host2/v1" },
      embed: { url: "https://other:***@host/v1", apiKey: "" },
    });
    expect(parseYaml(formatConfigYaml(cfg))).toEqual(cfg);
  });

  it("parses llm.fallbackUrl from config", () => {
    const vault = makeTmp();
    const cfgPath = path.join(vault, "config.yaml");
    fs.writeFileSync(cfgPath, "llm:\n  fallbackUrl: http://192.168.1.50:11434/v1\n  fallbackModel: local-llama\n");
    const cfg = loadConfig({ configPath: cfgPath, vault });
    expect(cfg.llm.fallbackUrl).toBe("http://192.168.1.50:11434/v1");
    expect(cfg.llm.fallbackModel).toBe("local-llama");
  });

  it("overrides llm.fallbackUrl via VAULT_MEM_LLM_FALLBACK_URL env", () => {
    const vault = makeTmp();
    const cfgPath = path.join(vault, "config.yaml");
    fs.writeFileSync(cfgPath, "llm:\n  url: http://127.0.0.1:11434/v1\n");
    vi.stubEnv("VAULT_MEM_LLM_FALLBACK_URL", "http://192.168.1.50:11434/v1");
    const cfg = loadConfig({ configPath: cfgPath, vault });
    expect(cfg.llm.fallbackUrl).toBe("http://192.168.1.50:11434/v1");
    vi.unstubAllEnvs();
  });

  it("redacts password in llm.fallbackUrl via redactConfigSecrets", () => {
    const cfg = loadConfig({
      configPath: path.join(makeTmp(), "missing.yaml"),
      vault: makeTmp(),
      llm: { url: "https://user:secret@host/v1", fallbackUrl: "https://user:pass@host2/v1", apiKey: "token" },
    });
    const redacted = redactConfigSecrets(cfg);
    expect(redacted.llm.fallbackUrl).toBe("https://user:***@host2/v1");
    expect(redacted.llm.apiKey).toBe("***");
  });

  it.skipIf(process.platform === "win32")("rejects symlinked configs, override directories, and save targets", () => {
    const vault = makeTmp();
    const outside = makeTmp();
    const configPath = path.join(outside, "config.yaml");
    fs.writeFileSync(configPath, "locale: ko\n");
    const linkedFile = path.join(vault, "vault-mem.yaml");
    const cfg = loadConfig({ configPath, vault });
    const globalLink = path.join(outside, "config.yml");
    fs.symlinkSync(configPath, globalLink, "file");
    expect(() => loadConfig({ configPath: globalLink, vault })).toThrow(/symbolic link/);
    vi.stubEnv("XDG_CONFIG_HOME", outside);
    vi.stubEnv("VAULT_MEM_CONFIG", "");
    fs.mkdirSync(resolveConfigDir());
    fs.symlinkSync(path.join(outside, "missing"), path.join(resolveConfigDir(), "config.yml"), "file");
    fs.writeFileSync(path.join(resolveConfigDir(), "config.json"), "{}");
    expect(() => loadConfig({ vault })).toThrow(/symbolic link/);
    fs.symlinkSync(configPath, linkedFile, "file");
    expect(() => loadConfig({ configPath, vault })).toThrow(/symbolic link/);
    expect(() => saveConfig(cfg, linkedFile)).toThrow(/symbolic link/);
    fs.unlinkSync(linkedFile);
    fs.symlinkSync(outside, path.join(vault, ".vault-mem"), "dir");
    expect(() => loadConfig({ configPath, vault })).toThrow(/symbolic link/);
    expect(fs.readFileSync(configPath, "utf8")).toBe("locale: ko\n");
  });

  it("previews migration, backs up JSON, and skips existing YAML", () => {
    vi.stubEnv("XDG_CONFIG_HOME", makeTmp());
    vi.stubEnv("VAULT_MEM_CONFIG", "");
    const dir = resolveConfigDir();
    fs.mkdirSync(dir);
    const configPath = path.join(dir, "config.json");
    const targetPath = path.join(dir, "config.yaml");
    const backupPath = configPath + ".bak";
    const original = '{"locale":"ko","embed":{"enabled":true}}\n';
    fs.writeFileSync(configPath, original, { mode: 0o644 });
    expect(migrateConfigToYaml({ dryRun: true })).toMatchObject({ status: "planned", targetPath, backupPath });
    expect(fs.readdirSync(dir)).toEqual(["config.json"]);
    expect(migrateConfigToYaml()).toMatchObject({ status: "migrated", targetPath, backupPath });
    expect(fs.existsSync(configPath)).toBe(false);
    expect(fs.readFileSync(backupPath, "utf8")).toBe(original);
    if (process.platform !== "win32") expect(fs.statSync(backupPath).mode & 0o777).toBe(0o600);
    expect(loadConfig()).toMatchObject({ locale: "ko", embed: { enabled: true } });
    const yaml = fs.readFileSync(targetPath, "utf8");
    expect(migrateConfigToYaml()).toMatchObject({ status: "skipped" });
    expect(fs.readFileSync(targetPath, "utf8")).toBe(yaml);
  });

  it("does not migrate default JSON when the environment selects YAML", () => {
    vi.stubEnv("XDG_CONFIG_HOME", makeTmp());
    vi.stubEnv("VAULT_MEM_CONFIG", "  ./existing.YmL  ");
    const dir = resolveConfigDir();
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, "config.json"), "{}");
    expect(() => migrateConfigToYaml()).toThrow(/VAULT_MEM_CONFIG already points to a YAML config/);
    expect(fs.readdirSync(dir)).toEqual(["config.json"]);
  });

  it("keeps explicitly requested JSON and protects existing backups", () => {
    const dir = makeTmp();
    const configPath = path.join(dir, "previous.json");
    const targetPath = path.join(dir, "next.yaml");
    fs.writeFileSync(configPath, '{"locale":"ko"}\n');
    const backupPath = configPath + ".bak";
    fs.writeFileSync(backupPath, "existing backup");
    vi.stubEnv("VAULT_MEM_CONFIG", path.join(dir, "another.json"));
    expect(() => migrateConfigToYaml({ configPath, targetPath })).toThrow(/backup already exists/);
    expect(fs.readFileSync(backupPath, "utf8")).toBe("existing backup");
    expect(fs.existsSync(targetPath)).toBe(false);
    expect(migrateConfigToYaml({ configPath, targetPath, keepJson: true }).status).toBe("migrated");
    expect(fs.existsSync(configPath)).toBe(true);
    expect(fs.readFileSync(backupPath, "utf8")).toBe("existing backup");
  });

  it("rejects llm.url in vault override", () => {
    const vault = makeTmp();
    fs.writeFileSync(path.join(vault, "vault-mem.yaml"), "llm: { url: http://example.com }\n");
    expect(() => loadConfig({ configPath: path.join(vault, "config.json"), vault })).toThrow("url");
  });

  it("rejects embed.apiKeyEnv in vault override", () => {
    const vault = makeTmp();
    fs.writeFileSync(path.join(vault, "vault-mem.yaml"), "embed: { apiKeyEnv: MY_KEY }\n");
    expect(() => loadConfig({ configPath: path.join(vault, "config.json"), vault })).toThrow("apiKeyEnv");
  });

  it("rejects ingestors.markdownDirs in vault override", () => {
    const vault = makeTmp();
    fs.writeFileSync(path.join(vault, "vault-mem.yaml"), "ingestors: { markdownDirs: [\"/tmp\"] }\n");
    expect(() => loadConfig({ configPath: path.join(vault, "config.json"), vault })).toThrow("markdownDirs");
  });

  it("rejects pipeline.gitAutoPush in vault override", () => {
    const vault = makeTmp();
    fs.writeFileSync(path.join(vault, "vault-mem.yaml"), "pipeline: { gitAutoPush: true }\n");
    expect(() => loadConfig({ configPath: path.join(vault, "config.json"), vault })).toThrow("gitAutoPush");
  });

  it("rejects scheduler in vault override", () => {
    const vault = makeTmp();
    fs.writeFileSync(path.join(vault, "vault-mem.yaml"), "scheduler: { intervalSeconds: 120 }\n");
    expect(() => loadConfig({ configPath: path.join(vault, "config.json"), vault })).toThrow("scheduler");
  });

  it("rejects vault top-level key in vault override", () => {
    const vault = makeTmp();
    fs.writeFileSync(path.join(vault, "vault-mem.yaml"), "vault: /some/path\n");
    expect(() => loadConfig({ configPath: path.join(vault, "config.json"), vault })).toThrow("vault");
  });

  it("MAX_CONFIG_SIZE rejection", () => {
    const vault = makeTmp();
    const configPath = path.join(vault, "config.yaml");
    fs.writeFileSync(configPath, " ".repeat(MAX_CONFIG_SIZE + 1));
    expect(() => loadConfig({ configPath, vault })).toThrow(/maximum 1048576 bytes/);
  });

  it("global symlink rejection", () => {
    const outside = makeTmp();
    const realConfig = path.join(outside, "real-config.yaml");
    fs.writeFileSync(realConfig, "locale: ko\n");
    const configDir = path.join(outside, "vault-mem");
    fs.mkdirSync(configDir, { recursive: true });
    const linkedPath = path.join(configDir, "config.yaml");
    fs.symlinkSync(realConfig, linkedPath, "file");
    vi.stubEnv("XDG_CONFIG_HOME", outside);
    vi.stubEnv("VAULT_MEM_CONFIG", "");
    expect(() => loadConfig()).toThrow(/symbolic link/);
  });

  it("config show URL password redaction & empty apiKey handling", () => {
    const vault = makeTmp();
    const cfg = loadConfig({
      configPath: path.join(vault, "config.json"),
      vault,
      llm: { url: "https://user:secret@host/v1", apiKey: "token" },
      embed: { url: "https://other:p%40ss@host/v1", apiKey: "" },
    });
    const redacted = formatConfigYaml(cfg, { redactApiKeys: true });
    expect(parseYaml(redacted)).toMatchObject({
      llm: { url: "https://user:***@host/v1", apiKey: "***" },
      embed: { url: "https://other:***@host/v1", apiKey: "" },
    });
    // Non-redacted version should preserve the original config
    expect(parseYaml(formatConfigYaml(cfg))).toEqual(cfg);
  });

  it("migrateConfigToYaml backup mode 0600", () => {
    const dir = makeTmp();
    const configPath = path.join(dir, "config.json");
    fs.writeFileSync(configPath, '{"locale":"ko"}', { mode: 0o644 });
    const result = migrateConfigToYaml({ configPath, keepJson: false });
    expect(result.status).toBe("migrated");
    if (process.platform !== "win32") {
      expect(fs.statSync(configPath + ".bak").mode & 0o777).toBe(0o600);
    }
  });
});
