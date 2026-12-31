import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";
import {
  MAX_OFFLOAD_FILE_BYTES,
  offloadCoreFile,
  parseCoreMarkdown,
  planOffload,
  restoreOffloadBackup,
  type OffloadOptions,
} from "../src/offload.js";
import { readEvents } from "../src/pipeline/events.js";
import { gitCommit } from "../src/pipeline/sync.js";
import { search } from "../src/search.js";
import { parseFrontmatter } from "../src/vault.js";

describe("parseCoreMarkdown", () => {
  it("preserves BOM, frontmatter, CRLF, fenced examples, and intermediate H1 boundaries", () => {
    const text = [
      "\uFEFF---", "## YAML heading", "---", "# Overview", "",
      "  ## Actual ##  ", "Body", "   ````md", "## Backtick example",
      "<!-- vault-mem:keep -->", "```", "## Still fenced", " `````", "~~~md", "## Tilde example",
      "<!-- vault-mem:offloaded rel='wiki/fake.md' -->", "~~~~", "",
      "# Appendix", "Static prose", "", "## Last", "<!-- vault-mem:pin -->", "Last body",
    ].join("\r\n");
    const parsed = parseCoreMarkdown(text);
    expect(parsed).toMatchObject({ bom: "\uFEFF", eol: "\r\n", preamble: "---\r\n## YAML heading\r\n---\r\n# Overview\r\n\r\n" });
    expect(parsed.sections).toMatchObject([
      { index: 0, heading: "Actual", startLine: 6, endLine: 18, rawHeadingLine: "  ## Actual ##  \r\n", hasKeepMarker: false, isAlreadyOffloaded: false },
      { index: 1, heading: "Last", startLine: 22, endLine: 24, hasKeepMarker: true },
    ]);
    expect(parsed.segments[2]).toEqual({ kind: "static", rawText: "# Appendix\r\nStatic prose\r\n\r\n" });
    expect(parsed.bom + parsed.segments.map((segment) => segment.kind === "static" ? segment.rawText : segment.section.rawText).join("")).toBe(text);
  });

  it("keeps H2 boundaries at level 3 and reads real offloaded markers", () => {
    const text = [
      "## Group", "### First", "#### Detail", "```invalid`info", "### Second",
      "<!-- vault-mem:offloaded", " rel='wiki/concepts/second.md' -->",
      "## New group", "Keep this text", "### Third", "Body", "",
    ].join("\n");
    const parsed = parseCoreMarkdown(text, 3);
    expect(parsed).toMatchObject({ eol: "\n", bom: "", headingLevel: 3 });
    expect(parsed.sections).toMatchObject([
      { heading: "First", body: "#### Detail\n```invalid`info\n" },
      { heading: "Second", isAlreadyOffloaded: true, existingArchivalRel: "wiki/concepts/second.md" },
      { heading: "Third", body: "Body\n", charCount: 4, lineCount: 1 },
    ]);
    expect(parsed.segments[3]).toEqual({ kind: "static", rawText: "## New group\nKeep this text\n" });
    expect(parsed.segments.map((segment) => segment.kind === "static" ? segment.rawText : segment.section.rawText).join("")).toBe(text);
  });
});

let root: string;
let vault: string;
let file: string;
const today = "2026-10-06";
const now = new Date(`${today}T12:34:56Z`);

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "vault-mem-offload-"));
  vault = path.join(root, "vault");
  file = path.join(root, "MEMORY.md");
  vi.stubEnv("VAULT_MEM_EMBED_ENABLED", "false");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

function config() {
  return loadConfig({ vault, configPath: path.join(root, "config.yaml") });
}

function write(filePath: string, text: string) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, text);
}

