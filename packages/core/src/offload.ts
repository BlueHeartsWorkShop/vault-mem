import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expandTilde, getMetaDir, type VaultMemConfig } from "./config.js";
import { recordEvent } from "./pipeline/events.js";
import { buildUnifiedDiff } from "./pipeline/review.js";
import { rebuildIndex } from "./pipeline/wiki-index.js";
import { createEmbedProvider } from "./providers/index.js";
import { redact } from "./redact.js";
import { buildIndex, detectCurrentProject } from "./search.js";
import { assertInsideVault, formatFrontmatter, safeWikiPath, slugify, writeAtomically } from "./vault.js";

export const MAX_OFFLOAD_FILE_BYTES = 2 * 1024 * 1024;
export const OFFLOAD_CATEGORIES = ["projects", "concepts", "decisions", "howto", "queries"] as const;

export type OffloadCategory = (typeof OFFLOAD_CATEGORIES)[number];
export type OffloadTarget = "wiki" | "raw";
export type OffloadSectionReason =
  | "exceeds-threshold" | "matched-section" | "all" | "below-threshold" | "pinned"
  | "already-offloaded" | "core-index" | "not-matched" | "empty";

export interface CoreSection {
  index: number;
  heading: string;
  level: number;
  rawHeadingLine: string;
  body: string;
  rawText: string;
  startLine: number;
  endLine: number;
  charCount: number;
  lineCount: number;
  hasKeepMarker: boolean;
  isAlreadyOffloaded: boolean;
  existingArchivalRel?: string;
}

export type CoreSegment = { kind: "static"; rawText: string } | { kind: "section"; section: CoreSection };

export interface ParsedCoreMarkdown {
  bom: string;
  eol: "\n" | "\r\n";
  preamble: string;
  sections: CoreSection[];
  headingLevel: 2 | 3;
  segments: CoreSegment[];
}

export interface OffloadPlanSection {
  section: CoreSection;
  action: "offload" | "keep" | "skip";
  reason: OffloadSectionReason;
  category?: OffloadCategory;
  targetRel?: string;
  title?: string;
  summary?: string;
  pointerMarkdown?: string;
  archivalContent?: string;
}

export interface OffloadStats {
  totalSections: number;
  offloadedCount: number;
  keptCount: number;
  skippedCount: number;
  originalChars: number;
  updatedChars: number;
  savedChars: number;
  savedPercent: number;
  originalLines: number;
  updatedLines: number;
  originalEstTokens: number;
  updatedEstTokens: number;
  savedEstTokens: number;
}

export interface OffloadOptions {
  apply?: boolean;
  sections?: string[];
  all?: boolean;
  force?: boolean;
  category?: OffloadCategory;
  target?: OffloadTarget;
  project?: string;
  tags?: string[];
  minChars?: number;
  minLines?: number;
  headingLevel?: 2 | 3;
  redactPii?: boolean;
  backupDir?: string;
  backupFile?: string;
  skipIndex?: boolean;
  today?: string;
  now?: Date;
}

interface FileIdentity {
  dev: number;
  ino: number;
  mode: number;
  sha1: string;
}

export interface OffloadPlan {
  sourcePath: string;
  sourceDisplay: string;
  vault: string;
  target: OffloadTarget;
  project?: string;
  backupPath: string | null;
  sections: OffloadPlanSection[];
  plannedPages: string[];
  originalContent: string;
  updatedContent: string;
  diff: string;
  stats: OffloadStats;
  originalStat: FileIdentity;
}

export type OffloadSectionResult = Pick<CoreSection,
  "index" | "heading" | "level" | "startLine" | "endLine" | "charCount" | "lineCount" | "existingArchivalRel"
> & Pick<OffloadPlanSection, "action" | "reason" | "category" | "targetRel" | "title" | "summary">;

export interface OffloadResult {
  applied: boolean;
  sourcePath: string;
  sourceDisplay: string;
  vault: string;
  target: OffloadTarget;
  project?: string;
  backupPath: string | null;
  writtenPages: string[];
  plannedPages: string[];
  sections: OffloadSectionResult[];
  diff: string;
  stats: OffloadStats;
  indexed: boolean;
  indexError?: string;
}

