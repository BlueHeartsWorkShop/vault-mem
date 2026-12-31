import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getDbStats } from "../src/db.js";
import {
  buildCompactSnippet,
  buildIndex,
  formatCompactSearchResults,
  search,
} from "../src/search.js";
import { initVault } from "../src/vault.js";

function makeVault(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vm-search-"));
  initVault(dir, { locale: "en", initGit: false });
  return dir;
}

describe("search & db migrations", () => {
  it("indexes and searches in FTS5-only mode without embeddings", async () => {
    const vault = makeVault();
    try {
      fs.writeFileSync(
        path.join(vault, "wiki/howto/postgres-setup.md"),
        `---\ntitle: Postgres Setup\ntags: [db, sql]\nstatus: active\n---\n\n## Connection\nConfigure WAL mode and connection pooling for high throughput.\n`,
        "utf8",
      );
      const idx = await buildIndex(vault);
      expect(idx.total).toBe(1);
      expect(idx.mode).toBe("keyword");

      const stats = getDbStats(vault);
      expect(stats.exists).toBe(true);
      expect(stats.schemaVersion).toBe(4);
      expect(stats.links).toBe(0);
      expect(stats.pages).toBe(1);

      const res = await search(vault, "postgres WAL pooling");
      expect(res.mode).toBe("keyword");
      expect(res.results.length).toBe(1);
      expect(res.results[0].rel).toBe("wiki/howto/postgres-setup.md");
    } finally {
      fs.rmSync(vault, { recursive: true, force: true });
    }
  });

  it("discards an embedding when the chunk rowid is reused while the request is pending", async () => {
    const vault = makeVault();
    try {
      const page = path.join(vault, "wiki/howto/versioned.md");
      fs.writeFileSync(page, "# First version\n\nOld content.");
      const result = await buildIndex(vault, {
        embed: {
          enabled: true,
          model: "mock-embed-v1",
          embedFn: async () => {
            fs.writeFileSync(page, "# Second version\n\nNew content.");
            await buildIndex(vault);
            return [[1, 0]];
          },
        },
      });
      expect(result.embedded).toBe(0);
      expect(getDbStats(vault).embeddedChunks).toBe(0);
    } finally {
      fs.rmSync(vault, { recursive: true, force: true });
    }
  });

  it("supports hybrid search, qcache, and superseded penalty", async () => {
    const vault = makeVault();
    try {
      fs.writeFileSync(
        path.join(vault, "wiki/decisions/old-auth.md"),
        `---\ntitle: Auth Strategy\nstatus: superseded\nsuperseded_by: new-auth\n---\n\n## Summary\nUse session tokens in cookies.\n`,
        "utf8",
      );
      fs.writeFileSync(
        path.join(vault, "wiki/decisions/new-auth.md"),
        `---\ntitle: Auth Strategy\nstatus: active\n---\n\n## Summary\nUse session tokens in cookies with rotation.\n`,
        "utf8",
      );

      let embedCalls = 0;
      const mockEmbed = async (inputs: string[]) => {
        embedCalls += inputs.length;
        return inputs.map(() => [0.6, 0.8, 0.0]);
      };

      const idx = await buildIndex(vault, {
        embed: { enabled: true, model: "mock-embed-v1", embedFn: mockEmbed },
      });
      expect(idx.mode).toBe("hybrid");
      expect(idx.embedded).toBe(2);

      const r1 = await search(vault, "session tokens", {
        embed: { enabled: true, model: "mock-embed-v1", embedFn: mockEmbed },
      });
      expect(r1.mode).toBe("hybrid");
      expect(r1.results[0].rel).toBe("wiki/decisions/new-auth.md");
      expect(r1.results[1].status).toBe("superseded");

      const callsBefore = embedCalls;
      await search(vault, "session tokens", {
        embed: { enabled: true, model: "mock-embed-v1", embedFn: mockEmbed },
      });
      expect(embedCalls).toBe(callsBefore); // served from qcache
    } finally {
      fs.rmSync(vault, { recursive: true, force: true });
    }
  });

  it("auto-follows superseded_by replacement and supports includeSuperseded: false", async () => {
    const vault = makeVault();
    try {
      fs.writeFileSync(
        path.join(vault, "wiki/decisions/old-cache.md"),
        `---\ntitle: Cache Backend\nstatus: superseded\nsuperseded_by: wiki/decisions/new-cache.md\n---\n\n## Summary\nUse Memcached for legacy caching.\n`,
        "utf8",
      );
      fs.writeFileSync(
        path.join(vault, "wiki/decisions/new-cache.md"),
        `---\ntitle: Cache Backend v2\nstatus: active\n---\n\n## Summary\nSwitched to Valkey with persistence.\n`,
        "utf8",
      );

      await buildIndex(vault);

      // Query only matches the old note ("Memcached"), yet auto-follow surfaces the active replacement first.
      const rDefault = await search(vault, "Memcached");
      expect(rDefault.results[0].rel).toBe("wiki/decisions/new-cache.md");
      expect(rDefault.results[0].followedFrom).toBe("wiki/decisions/old-cache.md");
      expect(rDefault.results[1].rel).toBe("wiki/decisions/old-cache.md");
      expect(rDefault.results[1].status).toBe("superseded");

      // With includeSuperseded: false, stale note is omitted while its active replacement is still returned.
      const rFiltered = await search(vault, "Memcached", { includeSuperseded: false });
      expect(rFiltered.results).toHaveLength(1);
      expect(rFiltered.results[0].rel).toBe("wiki/decisions/new-cache.md");
      expect(rFiltered.results[0].followedFrom).toBe("wiki/decisions/old-cache.md");
    } finally {
      fs.rmSync(vault, { recursive: true, force: true });
    }
  });

  it("auto-follows superseded_by with wikilink alias", async () => {
    const vault = makeVault();
    try {
      fs.writeFileSync(
        path.join(vault, "wiki/decisions/old-policy.md"),
        `---\ntitle: Old Policy\nstatus: superseded\nsuperseded_by: "[[new-policy|New Active Policy]]"\n---\n\n## Summary\nLegacy wikilink token: WIKILINK_ALIAS_LEGACY.\n`,
        "utf8",
      );
      fs.writeFileSync(
        path.join(vault, "wiki/decisions/new-policy.md"),
        `---\ntitle: New Policy\nstatus: active\n---\n\n## Summary\nThe current active policy.\n`,
        "utf8",
      );

      await buildIndex(vault);

      // Query only matches the stale page; wikilink target should auto-follow to active replacement
      const rDefault = await search(vault, "WIKILINK_ALIAS_LEGACY");
      expect(rDefault.results[0].rel).toBe("wiki/decisions/new-policy.md");
      expect(rDefault.results[0].followedFrom).toBe("wiki/decisions/old-policy.md");
      expect(rDefault.results[1].rel).toBe("wiki/decisions/old-policy.md");

      // With includeSuperseded: false, stale note is omitted while its active replacement is still returned
      const rFiltered = await search(vault, "WIKILINK_ALIAS_LEGACY", { includeSuperseded: false });
      expect(rFiltered.results).toHaveLength(1);
      expect(rFiltered.results[0].rel).toBe("wiki/decisions/new-policy.md");
      expect(rFiltered.results[0].followedFrom).toBe("wiki/decisions/old-policy.md");
    } finally {
      fs.rmSync(vault, { recursive: true, force: true });
    }
  });

  it("auto-follows superseded_by with wikilink heading anchor and alias", async () => {
    const vault = makeVault();
    try {
      fs.writeFileSync(
        path.join(vault, "wiki/decisions/old-decision.md"),
        `---\ntitle: Old Decision\nstatus: superseded\nsuperseded_by: "[[wiki/decisions/new-decision#summary|Alias]]"\n---\n\n## Summary\nLegacy anchor token: WIKILINK_ANCHOR_LEGACY.\n`,
        "utf8",
      );
      fs.writeFileSync(
        path.join(vault, "wiki/decisions/new-decision.md"),
        `---\ntitle: New Decision\nstatus: active\n---\n\n## Summary\nCurrent active decision content.\n`,
        "utf8",
      );

      await buildIndex(vault);

      const rDefault = await search(vault, "WIKILINK_ANCHOR_LEGACY");
      expect(rDefault.results[0].rel).toBe("wiki/decisions/new-decision.md");
      expect(rDefault.results[0].followedFrom).toBe("wiki/decisions/old-decision.md");

      const rFiltered = await search(vault, "WIKILINK_ANCHOR_LEGACY", { includeSuperseded: false });
      expect(rFiltered.results).toHaveLength(1);
      expect(rFiltered.results[0].rel).toBe("wiki/decisions/new-decision.md");
      expect(rFiltered.results[0].followedFrom).toBe("wiki/decisions/old-decision.md");
    } finally {
      fs.rmSync(vault, { recursive: true, force: true });
    }
  });

  it("filters by project, category, tag, since and applies soft project boost", async () => {
    const vault = makeVault();
    try {
      fs.writeFileSync(
        path.join(vault, "wiki/decisions/alpha-deploy.md"),
        `---\ntitle: Alpha Deploy\nproject: alpha-app\ntags: [deploy, "ci cd"]\nupdated: 2026-12-28\nstatus: active\n---\n\n## Guide\nShared deployment runbook token for servers.\n`,
        "utf8",
      );
      fs.writeFileSync(
        path.join(vault, "wiki/howto/beta-deploy.md"),
        `---\ntitle: Beta Deploy\ntags: [beta-app, deploy]\nupdated: 2026-12-10\nstatus: active\n---\n\n## Guide\nShared deployment runbook token for servers.\n`,
        "utf8",
      );
      fs.writeFileSync(
        path.join(vault, "wiki/projects/gamma-deploy-guide.md"),
        `---\ntitle: Gamma Deploy\nupdated: 2026-12-30\nstatus: active\n---\n\n## Guide\nShared deployment runbook token for servers.\n`,
        "utf8",
      );

      await buildIndex(vault);

      const byProj = await search(vault, "Shared deployment runbook", { project: "alpha-app" });
      expect(byProj.results.map((r) => r.rel)).toEqual(["wiki/decisions/alpha-deploy.md"]);
      expect(byProj.results[0].project).toBe("alpha-app");
      expect(byProj.results[0].category).toBe("decisions");
      expect(byProj.results[0].updatedAt).toBe("2026-12-28");

      const byTagProj = await search(vault, "Shared deployment runbook", { project: "beta-app" });
      expect(byTagProj.results.map((r) => r.rel)).toEqual(["wiki/howto/beta-deploy.md"]);

      const byNameProj = await search(vault, "Shared deployment runbook", { project: "gamma" });
      expect(byNameProj.results.map((r) => r.rel)).toEqual(["wiki/projects/gamma-deploy-guide.md"]);

      const bySpacedTag = await search(vault, "Shared deployment runbook", { tag: "ci cd" });
      expect(bySpacedTag.results.map((r) => r.rel)).toEqual(["wiki/decisions/alpha-deploy.md"]);

      const byCat = await search(vault, "Shared deployment runbook", { category: "howto" });
      expect(byCat.results.map((r) => r.rel)).toEqual(["wiki/howto/beta-deploy.md"]);

      const bySince = await search(vault, "Shared deployment runbook", { since: "2026-12-28" });
      expect(bySince.results.map((r) => r.rel).sort()).toEqual([
        "wiki/decisions/alpha-deploy.md",
        "wiki/projects/gamma-deploy-guide.md",
      ]);
      await expect(search(vault, "deploy", { since: "2026/12/28" })).rejects.toThrow("YYYY-MM-DD");

      const boosted = await search(vault, "Shared deployment runbook", {
        boostProject: "gamma",
        projectBoost: 1.5,
      });
      expect(boosted.boostedProject).toBe("gamma");
      expect(boosted.results.length).toBe(3);
      expect(boosted.results[0].rel).toBe("wiki/projects/gamma-deploy-guide.md");

      const hardAndBoost = await search(vault, "Shared deployment runbook", {
        project: "alpha-app",
        boostProject: "gamma",
        projectBoost: 1.5,
      });
      expect(hardAndBoost.boostedProject).toBeUndefined();
      expect(hardAndBoost.results.map((r) => r.rel)).toEqual(["wiki/decisions/alpha-deploy.md"]);
    } finally {
      fs.rmSync(vault, { recursive: true, force: true });
    }
  });

  it("backfills v1 pages metadata losslessly without clearing embeddings", async () => {
    const vault = makeVault();
    try {
      const pagePath = path.join(vault, "wiki/decisions/legacy-meta.md");
      fs.writeFileSync(
        pagePath,
        `---\ntitle: Legacy Meta\nproject: core-lib\ntags: [migration, v2]\nupdated: 2026-12-29\n---\n\n## Note\nMetadata backfill check.\n`,
        "utf8",
      );
      const mockEmbed = async (inputs: string[]) => inputs.map(() => [0.5, 0.5, 0.0]);
      const first = await buildIndex(vault, {
        embed: { enabled: true, model: "mock-v1", embedFn: mockEmbed },
      });
      expect(first.embedded).toBe(1);

      const { DatabaseSync } = await import("node:sqlite");
      const db = new DatabaseSync(path.join(vault, ".vault-mem", "search.db"));
      db.exec("DELETE FROM meta WHERE key = 'page_meta_version'");
      db.exec("UPDATE pages SET project = '', category = '', tags = '[]', updated_at = ''");
      db.close();

      let embedCalls = 0;
      const second = await buildIndex(vault, {
        embed: {
          enabled: true,
          model: "mock-v1",
          embedFn: async (inputs) => {
            embedCalls += inputs.length;
            return mockEmbed(inputs);
          },
        },
      });
      expect(second.indexed).toBe(0);
      expect(second.embedded).toBe(0);
      expect(embedCalls).toBe(0);
      expect(getDbStats(vault).embeddedChunks).toBe(1);

      const res = await search(vault, "Metadata backfill", { project: "core-lib" });
      expect(res.results.map((r) => r.rel)).toEqual(["wiki/decisions/legacy-meta.md"]);
    } finally {
      fs.rmSync(vault, { recursive: true, force: true });
    }
  });
});

