import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { getDbStats } from "../src/db.js";
import {
  createLinkResolver,
  extractPageLinks,
  extractWikilinks,
  getBacklinks,
  getOutgoingLinks,
  getPageLinks,
} from "../src/links.js";
import { buildIndex } from "../src/search.js";
import { initVault } from "../src/vault.js";

function makeVault(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vm-links-"));
  initVault(dir, { locale: "en", initGit: false });
  return dir;
}

describe("links & wikilinks extraction & resolution", () => {
  it("extractWikilinks handles plain, alias, anchor, deduplication, and code blocks/spans", () => {
    const body = `
[[alpha]]
[[beta|Beta Alias]]
[[gamma#section]]
[[delta#section|Delta Alias]]
[[alpha]]
\`[[not-a-link]]\`

\`\`\`markdown
[[fenced-block]]
\`\`\`

~~~
[[tilde-fenced]]
~~~

Unclosed fence:
\`\`\`
[[unclosed-fenced]]
`;
    const links = extractWikilinks(body);
    expect(links).toEqual([
      "alpha",
      "beta",
      "gamma",
      "delta",
    ]);
  });

  it("createLinkResolver & extractPageLinks handles resolution priority, inline/block aliases, and unicode NFC/NFD", () => {
    const p1 = "wiki/concepts/exact.md";
    const p2 = "wiki/concepts/stem.md";
    const p3 = "wiki/concepts/title.md";
    const p4 = "wiki/concepts/alias-inline.md";
    const p5 = "wiki/concepts/alias-block.md";
    const p6 = "wiki/concepts/korean-\u1100\u1161.md"; // NFD format

    const pages = [
      { rel: p1, content: "---\ntitle: Exact Title\n---\n# Exact" },
      { rel: p2, content: "---\ntitle: Stem Title\n---\n# Stem" },
      { rel: p3, content: "---\ntitle: Unique Title\n---\n# Title Content" },
      { rel: p4, content: "---\naliases: [\"Custom Alias\"]\n---\n# Alias Inline" },
      { rel: p5, content: "---\naliases:\n  - \"Block Alias\"\n---\n# Alias Block" },
      { rel: p6, content: "---\ntitle: \uD55C\uAE00\n---\n# Korean NFD" },
    ];

    const resolver = createLinkResolver(pages);

    // Resolution priority and matching tests
    expect(resolver.resolve("wiki/concepts/exact.md")).toBe(p1);
    expect(resolver.resolve("concepts/stem")).toBe(p2);
    expect(resolver.resolve("stem")).toBe(p2);
    expect(resolver.resolve("Unique Title")).toBe(p3);
    expect(resolver.resolve("Custom Alias")).toBe(p4);
    expect(resolver.resolve("Block Alias")).toBe(p5);

    // Unicode NFC vs NFD normalization test (querying with NFC for NFD file)
    expect(resolver.resolve("korean-\uAC00")).toBe(p6);
    expect(resolver.resolve("\uD55C\uAE00")).toBe(p6);
    expect(resolver.resolve("nonexistent")).toBeUndefined();

    // extractPageLinks with self-links, unresolved targets, and superseded_by
    const sourceContent = `---\nsuperseded_by: "[[wiki/concepts/exact.md|Exact Note]]"\n---\n
[[wiki/concepts/exact.md]]
[[wiki/concepts/alias-inline|Alias]]
[[non-existent]]
[[wiki/concepts/stem.md#anchor|Anchor]]
[[wiki/concepts/self-link.md]]
`;
    // Add self-link page
    const allPages = [...pages, { rel: "wiki/concepts/self-link.md", content: "# Self" }];
    const selfResolver = createLinkResolver(allPages);
    const edges = extractPageLinks("wiki/concepts/self-link.md", sourceContent, selfResolver);

    expect(edges).toEqual([
      { fromRel: "wiki/concepts/self-link.md", toRel: p1, kind: "wikilink" },
      { fromRel: "wiki/concepts/self-link.md", toRel: p4, kind: "wikilink" },
      { fromRel: "wiki/concepts/self-link.md", toRel: p2, kind: "wikilink" },
      { fromRel: "wiki/concepts/self-link.md", toRel: p1, kind: "superseded_by" },
    ]);
  });

  it("buildIndex supports SQLite v3 & lossless v2->v3 migration and incremental consistency", async () => {
    const vault = makeVault();
    try {
      fs.writeFileSync(
        path.join(vault, "wiki/concepts/a.md"),
        `---\ntitle: Note A\n---\n\n## Content\nCheck [[wiki/concepts/b.md]] and [[c]].\n`,
        "utf8",
      );
      fs.writeFileSync(
        path.join(vault, "wiki/concepts/b.md"),
        `---\ntitle: Note B\n---\n\n## Content\nTarget page B.\n`,
        "utf8",
      );

      const mockEmbed = async (inputs: string[]) => inputs.map(() => [0.1, 0.2, 0.3]);
      const idx1 = await buildIndex(vault, {
        embed: { enabled: true, model: "mock-v1", embedFn: mockEmbed },
      });
      expect(idx1.embedded).toBe(2);

      const dbPath = path.join(vault, ".vault-mem", "search.db");
      const dbBefore = new DatabaseSync(dbPath);
      const chunkCountBefore = dbBefore.prepare("SELECT count(*) as c FROM chunks").get() as { c: number };
      // Vectors live in chunks.vec column, not a separate vec table
      const vecSnapshotBefore = dbBefore.prepare("SELECT id, hex(vec) AS vec FROM chunks ORDER BY id").all();
      dbBefore.close();

      // Downgrade DB to simulate v2 database without links table
      const dbDowngrade = new DatabaseSync(dbPath);
      dbDowngrade.exec("DROP TABLE links; DELETE FROM meta WHERE key = 'links_version'; PRAGMA user_version = 2;");
      dbDowngrade.close();

      // Re-run buildIndex -> should upgrade to v3 losslessly, retaining chunks, vec, fts, and populating links
      const idx2 = await buildIndex(vault, {
        embed: { enabled: true, model: "mock-v1", embedFn: mockEmbed },
      });
      expect(idx2.indexed).toBe(0); // no change in files, zero re-indexed
      expect(idx2.embedded).toBe(0);

      const dbAfter = new DatabaseSync(dbPath);
      const stats = getDbStats(vault);
      expect(stats.schemaVersion).toBe(5);
      expect(stats.links).toBeGreaterThan(0);

      // Verify vectors via chunks.vec and FTS via chunks.terms
      const vecSnapshotAfter = dbAfter.prepare("SELECT id, hex(vec) AS vec FROM chunks ORDER BY id").all();
      const ftsSnapshot = dbAfter.prepare("SELECT rowid, terms FROM fts ORDER BY rowid").all();
      dbAfter.close();

      // Chunk/vec counts and values must be preserved (lossless migration)
      expect(vecSnapshotAfter).toEqual(vecSnapshotBefore);
      expect(vecSnapshotAfter.length).toBe(chunkCountBefore.c);
      // FTS entries must be preserved
      expect(ftsSnapshot.length).toBeGreaterThan(0);

      const backlinks = getBacklinks(vault, "wiki/concepts/b.md");
      expect(backlinks).toHaveLength(1);
      expect(backlinks[0].rel).toBe("wiki/concepts/a.md");

      // Incremental consistency: add a NEW target page wiki/concepts/c.md that an UNCHANGED page wiki/concepts/a.md
      // links to via [[c]]. Before creating c.md, only b.md should resolve; after creating c.md (without modifying a.md),
      // both b.md and c.md should resolve.
      await buildIndex(vault);

      const outgoing = getOutgoingLinks(vault, "wiki/concepts/a.md");
      expect(outgoing.map((l) => l.rel).sort()).toEqual(["wiki/concepts/b.md"]);

      // Create c.md WITHOUT modifying a.md
      fs.writeFileSync(
        path.join(vault, "wiki/concepts/c.md"),
        `---\ntitle: Note C\n---\n\nTarget C.\n`,
        "utf8",
      );
      await buildIndex(vault);

      const outgoingAfter = getOutgoingLinks(vault, "wiki/concepts/a.md");
      expect(outgoingAfter.map((l) => l.rel).sort()).toEqual(["wiki/concepts/b.md", "wiki/concepts/c.md"]);

      // Deleting a target page removes incoming edges cleanly
      fs.rmSync(path.join(vault, "wiki/concepts/c.md"));
      await buildIndex(vault);
      const outgoingAfterDelete = getOutgoingLinks(vault, "wiki/concepts/a.md");
      expect(outgoingAfterDelete.map((l) => l.rel)).toEqual(["wiki/concepts/b.md"]);
    } finally {
      fs.rmSync(vault, { recursive: true, force: true });
    }
  });

  it("getPageLinks / getBacklinks / getOutgoingLinks handles fallback parity, limit, .vaultmemignore, and symlink security", async () => {
    const vault = makeVault();
    try {
      fs.writeFileSync(
        path.join(vault, "wiki/concepts/page1.md"),
        `---\ntitle: Page 1\n---\nLinks to [[wiki/concepts/page2.md]], [[wiki/concepts/page3.md]], and [[wiki/concepts/ignored-page.md]].`,
        "utf8",
      );
      fs.writeFileSync(
        path.join(vault, "wiki/concepts/page2.md"),
        `---\ntitle: Page 2\n---\nPage 2 content.`,
        "utf8",
      );
      fs.writeFileSync(
        path.join(vault, "wiki/concepts/page3.md"),
        `---\ntitle: Page 3\n---\nPage 3 content.`,
        "utf8",
      );
      fs.writeFileSync(
        path.join(vault, "wiki/concepts/ignored-page.md"),
        `---\ntitle: Ignored\n---\nIgnored target.`,
        "utf8",
      );
      fs.writeFileSync(
        path.join(vault, ".vaultmemignore"),
        `ignored-page.md\n`,
        "utf8",
      );

      // 1. Unindexed Markdown fallback parity (before buildIndex)
      const linksFallback = getPageLinks(vault, "wiki/concepts/page2.md");
      expect(linksFallback.backlinks).toHaveLength(1);
      expect(linksFallback.backlinks[0].rel).toBe("wiki/concepts/page1.md");
      const outgoingFallback = getOutgoingLinks(vault, "wiki/concepts/page1.md");
      expect(outgoingFallback.map((l) => l.rel)).toEqual(["wiki/concepts/page2.md", "wiki/concepts/page3.md"]);
      expect(outgoingFallback.some((l) => l.rel.includes("ignored"))).toBe(false);

      // 2. Limit option bounds returned arrays (2 -> 1)
      const limitedOne = getOutgoingLinks(vault, "wiki/concepts/page1.md", { limit: 1 });
      expect(limitedOne).toHaveLength(1);

      // 3. Indexed SQLite path parity & .vaultmemignore test
      await buildIndex(vault);
      const linksSqlite = getPageLinks(vault, "wiki/concepts/page2.md");
      expect(linksSqlite).toEqual(linksFallback);
      const outgoingSqlite = getOutgoingLinks(vault, "wiki/concepts/page1.md");
      expect(outgoingSqlite).toEqual(outgoingFallback);
      expect(getOutgoingLinks(vault, "wiki/concepts/page1.md", { limit: 1 })).toHaveLength(1);

      // Direct query on ignored page returns empty
      expect(getPageLinks(vault, "wiki/concepts/ignored-page.md").backlinks).toHaveLength(0);

      // 4. Symlinked search.db and sidecars (-wal, -shm) throw symlink security errors
      const dbPath = path.join(vault, ".vault-mem", "search.db");
      const fakeTarget = path.join(vault, "wiki/concepts/page1.md");
      for (const suffix of ["-wal", "-shm"]) {
        const sidecar = dbPath + suffix;
        fs.rmSync(sidecar, { force: true });
        fs.symlinkSync(fakeTarget, sidecar);
        expect(() => getPageLinks(vault, "wiki/concepts/page2.md")).toThrow(/symbolic link/);
        fs.unlinkSync(sidecar);
      }
      fs.rmSync(dbPath, { force: true });
      fs.symlinkSync(fakeTarget, dbPath);
      expect(() => getPageLinks(vault, "wiki/concepts/page2.md")).toThrow(/symbolic link/);
      fs.unlinkSync(dbPath);
    } finally {
      fs.rmSync(vault, { recursive: true, force: true });
    }
  });
});