export interface RestoreOffloadOptions {
  apply?: boolean;
}

export interface RestoreOffloadResult {
  applied: boolean;
  targetPath: string;
  backupPath: string;
  diff: string;
  originalChars: number;
  restoredChars: number;
  changed: boolean;
}

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+|$)([^\r\n]*)$/;
const SETEXT_UNDERLINE = /^ {0,3}(?:=+|-+)[ \t]*$/;
const KEEP_MARKER = /<!--\s*vault-mem:(?:keep|pin)\b[^>]*-->/i;
const OFFLOADED_MARKER = /<!--\s*vault-mem:offloaded\b([^>]*)-->/i;
const CORE_INDEX = /^(?:core rules?|quick reference|archival index|vault pointers?|offloaded to vault-mem|index|핵심 규칙|빠른 참조)$/i;
const LINES = /[^\n]*\n|[^\n]+$/g;

type Fence = { char: string; length: number };

function nextFence(line: string, open: Fence | undefined): Fence | undefined {
  const match = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)$/.exec(line);
  if (!match) return open;
  const [, run, rest] = match;
  if (open) {
    return run[0] === open.char && run.length >= open.length && /^[ \t]*$/.test(rest) ? undefined : open;
  }
  return run[0] === "`" && rest.includes("`") ? undefined : { char: run[0], length: run.length };
}

export function parseCoreMarkdown(raw: string, headingLevel: 2 | 3 = 2): ParsedCoreMarkdown {
  const bom = raw.startsWith("\uFEFF") ? "\uFEFF" : "";
  const text = raw.slice(bom.length);
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.match(LINES) ?? [];
  const sections: CoreSection[] = [];
  const segments: CoreSegment[] = [];
  const frontmatterEnd = /^---[ \t]*\r?\n$/.test(lines[0] ?? "")
    ? lines.findIndex((line, index) => index > 0 && /^---[ \t]*(?:\r?\n)?$/.test(line))
    : -1;
  let fence: Fence | undefined;
  let start = 0;
  let heading: string | undefined;
  let markerLines: string[] = [];

  function closeSegment(end: number): void {
    if (end === start) return;
    const rawText = lines.slice(start, end).join("");
    if (heading === undefined) {
      segments.push({ kind: "static", rawText });
    } else {
      const rawHeadingLine = lines[start];
      const body = rawText.slice(rawHeadingLine.length);
      const trimmed = body.trim();
      // A marker cannot cross a '>', including the separator used for fenced examples.
      const comments = markerLines.join("").split(">").filter((chunk) => chunk.endsWith("--"));
      let offloaded: RegExpExecArray | null = null;
      for (const chunk of comments) {
        offloaded = OFFLOADED_MARKER.exec(chunk + ">");
        if (offloaded) break;
      }
      const rel = /(?:^|\s)rel\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(offloaded?.[1] ?? "");
      const section: CoreSection = {
        index: sections.length, heading, level: headingLevel, rawHeadingLine, body, rawText,
        startLine: start + 1, endLine: end, charCount: trimmed.length,
        lineCount: trimmed ? trimmed.split(/\r?\n/).length : 0,
        hasKeepMarker: comments.some((chunk) => KEEP_MARKER.test(chunk + ">")), isAlreadyOffloaded: Boolean(offloaded),
        existingArchivalRel: rel?.[1] ?? rel?.[2],
      };
      sections.push(section);
      segments.push({ kind: "section", section });
    }
    start = end;
    markerLines = [];
  }

  for (let i = frontmatterEnd + 1; i < lines.length; i++) {
    const line = lines[i].replace(/\r?\n$/, "");
    const wasFenced = Boolean(fence);
    fence = nextFence(line, fence);
    if (wasFenced || fence) {
      if (heading !== undefined && !wasFenced) markerLines.push(">");
      continue;
    }
    const match = HEADING.exec(line);
    if (match && (match[1].length === headingLevel || (heading !== undefined && match[1].length < headingLevel))) {
      closeSegment(i);
      heading = match[1].length === headingLevel
        ? match[2].replace(/(?:^|[ \t]+)#+[ \t]*$/, "").trim()
        : undefined;
    }
    if (heading !== undefined) markerLines.push(lines[i]);
  }
  closeSegment(lines.length);
  const first = segments[0];
  return { bom, eol, preamble: first?.kind === "static" ? first.rawText : "", sections, headingLevel, segments };
}

function resolveFilePath(input: string): string {
  if (!input.trim()) throw new Error("File path cannot be empty.");
  return path.resolve(expandTilde(input));
}

function readCoreFile(filePath: string) {
  const resolved = resolveFilePath(filePath);
  const stat = fs.lstatSync(resolved, { throwIfNoEntry: false });
  if (!stat) throw new Error(`File not found: ${resolved}`);
  if (stat.isSymbolicLink()) throw new Error(`File is a symbolic link: ${resolved}`);
  if (!stat.isFile()) throw new Error(`Expected a regular file: ${resolved}`);

  const realPath = fs.realpathSync(resolved);
  const fd = fs.openSync(resolved, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
  try {
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino) {
      throw new Error(`File changed while opening: ${resolved}`);
    }
    const tooLarge = () => new Error(`File exceeds the 2 MiB offload limit: ${resolved}`);
    if (opened.size > MAX_OFFLOAD_FILE_BYTES) throw tooLarge();
    const buffer = Buffer.allocUnsafe(MAX_OFFLOAD_FILE_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      const count = fs.readSync(fd, buffer, length, buffer.length - length, null);
      if (count === 0) break;
      length += count;
    }
    if (length > MAX_OFFLOAD_FILE_BYTES) throw tooLarge();
    const data = buffer.subarray(0, length);
    const after = fs.fstatSync(fd);
    if (after.size !== length || after.mtimeMs !== opened.mtimeMs || after.ctimeMs !== opened.ctimeMs) {
      throw new Error(`File changed while reading: ${resolved}`);
    }
    let content: string;
    try {
      content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data);
    } catch {
      throw new Error(`File must contain valid UTF-8: ${resolved}`);
    }
    return {
      path: resolved, realPath, content,
      stat: { dev: opened.dev, ino: opened.ino, mode: opened.mode, sha1: sha1(data) },
    };
  } finally {
    fs.closeSync(fd);
  }
}

