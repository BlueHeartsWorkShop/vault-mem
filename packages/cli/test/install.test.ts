import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LaunchdScheduler } from "../../core/src/scheduler/launchd.js";
import type { SchedulerAdapter } from "../../core/src/scheduler/types.js";
import {
  detectInstalledAgents,
  detectLocalLlm,
  detectSystemLocale,
  formatInstallResult,
  isRunningFromNpx,
  runInstall,
  runUninstall,
} from "../src/install.js";
import { removeAgent, resolveAgentConfigPath, setupAgent } from "../src/setup.js";

// launchd.ts is imported from source so this mock keeps the test away from real launchctl.
vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  execFile: (_c: string, _a: string[], _o: unknown, cb: (e: null, out: string, err: string) => void) =>
    cb(null, "", ""),
}));

let home: string;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "vm inst-"));
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  for (const name of Object.keys(process.env)) {
    if (name.startsWith("VAULT_MEM_") || name === "XDG_CONFIG_HOME") vi.stubEnv(name, "");
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

const offline = (async () => {
  throw new Error("offline");
}) as unknown as typeof fetch;

function fakeDeps() {
  const scheduler = {
    backend: "launchd",
    install: vi.fn(async () => ({ ok: true, message: "" })),
    uninstall: vi.fn(async () => ({ ok: true, message: "" })),
    status: vi.fn(),
  } satisfies SchedulerAdapter;
  return { scheduler, homeDir: home, fetchImpl: offline, exec: vi.fn((_c: string, _a: string[]) => "") };
}

const readJson = (p: string) => JSON.parse(fs.readFileSync(p, "utf8"));

describe("detection helpers", () => {
  it("detectSystemLocale follows LC_ALL, LC_MESSAGES, LANG", () => {
    expect(detectSystemLocale({ LANG: "ko_KR.UTF-8" })).toBe("ko");
    expect(detectSystemLocale({ LC_ALL: "en_US.UTF-8", LANG: "ko_KR.UTF-8" })).toBe("en");
    expect(detectSystemLocale({ LC_MESSAGES: "ko_KR", LANG: "en_US" })).toBe("ko");
  });

  it("detectInstalledAgents looks for agent directories", () => {
    expect(detectInstalledAgents(home)).toEqual([]);
    fs.writeFileSync(path.join(home, ".claude.json"), "{}");
    fs.mkdirSync(path.join(home, ".gemini"));
    fs.mkdirSync(path.join(home, ".cursor"));
    expect(detectInstalledAgents(home)).toEqual(["claude", "antigravity", "cursor"]);
    fs.mkdirSync(path.join(home, ".codex"));
    fs.mkdirSync(path.join(home, ".orca"));
    expect(detectInstalledAgents(home)).toEqual(["claude", "antigravity", "cursor", "codex", "orca"]);
  });

  it("isRunningFromNpx matches npx cache paths only", () => {
    expect(isRunningFromNpx("/Users/a/.npm/_npx/abc/node_modules/.bin/vault-mem")).toBe(true);
    expect(isRunningFromNpx("C:\\Users\\a\\npm-cache\\_npx\\abc\\cli.mjs")).toBe(true);
    expect(isRunningFromNpx("/usr/local/lib/node_modules/vault-mem/dist/cli.mjs")).toBe(false);
  });

  it("detectLocalLlm picks chat and embedding models and never throws", async () => {
    const ollamaOnly = (async (url: string) => {
      if (url.includes(":8010")) throw new Error("refused");
      return new Response(JSON.stringify({ data: [{ id: "nomic-embed-text" }, { id: "qwen" }] }));
    }) as unknown as typeof fetch;
    expect(await detectLocalLlm(ollamaOnly)).toEqual({
      url: "http://127.0.0.1:11434/v1",
      model: "qwen",
      embedModel: "nomic-embed-text",
    });
    expect(await detectLocalLlm(offline)).toBeNull();
  });
});

describe("removeAgent", () => {
  it("removes only vault-mem and keeps a backup", () => {
    const file = path.join(home, "mcp.json");
    const original = { theme: "x", mcpServers: { "vault-mem": {}, other: { command: "o" } } };
    fs.writeFileSync(file, JSON.stringify(original));

    expect(removeAgent("cursor", { configPath: file, dryRun: true }).removed).toBe(true);
    expect(readJson(file)).toEqual(original);

    expect(removeAgent("cursor", { configPath: file }).removed).toBe(true);
    expect(readJson(file)).toEqual({ theme: "x", mcpServers: { other: { command: "o" } } });
    expect(readJson(`${file}.bak`)).toEqual(original);
    expect(removeAgent("cursor", { configPath: file }).removed).toBe(false);
  });

  it("leaves malformed JSON untouched", () => {
    const file = path.join(home, "mcp.json");
    fs.writeFileSync(file, "{ nope");
    expect(() => removeAgent("cursor", { configPath: file })).toThrow(/Failed to parse/);
    expect(fs.readFileSync(file, "utf8")).toBe("{ nope");
  });
});

describe("codex TOML", () => {
  const block = '[mcp_servers.vault-mem]\ncommand = "vault-mem"\nargs = ["mcp"]\n';
  const original = 'model = "x"\n\n[mcp_servers.other]\ncommand = "o"\nargs = [\n  ["a"],\n]\n';
  const read = (file: string) => fs.readFileSync(file, "utf8");

  it("appends, is idempotent, and removes without touching other sections", () => {
    const file = resolveAgentConfigPath("codex", home);
    expect(file).toBe(path.join(home, ".codex", "config.toml"));
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, original);

    setupAgent("codex", { configPath: file, dryRun: true });
    expect(read(file)).toBe(original);
    setupAgent("codex", { configPath: file });
    expect(read(file)).toBe(`${original}\n${block}`);
    expect(read(`${file}.bak`)).toBe(original);
    setupAgent("codex", { configPath: file });
    expect(read(file)).toBe(`${original}\n${block}`);

    expect(removeAgent("codex", { configPath: file, dryRun: true }).removed).toBe(true);
    expect(read(file)).toBe(`${original}\n${block}`);
    expect(removeAgent("codex", { configPath: file }).removed).toBe(true);
    expect(read(file)).toBe(original);
    expect(removeAgent("codex", { configPath: file }).removed).toBe(false);
  });

  it("replaces a stale block in place and removes its subtables", () => {
    const file = path.join(home, "config.toml");
    const env = '\n[mcp_servers.vault-mem.env]\nA = "1"\n';
    const rest = '\n# keep me\n[profiles.p]\nnote = """\n[mcp_servers.vault-mem]\n"""\n';
    fs.writeFileSync(file, `[mcp_servers."vault-mem"]\ncommand = "old"\n${env}${rest}`);

    setupAgent("codex", { configPath: file });
    expect(read(file)).toBe(`${block}${env}${rest}`);
    removeAgent("codex", { configPath: file });
    expect(read(file)).toBe(rest.slice(1));
  });

  it("refuses to duplicate an inline definition", () => {
    const file = path.join(home, "config.toml");
    const inline = '[mcp_servers]\nvault-mem = { command = "v" }\n';
    fs.writeFileSync(file, inline);
    expect(() => setupAgent("codex", { configPath: file })).toThrow(/manually/);
    expect(read(file)).toBe(inline);
  });
});

