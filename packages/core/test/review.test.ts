import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  approveReview,
  buildIndex,
  buildSupersededContent,
  buildUnifiedDiff,
  compile,
  dismissReview,
  enqueueSupersedeReviews,
  findSupersedeCandidates,
  initVault,
  listPendingReviews,
  listVaultPages,
  readReviewQueue,
  readVaultPage,
  restorePage,
  search,
  VaultMemConfigSchema,
  type LlmProvider,
  type VaultMemConfig,
} from "../src/index.js";

const vaults: string[] = [];

afterEach(() => {
  for (const vault of vaults.splice(0)) fs.rmSync(vault, { recursive: true, force: true });
});

function setup() {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), "vm-review-"));
  vaults.push(vault);
  initVault(vault);
  return VaultMemConfigSchema.parse({ vault });
}

function write(cfg: VaultMemConfig, rel: string, content: string): void {
  fs.writeFileSync(path.join(cfg.vault, rel), content);
}

const oldRel = "wiki/decisions/legacy.md";
const newRel = "wiki/decisions/current-cache-routing.md";
const oldRaw = [
  "---", "title: Legacy policy", "summary: Prior routing", 'tags: [cache, "traffic routing"]',
  "# Retain this comment", "custom: true", "status: active", "updated: 2025-01-01",
  "---", "", "Search for oldneedle.", "", "",
].join("\n");

async function compileReplacement(cfg: VaultMemConfig, supersedes?: string[]) {
  write(cfg, "raw/articles/update.md", "Switch to the current configuration.\n");
  const llm = {
    async chatJson<T>(): Promise<T> {
      return { pages: [{
        category: "decisions",
        title: "Current Cache Routing",
        markdown: "The replacement has a newneedle.",
        tags: ["cache", "traffic routing", "proxy"],
        supersedes,
      }] } as T;
    },
  } as LlmProvider;
  return compile(cfg, { llm });
}

describe("unified diff", () => {
  it("uses git-style ranges and includes two context lines per hunk", () => {
    const oldText = "0\n1\n2\nold\n4\n5\n6\n7\n8\n9\n10\nold again\n";
    const newText = oldText.replace("old\n", "new\nextra\n").replace("old again\n", "");
    expect(buildUnifiedDiff(oldText, newText, "wiki/page.md")).toBe([
      "--- a/wiki/page.md",
      "+++ b/wiki/page.md",
      "@@ -2,5 +2,6 @@",
      " 1", " 2", "-old", "+new", "+extra", " 4", " 5",
      "@@ -10,3 +11,2 @@",
      " 9", " 10", "-old again",
      "",
    ].join("\n"));
  });

  it("handles empty input, unchanged text, and a missing final newline", () => {
    expect(buildUnifiedDiff("", "", "page.md")).toBe("");
    expect(buildUnifiedDiff("", "new", "page.md")).toContain("@@ -0,0 +1 @@\n+new\n\\ No newline at end of file\n");
    expect(buildUnifiedDiff("old\n", "", "page.md")).toContain("@@ -1 +0,0 @@\n-old\n");
    expect(buildUnifiedDiff("same", "same\n", "page.md")).toContain("-same\n\\ No newline at end of file\n+same\n");
  });
});