function sha1(input: string | Buffer): string {
  return createHash("sha1").update(input).digest("hex");
}

function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function sourceDisplayPath(source: string): string {
  let dir = path.dirname(source);
  while (true) {
    if (fs.existsSync(path.join(dir, ".git"))) return path.relative(dir, source).split(path.sep).join("/");
    const parent = path.dirname(dir);
    if (parent === dir) return path.basename(source);
    dir = parent;
  }
}

function validateOptions(options: OffloadOptions) {
  const { category, target = "wiki", headingLevel = 2, minChars = 400, minLines = 12,
    today = new Date().toISOString().slice(0, 10) } = options;
  if (category !== undefined && !OFFLOAD_CATEGORIES.includes(category)) {
    throw new Error(`Invalid offload category: ${category}`);
  }
  if (target !== "wiki" && target !== "raw") throw new Error("Offload target must be wiki or raw.");
  if (headingLevel !== 2 && headingLevel !== 3) throw new Error("Heading level must be 2 or 3.");
  for (const [name, value] of [["minChars", minChars], ["minLines", minLines]] as const) {
    if (!Number.isInteger(value) || value < 0) throw new Error(`${name} must be a non-negative integer.`);
  }
  if (options.backupDir !== undefined && options.backupFile !== undefined) {
    throw new Error("backupDir and backupFile are mutually exclusive.");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error("today must use YYYY-MM-DD.");
  return { target, headingLevel, minChars, minLines, today };
}

function normalizeHeading(value: string): string {
  return value.trim().normalize("NFC").toLowerCase();
}

function selectSection(
  section: CoreSection, patterns: string[], options: OffloadOptions, minChars: number, minLines: number,
): OffloadPlanSection {
  const keep = (reason: OffloadSectionReason): OffloadPlanSection => ({ section, action: "keep", reason });
  if (section.isAlreadyOffloaded) return { section, action: "skip", reason: "already-offloaded" };
  if (!section.charCount) return keep("empty");
  const heading = normalizeHeading(section.heading);
  if (options.sections?.length) {
    if (!patterns.some((pattern) => heading.includes(pattern))) return keep("not-matched");
    if (section.hasKeepMarker && !options.force) return keep("pinned");
    return { section, action: "offload", reason: "matched-section" };
  }
  if (section.hasKeepMarker) return keep("pinned");
  if (options.all) return { section, action: "offload", reason: "all" };
  if (CORE_INDEX.test(heading)) return keep("core-index");
  if (section.charCount >= minChars || section.lineCount >= minLines) {
    return { section, action: "offload", reason: "exceeds-threshold" };
  }
  return keep("below-threshold");
}

function inferCategory(section: CoreSection): OffloadCategory {
  const text = `${section.heading}\n${section.body}`;
  if (/\b(decision|decisions|adr|architecture|trade-?off|rationale|why we)\b|결정|아키텍처/i.test(text)) return "decisions";
  if (/\b(how-?to|runbook|troubleshoot(?:ing)?|setup|install(?:ation)?|deploy(?:ment)?|workflow|debugging|build|release)\b|가이드|설정|트러블슈팅|빌드|배포|실행/i.test(text)) return "howto";
  if (/\b(project|roadmap|backlog|milestone|repo(?:sitory)?)\b|프로젝트|로드맵|백로그/i.test(text)) return "projects";
  return "concepts";
}

function buildSectionSummary(body: string, title: string, pii: boolean): string {
  let fence: Fence | undefined;
  let inComment = false;
  let summary = title;
  const lines = body.split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    if (!inComment) {
      const wasFenced = Boolean(fence);
      fence = nextFence(line, fence);
      if (wasFenced || fence) continue;
    }
    let clean = "";
    let offset = 0;
    while (offset < line.length) {
      const marker = line.indexOf(inComment ? "-->" : "<!--", offset);
      if (marker < 0) {
        if (!inComment) clean += line.slice(offset);
        break;
      }
      if (!inComment) clean += line.slice(offset, marker);
      offset = marker + (inComment ? 3 : 4);
      inComment = !inComment;
    }
    if (HEADING.test(clean) || SETEXT_UNDERLINE.test(clean) || SETEXT_UNDERLINE.test(lines[index + 1] ?? "")) continue;
    clean = clean.trim()
      .replace(/^(?:>[ \t]*|(?:[-+*]|\d+[.)])[ \t]+)+/, "")
      .replace(/\[([^\[\]]+)\]\([^()]*\)/g, "$1")
      .replace(/\*\*|__|`+/g, "")
      .replace(/\s+/g, " ").trim();
    if (clean) {
      summary = redact(clean, { pii });
      break;
    }
  }
  summary = summary.replace(/\s+/g, " ").trim();
  return summary.length <= 140 ? summary : `${summary.slice(0, 139).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…`;
}

// Leave space for the date, collision suffix and atomic writer's temporary filename.
function boundSlug(slug: string, maxChars: number): string {
  let length = 0;
  let result = "";
  for (const char of Array.from(slug).slice(0, maxChars)) {
    length += Buffer.byteLength(char);
    if (length > 185) break;
    result += char;
  }
  return result.replace(/-+$/, "");
}

function availablePage(vault: string, prefix: string, slug: string, used: Set<string>, index: number): string {
  for (let attempt = 1; ; attempt++) {
    const suffix = attempt === 1 ? "" : attempt <= 99 ? `-${attempt}` : `-${sha1(`${index}:${attempt}`).slice(0, 10)}`;
    const rel = `${prefix}${slug}${suffix}.md`;
    if (used.has(rel) || fs.lstatSync(path.join(vault, rel), { throwIfNoEntry: false })) continue;
    if (rel.startsWith("wiki/") && safeWikiPath(rel) !== rel) throw new Error(`Invalid wiki path: ${rel}`);
    if (fs.existsSync(vault)) assertInsideVault(vault, path.join(vault, rel));
    used.add(rel);
    return rel;
  }
}

function buildPointer(section: CoreSection, rel: string, title: string, summary: string, target: OffloadTarget, today: string) {
  const eol = section.rawHeadingLine.endsWith("\r\n") ? "\r\n" : "\n";
  const tail = section.rawText.slice(section.rawText.trimEnd().length);
  const trailingLines = /\r?\n[\s\S]*$/.exec(tail)?.[0] ?? "";
  const hint = title.replace(/["\\$`]/g, "\\$&");
  const ticks = hint.includes("`") ? "``" : "`";
  const retrieve = target === "wiki"
    ? `\`vault-mem page ${rel}\` (or ${ticks}vault-mem search "${hint}" --compact${ticks})`
    : `\`vault-mem compile\` (raw source saved at \`${rel}\`)`;
  const body = [
    `<!-- vault-mem:offloaded rel="${rel}" date="${today}" -->`,
    `> Archived to \`${rel}\` — ${summary}`,
    `> Retrieve: ${retrieve}`,
  ].join(eol);
  return section.rawHeadingLine + body + trailingLines;
}