describe("compact search (progressive disclosure)", () => {
  it("builds snippets with collapsed whitespace, stripped markers and Unicode-safe truncation", () => {
    expect(buildCompactSnippet("  alpha\n\n  beta\t gamma  ")).toBe("alpha beta gamma");
    expect(buildCompactSnippet("## Heading text")).toBe("Heading text");
    expect(buildCompactSnippet("- list item")).toBe("list item");
    expect(buildCompactSnippet("> quoted line")).toBe("quoted line");
    expect(buildCompactSnippet("> - ## nested")).toBe("nested");

    expect(buildCompactSnippet("가나다라마바사", 5)).toBe("가나다라…");
    expect(buildCompactSnippet("🚀🚀🚀🚀🚀🚀", 4)).toBe("🚀🚀🚀…");
    expect(buildCompactSnippet("가나다", 3)).toBe("가나다");
  });

  it("returns snippets instead of full text while preserving metadata", async () => {
    const vault = makeVault();
    try {
      fs.writeFileSync(
        path.join(vault, "wiki/decisions/old-queue.md"),
        `---\ntitle: Queue Backend\nstatus: superseded\nsuperseded_by: wiki/decisions/new-queue.md\n---\n\n## Summary\nLegacy token Zyxlegacytoken.\n`,
        "utf8",
      );
      const body = `${"Durable queue workers retry jobs with backoff. ".repeat(12)}TAIL_MARKER_QUEUE`;
      fs.writeFileSync(
        path.join(vault, "wiki/decisions/new-queue.md"),
        `---\ntitle: Queue Backend v2\nproject: alpha-app\nupdated: 2026-12-20\nvalid_until: 2026-12-25\nstatus: active\n---\n\n## Summary\n${body}\n`,
        "utf8",
      );
      await buildIndex(vault);
      fs.writeFileSync(
        path.join(vault, ".vault-mem", "pending-reviews.json"),
        JSON.stringify({
          pending: [
            {
              id: "r1",
              kind: "supersede",
              oldRel: "wiki/decisions/new-queue.md",
              newRel: "wiki/decisions/newest-queue.md",
            },
          ],
        }),
        "utf8",
      );

      const res = await search(vault, "Zyxlegacytoken", {
        compact: true,
        today: "2026-12-31",
      });
      expect(res.compact).toBe(true);
      for (const r of res.results) {
        expect(r.text).toBe("");
        expect(r.snippet).toBeTruthy();
        expect(Array.from(r.snippet ?? "").length).toBeLessThanOrEqual(100);
      }
      const top = res.results[0];
      expect(top).toMatchObject({
        rel: "wiki/decisions/new-queue.md",
        category: "decisions",
        project: "alpha-app",
        updatedAt: "2026-12-20",
        expired: true,
        followedFrom: "wiki/decisions/old-queue.md",
      });
      expect(top.pendingSupersede?.[0].newRel).toBe("wiki/decisions/newest-queue.md");
      expect(JSON.stringify(res)).not.toContain("TAIL_MARKER_QUEUE");

      const out = formatCompactSearchResults(res);
      const lines = out.split("\n");
      expect(lines[0]).toBe("(keyword search, 2 results, compact)");
      expect(lines[1]).toMatch(/^1\. wiki\/decisions\/new-queue\.md — Queue Backend v2/);
      expect(lines[1]).toContain("decisions | project:alpha-app | 2026-12-20 | score ");
      expect(lines[1]).toContain("[EXPIRED 2026-12-25]");
      expect(lines[1]).toContain("PENDING REVIEW -> wiki/decisions/newest-queue.md");
      expect(lines[1]).toContain("[REPLACES wiki/decisions/old-queue.md]");
      expect(lines[2]).toBe(`   ${top.snippet}`);
      expect(lines[3]).toMatch(/^2\. wiki\/decisions\/old-queue\.md/);
      expect(lines[3]).toContain("[SUPERSEDED -> wiki/decisions/new-queue.md]");
      expect(out).toContain("\n\nTip: use `vault-mem page <rel>`");
      expect(formatCompactSearchResults(res, { showTip: false })).not.toContain("Tip:");
    } finally {
      fs.rmSync(vault, { recursive: true, force: true });
    }
  });

  it("keeps compact output far smaller than full text and leaves non-compact search unchanged", async () => {
    const vault = makeVault();
    try {
      fs.writeFileSync(
        path.join(vault, "wiki/howto/long.md"),
        `---\ntitle: Long\n---\n\n## Notes\n${"Verbose rollout detail for operators. ".repeat(30)}\n`,
        "utf8",
      );
      await buildIndex(vault);

      const full = await search(vault, "rollout detail");
      expect(full.compact).toBeUndefined();
      expect(full.results[0].snippet).toBeUndefined();
      expect(full.results[0].text.length).toBeGreaterThan(800);

      const compact = await search(vault, "rollout detail", { compact: true });
      const out = formatCompactSearchResults(compact, { showTip: false });
      // header + one result: roughly 50 tokens (~4 chars each) per result
      expect(out.length).toBeLessThan(300);
      expect(out.length).toBeLessThan(full.results[0].text.length / 3);
    } finally {
      fs.rmSync(vault, { recursive: true, force: true });
    }
  });

  it("returns only the header when there are no results", () => {
    const out = formatCompactSearchResults({
      mode: "keyword",
      keywordHits: 0,
      bestSimilarity: 0,
      weak: true,
      results: [],
      compact: true,
    });
    expect(out).toBe("(keyword search, 0 results, compact)");
  });
});
