import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getDbStats } from "../src/db.js";
import { buildIndex, search } from "../src/search.js";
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
      expect(stats.schemaVersion).toBe(1);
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
});