function checkVault(vault: string): boolean {
  const stat = fs.lstatSync(vault, { throwIfNoEntry: false });
  if (stat?.isSymbolicLink()) throw new Error(`Vault is a symbolic link: ${vault}`);
  if (stat && !stat.isDirectory()) throw new Error(`Vault must be a directory: ${vault}`);
  return Boolean(stat);
}

// Resolve existing parents too, so an alias cannot place a backup among tracked vault files.
function projectedRealPath(file: string): string {
  const missing: string[] = [];
  while (!fs.lstatSync(file, { throwIfNoEntry: false })) {
    missing.push(path.basename(file));
    file = path.dirname(file);
  }
  return path.join(fs.realpathSync(file), ...missing.reverse());
}

function checkBackupLocation(vault: string, candidate: string, isDir: boolean): string {
  const stat = fs.lstatSync(candidate, { throwIfNoEntry: false });
  if (stat?.isSymbolicLink()) throw new Error(`Backup path is a symbolic link: ${candidate}`);
  if (stat && !(isDir ? stat.isDirectory() : stat.isFile())) {
    throw new Error(`Invalid backup ${isDir ? "directory" : "file"}: ${candidate}`);
  }
  const real = projectedRealPath(candidate);
  const realVault = projectedRealPath(vault);
  if (isInside(vault, candidate) || isInside(realVault, real)) {
    const protectedDir = path.join(getMetaDir(realVault), "backups");
    if (!isInside(protectedDir, real) || (!isDir && (real === protectedDir || real === path.join(protectedDir, ".gitignore")))) {
      throw new Error("Backups inside the vault must be stored under .vault-mem/backups/.");
    }
    if (fs.existsSync(vault)) {
      return assertInsideVault(vault, isInside(vault, candidate) ? candidate : path.join(vault, path.relative(realVault, real)));
    }
  }
  return real;
}

