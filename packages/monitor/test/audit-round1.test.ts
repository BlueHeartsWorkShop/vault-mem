import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { acquireJobLock, initVault } from "@blueheartsworkshop/vault-mem-core";
import { runMonitorAction, startMonitorWebServer } from "../src/index.js";
import { setupAgent } from "../../cli/src/setup.js";

describe("audit round 1 — monitor & cli setup regressions", () => {
  it("acquires job.lock in runMonitorAction and returns busy: true for concurrent actions", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vm-mon-lock-"));
    try {
      initVault(dir, { locale: "en", initGit: false });
      const lock = acquireJobLock(dir, "holder");
      expect(lock).not.toBeNull();
      try {
        for (const action of ["sync", "index", "lint", "nightly"] as const) {
          const res = await runMonitorAction(action, { vault: dir, configPath: path.join(dir, "none.json") });
          expect(res.ok).toBe(false);
          expect(res.busy).toBe(true);
        }
      } finally {
        lock!.release();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects non-object JSON and array mcpServers in setupAgent without modifying file", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vm-setup-json-"));
    try {
      const cfgPath = path.join(dir, "mcp.json");
      for (const bad of ["null", "[]", '"hello"', '{"mcpServers": []}']) {
        fs.writeFileSync(cfgPath, bad, "utf8");
        expect(() => setupAgent("claude", { configPath: cfgPath })).toThrow();
        expect(fs.readFileSync(cfgPath, "utf8")).toBe(bad);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("serves Content-Security-Policy and Cache-Control: no-store on dashboard HTML", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vm-mon-csp-"));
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
        const res = await fetch(`${url}/`);
        expect(res.status).toBe(200);
        expect(res.headers.get("content-security-policy")).toContain("default-src 'self'");
        expect(res.headers.get("cache-control")).toBe("no-store");
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
