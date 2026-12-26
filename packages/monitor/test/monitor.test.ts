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
      expect(fs.existsSync(htmlPath)).toBe(true);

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
});