function backupCandidate(file: string, suffix: string): string {
  const { dir, name, ext } = path.parse(file);
  return path.join(dir, `${name}${suffix}${ext}`);
}

function nextBackupCandidate(base: string, attempt: number): string {
  if (attempt === 1) return base;
  return backupCandidate(base, attempt <= 99 ? `-${attempt}` : `-${randomUUID().slice(0, 8)}`);
}

function planBackup(vault: string, source: ReturnType<typeof readCoreFile>, options: OffloadOptions, needed: boolean): string | null {
  if (options.backupFile !== undefined) {
    const file = resolveFilePath(options.backupFile);
    if (checkBackupLocation(vault, file, false) === source.realPath) {
      throw new Error("Backup file must differ from the Core file.");
    }
    if (needed && fs.existsSync(file) && !options.force) throw new Error(`Backup file already exists: ${file}`);
    return needed ? file : null;
  }
  const dir = options.backupDir !== undefined
    ? resolveFilePath(options.backupDir)
    : path.join(getMetaDir(vault), "backups", "offload");
  if (needed || options.backupDir !== undefined) checkBackupLocation(vault, dir, true);
  if (!needed) return null;
  const compactTs = (options.now ?? new Date()).toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
  const slug = boundSlug(slugify(path.parse(source.path).name, 60), 60);
  const base = path.join(dir, `${compactTs}-${slug}-${source.stat.sha1.slice(0, 8)}.bak`);
  for (let attempt = 1; ; attempt++) {
    const file = nextBackupCandidate(base, attempt);
    if (!fs.lstatSync(file, { throwIfNoEntry: false })) return file;
  }
}

