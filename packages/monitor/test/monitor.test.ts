import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { initVault } from "@blueheartsworkshop/vault-mem-core";
import {
  formatMarkdownSummary,
  getVaultStatus,
  startMonitorWebServer,
} from "../src/index.js";

describe("@blueheartsworkshop/vault-mem-monitor", () => {
  it("produces English and Korean summaries and blocks disallowed Origins", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vm-mon-"));
    try {
      initVault(dir, { locale: "en", initGit: false });
      const status = await getVaultStatus({
        vault: dir,
        llm: {
          provider: "openai-compatible",
          url: "http://127.0.0.1:59999/v1",
          model: "none",
          timeoutMs: 1000,
        },
      });

      const enMd = formatMarkdownSummary(status, "en");
      const koMd = formatMarkdownSummary(status, "ko");
      expect(enMd).toContain("Vault Mem Monitor");
      expect(koMd).toContain("Vault Mem 모니터");

      const htmlPath = path.resolve(
        path.dirname(fileURLToPath(new URL(import.meta.url))),
        "../dist/dashboard.html",
      );
      const html = fs.readFileSync(htmlPath, "utf8");
      expect(html).toContain('id="language-toggle" role="group" aria-label="Language"');
      expect(html).toContain('data-lang="en" aria-pressed="true"');
      expect(html).toContain('data-lang="ko" aria-pressed="false"');

      const { server, url } = await startMonitorWebServer({
        port: 0,
        htmlPath,
        configOverrides: { vault: dir },
      });
      try {
        const okRes = await fetch(`${url}/api/status`);
        expect(okRes.status).toBe(200);

        const badOrigin = await fetch(`${url}/api/status`, {
          headers: { origin: "https://evil.example.com" },
        });
        expect(badOrigin.status).toBe(403);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("emits Antigravity plugin metadata with UI entrypoints, logo, and short server key", () => {
    const agyDir = path.resolve(
      path.dirname(fileURLToPath(new URL(import.meta.url))),
      "../dist/plugins/antigravity",
    );
    const pluginJson = JSON.parse(
      fs.readFileSync(path.join(agyDir, "plugin.json"), "utf8"),
    ) as {
      logo?: string;
      suggestedPrompts?: string[];
      author?: { name?: string };
    };
    expect(pluginJson.logo).toBe("assets/logo.svg");
    expect(pluginJson.author?.name).toBe("BlueHeartsWorkShop");
    expect(pluginJson.suggestedPrompts?.length).toBeGreaterThan(0);
    expect(fs.existsSync(path.join(agyDir, "assets", "logo.svg"))).toBe(true);

    const mcpConfig = JSON.parse(
      fs.readFileSync(path.join(agyDir, "mcp_config.json"), "utf8"),
    ) as { mcpServers: Record<string, unknown> };
    expect(mcpConfig.mcpServers).toHaveProperty("monitor");

    const serverBundle = fs.readFileSync(
      path.join(agyDir, "dist", "mcp-server.mjs"),
      "utf8",
    );
    expect(serverBundle).toContain("com.google.antigravity/ui");
    expect(serverBundle).toContain("aux_pane");
    expect(serverBundle).toContain("global");
  });
});