describe("orca JSON", () => {
  it("sets up and removes vault-mem next to other servers", () => {
    const file = resolveAgentConfigPath("orca", home);
    expect(file).toBe(path.join(home, ".orca", "mcp.json"));
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, JSON.stringify({ mcpServers: { other: {} } }));

    setupAgent("orca", { configPath: file });
    expect(readJson(file).mcpServers["vault-mem"]).toEqual({ command: "vault-mem", args: ["mcp"] });
    expect(removeAgent("orca", { configPath: file }).removed).toBe(true);
    expect(readJson(file)).toEqual({ mcpServers: { other: {} } });
  });
});

describe("runInstall / runUninstall", () => {
  const paths = () => ({
    vault: path.join(home, "vault"),
    configPath: path.join(home, "cfg", "config.json"),
    claude: path.join(home, ".claude.json"),
  });
  const install = (deps: ReturnType<typeof fakeDeps>, dryRun = false) => {
    const { vault, configPath } = paths();
    return runInstall(
      { vault, configPath, dryRun, noGit: true, locale: "en", currentCliPath: path.join(home, "cli.mjs") },
      deps,
    );
  };

  beforeEach(() => {
    fs.writeFileSync(paths().claude, JSON.stringify({ mcpServers: { other: {} } }));
  });

  it("dry-run changes nothing", async () => {
    const deps = fakeDeps();
    const before = fs.readFileSync(paths().claude, "utf8");
    const res = await install(deps, true);
    expect(res.agents).toEqual(["claude"]);
    expect(fs.existsSync(paths().vault)).toBe(false);
    expect(fs.existsSync(paths().configPath)).toBe(false);
    expect(fs.readFileSync(paths().claude, "utf8")).toBe(before);
    expect(deps.scheduler.install).not.toHaveBeenCalled();
  });

  it("installs, then uninstalls while preserving the vault", async () => {
    const deps = fakeDeps();
    const { vault, configPath, claude } = paths();
    const res = await install(deps);
    expect(res.warnings).toEqual([]);
    expect(res).toMatchObject({ scheduled: true, synced: true });
    expect(fs.existsSync(path.join(vault, "VAULT.md"))).toBe(true);
    expect(readJson(claude).mcpServers["vault-mem"]).toBeDefined();

    const preview = await runUninstall({ configPath, dryRun: true }, deps);
    expect(preview.agents).toEqual(["claude"]);
    expect(fs.existsSync(configPath)).toBe(true);
    expect(deps.scheduler.uninstall).not.toHaveBeenCalled();

    const removed = await runUninstall({ configPath }, deps);
    expect(removed).toMatchObject({ ok: true, configRemoved: true, vaultRemoved: false });
    expect(deps.scheduler.uninstall).toHaveBeenCalledWith("dev.vault-mem.tick");
    expect(fs.existsSync(configPath)).toBe(false);
    expect(readJson(claude).mcpServers).toEqual({ other: {} });
    expect(fs.existsSync(path.join(vault, "VAULT.md"))).toBe(true);
    expect(deps.exec).not.toHaveBeenCalledWith("npm", expect.anything());
  });

  it("isolates explicit and environment-selected configs from default uninstall cleanup", async () => {
    const deps = fakeDeps();
    const { vault, configPath } = paths();
    await install(deps);
    const xdg = path.join(home, "xdg");
    vi.stubEnv("XDG_CONFIG_HOME", xdg);
    const dir = path.join(xdg, "vault-mem");
    fs.mkdirSync(dir, { recursive: true });
    const configs = ["config.yaml", "config.yml", "config.json"].map((name) => path.join(dir, name));
    const backup = path.join(dir, "config.json.bak");
    const local = path.join(vault, "vault-mem.yaml");
    for (const file of [...configs, backup, local]) fs.writeFileSync(file, "{}\n");

    await runUninstall({ configPath, keepConfig: true }, deps);
    for (const file of [...configs, configPath]) expect(fs.existsSync(file)).toBe(true);

    const result = await runUninstall({ configPath }, deps);
    expect(result).toMatchObject({ ok: true, configRemoved: true });
    expect(fs.existsSync(configPath)).toBe(false);
    for (const file of configs) expect(fs.existsSync(file)).toBe(true);

    fs.writeFileSync(configPath, "{}");
    vi.stubEnv("VAULT_MEM_CONFIG", `  ${configPath}  `);
    expect(await runUninstall({}, deps)).toMatchObject({ ok: true, configRemoved: true });
    expect(fs.existsSync(configPath)).toBe(false);
    for (const file of configs) expect(fs.existsSync(file)).toBe(true);

    vi.stubEnv("VAULT_MEM_CONFIG", "  ");
    expect(await runUninstall({}, deps)).toMatchObject({ ok: true, configRemoved: true });
    for (const file of configs) expect(fs.existsSync(file)).toBe(false);
    expect(fs.existsSync(backup)).toBe(true);
    expect(fs.existsSync(local)).toBe(true);
  });

  it("--remove-vault deletes a real vault but never the home directory", async () => {
    const deps = fakeDeps();
    const { vault, configPath } = paths();
    await install(deps);
    fs.writeFileSync(path.join(home, "VAULT.md"), "");

    const refused = await runUninstall({ configPath, vault: home, keepConfig: true, removeVault: true }, deps);
    expect(refused).toMatchObject({ ok: false, vaultRemoved: false });
    expect(fs.existsSync(vault)).toBe(true);

    const removed = await runUninstall({ configPath, removeVault: true }, deps);
    expect(removed.vaultRemoved).toBe(true);
    expect(fs.existsSync(vault)).toBe(false);
  });

  const OLLAMA = "http://127.0.0.1:11434/v1";
  const pullInstall = (deps: ReturnType<typeof fakeDeps>, dryRun = false) => {
    const { vault, configPath } = paths();
    const currentCliPath = path.join(home, "cli.mjs");
    return runInstall(
      { vault, configPath, dryRun, pullOllama: true, noGit: true, noSync: true, locale: "en", currentCliPath },
      deps,
    );
  };

  it("reports FTS5 mode and a tip when no model is found", async () => {
    const res = await install(fakeDeps(), true);
    expect(res.llm).toEqual({ source: "none" });
    const en = formatInstallResult(res);
    expect(en).toContain("LLM: not detected (FTS5 keyword search works immediately)");
    expect(en).toContain("Tip:");
    const ko = formatInstallResult({ ...res, locale: "ko" });
    expect(ko).toContain("LLM: 미감지 (FTS5 키워드 검색은 바로 동작)");
    expect(ko).toContain("안내:");
  });

  it("reports detected local models, then keeps them as existing config", async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ data: [{ id: "qwen" }, { id: "nomic-embed-text" }] }))) as unknown as typeof fetch;
    const deps = { ...fakeDeps(), fetchImpl };
    const { vault, configPath } = paths();
    // noSync: the initial sync would call the real embedding server.
    const run = () =>
      runInstall(
        { vault, configPath, noGit: true, noSync: true, locale: "en", currentCliPath: path.join(home, "cli.mjs") },
        deps,
      );
    const first = await run();
    expect(first.llm).toEqual({
      source: "detected",
      url: "http://127.0.0.1:8010/v1",
      model: "qwen",
      embedModel: "nomic-embed-text",
    });
    expect(formatInstallResult(first)).toContain("LLM: auto-detected (");
    expect(formatInstallResult(first)).not.toContain("Tip:");

    const second = await run();
    expect(second.llm).toMatchObject({ source: "existing", model: "qwen", embedModel: "nomic-embed-text" });
  });

  it("--pull-ollama --dry-run only reports the planned models", async () => {
    const deps = fakeDeps();
    const res = await pullInstall(deps, true);
    expect(res.llm).toEqual({ source: "pulled", url: OLLAMA, model: "qwen2.5:7b", embedModel: "nomic-embed-text" });
    expect(deps.exec).not.toHaveBeenCalledWith("ollama", expect.anything());
    expect(formatInstallResult(res)).toContain("Ollama will pull (qwen2.5:7b, embed: nomic-embed-text)");
  });

  it("--pull-ollama pulls both models and writes them to the config", async () => {
    const deps = fakeDeps();
    const res = await pullInstall(deps);
    expect(deps.exec).toHaveBeenCalledWith("ollama", ["--version"]);
    expect(deps.exec).toHaveBeenCalledWith("ollama", ["pull", "qwen2.5:7b"]);
    expect(deps.exec).toHaveBeenCalledWith("ollama", ["pull", "nomic-embed-text"]);
    expect(res.warnings).toEqual([]);
    const cfg = readJson(paths().configPath);
    expect(cfg.llm).toMatchObject({ url: OLLAMA, model: "qwen2.5:7b" });
    expect(cfg.embed).toMatchObject({ enabled: true, url: OLLAMA, model: "nomic-embed-text" });
  });

  it("uses the effective install config and keeps vault settings out of the global file", async () => {
    const deps = fakeDeps();
    const { vault, configPath } = paths();
    fs.mkdirSync(vault);
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify({ llm: { model: "global", timeoutMs: 500 } }));
    fs.writeFileSync(path.join(vault, "vault-mem.yaml"), "llm: { model: local, timeoutMs: 1000 }");
    const result = await runInstall({ configPath, vault, dryRun: true, agent: "none" }, deps);
    expect(result.llm).toMatchObject({ source: "existing", model: "local" });

    const pulled = await pullInstall(deps);
    expect(pulled.llm).toMatchObject({ source: "pulled", model: "qwen2.5:7b" });
    expect(readJson(configPath).llm).toMatchObject({ model: "qwen2.5:7b", timeoutMs: 500 });
  });

  it("--pull-ollama wires up only the models that were pulled", async () => {
    const deps = fakeDeps();
    deps.exec.mockImplementation((_c, args) => {
      if (args[1] === "nomic-embed-text") throw new Error("boom");
      return "";
    });
    const res = await pullInstall(deps);
    expect(res.llm).toEqual({ source: "pulled", url: OLLAMA, model: "qwen2.5:7b" });
    expect(res.warnings).toContain("ollama pull nomic-embed-text failed: boom");
    expect(readJson(paths().configPath).embed.enabled).toBe(false);
  });

  it("--pull-ollama warns instead of crashing when ollama is missing", async () => {
    const deps = fakeDeps();
    deps.exec.mockImplementation((command) => {
      if (command === "ollama") throw new Error("ENOENT");
      return "";
    });
    const res = await pullInstall(deps);
    expect(res.llm).toEqual({ source: "none" });
    expect(res.warnings).toContain("Ollama not found. Install from https://ollama.com and rerun with --pull-ollama.");
    expect(deps.exec).not.toHaveBeenCalledWith("ollama", ["pull", "qwen2.5:7b"]);
  });
});