function countLines(content: string): number {
  return (content.match(LINES) ?? []).length;
}

function offloadStats(original: string, updated: string, sections: OffloadPlanSection[]): OffloadStats {
  const originalChars = original.length;
  const updatedChars = updated.length;
  const savedChars = originalChars - updatedChars;
  const originalEstTokens = Math.ceil(originalChars / 4);
  const updatedEstTokens = Math.ceil(updatedChars / 4);
  return {
    totalSections: sections.length,
    offloadedCount: sections.filter(({ action }) => action === "offload").length,
    keptCount: sections.filter(({ action }) => action === "keep").length,
    skippedCount: sections.filter(({ action }) => action === "skip").length,
    originalChars, updatedChars, savedChars,
    savedPercent: originalChars ? Number((100 * savedChars / originalChars).toFixed(1)) : 0,
    originalLines: countLines(original), updatedLines: countLines(updated),
    originalEstTokens, updatedEstTokens, savedEstTokens: originalEstTokens - updatedEstTokens,
  };
}

export function planOffload(cfg: VaultMemConfig, filePath: string, options: OffloadOptions = {}): OffloadPlan {
  const { target, headingLevel, minChars, minLines, today } = validateOptions(options);
  const vault = path.resolve(expandTilde(cfg.vault));
  const source = readCoreFile(filePath);
  const vaultExists = checkVault(vault);
  if (isInside(vault, source.path) || (vaultExists && isInside(fs.realpathSync(vault), source.realPath))) {
    throw new Error("Core file must be outside the vault.");
  }
  const sourceDisplay = sourceDisplayPath(source.path);
  const pii = options.redactPii ?? cfg.ingestors.redactPii ?? false;
  const project = redact(options.project?.trim() || detectCurrentProject(path.dirname(source.path)) || "", { pii }).trim() || undefined;
  const projectSlug = project && project.toLowerCase() !== "general" ? slugify(project, 30) : "";
  const tags = [...new Set(["offloaded", "core-memory", ...(options.tags ?? []).map((tag) => redact(tag, { pii }).trim()).filter(Boolean)])];
  const parsed = parseCoreMarkdown(source.content, headingLevel);
  const usedRels = new Set<string>();
  const patterns = (options.sections ?? []).map(normalizeHeading).filter(Boolean);
  const sections = parsed.sections.map((section): OffloadPlanSection => {
    const selection = selectSection(section, patterns, options, minChars, minLines);
    if (selection.action !== "offload") return selection;

    const category = options.category ?? inferCategory(section);
    const title = redact(section.heading, { pii }).trim() || "Untitled";
    const body = redact(section.body, { pii });
    const summary = buildSectionSummary(body, title, pii);
    const baseSlug = slugify(title, 60);
    const slug = projectSlug && baseSlug !== projectSlug && !baseSlug.startsWith(`${projectSlug}-`)
      ? boundSlug(`${projectSlug}-${baseSlug}`, 80)
      : boundSlug(baseSlug, 60);
    const prefix = target === "wiki" ? `wiki/${category}/` : `raw/remote/${today}-`;
    const targetRel = availablePage(vault, prefix, slug, usedRels, section.index);
    const common = { title, summary, project, tags, source: "core_offload", source_file: sourceDisplay };
    const frontmatter = target === "wiki"
      ? { ...common, category, status: "active", created: today, updated: today }
      : { ...common, date: today };
    return {
      ...selection, category, targetRel, title, summary,
      pointerMarkdown: buildPointer(section, targetRel, title, summary, target, today),
      archivalContent: `${formatFrontmatter(frontmatter)}\n# ${title}\n\n${body.trim()}\n`,
    };
  });

  const updatedContent = parsed.bom + parsed.segments.map((segment) => segment.kind === "static"
    ? segment.rawText
    : sections[segment.section.index].pointerMarkdown ?? segment.section.rawText).join("");
  const stats = offloadStats(source.content, updatedContent, sections);
  return {
    sourcePath: source.path, sourceDisplay, vault, target, project,
    backupPath: planBackup(vault, source, options, stats.offloadedCount > 0),
    sections, plannedPages: [...usedRels],
    originalContent: source.content, updatedContent, originalStat: source.stat,
    diff: buildUnifiedDiff(source.content, updatedContent, sourceDisplay), stats,
  };
}

