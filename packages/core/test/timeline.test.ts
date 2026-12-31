import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formatPageTimeline, getPageTimeline } from "../src/timeline.js";

describe("page timeline", () => {
  const v1 = "wiki/decisions/v1.md";
  const v2 = "wiki/decisions/v2.md";
  const v3 = "wiki/decisions/v3.md";
  const queueRel = ".vault-mem/pending-reviews.json";
  let vault: string;

  beforeEach(() => {
    vault = fs.mkdtempSync(path.join(os.tmpdir(), "vm-timeline-"));
  });

  afterEach(() => {
    fs.rmSync(vault, { recursive: true, force: true });
  });

  function write(rel: string, content: string): void {
    const file = path.join(vault, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }

  function git(args: string[], date?: string): string {
    return execFileSync("git", ["-C", vault, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: date ? { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : process.env,
    }).trim();
  }

  it.each(["", "README.md", "wiki/../page.md", "/wiki/page.md", "wiki/page.txt", "wiki/\0page.md"])(
    "rejects invalid path %j",
    (rel) => expect(() => getPageTimeline(vault, rel)).toThrow(`Invalid wiki path: ${rel}`),
  );

  it("returns null for a missing page, directory, or missing vault", () => {
    expect(getPageTimeline(vault, v1)).toBeNull();
    fs.mkdirSync(path.join(vault, v1), { recursive: true });
    expect(getPageTimeline(vault, v1)).toBeNull();
    expect(getPageTimeline(path.join(vault, "missing"), v1)).toBeNull();
  });

  it("accepts whitespace, backslashes, and a mixed-case Markdown extension", () => {
    write("wiki/Upper.Md", "# Upper\n[[v1]]");
    write(v1, "# First\n[[Upper]]");
    expect(getPageTimeline(vault, "  wiki\\Upper.Md  ")).toMatchObject({
      rel: "wiki/Upper.Md", title: "Upper",
      links: { backlinks: [{ rel: v1 }], outgoingLinks: [{ rel: v1 }] },
    });
    expect(getPageTimeline(vault, v1)?.links).toMatchObject({
      backlinks: [{ rel: "wiki/Upper.Md" }], outgoingLinks: [{ rel: "wiki/Upper.Md" }],
    });
  });

  it("rejects symbolic links to pages and directories", () => {
    write(v1, "# Actual page");
    fs.symlinkSync(path.join(vault, v1), path.join(vault, v2));
    fs.symlinkSync(path.join(vault, "wiki/decisions"), path.join(vault, "wiki/alias"));
    expect(() => getPageTimeline(vault, v2)).toThrow(/symbolic link/i);
    expect(() => getPageTimeline(vault, "wiki/alias/v1.md")).toThrow(/symbolic link/i);
    expect(getPageTimeline(vault, v1)?.rel).toBe(v1);
  });

  it("honors .vaultmemignore for the page, links, and lineage", () => {
    write(".vaultmemignore", `${v1}\n`);
    write(v1, "---\nsuperseded_by: '[[v2]]'\n---\n[[v2]]");
    write(v2, "---\nreplaces: [v1]\n---\n[[v1]]");
    expect(getPageTimeline(vault, v1)).toBeNull();
    const timeline = getPageTimeline(vault, v2)!;
    expect(timeline.lineage.ancestors).toEqual([]);
    expect(timeline.links).toEqual({ backlinks: [], outgoingLinks: [] });
  });

  it("traverses multiple hops and merges explicit replaces with superseded_by", () => {
    const alternate = "wiki/decisions/alternate.md";
    write(v1, "---\nstatus: superseded\nsuperseded_by: '[[Second edition|v2]]'\ncreated: 2026-01-01\n---\n# First");
    write(v2, "---\naliases: [Second edition]\nsupersededBy: '[[v3]]'\nupdated: 2026-02-02\n---\n# Second");
    write(v3, "---\nreplaces:\n  - v2\n  - alternate\ncreated: 2026-03-03\n---\n# Third");
    write(alternate, "---\nreplaces: [v1]\nupdated: 2026-01-15\n---\n# Alternate");

    const newest = getPageTimeline(vault, v3)!;
    expect(newest.lineage.ancestors.map(({ rel, depth }) => [rel, depth])).toEqual([
      [v1, -2], [alternate, -1], [v2, -1],
    ]);
    expect(newest.lineage.current).toMatchObject({ rel: v3, isCurrent: true, relation: "current", depth: 0 });
    expect(newest.lineage.hasCycle).toBeUndefined();
    expect(newest.events.filter(({ kind }) => kind === "replaces").map(({ rel }) => rel)).toEqual([v1, alternate, v2]);

    const oldest = getPageTimeline(vault, v1)!;
    expect(oldest.supersededBy).toBe("[[Second edition|v2]]");
    expect(oldest.lineage.descendants.map(({ rel, depth, exists }) => [rel, depth, exists])).toEqual([
      [v2, 1, true], [v3, 2, true],
    ]);
    expect(oldest.events.filter(({ kind }) => kind === "superseded_by").map(({ rel }) => rel)).toEqual([v2, v3]);
  });

  it("includes a missing terminal supersession target and places its event after dated events", () => {
    write(v1, "---\ncreated: 2026-01-01\nsuperseded_by: '[[wiki/decisions/gone.md|Gone]]'\n---\n# First");
    const timeline = getPageTimeline(vault, v1)!;
    expect(timeline.lineage.descendants).toEqual([expect.objectContaining({
      rel: "wiki/decisions/gone.md", exists: false, status: "missing", category: "other", depth: 1,
    })]);
    expect(timeline.events.at(-1)).toMatchObject({ date: "", kind: "superseded_by", summary: expect.stringMatching(/missing/) });
  });

  it("detects forward and explicit-replaces cycles without duplicating nodes", () => {
    write(v1, "---\nsuperseded_by: '[[v2]]'\n---\n# First");
    write(v2, "---\nsuperseded_by: '[[v1]]'\n---\n# Second");
    expect(getPageTimeline(vault, v1)?.lineage).toMatchObject({
      hasCycle: true, ancestors: [{ rel: v2, depth: -1 }], descendants: [{ rel: v2, depth: 1 }],
    });

    write(v1, "---\nreplaces: [v2]\n---\n# First");
    write(v2, "---\nreplaces: [v1]\n---\n# Second");
    expect(getPageTimeline(vault, v1)?.lineage).toMatchObject({
      hasCycle: true, ancestors: [{ rel: v2, depth: -1 }], descendants: [],
    });
  });

  it("limits both lineage traversals to 20 hops", () => {
    const rel = (n: number) => `wiki/pages/p${n}.md`;
    for (let n = 0; n <= 42; n++) {
      write(rel(n), n === 42 ? "# Last" : `---\nsuperseded_by: '[[p${n + 1}]]'\n---\n# Page ${n}`);
    }
    const { ancestors, descendants, hasCycle } = getPageTimeline(vault, rel(21))!.lineage;
    expect(ancestors).toHaveLength(20);
    expect(ancestors[0]).toMatchObject({ rel: rel(1), depth: -20 });
    expect(descendants).toHaveLength(20);
    expect(descendants.at(-1)).toMatchObject({ rel: rel(41), depth: 20 });
    expect(hasCycle).toBeUndefined();
  });

  it("parses temporal metadata and emits chronological events with due and expired labels", () => {
    write(v1, [
      "---", "title: A decision", "category: Decisions", "project: atlas", "tags:", "  - alpha", "  - beta gamma",
      "created: 2026-01-01T15:00:00Z", "date: 2025-02-30", "updated: 2026-01-02",
      "verifiedAt: 2026-01-02", "review_after: 2026-01-04", "validUntil: 2026-01-05", "---", "# Body",
    ].join("\n"));
    const mtime = new Date("2026-01-07T01:00:00Z");
    fs.utimesSync(path.join(vault, v1), mtime, mtime);
    const timeline = getPageTimeline(vault, v1, { today: "2026-01-10" })!;
    expect(timeline).toMatchObject({ title: "A decision", category: "decisions", project: "atlas", tags: ["alpha", "beta gamma"] });
    expect(timeline.dates).toEqual({
      created: "2026-01-01", date: undefined, updated: "2026-01-02",
      validUntil: "2026-01-05", reviewAfter: "2026-01-04", verifiedAt: "2026-01-02",
      stale: true, staleReason: "expired", overdueDays: 5, mtime: mtime.toISOString(),
    });
    expect(timeline.lineage.current.expired).toBe(true);
    expect(timeline.events.map(({ kind }) => kind)).toEqual(["created", "updated", "verified", "review_after", "valid_until"]);
    expect(timeline.events[3].summary).toMatch(/6 days overdue/);
    expect(timeline.events[4].summary).toMatch(/expired/);
    expect(getPageTimeline(vault, v1, { today: "2026-01-04" })?.dates).toMatchObject({
      stale: true, staleReason: "review_due", overdueDays: 0,
    });
  });

  it("uses date as the creation fallback and honors verification after expiry", () => {
    write(v1, "---\ndate: 2026-01-01\nvalid_until: 2026-01-02\nverified_at: 2026-01-03\n---\n# First");
    const timeline = getPageTimeline(vault, v1, { today: "2026-01-10" })!;
    expect(timeline.dates).toMatchObject({ stale: false, overdueDays: 0 });
    expect(timeline.lineage.current.expired).toBe(false);
    expect(timeline.events[0]).toMatchObject({ kind: "created", date: "2026-01-01" });
  });

  it("enriches and sorts links while representing supersession only once in the events", () => {
    const undated = "wiki/decisions/undated.md";
    write(v1, "---\nsuperseded_by: v2\n---\n# First\n[[undated]] [[v3]] [[v2]]");
    write(v2, "---\ndate: 2026-01-01\n---\n# Second\n[[v1]]");
    write(v3, "---\nstatus: deprecated\ncreated: 2026-01-03\nvalid_until: 2026-02-01\n---\n# Third\n[[v1]]");
    write(undated, "# Undated");
    const timeline = getPageTimeline(vault, v1, { today: "2026-03-01" })!;
    expect(timeline.links.backlinks).toMatchObject([
      { rel: v3, direction: "incoming", status: "deprecated", updated: "2026-01-03", validUntil: "2026-02-01", expired: true },
      { rel: v2, direction: "incoming", updated: "2026-01-01", expired: false },
    ]);
    expect(timeline.links.outgoingLinks.map(({ rel, kind }) => [rel, kind])).toEqual([
      [v3, "wikilink"], [v2, "superseded_by"], [v2, "wikilink"], [undated, "wikilink"],
    ]);
    expect(timeline.events.filter(({ kind }) => kind === "outgoing_link")).toHaveLength(3);
    expect(timeline.events.filter(({ kind }) => kind === "superseded_by")).toHaveLength(1);
    expect(timeline.events.at(-1)).toMatchObject({ rel: undated, date: "" });
    expect(getPageTimeline(vault, v1, { linkLimit: 0 })?.links.backlinks).toHaveLength(1);
    expect(getPageTimeline(vault, v1, { linkLimit: 1 })?.links.outgoingLinks).toHaveLength(1);
  });

  it("caps wikilink events in each direction", () => {
    const stems = Array.from({ length: 22 }, (_, index) => `link-${index}`);
    write(v1, stems.map((stem) => `[[${stem}]]`).join(" "));
    for (const stem of stems) write(`wiki/${stem}.md`, "# Link\n[[v1]]");
    const timeline = getPageTimeline(vault, v1)!;
    expect(timeline.links.backlinks).toHaveLength(22);
    expect(timeline.links.outgoingLinks).toHaveLength(22);
    expect(timeline.events.filter(({ kind }) => kind === "backlink")).toHaveLength(20);
    expect(timeline.events.filter(({ kind }) => kind === "outgoing_link")).toHaveLength(20);
  });

  it("reads real Git commits, follows renames, and reports truncation", () => {
    git(["init", "-q"]);
    git(["config", "user.name", "Timeline Author"]);
    git(["config", "user.email", "timeline@example.test"]);
    git(["config", "commit.gpgsign", "false"]);
    write(v1, "# First");
    git(["add", v1]);
    git(["commit", "-qm", "Initial note"], "2026-01-01T11:00:00+09:00");
    git(["mv", v1, v2]);
    git(["commit", "-qm", "Rename note"], "2026-01-02T12:00:00+09:00");
    for (let n = 3; n <= 5; n++) {
      write(v2, `# Note revision ${n}`);
      git(["add", v2]);
      git(["commit", "-qm", `Edit ${n}`], `2026-01-0${n}T12:00:00+09:00`);
    }

    const full = getPageTimeline(vault, v2)!;
    expect(full.history).toMatchObject({ isGitRepo: true, totalCommits: 5, truncated: false });
    expect(full.history.commits.at(-1)).toMatchObject({
      subject: "Initial note", date: "2026-01-01", timestamp: "2026-01-01T11:00:00+09:00",
      author: "Timeline Author", fullHash: expect.stringMatching(/^[a-f0-9]{40,64}$/),
    });
    expect(full.events.filter(({ kind }) => kind === "commit").map(({ date }) => date)).toEqual([
      "2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04", "2026-01-05",
    ]);
    const limited = getPageTimeline(vault, v2, { limit: 0 })!;
    expect(limited.history).toMatchObject({
      isGitRepo: true, truncated: true, totalCommits: 4, commits: [{ subject: "Edit 5" }],
    });
    expect(limited.events).toEqual([expect.objectContaining({ kind: "commit", hash: limited.history.commits[0].hash })]);
  });

  it("returns empty history for non-Git vaults and refuses a symlinked .git", () => {
    write(v1, "# First");
    const empty = { isGitRepo: false, commits: [], totalCommits: 0, truncated: false };
    expect(getPageTimeline(vault, v1)?.history).toEqual(empty);
    fs.symlinkSync(path.join(vault, "wiki"), path.join(vault, ".git"));
    expect(getPageTimeline(vault, v1)?.history).toEqual(empty);
    fs.unlinkSync(path.join(vault, ".git"));
    git(["init", "-q"]);
    expect(getPageTimeline(vault, v1)?.history).toEqual({ ...empty, isGitRepo: true });
  });

  it("includes only matching supersede proposals and sorts by confidence then path", () => {
    write(v1, "# First");
    write(queueRel, JSON.stringify({ pending: [
      null,
      { kind: "stale", oldRel: v1, newRel: v2 },
      { kind: "supersede", oldRel: v2, newRel: v3 },
      { kind: "supersede", id: "low", oldRel: v1, newRel: "wiki/next.md", confidence: 0.2 },
      { kind: "supersede", id: "third", oldRel: v1, newRel: v3, confidence: 0.9 },
      { kind: "supersede", id: "second", oldRel: v1, newRel: v2, newTitle: "Second", confidence: 0.9, createdAt: "2026-01-02T12:00:00Z" },
      { kind: "supersede", oldRel: v1, confidence: 1 },
    ] }));
    const timeline = getPageTimeline(vault, v1)!;
    expect(timeline.pendingSupersede).toEqual([
      { reviewId: "second", newRel: v2, newTitle: "Second", confidence: 0.9 },
      { reviewId: "third", newRel: v3, confidence: 0.9 },
      { reviewId: "low", newRel: "wiki/next.md", confidence: 0.2 },
    ]);
    expect(timeline.events).toHaveLength(3);
    expect(timeline.events[0]).toMatchObject({
      kind: "pending_supersede", rel: v2, date: "2026-01-02", timestamp: "2026-01-02T12:00:00Z",
    });
  });

  it("ignores malformed, oversized, and symlinked review queues", () => {
    write(v1, "# First");
    write(queueRel, "{broken");
    expect(getPageTimeline(vault, v1)?.pendingSupersede).toEqual([]);
    const queue = JSON.stringify({ pending: [{ kind: "supersede", oldRel: v1, newRel: v2 }] });
    write(queueRel, queue + " ".repeat(2 * 1024 * 1024));
    expect(getPageTimeline(vault, v1)?.pendingSupersede).toEqual([]);
    fs.unlinkSync(path.join(vault, queueRel));
    write("queue.json", queue);
    fs.symlinkSync(path.join(vault, "queue.json"), path.join(vault, queueRel));
    expect(getPageTimeline(vault, v1)?.pendingSupersede).toEqual([]);
  });

  it("formats the page header and all sections", () => {
    write(v1, "---\nproject: atlas\ntags: [decision]\ncreated: 2026-01-01\n---\n# First\n[[v2]]");
    write(v2, "# Second");
    const formatted = formatPageTimeline(getPageTimeline(vault, v1)!);
    expect(formatted).toMatch(/^# First\nwiki\/decisions\/v1\.md/);
    expect(formatted.match(/^## .+$/gm)).toEqual([
      "## Dates", "## Lineage", "## Git History", "## Connected Links", "## Timeline Events",
    ]);
    for (const detail of [
      "Project: atlas", "Tags: decision", "Created: 2026-01-01", "current (0): First",
      "Git history unavailable.", "outgoing wikilink: Second", "Undated — Links to Second",
    ]) {
      expect(formatted).toContain(detail);
    }
  });
});
