import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { initVault } from "@blueheartsworkshop/vault-mem-core";
import { startMonitorWebServer } from "../src/index.js";
import { resolveAgentConfigPath, setupAgent } from "../../cli/src/setup.js";

function httpGetWithHeaders(
  url: string,
  headers: Record<string, string>,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method: "GET", headers }, (res) => {
      let body = "";
      res.on("data", (c) => {
        body += c;
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("redteam - monitor web server", () => {
  it("rejects non-loopback Host header (DNS rebinding) with 403", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vm-rt-mon-"));
    try {
      initVault(dir, { locale: "en", initGit: false });
      const htmlPath = path.resolve(
        path.dirname(fileURLToPath(new URL(import.meta.url))),
        "../dist/dashboard.html",
      );
      const { server, url } = await startMonitorWebServer({
        port: 0,
        htmlPath,
        configOverrides: { vault: dir },
      });
      try {
        const badHost = await httpGetWithHeaders(`${url}/api/status`, {
          Host: "evil.attacker.com:4173",
        });
        expect(badHost.status).toBe(403);

        const badOrigin = await httpGetWithHeaders(`${url}/api/status`, {
          Host: "127.0.0.1:4173",
          Origin: "https://evil.example.com",
        });
        expect(badOrigin.status).toBe(403);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects POST /api/search payload > 64 KiB with 413", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vm-rt-mon-"));
    try {
      initVault(dir, { locale: "en", initGit: false });
      const { server, url } = await startMonitorWebServer({
        port: 0,
        htmlPath: path.resolve(
          path.dirname(fileURLToPath(new URL(import.meta.url))),
          "../dist/dashboard.html",
        ),
        configOverrides: { vault: dir },
      });
      try {
        const largeQuery = "a".repeat(70000);
        const largeRes = await fetch(`${url}/api/search`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query: largeQuery, k: 5 }),
        });
        expect(largeRes.status).toBe(413);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("requires the configured token for API requests", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vm-rt-mon-"));
    try {
      initVault(dir, { locale: "en", initGit: false });
      const { server, url } = await startMonitorWebServer({
        port: 0,
        token: "test-secret",
        configOverrides: { vault: dir },
      });
      try {
        const unauthorized = await fetch(`${url}/api/status`);
        expect(unauthorized.status).toBe(401);
        expect(await unauthorized.json()).toEqual({ ok: false, error: "Unauthorized" });
        const authorized = await fetch(`${url}/api/status`, {
          headers: { Authorization: "Bearer test-secret" },
        });
        expect(authorized.status).toBe(200);
        const viaHeader = await fetch(`${url}/api/status`, {
          headers: { "x-vault-mem-token": "test-secret" },
        });
        expect(viaHeader.status).toBe(200);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("redteam - built artifacts", () => {
  it("dashboard.html bundles MCP App bridge tools", () => {
    const htmlPath = path.resolve(
      path.dirname(fileURLToPath(new URL(import.meta.url))),
      "../dist/dashboard.html",
    );
    const html = fs.readFileSync(htmlPath, "utf8");
    expect(html).toContain("app_get_status");
    expect(html).toContain("app_run_action");
    expect(html).toContain("app_search");
  });

  it("all required standalone plugin and CLI dist files exist", () => {
    expect(fs.existsSync(path.resolve("packages/monitor/dist/plugins/claude/dist/mcp-server.mjs"))).toBe(true);
    expect(fs.existsSync(path.resolve("packages/monitor/dist/plugins/claude/dist/dashboard.html"))).toBe(true);
    expect(fs.existsSync(path.resolve("packages/monitor/dist/plugins/antigravity/dist/mcp-server.mjs"))).toBe(true);
    expect(fs.existsSync(path.resolve("packages/monitor/dist/plugins/antigravity/dist/dashboard.html"))).toBe(true);
    expect(fs.existsSync(path.resolve("packages/cli/dist/dashboard.html"))).toBe(true);
  });
});

describe("redteam - setup", () => {
  it("resolveAgentConfigPath('claude') points to ~/.claude.json", () => {
    const p = resolveAgentConfigPath("claude");
    expect(path.basename(p)).toBe(".claude.json");
  });

  it("setupAgent throws WITHOUT overwriting an existing file containing invalid JSON", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vm-rt-setup-"));
    try {
      const cfgPath = path.join(dir, "mcp.json");
      const broken = '{ "mcpServers": { "existing": {} }, /* comment */ }';
      fs.writeFileSync(cfgPath, broken, "utf8");
      expect(() => setupAgent("claude", { configPath: cfgPath })).toThrow();
      expect(fs.readFileSync(cfgPath, "utf8")).toBe(broken);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