function writeBackup(plan: OffloadPlan, file: string, options: OffloadOptions): string {
  const vaultBackupDir = path.join(getMetaDir(plan.vault), "backups");
  const realBackupDir = path.join(getMetaDir(fs.realpathSync(plan.vault)), "backups");
  const destination = checkBackupLocation(plan.vault, file, false);
  if (isInside(realBackupDir, destination)) {
    const dir = assertInsideVault(plan.vault, vaultBackupDir);
    const ignore = assertInsideVault(plan.vault, path.join(vaultBackupDir, ".gitignore"));
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(ignore)) {
      try {
        writeAtomically(ignore, "*\n", 0o644, { exclusive: true });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      }
    }
  }
  for (let attempt = 1; ; attempt++) {
    const candidate = nextBackupCandidate(file, attempt);
    try {
      const backup = checkBackupLocation(plan.vault, candidate, false);
      if (backup === fs.realpathSync(plan.sourcePath)) throw new Error("Backup file must differ from the Core file.");
      writeAtomically(backup, plan.originalContent, 0o600, { exclusive: !(options.backupFile && options.force) });
      return candidate;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      if (options.backupFile) throw new Error(`Backup file already exists: ${candidate}`, { cause: err });
    }
  }
}

function verifyUnchanged(file: string, expected: FileIdentity): string {
  try {
    const current = readCoreFile(file);
    if (current.stat.dev === expected.dev && current.stat.ino === expected.ino && current.stat.sha1 === expected.sha1) {
      return current.realPath;
    }
  } catch (err) {
    throw new Error(`Core file changed before it could be updated: ${file}`, { cause: err });
  }
  throw new Error(`Core file changed before it could be updated: ${file}`);
}

function toSectionResult(entry: OffloadPlanSection): OffloadSectionResult {
  const { index, heading, level, startLine, endLine, charCount, lineCount, existingArchivalRel } = entry.section;
  const { action, reason, category, targetRel, title, summary } = entry;
  return { index, heading, level, startLine, endLine, charCount, lineCount, action, reason, category, targetRel, title, summary, existingArchivalRel };
}