describe("offloadCoreFile", () => {
  it("selects by either threshold, protects core headings and pins, and handles all and explicit Unicode matches", () => {
    write(file, [
      "## Core Rules\n" + "x".repeat(50), "## Quick Reference\n" + "x".repeat(50),
      "## Long note\n" + "x".repeat(50), "## Many rows\nx\ny\nz",
      "## Pinned note\n<!-- vault-mem:pin -->\n" + "x".repeat(50),
      "## Kept note\n<!-- vault-mem:keep -->\n" + "x".repeat(50),
      "## Empty\n ", "## 설치 가이드\nSmall", "## Brief\nTiny",
    ].join("\n\n"));
    const cfg = config();
    const auto = planOffload(cfg, file, { minChars: 40, minLines: 3 });
    expect(auto.sections.map(({ reason }) => reason)).toEqual([
      "core-index", "core-index", "exceeds-threshold", "exceeds-threshold", "pinned",
      "pinned", "empty", "below-threshold", "below-threshold",
    ]);
    const all = planOffload(cfg, file, { all: true, force: true });
    expect(all.sections.map(({ reason }) => reason)).toEqual(["all", "all", "all", "all", "pinned", "pinned", "empty", "all", "all"]);
    const forced = planOffload(cfg, file, { sections: ["PINNED NOTE", "가이드".normalize("NFD"), "brief", " "], force: true });
    expect(forced.sections.filter(({ action }) => action === "offload").map(({ section, category }) => [section.heading, category])).toEqual([
      ["Pinned note", "concepts"], ["설치 가이드", "howto"], ["Brief", "concepts"],
    ]);
    expect(planOffload(cfg, file, { sections: ["inned"], all: true }).sections[4].reason).toBe("pinned");
    expect(planOffload(cfg, file, { sections: [" "] }).stats.offloadedCount).toBe(0);
    expect(forced.stats.savedEstTokens).toBe(forced.stats.originalEstTokens - forced.stats.updatedEstTokens);
  });

  it("previews a unified diff, allocations and savings without creating any files", async () => {
    const text = `## Project roadmap\n${"A detailed roadmap for the next milestone.\n".repeat(16)}`;
    write(file, text);
    const result = await offloadCoreFile(config(), file, { today, now });
    expect(result).toMatchObject({
      applied: false, indexed: false, writtenPages: [], plannedPages: ["wiki/projects/project-roadmap.md"],
      backupPath: expect.stringMatching(/20261006-123456-memory-[a-f0-9]{8}\.bak$/),
      stats: { totalSections: 1, offloadedCount: 1, originalChars: text.length, savedChars: expect.any(Number) },
    });
    expect(result.stats.savedChars).toBeGreaterThan(0);
    expect(result.diff).toContain("--- a/MEMORY.md\n+++ b/MEMORY.md\n");
    expect(result.diff).toContain("+<!-- vault-mem:offloaded");
    expect(fs.readFileSync(file, "utf8")).toBe(text);
    expect(fs.readdirSync(root)).toEqual(["MEMORY.md"]);
  });

  it("backs up the exact original, archives redacted content, indexes it, and skips it on retry", async () => {
    const repo = path.join(root, "sample-repo");
    file = path.join(repo, "docs", "CLAUDE.md");
    fs.mkdirSync(path.join(repo, ".git"), { recursive: true });
    const secrets = ["sk-example123456789", "synthetic-bearer-token", "synthetic-pem-data", "private@example.test"];
    const original = [
      "\uFEFF# Core", "", "## Architecture notes", "<!-- skip this comment -->", "### Skip this heading",
      "~~~", "Skip this fenced summary", "~~~",
      "> - **Nebulacache** uses [bounded queues](https://example.test) and `fair scheduling`.",
      `API key: ${secrets[0]}`, `Authorization: Bearer ${secrets[1]}`,
      "-----BEGIN PRIVATE KEY-----", secrets[2], "-----END PRIVATE KEY-----", secrets[3],
      "", "# Appendix", "Leave this untouched", "",
    ].join("\r\n");
    write(file, original);
    fs.chmodSync(file, 0o640);
    const cfg = config();
    cfg.ingestors.redactPii = true;
    const result = await offloadCoreFile(cfg, file, { all: true, apply: true, now, today, tags: ["example", "offloaded", secrets[0]] });
    const rel = "wiki/decisions/sample-repo-architecture-notes.md";
    expect(result).toMatchObject({
      applied: true, indexed: true, project: "sample-repo", sourceDisplay: "docs/CLAUDE.md", writtenPages: [rel],
      sections: [{ summary: "Nebulacache uses bounded queues and fair scheduling." }],
    });
    const backup = result.backupPath!;
    expect(path.dirname(backup)).toBe(path.join(vault, ".vault-mem", "backups", "offload"));
    expect(path.basename(backup)).toMatch(/^20261006-123456-claude-[a-f0-9]{8}\.bak$/);
    expect(fs.readFileSync(backup)).toEqual(Buffer.from(original));
    expect(fs.readFileSync(path.join(vault, ".vault-mem/backups/.gitignore"), "utf8")).toBe("*\n");
    if (process.platform !== "win32") {
      expect(fs.statSync(backup).mode & 0o777).toBe(0o600);
      expect(fs.statSync(file).mode & 0o777).toBe(0o640);
    }
    const archived = fs.readFileSync(path.join(vault, rel), "utf8");
    for (const secret of secrets) expect(archived).not.toContain(secret);
    expect(archived).toContain("[REDACTED]");
    expect(parseFrontmatter(archived).data).toMatchObject({
      category: "decisions", project: "sample-repo", source: "core_offload", source_file: "docs/CLAUDE.md",
      tags: '[offloaded, core-memory, example, "[REDACTED]"]',
    });
    const updated = fs.readFileSync(file, "utf8");
    expect(updated).toContain(`\r\n## Architecture notes\r\n<!-- vault-mem:offloaded rel="${rel}" date="${today}" -->`);
    expect(updated).toContain("\r\n\r\n# Appendix\r\nLeave this untouched\r\n");
    expect(fs.readFileSync(path.join(vault, "index.md"), "utf8")).toContain(rel);
    expect((await search(vault, "Nebulacache")).results.map((hit) => hit.rel)).toContain(rel);
    expect(readEvents(vault)).toContainEqual(expect.objectContaining({ job: "offload", data: expect.objectContaining({ writtenPages: [rel] }) }));

    const rerun = await offloadCoreFile(cfg, file, { all: true, force: true, apply: true, now });
    expect(rerun).toMatchObject({
      applied: false, backupPath: null, diff: "", plannedPages: [], writtenPages: [],
      stats: { offloadedCount: 0, skippedCount: 1 },
      sections: [{ action: "skip", reason: "already-offloaded", existingArchivalRel: rel }],
    });
    expect(fs.readdirSync(path.dirname(backup))).toEqual([path.basename(backup)]);
    expect(fs.readFileSync(file, "utf8")).toBe(updated);
  });

  it("allocates unique page and backup suffixes without overwriting existing files", async () => {
    write(file, "## Repeated\nFirst\n\n## Repeated\nSecond");
    const existing = path.join(vault, "wiki/concepts/repeated.md");
    write(existing, "# Existing");
    const cfg = config();
    const opts = { all: true, apply: true, skipIndex: true, now };
    const preview = planOffload(cfg, file, opts);
    write(preview.backupPath!, "Previous backup");
    const result = await offloadCoreFile(cfg, file, opts);
    expect(result.backupPath).toBe(preview.backupPath!.replace(/\.bak$/, "-2.bak"));
    expect(fs.readFileSync(preview.backupPath!, "utf8")).toBe("Previous backup");
    expect(result.writtenPages).toEqual(["wiki/concepts/repeated-2.md", "wiki/concepts/repeated-3.md"]);
    expect(fs.readFileSync(existing, "utf8")).toBe("# Existing");
    expect(fs.readFileSync(file, "utf8")).not.toMatch(/\n$/);
  });

  it("writes raw sources with a compile hint and skips wiki indexing", async () => {
    write(file, "## Setup\nDetails\n");
    const result = await offloadCoreFile(config(), file, { all: true, target: "raw", apply: true, today });
    expect(result).toMatchObject({ indexed: false, writtenPages: [`raw/remote/${today}-setup.md`] });
    expect(parseFrontmatter(fs.readFileSync(path.join(vault, result.writtenPages[0]), "utf8")).data).toEqual({
      title: "Setup", summary: "Details", tags: "[offloaded, core-memory]", date: today, source: "core_offload", source_file: "MEMORY.md",
    });
    expect(fs.readFileSync(file, "utf8")).toContain("> Retrieve: `vault-mem compile` (raw source saved at");
    expect(fs.existsSync(path.join(vault, ".vault-mem/search.db"))).toBe(false);
    expect(fs.existsSync(path.join(vault, "index.md"))).toBe(false);
  });

  it("leaves the Core file and archival directory alone when the backup write fails", async () => {
    const original = "## Topic\nDetails";
    write(file, original);
    const backupFile = path.join(root, "custom.bak");
    write(backupFile, "Previous backup");
    await expect(offloadCoreFile(config(), file, { all: true, backupFile, apply: true })).rejects.toThrow(/already exists/i);
    expect(fs.existsSync(vault)).toBe(false);
    expect(fs.readFileSync(backupFile, "utf8")).toBe("Previous backup");
    expect(fs.readFileSync(file, "utf8")).toBe(original);
    const result = await offloadCoreFile(config(), file, { all: true, backupFile, apply: true, force: true, skipIndex: true });
    expect(result.backupPath).toBe(backupFile);
    expect(fs.readFileSync(backupFile, "utf8")).toBe(original);
  });

  it("preserves a concurrent archival write and leaves the Core file untouched", async () => {
    const original = "## Topic\nDetails";
    write(file, original);
    const page = path.join(vault, "wiki/concepts/topic.md");
    fs.mkdirSync(path.dirname(page), { recursive: true });
    const cfg = config();
    const { backupPath } = planOffload(cfg, file, { all: true, now });
    const lstat = fs.lstatSync;
    let backupChecks = 0;
    vi.spyOn(fs, "lstatSync").mockImplementation((name, options) => {
      if (name === backupPath && ++backupChecks === 2) write(page, "Concurrent archive");
      return lstat(name, options);
    });
    await expect(offloadCoreFile(cfg, file, { all: true, now, apply: true })).rejects.toThrow(/Archival page already exists/);
    expect(fs.readFileSync(backupPath!, "utf8")).toBe(original);
    expect(fs.readFileSync(page, "utf8")).toBe("Concurrent archive");
    expect(fs.readFileSync(file, "utf8")).toBe(original);
  });

  it("bounds summaries and formats a shell-safe search hint in a Markdown code span", () => {
    const title = 'Topic "quoted" `cmd` $(value)';
    write(file, `## ${title}\n<!-- First comment\nContinued -->\nA subheading\n---\n> ${"🧪".repeat(90)}\n`);
    const { sections: [entry], updatedContent } = planOffload(config(), file, { all: true });
    expect(entry.summary).toBe(`${"🧪".repeat(69)}…`);
    expect(updatedContent).toContain('(or ``vault-mem search "Topic \\"quoted\\" \\`cmd\\` \\$(value)" --compact``)');
  });

  it("keeps the backup and archives if the source changes before replacement", async () => {
    const original = "## Topic\nDetails";
    write(file, original);
    const cfg = config();
    const open = fs.openSync;
    let sourceReads = 0;
    vi.spyOn(fs, "openSync").mockImplementation((name, flags, mode) => {
      if (name === file && ++sourceReads === 2) write(file, "User edit");
      return open(name, flags, mode);
    });
    await expect(offloadCoreFile(cfg, file, { all: true, now, apply: true })).rejects.toThrow(/changed before/);
    expect(fs.readFileSync(file, "utf8")).toBe("User edit");
    expect(fs.existsSync(path.join(vault, "wiki/concepts/topic.md"))).toBe(true);
    const backups = path.join(vault, ".vault-mem/backups/offload");
    expect(fs.readFileSync(path.join(backups, fs.readdirSync(backups)[0]), "utf8")).toBe(original);
  });

  it("returns indexing errors after the offload has succeeded", async () => {
    write(file, "## Topic\nDetails");
    fs.mkdirSync(path.join(vault, "index.md"), { recursive: true });
    const result = await offloadCoreFile(config(), file, { all: true, apply: true });
    expect(result).toMatchObject({ applied: true, indexed: false, indexError: expect.any(String), writtenPages: ["wiki/concepts/topic.md"] });
    expect(fs.readFileSync(file, "utf8")).toContain("vault-mem:offloaded");
  });

  it("restores the original bytes upon apply and previews without changing files", async () => {
    const original = "\uFEFF## Topic\r\nDetails\r\n\r\n";
    write(file, original);
    const { backupPath } = await offloadCoreFile(config(), file, { all: true, apply: true, skipIndex: true });
    const updated = fs.readFileSync(file, "utf8");
    const preview = restoreOffloadBackup(file, backupPath!);
    expect(preview).toMatchObject({ applied: false, changed: true, originalChars: updated.length, restoredChars: original.length });
    expect(preview.diff).toContain("+Details\r\n");
    expect(fs.readFileSync(file, "utf8")).toBe(updated);
    expect(restoreOffloadBackup(file, backupPath!, { apply: true })).toMatchObject({ applied: true, changed: true, diff: preview.diff });
    expect(fs.readFileSync(file)).toEqual(Buffer.from(original));
    expect(restoreOffloadBackup(file, backupPath!, { apply: true })).toMatchObject({ applied: false, changed: false, diff: "" });
  });

  it("rejects missing, non-regular, oversized, symlinked and vault-local sources", () => {
    const cfg = config();
    expect(() => planOffload(cfg, "")).toThrow(/empty/);
    expect(() => planOffload(cfg, file)).toThrow(/not found/);
    expect(() => planOffload(cfg, root)).toThrow(/regular file/);
    write(file, "x".repeat(MAX_OFFLOAD_FILE_BYTES + 1));
    expect(() => planOffload(cfg, file)).toThrow(/2 MiB/);
    const link = path.join(root, "link.md");
    fs.symlinkSync(file, link);
    expect(() => planOffload(cfg, link)).toThrow(/symbolic link/);
    const inside = path.join(vault, "CLAUDE.md");
    write(inside, "## Topic\nText");
    expect(() => planOffload(cfg, inside)).toThrow(/outside the vault/);
    const vaultAlias = path.join(root, "vault-alias");
    fs.symlinkSync(vault, vaultAlias, "dir");
    expect(() => planOffload(cfg, path.join(vaultAlias, "CLAUDE.md"))).toThrow(/outside the vault/);
    expect(() => planOffload({ ...cfg, vault: vaultAlias }, inside)).toThrow(/symbolic link/);
    const parentAlias = path.join(root, "source-alias");
    fs.symlinkSync(root, parentAlias, "dir");
    write(file, "## Topic\nText");
    expect(planOffload(cfg, path.join(parentAlias, "MEMORY.md"), { all: true }).plannedPages).toHaveLength(1);
  });

  it("validates options and rejects unsafe backup paths including aliases into the vault", () => {
    write(file, "## Topic\nDetails");
    const cfg = config();
    const invalid: Array<[OffloadOptions, RegExp]> = [
      [{ category: "other" } as unknown as OffloadOptions, /category/],
      [{ target: "remote" } as unknown as OffloadOptions, /target/],
      [{ headingLevel: 4 } as unknown as OffloadOptions, /level/],
      [{ minChars: -1 }, /minChars/], [{ minLines: Infinity }, /minLines/], [{ minLines: 0.5 }, /minLines/],
      [{ today: "01/01/2026" }, /YYYY-MM-DD/],
      [{ backupDir: root, backupFile: file }, /mutually exclusive/],
      [{ backupFile: file, force: true }, /must differ/],
    ];
    for (const [options, error] of invalid) expect(() => planOffload(cfg, file, options)).toThrow(error);
    const link = path.join(root, "backup-link");
    fs.symlinkSync(path.join(root, "missing"), link);
    expect(() => planOffload(cfg, file, { all: true, backupFile: link, force: true })).toThrow(/symbolic link/);
    expect(() => planOffload(cfg, file, { all: true, backupDir: link })).toThrow(/symbolic link/);
    expect(() => restoreOffloadBackup(file, link)).toThrow(/symbolic link/);
    fs.mkdirSync(vault);
    const vaultAlias = path.join(root, "vault-alias");
    fs.symlinkSync(vault, vaultAlias, "dir");
    expect(() => planOffload(cfg, file, { all: true, backupFile: path.join(vaultAlias, "wiki/leak.md") })).toThrow(/must be stored under/);
  });

  it("keeps backups out of pipeline commits in a pre-existing vault without gitignore", () => {
    fs.mkdirSync(vault);
    const git = (...args: string[]) => execFileSync("git", ["-C", vault, ...args], { encoding: "utf8" });
    git("init", "-q");
    git("config", "user.name", "Test Author");
    git("config", "user.email", "test@example.test");
    git("config", "commit.gpgsign", "false");
    write(path.join(vault, ".vault-mem/backups/offload/private.bak"), "private backup");
    write(path.join(vault, ".vault-mem/backups-report.md"), "safe");
    write(path.join(vault, "wiki/concepts/page.md"), "archive");
    const backup = ".vault-mem/backups/offload/private.bak";
    const cfg = config();
    cfg.pipeline.gitAutoPush = false;
    expect(gitCommit(cfg, "Archive changes")).toEqual({ committed: true, pushed: false });
    expect(git("ls-tree", "-r", "--name-only", "HEAD").trim().split("\n")).toEqual([".vault-mem/backups-report.md", "wiki/concepts/page.md"]);
    expect(git("status", "--porcelain", "-uall")).toContain(`?? ${backup}`);
    git("add", backup);
    write(path.join(vault, "wiki/concepts/page.md"), "archive update");
    expect(gitCommit(cfg, "Update archive").committed).toBe(true);
    expect(git("ls-tree", "-r", "--name-only", "HEAD")).not.toContain(backup);
  });
});