describe("supersede reviews", () => {
  it("queues an LLM suggestion by default without modifying the old page", async () => {
    const cfg = setup();
    write(cfg, oldRel, oldRaw);
    expect(cfg.pipeline.supersedeMode).toBe("review");
    expect(await compileReplacement(cfg, [oldRel])).toMatchObject({
      pagesWritten: [newRel], superseded: [], reviewsQueued: 1,
    });
    expect(fs.readFileSync(path.join(cfg.vault, oldRel), "utf8")).toBe(oldRaw);
    const [pending] = listPendingReviews(cfg);
    expect(pending).toMatchObject({
      id: expect.stringMatching(/^rev_[a-f0-9]{10}$/),
      oldRel,
      newRel,
      oldTags: ["cache", "traffic routing"],
      reasons: expect.arrayContaining([expect.objectContaining({ kind: "llm", score: 0.65 })]),
    });
    expect(pending.diff).toContain("-status: active\n");
    expect(pending.diff).toContain("+status: superseded\n");
    expect(pending.diff).toContain('+superseded_by: "[[current-cache-routing|Current Cache Routing]]"\n');
    expect(enqueueSupersedeReviews(cfg, newRel, [oldRel])).toHaveLength(0);
  });

  it("attaches the old/new comparison and body diff on read without persisting them", async () => {
    const cfg = setup();
    write(cfg, oldRel, `${oldRaw.replace('"traffic routing"]', '"traffic routing", legacy]')}## Kept\n## Dropped\n`);
    await compileReplacement(cfg, [oldRel]);
    const nextRaw = fs.readFileSync(path.join(cfg.vault, newRel), "utf8");
    write(cfg, newRel, `${nextRaw}\n## kept\n## Added\n\n\`\`\`sh\n# not a heading\n\`\`\`\n`);

    const [pending] = listPendingReviews(cfg);
    const oldPage = readVaultPage(cfg, oldRel)!;
    const newPage = readVaultPage(cfg, newRel)!;
    expect(pending.comparison).toMatchObject({
      addedTags: ["proxy"],
      removedTags: ["legacy"],
      sharedTags: ["cache", "traffic routing"],
      removedHeadings: ["Dropped"],
      oldChars: oldPage.body.trim().length,
      newChars: newPage.body.trim().length,
      oldUpdated: "2025-01-01",
      oldCategory: "decisions",
      newCategory: "decisions",
    });
    expect(pending.comparison!.addedHeadings).toContain("Added");
    expect(pending.comparison!.addedHeadings).not.toContain("kept");
    expect(pending.comparison!.addedHeadings).not.toContain("not a heading");
    expect(pending.contentDiff).toContain(`--- a/${oldRel}\n+++ b/${newRel}\n`);
    expect(pending.contentDiff).toContain("-Search for oldneedle.\n");
    const [persisted] = readReviewQueue(cfg.vault).pending;
    expect(persisted).not.toHaveProperty("comparison");
    expect(persisted).not.toHaveProperty("contentDiff");
  });

  it("queues tag and title matches without an LLM suggestion and excludes stale pages", async () => {
    const cfg = setup();
    const similar = oldRaw.replace("Legacy policy", "Legacy Cache Routing");
    write(cfg, oldRel, similar);
    write(cfg, "wiki/decisions/stale.md", similar.replace("status: active", "status: deprecated"));
    expect((await compileReplacement(cfg)).reviewsQueued).toBe(1);
    const pending = listPendingReviews(cfg);
    expect(pending).toHaveLength(1);
    expect(pending[0].oldRel).toBe(oldRel);
    expect(pending[0].reasons.map(({ kind }) => kind)).toEqual(["tags", "title"]);
    expect(fs.readFileSync(path.join(cfg.vault, oldRel), "utf8")).toBe(similar);
  });

  it("uses compatible stored chunk vectors when the search index is available", async () => {
    const cfg = setup();
    write(cfg, oldRel, oldRaw.replace(/^tags: .*\n/m, ""));
    write(cfg, newRel, "---\ntitle: Unrelated heading\n---\nReplacement text.\n");
    await buildIndex(cfg.vault, {
      embed: { enabled: true, model: "test", embedFn: async (inputs) => inputs.map(() => [1, 0]) },
    });
    const [candidate] = findSupersedeCandidates(cfg, newRel);
    expect(candidate.oldRel).toBe(oldRel);
    expect(candidate.reasons).toEqual([expect.objectContaining({ kind: "vector", score: expect.any(Number) })]);
  });

  it("approves the review, preserves page content, and rebuilds search and lineage", async () => {
    const cfg = setup();
    write(cfg, oldRel, oldRaw);
    await compileReplacement(cfg, [oldRel]);
    const [pending] = listPendingReviews(cfg);
    await approveReview(cfg, pending.id);

    const page = readVaultPage(cfg, oldRel);
    expect(page).toMatchObject({
      status: "superseded", supersededBy: "[[current-cache-routing|Current Cache Routing]]",
      tags: ["cache", "traffic routing"], body: "\nSearch for oldneedle.\n\n",
    });
    expect(page.raw).toContain('tags: [cache, "traffic routing"]\n# Retain this comment\ncustom: true\n');
    expect(listPendingReviews(cfg)).toEqual([]);
    expect(listVaultPages(cfg).find(({ rel }) => rel === newRel)?.replaces).toEqual([oldRel]);
    expect(readVaultPage(cfg, newRel).replaces).toEqual([oldRel]);
    expect(fs.readFileSync(path.join(cfg.vault, "index.md"), "utf8")).toContain("[superseded ->");
    expect((await search(cfg.vault, "oldneedle")).results[0]).toMatchObject({
      rel: newRel, status: "active", followedFrom: oldRel,
    });

    expect(await restorePage(cfg, oldRel)).toMatchObject({ ok: true, rel: oldRel });
    expect(readVaultPage(cfg, oldRel)).toMatchObject({ status: "active", supersededBy: "", body: page.body });
    expect(readVaultPage(cfg, newRel).replaces).toEqual([]);
    expect(fs.readFileSync(path.join(cfg.vault, "index.md"), "utf8")).not.toContain("[superseded ->");
    expect((await search(cfg.vault, "oldneedle")).results[0]).toMatchObject({ rel: oldRel, status: "active" });
  });

  it("dismisses a pair and prevents re-enqueueing it", async () => {
    const cfg = setup();
    write(cfg, oldRel, oldRaw);
    await compileReplacement(cfg, [oldRel]);
    const [pending] = listPendingReviews(cfg);
    dismissReview(cfg, pending.id);
    expect(enqueueSupersedeReviews(cfg, newRel, [oldRel])).toHaveLength(0);
    expect(readReviewQueue(cfg.vault)).toEqual({
      pending: [],
      dismissed: [{ oldRel, newRel, dismissedAt: expect.any(String) }],
    });
    expect(readVaultPage(cfg, oldRel).raw).toBe(oldRaw);
  });

  it("preserves CRLF, block tags, and the body when editing frontmatter", () => {
    const raw = "---\r\ntags:\r\n  - one\r\n  - two\r\n---\r\n\r\nBody";
    expect(buildSupersededContent(raw, newRel, "Current Cache Routing", "2025-02-01")).toBe(
      '---\r\ntags:\r\n  - one\r\n  - two\r\nstatus: superseded\r\nsuperseded_by: "[[current-cache-routing|Current Cache Routing]]"\r\nupdated: 2025-02-01\r\n---\r\n\r\nBody',
    );
  });

  it("annotates active search results with pendingSupersede without penalizing score", async () => {
    const cfg = setup();
    write(cfg, oldRel, oldRaw);
    await compileReplacement(cfg, [oldRel]);
    await buildIndex(cfg.vault);

    const before = await search(cfg.vault, "oldneedle");
    expect(before.results[0]).toMatchObject({
      rel: oldRel,
      status: "active",
      pendingSupersede: [expect.objectContaining({ newRel, newTitle: "Current Cache Routing" })],
    });
    const pendingScore = before.results[0].score;

    const [pending] = listPendingReviews(cfg);
    dismissReview(cfg, pending.id);
    const afterDismiss = await search(cfg.vault, "oldneedle");
    expect(afterDismiss.results[0]).toMatchObject({ rel: oldRel, status: "active" });
    expect(afterDismiss.results[0].pendingSupersede).toBeUndefined();
    expect(afterDismiss.results[0].score).toBe(pendingScore);

    // Malformed queue file must not break search.
    fs.writeFileSync(path.join(cfg.vault, ".vault-mem", "pending-reviews.json"), "{broken");
    const afterCorrupt = await search(cfg.vault, "oldneedle");
    expect(afterCorrupt.results[0]).toMatchObject({ rel: oldRel, status: "active" });
    expect(afterCorrupt.results[0].pendingSupersede).toBeUndefined();
  });

  it("drops pendingSupersede once a review is approved and superseded", async () => {
    const cfg = setup();
    write(cfg, oldRel, oldRaw);
    await compileReplacement(cfg, [oldRel]);
    const [pending] = listPendingReviews(cfg);
    await approveReview(cfg, pending.id);
    const res = await search(cfg.vault, "oldneedle");
    const oldHit = res.results.find((r) => r.rel === oldRel);
    expect(oldHit?.status).toBe("superseded");
    expect(oldHit?.pendingSupersede).toBeUndefined();
  });
});