describe.skipIf(process.platform === "win32")("launchd wrapper", () => {
  it("points ProgramArguments at a quoted vault-mem wrapper and removes it", async () => {
    const scheduler = new LaunchdScheduler();
    await scheduler.install({
      label: "dev.vault-mem.test",
      intervalSeconds: 900,
      command: "/opt/my node/bin/node",
      args: ["/it's/cli.mjs", "tick"],
    });
    const wrapper = path.join(home, "Library", "Application Support", "vault-mem", "vault-mem");
    const plist = fs.readFileSync(path.join(home, "Library", "LaunchAgents", "dev.vault-mem.test.plist"), "utf8");
    const args = /<key>ProgramArguments<\/key><array>([\s\S]*?)<\/array>/.exec(plist)?.[1].trim();

    expect(args).toBe(`<string>${wrapper}</string>`);
    expect(plist).toContain("<key>ProcessType</key><string>Background</string>");
    expect(fs.statSync(wrapper).mode & 0o777).toBe(0o755);
    expect(fs.readFileSync(wrapper, "utf8")).toBe(
      `#!/bin/sh\nexec '/opt/my node/bin/node' '/it'\\''s/cli.mjs' 'tick'\n`,
    );

    await scheduler.uninstall("dev.vault-mem.test");
    expect(fs.existsSync(wrapper)).toBe(false);
  });
});