export async function offloadCoreFile(cfg: VaultMemConfig, filePath: string, options: OffloadOptions = {}): Promise<OffloadResult> {
  const plan = planOffload(cfg, filePath, options);
  const { sourcePath, sourceDisplay, vault, target, project, backupPath, plannedPages, diff, stats } = plan;
  const result: OffloadResult = {
    applied: false, sourcePath, sourceDisplay, vault, target, project, backupPath,
    plannedPages, writtenPages: [], sections: plan.sections.map(toSectionResult), diff, stats, indexed: false,
  };
  if (!options.apply || backupPath === null) return result;

  if (Buffer.byteLength(plan.updatedContent) > MAX_OFFLOAD_FILE_BYTES) {
    throw new Error("Offload would exceed the 2 MiB Core file limit.");
  }
  checkVault(vault);
  fs.mkdirSync(vault, { recursive: true });
  result.backupPath = writeBackup(plan, backupPath, options);
  for (const { targetRel, archivalContent } of plan.sections) {
    if (!targetRel || archivalContent === undefined) continue;
    const file = assertInsideVault(vault, path.join(vault, targetRel));
    try {
      writeAtomically(file, archivalContent, 0o644, { exclusive: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      throw new Error(`Archival page already exists: ${targetRel}. Run offload again to choose a new path.`, { cause: err });
    }
    result.writtenPages.push(targetRel);
  }
  const source = verifyUnchanged(sourcePath, plan.originalStat);
  writeAtomically(source, plan.updatedContent, plan.originalStat.mode & 0o777 || 0o644);
  result.applied = true;

  recordEvent(vault, {
    level: "info", job: "offload", message: `Offloaded ${result.writtenPages.length} section(s) from ${sourceDisplay}`,
    data: { source: sourceDisplay, target, writtenPages: result.writtenPages, savedChars: stats.savedChars },
  });
  if (target === "wiki" && !options.skipIndex) {
    try {
      rebuildIndex({ ...cfg, vault });
      const provider = createEmbedProvider(cfg);
      const index = await buildIndex(vault, {
        tokenizer: cfg.tokenizer,
        embed: provider ? { enabled: true, model: provider.model, embedFn: (inputs) => provider.embed(inputs) } : undefined,
      });
      result.indexError = index.embedError;
      result.indexed = !index.embedError;
    } catch (err) {
      result.indexError = err instanceof Error ? err.message : String(err);
    }
  }
  return result;
}

export function restoreOffloadBackup(
  targetPath: string, backupPath: string, options: RestoreOffloadOptions = {},
): RestoreOffloadResult {
  const current = readCoreFile(targetPath);
  const backup = readCoreFile(backupPath);
  const diff = buildUnifiedDiff(current.content, backup.content, path.basename(current.path));
  const changed = current.content !== backup.content;
  const applied = options.apply === true && changed;
  if (applied) {
    const target = verifyUnchanged(current.path, current.stat);
    writeAtomically(target, backup.content, current.stat.mode & 0o777 || 0o644);
  }
  return {
    applied, targetPath: current.path, backupPath: backup.path, diff,
    originalChars: current.content.length, restoredChars: backup.content.length, changed,
  };
}

export function formatOffloadResult(result: OffloadResult): string {
  const { stats } = result;
  const lines = [
    result.applied ? "Offload applied" : "Offload preview",
    `Source: ${result.sourceDisplay}`,
    `Vault: ${result.vault}`,
    `Backup: ${result.backupPath ?? "(none)"}`,
    `Sections: ${stats.offloadedCount} offload, ${stats.keptCount} keep, ${stats.skippedCount} skip`,
    `Size: ${stats.originalChars} → ${stats.updatedChars} characters, ${stats.originalLines} → ${stats.updatedLines} lines`,
    `Savings: ${stats.savedChars} characters (${stats.savedPercent.toFixed(1)}%), ${stats.savedEstTokens} estimated tokens`,
  ];
  for (const section of result.sections) {
    const rel = section.targetRel ?? section.existingArchivalRel;
    lines.push(`- ${section.heading} (lines ${section.startLine}–${section.endLine}): ${section.action} (${section.reason})${rel ? ` → ${rel}` : ""}`);
  }
  if (result.indexed) lines.push("Search index updated.");
  if (result.indexError) lines.push(`Search indexing failed: ${result.indexError}`);
  lines.push("", result.diff.replace(/\n$/, "") || "No changes.");
  if (result.applied) lines.push("", "Tip: Use --restore <backup-file> --apply to restore the Core file.");
  else if (result.backupPath) lines.push("", "Tip: Add --apply to write the backup, archival pages, and Core pointers.");
  return lines.join("\n");
}

export function formatRestoreOffloadResult(result: RestoreOffloadResult): string {
  const lines = [
    result.applied ? "Restore applied" : "Restore preview",
    `Source: ${result.targetPath}`,
    `Backup: ${result.backupPath}`,
    `Size: ${result.originalChars} → ${result.restoredChars} characters`,
    "",
    result.diff.replace(/\n$/, "") || "No changes.",
  ];
  if (!result.applied && result.changed) lines.push("", "Tip: Add --apply to restore the Core file.");
  return lines.join("\n");
}
