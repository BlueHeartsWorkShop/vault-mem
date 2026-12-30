import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { createVaultMcpServer } from "../src/mcp-server.js";
import {
  installPlugin,
  listPlugins,
  PLUGIN_TARGETS,
  resolvePluginBundlePath,
  uninstallPlugin,
} from "../src/plugin.js";

const tmpDirs: string[] = [];

function makeTmpHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-mem-plugin-test-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("unified vault-mem MCP server", () => {
  it("exposes knowledge tools, monitor UI tools, and dashboard resource in one server", async () => {
    const server = createVaultMcpServer();
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      const tools = await client.listTools();
      const toolNames = tools.tools.map((t) => t.name);

      expect(toolNames).toContain("vault_search");
      expect(toolNames).toContain("vault_index");
      expect(toolNames).toContain("vault_note");
      expect(toolNames).toContain("open_vault_monitor");
      expect(toolNames).toContain("vault_status_snapshot");
      expect(toolNames).toContain("app_get_status");
      expect(toolNames).toContain("app_run_action");
      expect(toolNames).toContain("app_search");
      expect(toolNames).toContain("vault_reviews");
      expect(toolNames).toContain("vault_pages");

      const resources = await client.listResources();
      expect(resources.resources.map((r) => r.uri)).toContain("ui://vault-mem/dashboard.html");
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });
});

describe("unified CLI plugin bundles & manager", () => {
  it("stages self-contained vault-mem plugin bundles for all targets", () => {
    for (const target of PLUGIN_TARGETS) {
      const dir = resolvePluginBundlePath(target);
      expect(fs.existsSync(dir), `${target} bundle dir`).toBe(true);
      expect(fs.existsSync(path.join(dir, "dist", "mcp-server.mjs"))).toBe(true);
      expect(fs.existsSync(path.join(dir, "dist", "dashboard.html"))).toBe(true);
      expect(fs.existsSync(path.join(dir, "assets", "logo.svg"))).toBe(true);
      expect(fs.existsSync(path.join(dir, "skills", "vault-mem", "SKILL.md"))).toBe(true);
    }

    const readJson = (rel: string) =>
      JSON.parse(fs.readFileSync(path.join(resolvePluginBundlePath("antigravity"), "..", rel), "utf8"));

    expect(readJson("antigravity/plugin.json").name).toBe("vault-mem");
    expect(readJson("antigravity/mcp_config.json").mcpServers["vault-mem"].args).toContain(
      "${PLUGIN_ROOT}/dist/mcp-server.mjs",
    );
    expect(readJson("claude/.claude-plugin/plugin.json").name).toBe("vault-mem");
    expect(readJson("claude/.mcp.json").mcpServers["vault-mem"].args).toContain(
      "${CLAUDE_PLUGIN_ROOT}/dist/mcp-server.mjs",
    );
    expect(readJson("codex/plugin.json").name).toBe("vault-mem");
    expect(readJson("codex/mcp.json").mcpServers["vault-mem"].args).toContain(
      "./dist/mcp-server.mjs",
    );
    expect(readJson("orca/orca-mcp.json").mcpServers["vault-mem"].args).toContain(
      "./dist/mcp-server.mjs",
    );
    expect(
      fs.existsSync(path.join(resolvePluginBundlePath("orca"), "dist", "web-server.mjs")),
    ).toBe(true);
  });

  it("installs antigravity plugin, removes legacy vault-mem-monitor and duplicate MCP entry, and uninstalls cleanly", () => {
    const homeDir = makeTmpHome();
    const legacyDir = path.join(homeDir, ".gemini", "config", "plugins", "vault-mem-monitor");
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.writeFileSync(path.join(legacyDir, "plugin.json"), "{}");

    const agyMcpPath = path.join(homeDir, ".gemini", "antigravity", "mcp_config.json");
    fs.mkdirSync(path.dirname(agyMcpPath), { recursive: true });
    fs.writeFileSync(
      agyMcpPath,
      JSON.stringify(
        {
          mcpServers: {
            other: { command: "echo", args: ["ok"] },
            "vault-mem": { command: "vault-mem", args: ["mcp"] },
          },
        },
        null,
        2,
      ),
    );

    const before = listPlugins(homeDir).find((p) => p.target === "antigravity")!;
    expect(before.bundleExists).toBe(true);
    expect(before.installed).toBe(false);

    const dry = installPlugin("antigravity", { homeDir, dryRun: true });
    expect(dry.dryRun).toBe(true);
    expect(dry.installed).toBe(false);
    expect(dry.duplicateMcpRemoved).toBe(false);
    expect(fs.existsSync(legacyDir)).toBe(true);
    expect(JSON.parse(fs.readFileSync(agyMcpPath, "utf8")).mcpServers["vault-mem"]).toBeDefined();

    const res = installPlugin("antigravity", { homeDir });
    expect(res.installed).toBe(true);
    expect(res.legacyRemoved).toBe(true);
    expect(res.duplicateMcpRemoved).toBe(true);
    expect(fs.existsSync(legacyDir)).toBe(false);
    const updatedMcp = JSON.parse(fs.readFileSync(agyMcpPath, "utf8"));
    expect(updatedMcp.mcpServers["vault-mem"]).toBeUndefined();
    expect(updatedMcp.mcpServers.other).toEqual({ command: "echo", args: ["ok"] });
    expect(fs.existsSync(`${agyMcpPath}.bak`)).toBe(true);
    expect(fs.existsSync(path.join(res.installedPath!, "plugin.json"))).toBe(true);
    expect(fs.existsSync(path.join(res.installedPath!, "skills", "vault-mem", "SKILL.md"))).toBe(true);

    const after = listPlugins(homeDir).find((p) => p.target === "antigravity")!;
    expect(after.installed).toBe(true);

    const removed = uninstallPlugin("antigravity", { homeDir });
    expect(removed.removed).toBe(true);
    expect(fs.existsSync(res.installedPath!)).toBe(false);
  });
});
