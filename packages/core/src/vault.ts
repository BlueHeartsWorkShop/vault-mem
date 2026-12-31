import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type { Dirent } from "node:fs";
import path from "node:path";
import { expandTilde } from "./config.js";
import { getMessages } from "./i18n/index.js";
import type { Locale } from "./i18n/index.js";
import { isIgnored } from "./redact.js";

export type Frontmatter = Record<string, unknown>;

export function writeAtomically(
  file: string, content: string, mode = 0o644, { exclusive = false } = {},
): void {
  const dir = path.dirname(file);
  if (mode === 0o600) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  } else {
    mkdirSync(dir, { recursive: true });
  }
  const temp = path.join(dir, `.${path.basename(file)}-${randomUUID()}.tmp`);
  const fd = openSync(temp, "wx", mode);
  try {
    try {
      writeFileSync(fd, content, "utf8");
    } finally {
      closeSync(fd);
    }
    if (exclusive) linkSync(temp, file);
    else renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeTagItem(tag: string): string {
  const trimmed = tag.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    try {
      return String(JSON.parse(trimmed));
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function parseFrontmatterList(rawHeader: string, key: string, fieldValue = ""): string[] {
  const blockRegex = new RegExp(
    `^${escapeRegex(key)}:[ \\t]*\\r?\\n((?:[ \\t]*-[ \\t]+[^\\r\\n]+(?:\\r?\\n|$))+)`,
    "m",
  );
  const blockMatch = blockRegex.exec(rawHeader);
  if (blockMatch) {
    return [...blockMatch[1].matchAll(/^[ \t]*-[ \t]+(.+)$/gm)]
      .map((match) => normalizeTagItem(match[1]))
      .filter(Boolean);
  }
  const raw = fieldValue.trim();
  if (!raw) return [];
  let items: string[] = [];
  if (raw.startsWith("[") && raw.endsWith("]")) {
    items = raw.slice(1, -1).match(/\s*(?:"(?:\\.|[^"\\])*"|'[^']*'|[^,]+)/g) ?? [];
  } else {
    items = key === "tags" ? raw.split(/[,\s]+/) : raw.split(",");
  }
  return items.map((item) => normalizeTagItem(item)).filter(Boolean);
}

export function parseTags(rawHeader: string, tagValue = ""): string[] {
  return parseFrontmatterList(rawHeader, "tags", tagValue);
}

export function parseFrontmatter(text: string): { data: Record<string, string>; body: string } {
  const normalized = text.replace(/^\uFEFF/, "");
  const match = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(normalized);
  if (!match) return { data: Object.create(null) as Record<string, string>, body: normalized };

  const data = Object.create(null) as Record<string, string>;
  const lines = (match[1] ?? "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim();
    if (!key) continue;
    let value = line.slice(colon + 1).trim();
    if ((key === "tags" || key === "aliases") && value === "") {
      const blockItems: string[] = [];
      while (i + 1 < lines.length) {
        const nextLine = lines[i + 1];
        const itemMatch = /^[ \t]+-[ \t]+(.+)$/.exec(nextLine);
        if (!itemMatch) break;
        blockItems.push(itemMatch[1].trim());
        i++;
      }
      if (blockItems.length > 0) {
        data[key] = `[${blockItems.join(", ")}]`;
        continue;
      }
    }
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    data[key] = value;
  }

  return { data, body: normalized.slice(match[0].length) };
}

function formatScalar(value: string | number | boolean): string {
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value === "") return '""';
  const needsQuotes =
    /^\s|\s$/.test(value) ||
    value.includes("\n") ||
    value.includes("\r") ||
    /:\s/.test(value) ||
    /^[#&*!|>'"%@`{}\[\],-]/.test(value);
  return needsQuotes ? JSON.stringify(value) : value;
}

export function formatFrontmatter(
  data: Record<string, string | string[] | number | boolean | undefined>,
): string {
  const lines: string[] = ["---"];
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue;
    if (/[\r\n:]/.test(key) || !key.trim()) {
      throw new Error(`Invalid frontmatter key: ${JSON.stringify(key)}`);
    }
    if (Array.isArray(value)) {
      lines.push(`${key}: [${value.map((item) => formatScalar(item)).join(", ")}]`);
    } else {
      lines.push(`${key}: ${formatScalar(value)}`);
    }
  }
  lines.push("---");
  return `${lines.join("\n")}\n`;
}

export function updateFrontmatter(
  raw: string,
  fields: Record<string, string | string[] | number | boolean | undefined>,
): string {
  const { body } = parseFrontmatter(raw);
  const bom = raw.startsWith("\uFEFF") ? "\uFEFF" : "";
  const header = raw.slice(bom.length, raw.length - body.length);
  const eol = (header || body).includes("\r\n") ? "\r\n" : "\n";
  const formatted = formatFrontmatter(fields).trimEnd().split("\n").slice(1, -1);
  if (!header) return `${bom}${["---", ...formatted, "---", ""].join(eol)}${body}`;

  const replacements = new Map(formatted.map((line) => [line.slice(0, line.indexOf(":")), line]));
  const lines = header.trimEnd().split(/\r?\n/);
  const result = [lines[0]];
  let skippingBlockList = false;
  for (const line of lines.slice(1, -1)) {
    if (skippingBlockList && /^[ \t]+-[ \t]+/.test(line)) {
      continue;
    }
    skippingBlockList = false;
    const key = /^([^\s:#][^:]*):/.exec(line)?.[1].trim();
    if (key && Object.hasOwn(fields, key)) {
      const replacement = replacements.get(key);
      if (replacement) result.push(replacement);
      replacements.delete(key);
      if (/^[^\s:#][^:]*:[ \t]*$/.test(line)) {
        skippingBlockList = true;
      }
    } else {
      result.push(line);
    }
  }
  result.push(...replacements.values(), lines.at(-1)!);
  return bom + result.join(eol) + (header.endsWith("\n") ? eol : "") + body;
}

export function slugify(input: string, maxLen = 80): string {
  const normalized = input.normalize("NFC").toLowerCase();
  let slug = normalized
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (maxLen > 0) {
    const chars = Array.from(slug);
    if (chars.length > maxLen) {
      slug = chars.slice(0, maxLen).join("");
    }
  }
  slug = slug.replace(/-+$/g, "").replace(/^-+/g, "");
  return slug || "note";
}

export function safeWikiPath(rel: string): string | null {
  if (!rel || rel.includes("\0")) return null;
  const normalizedSlashes = rel.replace(/\\/g, "/").trim();
  if (!normalizedSlashes) return null;
  if (
    normalizedSlashes.startsWith("/") ||
    /^[A-Za-z]:/.test(normalizedSlashes) ||
    normalizedSlashes.startsWith("~")
  ) {
    return null;
  }
  const segments = normalizedSlashes.split("/");
  if (segments.some((segment) => segment === "..")) return null;
  const normalized = path.posix.normalize(normalizedSlashes);
  if (normalized === "." || normalized.startsWith("../")) return null;
  if (!normalized.startsWith("wiki/")) return null;
  if (!normalized.endsWith(".md")) return null;
  if (normalized === "wiki/.md" || normalized === "wiki/") return null;
  const innerSegments = normalized.split("/");
  if (innerSegments.some((segment) => segment === ".." || segment === "")) return null;
  if (innerSegments.length < 2) return null;
  return normalized;
}

function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

export function assertInsideVault(vaultDir: string, targetPath: string): string {
  const vault = path.resolve(vaultDir);
  const target = path.resolve(targetPath);
  if (!isInside(vault, target)) throw new Error(`Path escapes vault: ${target}`);
  if (lstatSync(vault).isSymbolicLink()) throw new Error(`Vault is a symbolic link: ${vault}`);

  const root = realpathSync(vault);
  const segments = path.relative(vault, target).split(path.sep).filter(Boolean);
  let ancestor = root;
  for (const [index, segment] of segments.entries()) {
    const next = path.join(ancestor, segment);
    const stat = lstatSync(next, { throwIfNoEntry: false });
    if (!stat) return path.join(ancestor, ...segments.slice(index));
    if (stat.isSymbolicLink()) throw new Error(`Path is a symbolic link: ${next}`);
    ancestor = realpathSync(next);
    if (!isInside(root, ancestor)) throw new Error(`Path escapes vault: ${target}`);
  }
  return ancestor;
}

export function walkMarkdown(
  rootDir: string,
  baseDir?: string,
  ignorePatterns: string[] = [],
): string[] {
  const root = path.resolve(rootDir);
  const base = path.resolve(baseDir ?? rootDir);
  const results: string[] = [];
  let realRoot: string;
  try {
    realRoot = assertInsideVault(isInside(base, root) ? base : root, root);
  } catch {
    return results;
  }

  const walk = (dir: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      const rel = path.relative(base, full).split(path.sep).join("/");
      if (isIgnored(rel, ignorePatterns)) continue;
      try {
        if (!isInside(realRoot, realpathSync(full))) continue;
      } catch {
        continue;
      }
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
        results.push(rel);
      }
    }
  };

  walk(root);
  return results.sort();
}

export interface InitVaultOptions {
  locale?: Locale;
  initGit?: boolean;
}

export interface InitVaultResult {
  vault: string;
  created: string[];
  gitInitialized: boolean;
}

const VAULT_DIRS = [
  "raw/articles",
  "raw/attachments",
  "raw/sessions",
  "raw/remote",
  "wiki/projects",
  "wiki/concepts",
  "wiki/decisions",
  "wiki/howto",
  "wiki/queries",
  "outputs/reports",
  ".vault-mem",
];

const GITIGNORE = [
  ".vault-mem/backups/",
  ".vault-mem/search.db*",
  ".vault-mem/job.lock",
  ".vault-mem/review.lock",
  ".obsidian/workspace*.json",
  "",
].join("\n");

export function initVault(vaultDir: string, options?: InitVaultOptions): InitVaultResult {
  const vault = path.resolve(expandTilde(vaultDir));
  const messages = getMessages(options?.locale ?? "en");
  const created: string[] = [];

  if (lstatSync(vault, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(`Vault is a symbolic link: ${vault}`);
  }
  mkdirSync(vault, { recursive: true });

  for (const dir of VAULT_DIRS) {
    const full = assertInsideVault(vault, path.join(vault, dir));
    if (!existsSync(full)) {
      mkdirSync(full, { recursive: true });
      created.push(dir);
    }
  }

  const files: Array<[string, string]> = [
    ["VAULT.md", messages.vaultGuide.endsWith("\n") ? messages.vaultGuide : `${messages.vaultGuide}\n`],
    ["index.md", `# ${messages.indexTitle}\n\n${messages.indexIntro}\n`],
    ["log.md", `# ${messages.logTitle}\n\n`],
    [".gitignore", GITIGNORE],
  ];

  for (const [name, content] of files) {
    const full = assertInsideVault(vault, path.join(vault, name));
    if (!existsSync(full)) {
      writeFileSync(full, content, { encoding: "utf8", flag: "wx" });
      created.push(name);
    }
  }

  let gitInitialized = false;
  if (options?.initGit && !existsSync(assertInsideVault(vault, path.join(vault, ".git")))) {
    let result = spawnSync("git", ["init", "-b", "main"], {
      cwd: vault,
      stdio: "ignore",
    });
    if (result.status !== 0) {
      result = spawnSync("git", ["init"], { cwd: vault, stdio: "ignore" });
    }
    gitInitialized = result.status === 0;
  }

  return { vault, created, gitInitialized };
}
