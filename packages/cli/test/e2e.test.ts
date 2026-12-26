import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  compile,
  initVault,
  lint,
  loadConfig,
  promote,
  search,
  supersedePage,
  sync,
} from "@blueheartsworkshop/vault-mem-core";

let server: http.Server;
let baseUrl = "";

beforeAll(async () => {
  server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(Buffer.from(c));
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as {
      input?: string[];
      response_format?: { json_schema?: { schema?: { properties?: Record<string, unknown> } } };
    };

    res.setHeader("content-type", "application/json");
    if (req.url?.endsWith("/embeddings")) {
      const inputs = body.input ?? [""];
      res.end(
        JSON.stringify({
          data: inputs.map((_, index) => ({ index, embedding: [0.5, 0.5, 0.707] })),
        }),
      );
      return;
    }

    if (req.url?.endsWith("/models")) {
      res.end(JSON.stringify({ data: [{ id: "mock-llm" }, { id: "mock-embed" }] }));
      return;
    }

    const props = body.response_format?.json_schema?.schema?.properties ?? {};
    const content = "pages" in props
      ? JSON.stringify({
          pages: [
            {
              category: "decisions",
              title: "Caching Architecture",
              summary: "Use SQLite WAL with RRF hybrid ranking.",
              tags: ["sqlite", "search"],
              markdown: "## Decision\nAdopt SQLite WAL mode and RRF hybrid search.",
            },
          ],
        })
      : JSON.stringify({
          title: "Caching Notes",
          summary: "SQLite WAL caching decision",
          notes: ["Enable PRAGMA journal_mode = WAL for concurrency."],
        });

    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  baseUrl = `http://127.0.0.1:${port}/v1`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("vault-mem E2E pipeline (mock OpenAI-compatible server)", () => {
  it("runs init -> promote -> compile -> sync -> search -> lint -> supersede", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vm-e2e-"));
    try {
      initVault(dir, { locale: "en", initGit: false });
      const cfg = loadConfig({
        vault: dir,
        llm: {
          provider: "openai-compatible",
          url: baseUrl,
          model: "mock-llm",
          timeoutMs: 10_000,
        },
        embed: {
          enabled: true,
          provider: "openai-compatible",
          url: baseUrl,
          model: "mock-embed",
          minSimilarity: 0.4,
        },
      });

      const prom = await promote(cfg, {
        turns: [
          {
            id: "t1",
            source: "markdown",
            project: "demo",
            timestamp: new Date().toISOString(),
            userText: "We decided to use SQLite WAL mode for concurrent reads.",
            filePath: path.join(dir, "raw/sessions/demo.md"),
          },
        ],
      });
      expect(prom.written.length).toBe(1);

      const comp = await compile(cfg);
      expect(comp.pagesWritten).toContain("wiki/decisions/caching-architecture.md");

      const syncRes = await sync(cfg);
      expect(syncRes.index.total).toBe(1);
      expect(syncRes.index.mode).toBe("hybrid");

      const searchRes = await search(dir, "SQLite WAL", {
        embed: {
          enabled: true,
          model: "mock-embed",
          embedFn: async (inputs) => inputs.map(() => [0.5, 0.5, 0.707]),
        },
      });
      expect(searchRes.results.length).toBe(1);

      const lintRes = lint(cfg, { writeReport: true });
      expect(lintRes.brokenLinks.length).toBe(0);
      expect(lintRes.reportPath).toBeTruthy();

      const sup = supersedePage(cfg, "wiki/decisions/caching-architecture.md", "new-cache");
      expect(sup.ok).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
