import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { acquireJobLock, buildIndex, parseFrontmatter } from "@blueheartsworkshop/vault-mem-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createVaultMcpServer } from "../src/mcp-server.js";
import { readVaultToc, saveVaultNote } from "../src/vault-ops.js";

const cli = fileURLToPath(new URL("../dist/cli.mjs", import.meta.url));
let root: string;
let vault: string;

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vault-mem-cli-parity-")));
  vault = path.join(root, "vault");
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function run(args: string[], input = "") {
  const result = spawnSync(process.execPath, [
    "--no-warnings", cli, "--vault", vault, "--config", path.join(root, "config.yaml"), ...args,
  ], {
    encoding: "utf8",
    env: { ...process.env, VAULT_MEM_EMBED_ENABLED: "false", NODE_NO_WARNINGS: "1" },
    input,
    timeout: 10_000,
  });
  if (result.error) throw result.error;
  return result;
}

function runOk(...args: string[]) {
  const result = run(args);
  expect(result.status, result.stderr).toBe(0);
  return result.stdout;
}

function write(rel: string, contents: string) {
  const file = path.join(vault, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
}

describe("CLI vault parity", () => {
  it("lists, limits, dismisses and clears knowledge gaps", () => {
    expect(runOk("gaps")).toContain("No knowledge gaps recorded");
    expect(fs.existsSync(vault)).toBe(false);
    fs.mkdirSync(vault);
    runOk("search", "quartz");
    runOk("search", "  QUARTZ  ");
    runOk("search", "tungsten");
    expect(runOk("gaps")).toContain("3 searches");
    const summary = JSON.parse(runOk("gaps", "--limit", "1", "--json"));
    expect(summary).toMatchObject({ totalQueries: 2, totalEvents: 3, zeroHitQueries: 2, weakQueries: 2 });
    expect(summary.topGaps).toHaveLength(1);
    expect(summary.topGaps[0]).toMatchObject({ queryNorm: "quartz", count: 2 });

    const lock = acquireJobLock(vault, "index");
    expect(lock).not.toBeNull();
    try {
      expect(run(["gaps", "--clear"]).stderr).toContain("already running");
    } finally {
      lock?.release();
    }
    expect(JSON.parse(runOk("gaps", "--dismiss", "Quartz", "--json"))).toEqual({ dismissed: true });
    expect(JSON.parse(runOk("gaps", "--dismiss", "Quartz", "--json"))).toEqual({ dismissed: false });
    expect(JSON.parse(runOk("gaps", "--clear", "--json"))).toEqual({ cleared: 1 });
    expect(JSON.parse(runOk("gaps", "--json")).topGaps).toEqual([]);
  });

  it("validates gaps arguments", () => {
    for (const args of [["--dismiss", "query", "--clear"], ["--dismiss"], ["--dismiss="],
      ["--limit"], ["--limit", "0"], ["--limit", "101"], ["--limit", "1.5"]]) {
      const result = run(["gaps", ...args]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(args[0].split("=")[0]);
    }
    expect(fs.existsSync(vault)).toBe(false);
  });

  it("lets search disable configured reranking and rejects conflicting flags", async () => {
    write("wiki/howto/first.md", "# First\n\nQuartz calibration");
    write("wiki/howto/second.md", "# Second\n\nQuartz calibration");
    await buildIndex(vault);
    fs.writeFileSync(path.join(root, "config.yaml"),
      "search:\n  rerank:\n    enabled: true\n    provider: http\n    url: invalid\n");
    const configured = JSON.parse(runOk("search", "quartz", "--json"));
    expect(configured).toMatchObject({ reranked: false, rerankError: expect.stringContaining("valid HTTP") });
    const disabled = JSON.parse(runOk("search", "--no-rerank", "quartz", "--json"));
    expect(disabled.results).toEqual(configured.results);
    expect(disabled).not.toHaveProperty("reranked");
    const conflict = run(["search", "quartz", "--rerank", "--no-rerank"]);
    expect(conflict.status).toBe(1);
    expect(conflict.stderr).toContain("cannot be used together");
  });

  it("prints the missing-vault TOC and reports missing files in JSON", () => {
    expect(runOk("toc", "--filter", "missing")).toBe("(index.md missing)\n\n---\n");
    expect(JSON.parse(runOk("toc", "--filter", " MISSING ", "--json"))).toEqual({
      filter: "missing",
      indexExists: false,
      recentExists: false,
      index: "(index.md missing)",
      recent: "",
      text: "(index.md missing)\n\n---",
    });
    expect(fs.existsSync(vault)).toBe(false);
    fs.mkdirSync(vault);
    expect(JSON.parse(runOk("toc", "--filter", "absent", "--json")).index).toBe("(index.md missing)");
  });

  it("filters index lines case-insensitively, retains headings and limits recent memory to 35 lines", () => {
    const index = "# Index\n## Decisions\n- SQLite WAL\n- Postgres\n## Notes\n- SQLite backups\n";
    const recent = Array.from({ length: 35 }, (_, i) => `Recent ${i + 1}`).join("\n");
    write("index.md", index);
    write("recent-mem.md", `${recent}\nRecent 36\n`);
    const text = `## Decisions\n- SQLite WAL\n## Notes\n- SQLite backups\n\n---\n\n${recent}`;

    expect(runOk("toc", "sqlite")).toBe(`${text}\n`);
    expect(JSON.parse(runOk("toc", "--filter", " SQLITE ", "--json"))).toEqual({
      filter: "sqlite",
      indexExists: true,
      recentExists: true,
      index: "## Decisions\n- SQLite WAL\n## Notes\n- SQLite backups",
      recent,
      text,
    });
    expect(runOk("toc")).toBe(`${index.trim()}\n\n---\n\n${recent}\n`);
  });

  it("creates and appends a redacted note with the MCP file format and permissions", () => {
    const secret = "sk-synthetic123456";
    const firstOutput = runOk("note", "--title", `  First: ${secret}  `,
      "--project", `Work ${secret}`, "--content", `  Body ${secret}  `, "--json");
    expect(firstOutput).not.toContain(secret);
    const first = JSON.parse(firstOutput);
    expect(first).toEqual({
      rel: `raw/remote/${first.date}-first-redacted.md`,
      path: path.join(vault, `raw/remote/${first.date}-first-redacted.md`),
      appended: false,
      title: "First: [REDACTED]",
      project: "Work [REDACTED]",
      date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
    const raw = fs.readFileSync(first.path, "utf8");
    expect(raw).not.toContain(secret);
    expect(parseFrontmatter(raw)).toEqual({
      data: { title: first.title, project: first.project, date: first.date, source: "vault_note" },
      body: "\nBody [REDACTED]\n",
    });
    if (process.platform !== "win32") expect(fs.statSync(first.path).mode & 0o777).toBe(0o644);

    const second = JSON.parse(runOk("note", `First: ${secret}`, "--project", "Other",
      "--content", `  Follow-up ${secret}  `, "--json"));
    expect(second).toEqual({ ...first, project: "Other", appended: true });
    expect(fs.readFileSync(first.path, "utf8")).toBe(`${raw}\nFollow-up [REDACTED]\n`);
    if (process.platform !== "win32") expect(fs.statSync(first.path).mode & 0o777).toBe(0o644);
  });

  it("reads notes from files and stdin and rejects ambiguous or missing input", () => {
    const file = path.join(root, "input.md");
    fs.writeFileSync(file, "  File body\n");
    const output = runOk("note", "File note", "--file", file);
    const rel = output.trim().replace(/^Saved note to /, "");
    expect(output).toMatch(/^Saved note to raw\/remote\/.*-file-note\.md\n$/);
    expect(parseFrontmatter(fs.readFileSync(path.join(vault, rel), "utf8"))).toMatchObject({
      data: { project: "general" },
      body: "\nFile body\n",
    });

    const piped = run(["note", "Piped note", "--json"], "첫 줄\nSecond line\n");
    expect(piped.status, piped.stderr).toBe(0);
    expect(fs.readFileSync(JSON.parse(piped.stdout).path, "utf8")).toContain("\n첫 줄\nSecond line\n");

    const ambiguous = run(["note", "Oops", "--file", file, "--content", "other"]);
    expect(ambiguous.status).toBe(1);
    expect(ambiguous.stderr).toContain("Usage:");
    const missing = run(["note", "Oops", "--json"]);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("Note content is required");
  });

  it("rejects whitespace-only note titles and content without creating the vault", () => {
    const title = run(["note", "--title", " \t ", "--content", "Body"]);
    expect(title.status).toBe(1);
    expect(title.stderr).toContain("Note title is required");
    const content = run(["note", "Title", "--content", " \n\t "]);
    expect(content.status).toBe(1);
    expect(content.stderr).toContain("Note content is required");
    for (const input of [{ title: " ", content: "Body" }, { title: "Title", content: " \n" }]) {
      expect(() => saveVaultNote(vault, input)).toThrow("A note requires a non-empty title and content.");
    }
    expect(fs.existsSync(vault)).toBe(false);
  });

  it("keeps MCP text output and appends to the same note from both entry points", async () => {
    write("index.md", "# Index\n## Notes\n- Shared note\n- Other\n");
    write("recent-mem.md", "Recent\n");
    const server = createVaultMcpServer({ vault, configPath: path.join(root, "config.yaml") });
    const client = new Client({ name: "parity-test", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);

      const toc = await client.callTool({ name: "vault_index", arguments: { filter: "shared" } });
      expect(toc.content).toEqual([{ type: "text", text: runOk("toc", "shared").trimEnd() }]);

      const first = JSON.parse(runOk("note", "Shared note", "--content", "CLI body", "--json"));
      const note = await client.callTool({
        name: "vault_note",
        arguments: { title: "Shared note", content: "MCP body sk-synthetic123456" },
      });
      expect(note.content).toEqual([{ type: "text", text: `Saved note to ${first.rel}` }]);
      expect(fs.readFileSync(first.path, "utf8")).toContain("\nCLI body\n\nMCP body [REDACTED]\n");
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("rejects symlinks when reading the TOC or saving a note", () => {
    const outside = path.join(root, "outside");
    fs.mkdirSync(outside);
    fs.mkdirSync(path.join(vault, "raw"), { recursive: true });
    const index = path.join(outside, "index.md");
    fs.writeFileSync(index, "Outside the vault");
    fs.symlinkSync(index, path.join(vault, "index.md"));
    fs.symlinkSync(outside, path.join(vault, "raw", "remote"), "dir");

    expect(() => readVaultToc(vault)).toThrow(/symbolic link/);
    expect(() => saveVaultNote(vault, { title: "Outside", content: "Oops" })).toThrow(/symbolic link/);
    expect(fs.readdirSync(outside)).toEqual(["index.md"]);
  });

  it("lists all pages and filters by status and category", () => {
    const current = "wiki/decisions/current.md";
    const old = "wiki/decisions/old.md";
    const deprecated = "wiki/notes/retired.md";
    write(current, "# Current\n\nA decision\n");
    write(old, `---\nstatus: superseded\nsuperseded_by: ${current}\n---\n# Old\n`);
    write(deprecated, "---\nstatus: deprecated\n---\n# Retired\n");

    const pages = JSON.parse(runOk("pages", "--json"));
    expect(pages).toHaveLength(3);
    expect(pages).toEqual(expect.arrayContaining([
      expect.objectContaining({ rel: current, category: "decisions", status: "active", replaces: [old] }),
      expect.objectContaining({ rel: old, status: "superseded", supersededBy: current }),
      expect.objectContaining({ rel: deprecated, status: "deprecated" }),
    ]));
    expect(JSON.parse(runOk("pages", "--status", "all", "--json"))).toEqual(pages);
    expect(JSON.parse(runOk("pages", "--status", "superseded", "--category", "decisions", "--json")))
      .toEqual([pages.find((page: { rel: string }) => page.rel === old)]);
    expect(JSON.parse(runOk("pages", "--status", "active", "--category", "notes", "--json"))).toEqual([]);
    expect(runOk("pages", "--status", "deprecated")).toBe(`${deprecated}\t[deprecated] Retired\n`);
    expect(run(["pages", "--status", "invalid"]).status).toBe(1);
  });

  it("prints page Markdown and JSON detail and exits 1 when the page is missing", () => {
    const rel = "wiki/notes/example.md";
    const body = "# Example\n\nPage contents\n";
    const raw = `---\ntitle: Example\nsummary: Test summary\ntags: [one, two]\n---\n${body}`;
    write(rel, raw);
    expect(runOk("page", rel)).toBe(raw);
    expect(JSON.parse(runOk("page", rel, "--json"))).toMatchObject({
      rel, category: "notes", title: "Example", summary: "Test summary", tags: ["one", "two"],
      status: "active", raw, body,
    });
    const missing = run(["page", "wiki/notes/missing.md", "--json"]);
    expect(missing).toMatchObject({
      status: 1,
      stdout: "",
      stderr: "Page not found: wiki/notes/missing.md\n",
    });
  });

  it("supersedes and restores a page with JSON output and refreshes the search index", () => {
    const rel = "wiki/decisions/current.md";
    const replacement = "wiki/decisions/replacement.md";
    write(rel, "# Current decision\n\nRestorable content.\n");
    write(replacement, "# Replacement decision\n");
    expect(JSON.parse(runOk("supersede", rel, "--by", replacement, "--json"))).toEqual({ ok: true, path: rel });
    expect(JSON.parse(runOk("page", rel, "--json"))).toMatchObject({
      status: "superseded", supersededBy: replacement,
    });

    expect(JSON.parse(runOk("restore", rel, "--json"))).toEqual({ ok: true, rel });
    expect(JSON.parse(runOk("page", rel, "--json"))).toMatchObject({ status: "active", supersededBy: "" });
    expect(JSON.parse(runOk("search", "restorable", "--json")).results).toEqual([
      expect.objectContaining({ rel, status: "active" }),
    ]);
    const failed = run(["supersede", "wiki/decisions/missing.md", "--json"]);
    expect(failed.status).toBe(1);
    expect(JSON.parse(failed.stdout)).toMatchObject({ ok: false, error: expect.stringContaining("File not found") });
  });

  it("shows pending supersede review warnings in search text and JSON output", () => {
    const oldRel = "wiki/decisions/old-policy.md";
    const newRel = "wiki/decisions/new-policy.md";
    write(oldRel, "# Old Policy\n\nContested policy token.\n");
    write(newRel, "# New Policy\n\nReplacement guidance.\n");
    runOk("index");
    write(
      ".vault-mem/pending-reviews.json",
      JSON.stringify({
        pending: [
          {
            id: "rev_test1234",
            kind: "supersede",
            oldRel,
            newRel,
            newTitle: "New Policy",
            confidence: 0.88,
          },
        ],
        dismissed: [],
      }),
    );

    const text = runOk("search", "contested");
    expect(text).toContain(`[POSSIBLY SUPERSEDED, PENDING REVIEW -> ${newRel}]`);
    const json = JSON.parse(runOk("search", "contested", "--json"));
    expect(json.results[0]).toMatchObject({
      rel: oldRel,
      status: "active",
      pendingSupersede: [{ reviewId: "rev_test1234", newRel, newTitle: "New Policy", confidence: 0.88 }],
    });
  });

  it("blocks supersede while a job holds the vault lock and releases the review lock", () => {
    const rel = "wiki/notes/old.md";
    write(rel, "# Old\n");
    const jobLock = acquireJobLock(vault, "test")!;
    try {
      const locked = run(["supersede", rel, "--json"]);
      expect(locked.status).toBe(1);
      expect(JSON.parse(locked.stdout)).toEqual({
        ok: false, error: "Another vault-mem job is already running.",
      });
      expect(JSON.parse(runOk("page", rel, "--json")).status).toBe("active");
      const reviewLock = acquireJobLock(vault, "test", "review");
      expect(reviewLock).toBeTruthy();
      reviewLock?.release();
    } finally {
      jobLock.release();
    }
    expect(JSON.parse(runOk("supersede", rel, "--json"))).toEqual({ ok: true, path: rel });
  });

  it("blocks restore while a job holds the vault lock and releases it after a failed restore", () => {
    const rel = "wiki/notes/old.md";
    write(rel, "---\nstatus: deprecated\n---\n# Old\n");
    const lock = acquireJobLock(vault, "test");
    expect(lock).toBeTruthy();
    try {
      const locked = run(["restore", rel, "--json"]);
      expect(locked.status).toBe(1);
      expect(locked.stderr).toContain("Another vault-mem job");
      expect(JSON.parse(runOk("page", rel, "--json")).status).toBe("deprecated");
    } finally {
      lock?.release();
    }

    const missing = run(["restore", "wiki/notes/missing.md", "--json"]);
    expect(missing.status).toBe(1);
    expect(JSON.parse(missing.stdout)).toMatchObject({ ok: false, rel: "wiki/notes/missing.md" });
    expect(JSON.parse(runOk("restore", rel, "--json"))).toEqual({ ok: true, rel });
  });

  it("uses the full search result text only when requested in human-readable output", async () => {
    const body = `Quasars ${"distant galaxies ".repeat(26)}after the cutoff.`;
    write("wiki/notes/astronomy.md", `# Astronomy\n\n${body}\n`);
    await buildIndex(vault);

    const short = runOk("search", "quasars");
    expect(short).toContain(body.slice(0, 320));
    expect(short).not.toContain("after the cutoff");
    const full = runOk("search", "--full", "quasars");
    expect(full).toContain(body);
    expect(runOk("search", "--json", "quasars")).toBe(runOk("search", "--json", "--full", "quasars"));
  });

  it("prints page with backlinks and outgoing links in text, raw, links-only, and json modes", async () => {
    const targetRel = "wiki/decisions/target.md";
    const callerRel = "wiki/projects/caller.md";
    write(targetRel, "# Target Decision\n\nTarget body.\n");
    write(callerRel, "# Caller\n\nSee [[target]].\n");
    runOk("index");

    // Default text output (raw content + backlinks)
    const text = runOk("page", targetRel);
    expect(text).toContain("# Target Decision");
    expect(text).toContain("Backlinks (1):");
    expect(text).toContain(callerRel);

    // --raw output (byte-for-byte exact raw markdown without links footer)
    const raw = runOk("page", targetRel, "--raw");
    expect(raw).toBe(fs.readFileSync(path.join(vault, targetRel), "utf8"));
    expect(raw).not.toContain("Backlinks");

    // --links output (only Backlinks/Outgoing links summary)
    const linksOnly = runOk("page", targetRel, "--links");
    expect(linksOnly).toContain("Backlinks");
    expect(linksOnly).toContain(callerRel);
    expect(linksOnly).not.toContain("Target body.");

    // --json output
    const json = JSON.parse(runOk("page", targetRel, "--json"));
    expect(json.backlinks).toEqual([
      expect.objectContaining({ rel: callerRel, kind: "wikilink" }),
    ]);
    expect(json.outgoingLinks).toEqual([]);

    // --links --raw exits with status 1
    const bad = run(["page", targetRel, "--links", "--raw"]);
    expect(bad.status).toBe(1);
  });

  it("supports search --compact in CLI text/JSON and MCP vault_search", async () => {
    write(
      "wiki/decisions/compact-demo.md",
      "---\ntitle: Compact Demo\nproject: demo\nupdated: 2026-12-30\ntags: [perf]\n---\n# Compact Demo\n\n" +
        "compacttoken " +
        "detailed architecture prose ".repeat(30) +
        "TAIL_SENTINEL\n",
    );
    await buildIndex(vault);

    // CLI text output: compact, truncated, no TAIL_SENTINEL
    const compactText = runOk("search", "compacttoken", "--compact");
    expect(compactText).toMatch(/, compact[),]/);
    expect(compactText).toContain("wiki/decisions/compact-demo.md");
    expect(compactText).toContain("Compact Demo");
    expect(compactText).toContain("Tip: use");
    expect(compactText).not.toContain("TAIL_SENTINEL");

    // CLI JSON output: compact flag sets compact: true, empty text, short snippet
    const compactJson = JSON.parse(runOk("search", "compacttoken", "--compact", "--json"));
    expect(compactJson).toEqual(
      expect.objectContaining({
        compact: true,
        results: expect.arrayContaining([
          expect.objectContaining({
            text: "",
            snippet: expect.stringMatching(/^.{1,100}$/),
          }),
        ]),
      }),
    );
    expect(compactJson.results[0].snippet).toContain("compacttoken");
    expect(compactJson.results[0].snippet).not.toContain("TAIL_SENTINEL");

    // --full with --compact should be an error
    const failedFull = run(["search", "compacttoken", "--compact", "--full"]);
    expect(failedFull.status).toBe(1);

    // MCP vault_search
    const server = createVaultMcpServer({ vault, configPath: path.join(root, "config.yaml") });
    const client = new Client({ name: "compact-test", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);

      // compact: true => truncated with ", compact)"
      const compactResult = await client.callTool({
        name: "vault_search",
        arguments: { query: "compacttoken", compact: true },
      });
      const compactOutput = (compactResult.content as Array<{ type: string; text: string }>)[0].text;
      expect(compactOutput).toMatch(/, compact[),]/);
      expect(compactOutput).not.toContain("TAIL_SENTINEL");

      // without compact => full text contains TAIL_SENTINEL and is much longer
      const fullResult = await client.callTool({
        name: "vault_search",
        arguments: { query: "compacttoken" },
      });
      const fullOutput = (fullResult.content as Array<{ type: string; text: string }>)[0].text;
      expect(fullOutput).toContain("TAIL_SENTINEL");
      expect(fullOutput.length).toBeGreaterThan(compactOutput.length);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("supports timeline command in CLI text/JSON and MCP vault_timeline", async () => {
    write(
      "wiki/decisions/v1.md",
      ["---\nstatus: superseded\nsuperseded_by: \"[[v2]]\"\ncreated: 2026-01-10\nupdated: 2026-02-01\n---\n# v1 Decision\n\nInitial decision.\n"].join(""),
    );
    write(
      "wiki/decisions/v2.md",
      ["---\nstatus: superseded\nsuperseded_by: \"[[v3]]\"\ncreated: 2026-02-01\nupdated: 2026-06-01\nvalid_until: 2026-05-01\n---\n# v2 Decision\n\nSee [[ref]].\n"].join(""),
    );
    write(
      "wiki/decisions/v3.md",
      ["---\nstatus: active\ncreated: 2026-06-01\nupdated: 2026-12-15\n---\n# v3 Decision\n\nCurrent decision.\n"].join(""),
    );
    write(
      "wiki/concepts/ref.md",
      ["---\ntitle: Reference\nupdated: 2026-11-01\n---\n# Reference\n\n[[v2]]\n"].join(""),
    );
    await buildIndex(vault);

    // CLI JSON output: lineage and links
    const timelineJson = JSON.parse(runOk("timeline", "wiki/decisions/v2.md", "--json"));
    expect(timelineJson.rel).toBe("wiki/decisions/v2.md");
    expect(timelineJson.lineage.ancestors).toEqual(
      expect.arrayContaining([expect.objectContaining({ rel: "wiki/decisions/v1.md" })]),
    );
    expect(timelineJson.lineage.descendants).toEqual(
      expect.arrayContaining([expect.objectContaining({ rel: "wiki/decisions/v3.md" })]),
    );
    expect(timelineJson.links.backlinks).toEqual(
      expect.arrayContaining([expect.objectContaining({ rel: "wiki/concepts/ref.md" })]),
    );
    expect(timelineJson.links.outgoingLinks).toEqual(
      expect.arrayContaining([expect.objectContaining({ rel: "wiki/concepts/ref.md" })]),
    );

    // CLI text output: contains all referenced pages
    const timelineText = runOk("timeline", "wiki/decisions/v2.md");
    expect(timelineText).toContain("wiki/decisions/v1.md");
    expect(timelineText).toContain("wiki/decisions/v3.md");
    expect(timelineText).toContain("wiki/concepts/ref.md");

    // Missing page and invalid limit
    expect(run(["timeline", "wiki/decisions/missing.md"]).status).toBe(1);
    expect(run(["timeline", "wiki/decisions/v2.md", "--limit", "0"]).status).toBe(1);

    // MCP vault_timeline
    const server = createVaultMcpServer({ vault, configPath: path.join(root, "config.yaml") });
    const client = new Client({ name: "timeline-test", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);

      // Valid page
      const validTimeline = await client.callTool({
        name: "vault_timeline",
        arguments: { rel: "wiki/decisions/v2.md" },
      });
      const validOutput = (validTimeline.content as Array<{ type: string; text: string }>)[0].text;
      expect(validOutput).toBe(timelineText.trimEnd());

      // Missing page returns error
      const missingTimeline = await client.callTool({
        name: "vault_timeline",
        arguments: { rel: "wiki/decisions/missing.md" },
      });
      expect(missingTimeline.isError).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe("CLI offload", () => {
  it("shows text and JSON previews without changing the Core file or creating the vault", () => {
    const file = path.join(root, "MEMORY.md");
    const original = `## Reference\n${"Useful context for recurring tasks.\n".repeat(14)}`;
    fs.writeFileSync(file, original);

    const text = runOk("offload", file);
    expect(text).toContain("Offload preview");
    expect(text).toContain("--- a/MEMORY.md\n+++ b/MEMORY.md");
    expect(text).toContain("Add --apply");
    const json = JSON.parse(runOk("offload", file, "--apply=false", "--json"));
    expect(json).toMatchObject({
      applied: false, indexed: false, backupPath: expect.any(String), plannedPages: ["wiki/concepts/reference.md"],
      writtenPages: [], sections: [{ heading: "Reference", action: "offload", reason: "exceeds-threshold" }],
    });
    expect(fs.readFileSync(file, "utf8")).toBe(original);
    expect(fs.readdirSync(root)).toEqual(["MEMORY.md"]);
  });

  it("applies and indexes repeated and comma-separated selections and tags, then restores the Core file", () => {
    const file = path.join(root, "CLAUDE.md");
    const secret = "sk-example123456789";
    const original = [
      "# Core", "", "## Architecture", `Quartzengine design notes. API key: ${secret}`, "",
      "## Workflow", "Follow the rollout instructions.", "",
      "## Other", "More details.", "", "## Keep", "Core-specific details.", "",
    ].join("\r\n");
    fs.writeFileSync(file, original);

    const result = JSON.parse(runOk(
      "offload", "--apply", file, "--section", "ARCHITECTURE", "--section=Workflow,Other",
      "--tag", "alpha,beta", "--tag", "gamma", "--project", "sample", "--json",
    ));
    const pages = ["wiki/decisions/sample-architecture.md", "wiki/howto/sample-workflow.md", "wiki/concepts/sample-other.md"];
    expect(result).toMatchObject({ applied: true, indexed: true, writtenPages: pages, stats: { offloadedCount: 3, keptCount: 1 } });
    expect(path.dirname(result.backupPath)).toBe(path.join(vault, ".vault-mem", "backups", "offload"));
    expect(fs.readFileSync(result.backupPath)).toEqual(Buffer.from(original));
    const updated = fs.readFileSync(file, "utf8");
    expect(updated).toContain(`vault-mem:offloaded rel="${pages[0]}"`);
    expect(updated).toContain("## Keep\r\nCore-specific details.");
    expect(updated).not.toContain(secret);

    const search = JSON.parse(runOk("search", "Quartzengine", "--tag", "gamma", "--json"));
    expect(search.results).toContainEqual(expect.objectContaining({ rel: pages[0] }));
    const page = runOk("page", pages[0]);
    expect(page).not.toContain(secret);
    expect(page).toContain("Quartzengine design notes. API key: [REDACTED]");
    expect(parseFrontmatter(page).data).toMatchObject({ tags: "[offloaded, core-memory, alpha, beta, gamma]", source_file: "CLAUDE.md" });

    const retry = JSON.parse(runOk("offload", file, "--section", "Architecture,Workflow,Other", "--apply", "--json"));
    expect(retry).toMatchObject({ applied: false, backupPath: null, writtenPages: [], diff: "", stats: { skippedCount: 3 } });
    expect(fs.readdirSync(path.dirname(result.backupPath))).toEqual([path.basename(result.backupPath)]);

    const preview = runOk("offload", file, "--restore", result.backupPath, "--dry-run");
    expect(preview).toContain("Restore preview");
    expect(preview).toContain("+Quartzengine design notes.");
    expect(fs.readFileSync(file, "utf8")).toBe(updated);
    const restore = JSON.parse(runOk("offload", file, "--restore", result.backupPath, "--apply", "--json"));
    expect(restore).toMatchObject({ applied: true, changed: true, backupPath: result.backupPath });
    expect(fs.readFileSync(file)).toEqual(Buffer.from(original));
    expect(fs.existsSync(path.join(vault, pages[0]))).toBe(true);
  });

  it("uses the vault job lock only for offload writes", () => {
    const file = path.join(root, "MEMORY.md");
    fs.writeFileSync(file, "## Topic\nDetails");
    const lock = acquireJobLock(vault, "test");
    try {
      expect(lock).not.toBeNull();
      expect(runOk("offload", file, "--all")).toContain("Offload preview");
      const result = run(["offload", file, "--all", "--apply"]);
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/another vault-mem job/i);
      expect(fs.existsSync(path.join(vault, "wiki"))).toBe(false);
    } finally {
      lock?.release();
    }
  });

  it("rejects conflicting flags, missing paths and invalid flag values", () => {
    const file = path.join(root, "MEMORY.md");
    fs.writeFileSync(file, "## Topic\nDetails");
    const cases: Array<[string[], RegExp]> = [
      [[], /usage/i],
      [[path.join(root, "absent.md")], /file not found/i],
      [[file, "--apply", "--dry-run"], /mutually exclusive/],
      [[file, "--category", "other"], /--category/],
      [[file, "--heading-level", "4"], /--heading-level/],
      [[file, "--target", "archive"], /--target/],
      [[file, "--min-chars", "-1"], /--min-chars/],
      [[file, "--min-lines", "1.5"], /--min-lines/],
      [[file, "--restore"], /--restore requires/],
      [[file, "--section", "--section", "Topic"], /--section requires/],
      [[file, "--tag", ","], /--tag requires/],
      [[file, "--project"], /--project requires/],
      [[file, "--backup-dir", root, "--backup-file", file], /mutually exclusive/],
    ];
    for (const [args, error] of cases) {
      const result = run(["offload", ...args]);
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(error);
    }
    expect(fs.existsSync(vault)).toBe(false);
  });
});
