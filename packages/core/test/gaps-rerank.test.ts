import { once } from "node:events";
import fs from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig, redactConfigSecrets, VaultMemConfigSchema } from "../src/config.js";
import { openSearchDb } from "../src/db.js";
import {
  clearKnowledgeGaps, dismissKnowledgeGap, getKnowledgeGaps,
  MAX_GAP_QUERY_CHARS, MAX_GAPS_ROWS, normalizeGapQuery, recordSearchGap,
} from "../src/gaps.js";
import { createRerankFn, parseRerankScores } from "../src/rerank.js";
import { buildIndex, search } from "../src/search.js";
import { formatMarkdownSummary, getVaultStatus } from "../src/status.js";

let root: string;
let vault: string;

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vm-gaps-")));
  vault = path.join(root, "vault");
});

afterEach(() => {
  vi.unstubAllGlobals();
  fs.rmSync(root, { recursive: true, force: true });
});

function writePage(name: string, status = "active") {
  const dir = path.join(vault, "wiki/howto");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.md`),
    `---\ntitle: ${name}\nstatus: ${status}\n---\n\nQuartz calibration instructions.\n`);
}

describe("knowledge gaps", () => {
  it("reads missing vaults and missing databases without creating files", () => {
    const empty = { totalQueries: 0, totalEvents: 0, zeroHitQueries: 0, weakQueries: 0, topGaps: [] };
    expect(getKnowledgeGaps(vault)).toEqual(empty);
    expect(dismissKnowledgeGap(vault, "anything")).toBe(false);
    expect(clearKnowledgeGaps(vault)).toBe(0);
    expect(fs.existsSync(vault)).toBe(false);
    fs.mkdirSync(vault);
    expect(getKnowledgeGaps(vault)).toEqual(empty);
    expect(fs.readdirSync(vault)).toEqual([]);
  });

  it("reads older databases without migrating and migrates to v5 on an index connection", () => {
    fs.mkdirSync(path.join(vault, ".vault-mem"), { recursive: true });
    const dbPath = path.join(vault, ".vault-mem/search.db");
    const old = new DatabaseSync(dbPath);
    old.exec("PRAGMA user_version = 4");
    old.close();
    expect(getKnowledgeGaps(vault).totalQueries).toBe(0);
    expect(dismissKnowledgeGap(vault, "missing")).toBe(false);
    expect(clearKnowledgeGaps(vault)).toBe(0);
    expect(fs.readdirSync(path.dirname(dbPath))).toEqual(["search.db"]);
    const readOnly = new DatabaseSync(dbPath, { readOnly: true });
    expect(readOnly.prepare("PRAGMA user_version").get()?.user_version).toBe(4);
    readOnly.close();

    const db = openSearchDb(vault);
    try {
      expect(db.prepare("PRAGMA user_version").get()?.user_version).toBe(5);
      expect(db.prepare("SELECT name FROM sqlite_schema WHERE name LIKE 'idx_search_gaps_%' ORDER BY name")
        .all().map((row) => row.name)).toEqual(["idx_search_gaps_count", "idx_search_gaps_last_seen"]);
    } finally {
      db.close();
    }
  });

  it("redacts before truncating, deduplicates, prunes, dismisses and clears", () => {
    fs.mkdirSync(vault);
    const db = openSearchDb(vault);
    const query = "  Cafe\u0301\n  sk-abcdefgh12345678  ";
    const firstSeen = "2025-01-01T00:00:00.000Z";
    const lastSeen = "2025-02-01T00:00:00.000Z";
    const defaults = { mode: "keyword", resultCount: 0, weak: false, bestSimilarity: null } as const;
    try {
      recordSearchGap(db, { ...defaults, query, nowIso: firstSeen });
      recordSearchGap(db, {
        query: "CAFÉ sk-ijklmnop12345678", mode: "hybrid", resultCount: 2,
        weak: true, bestSimilarity: 0.25, project: "example", nowIso: lastSeen,
      });
      recordSearchGap(db, { ...defaults, query: " \n " });
      const gaps = getKnowledgeGaps(vault);
      expect(gaps).toMatchObject({ totalQueries: 1, totalEvents: 2, zeroHitQueries: 1, weakQueries: 1 });
      expect(gaps.topGaps[0]).toMatchObject({
        queryNorm: normalizeGapQuery(query), query: expect.stringMatching(/^Café /),
        count: 2, zeroHits: 1, weakHits: 1,
        lastMode: "hybrid", lastProject: "example", lastBestSimilarity: 0.25, firstSeen, lastSeen,
      });
      expect(JSON.stringify(gaps)).not.toMatch(/sk-|abcdefgh|ijklmnop/);
      expect(normalizeGapQuery(`${"x".repeat(MAX_GAP_QUERY_CHARS - 3)} sk-abcdefgh12345678`))
        .toHaveLength(MAX_GAP_QUERY_CHARS);
      for (let i = 0; i < MAX_GAPS_ROWS; i++) {
        recordSearchGap(db, {
          ...defaults, query: `query ${i}`, nowIso: new Date(Date.parse(firstSeen) + i).toISOString(),
        });
      }
      expect(getKnowledgeGaps(vault, { limit: 1000 })).toMatchObject({
        totalQueries: MAX_GAPS_ROWS, totalEvents: MAX_GAPS_ROWS + 1,
      });
      expect(getKnowledgeGaps(vault, { limit: 1000 }).topGaps).toHaveLength(100);
      expect(getKnowledgeGaps(vault, { limit: 0 }).topGaps).toHaveLength(1);
      expect(dismissKnowledgeGap(vault, "query 0")).toBe(false);
      expect(dismissKnowledgeGap(vault, query)).toBe(true);
      expect(dismissKnowledgeGap(vault, query)).toBe(false);
      expect(clearKnowledgeGaps(vault)).toBe(MAX_GAPS_ROWS - 1);
      expect(getKnowledgeGaps(vault).topGaps).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("records weak and empty results, skips strong and opted-out searches, and surfaces gaps in status", async () => {
    writePage("Current");
    writePage("Obsolete tungsten note", "superseded");
    await buildIndex(vault);
    expect((await search(vault, "zirconium")).weak).toBe(true);
    expect(await search(vault, "tungsten", { includeSuperseded: false })).toMatchObject({ weak: false, results: [] });
    expect((await search(vault, "quartz")).results).toHaveLength(2);
    await search(vault, "platinum", { recordGap: false });
    expect(getKnowledgeGaps(vault)).toMatchObject({
      totalQueries: 2, totalEvents: 2, zeroHitQueries: 2, weakQueries: 1,
    });

    vi.stubGlobal("fetch", async () => Response.json({ data: [] }));
    const status = await getVaultStatus({ vault, configPath: path.join(root, "config.json"), embed: { enabled: false } });
    expect(status.knowledgeGaps).toEqual(getKnowledgeGaps(vault));
    expect(formatMarkdownSummary(status, "en")).toContain("### Knowledge Gaps");
  });
});

describe("search reranking", () => {
  beforeEach(async () => {
    writePage("First");
    writePage("Second");
    writePage("Third");
    writePage("Retired", "superseded");
    await buildIndex(vault);
  });

  it("validates fenced, wrapped and malformed scores", () => {
    expect(parseRerankScores(' ```json\n{"results":[{"index":1,"relevance_score":3},{"index":1,"score":0.2},{"index":2,"score":-1},{"index":3,"score":1},{"index":0,"score":1e999},{"index":-1,"score":1},{"index":0.5,"score":1}]}\n``` ', 3))
      .toEqual([{ index: 1, score: 1 }, { index: 2, score: 0 }]);
    expect(parseRerankScores("[invalid", 3)).toEqual([]);
  });

  it("uses an LLM model override and preserves the superseded penalty", async () => {
    const baseline = await search(vault, "quartz");
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      const payload = JSON.parse(String(init.body));
      const { query, documents } = JSON.parse(payload.messages[1].content);
      expect(payload.model).toBe("scoring-model");
      expect(query).toBe("quartz");
      expect(documents).toHaveLength(4);
      const indexOf = (title: string) => documents.findIndex(({ text }: { text: string }) => text.startsWith(title));
      return Response.json({ choices: [{ message: { content: JSON.stringify([
        { index: indexOf("Retired"), score: 1 }, { index: indexOf("Third"), score: 0.5 },
      ]) } }] });
    });
    vi.stubGlobal("fetch", fetch);
    const cfg = VaultMemConfigSchema.parse({ search: { rerank: { model: "scoring-model" } } });
    expect(createRerankFn(cfg)).toBeUndefined();
    const result = await search(vault, "  quartz  ", {
      rerank: { enabled: true, rerankFn: createRerankFn(cfg, { forceEnable: true })! },
    });
    expect(fetch).toHaveBeenCalledOnce();
    expect(result.reranked).toBe(true);
    expect(result.results.map((row) => row.title)).toEqual([
      "Third", "Retired", ...baseline.results.map((row) => row.title).filter((title) => title === "First" || title === "Second"),
    ]);
  });

  it("POSTs to an HTTP reranker and preserves RRF order on malformed output or request failure", async () => {
    let payload: Record<string, unknown> = {};
    let authorization: string | undefined;
    let resultBody = JSON.stringify({ results: [{ index: 1, relevance_score: 0.9 }] });
    const server = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      payload = JSON.parse(body);
      authorization = req.headers.authorization;
      res.end(resultBody);
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected a TCP address.");
    const cfg = VaultMemConfigSchema.parse({ search: { rerank: {
      enabled: true, provider: "http", model: "ranking-model", topN: 2,
      url: `http://127.0.0.1:${address.port}/rank`, apiKey: "test-key",
    } } });
    const baseline = await search(vault, "quartz", { k: 1 });
    const run = () => search(vault, "quartz", { k: 1, rerank: {
      enabled: true, topN: cfg.search.rerank.topN, rerankFn: createRerankFn(cfg)!,
    } });
    try {
      const ranked = await run();
      expect(ranked.reranked).toBe(true);
      expect(ranked.results[0].rel).not.toBe(baseline.results[0].rel);
      expect(payload).toMatchObject({ model: "ranking-model", query: "quartz", top_n: 2 });
      expect(payload.documents).toHaveLength(2);
      expect(authorization).toBe("Bearer test-key");
      resultBody = "{malformed";
      expect(await run()).toMatchObject({
        reranked: false, rerankError: "Search reranker returned no valid scores.", results: baseline.results,
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    expect(await run()).toMatchObject({ reranked: false, rerankError: expect.any(String), results: baseline.results });
  });

  it("redacts global credentials and keeps vault overrides restricted to safe fields", () => {
    const secureUrl = "https://:test-password@rerank.example.test/rank";
    const configPath = path.join(root, "config.json");
    fs.writeFileSync(configPath, JSON.stringify({ search: { rerank: {
      provider: "http", url: secureUrl, apiKey: "test-secret",
    } } }));
    const overridePath = path.join(vault, "vault-mem.yaml");
    fs.writeFileSync(overridePath, "search:\n  rerank:\n    enabled: true\n");
    const cfg = loadConfig({ configPath, vault });
    expect(cfg.search.rerank).toMatchObject({ enabled: true, provider: "http", url: secureUrl, apiKey: "test-secret" });
    const redacted = redactConfigSecrets(cfg).search.rerank;
    expect(redacted.apiKey).toBe("***");
    expect(new URL(redacted.url!).password).toBe("***");
    for (const key of ["url", "apiKey", "apiKeyEnv"]) {
      fs.writeFileSync(overridePath, `search:\n  rerank:\n    ${key}: blocked\n`);
      expect(() => loadConfig({ configPath, vault })).toThrow(key);
    }
  });
});
