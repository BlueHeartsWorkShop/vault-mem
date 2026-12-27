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
  isRunningFromNpx,
  runInstall,
  runUninstall,
} from "../src/install.js";
import { removeAgent } from "../src/setup.js";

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
