import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expandTilde, getMetaDir } from "./config.js";
import { getMeta } from "./db.js";
import { isIgnored, loadIgnorePatterns } from "./redact.js";
import {
  assertInsideVault,
  parseFrontmatter,
  parseFrontmatterList,
  safeWikiPath,
  walkMarkdown,
} from "./vault.js";

export type LinkKind = "wikilink" | "superseded_by";

export interface LinkEdge {
  fromRel: string;
  toRel: string;
  kind: LinkKind;
}

export interface PageLink {
  rel: string;
  title: string;
  category: string;
  status: string;
  kind: LinkKind;
}

export interface PageLinksResult {
  backlinks: PageLink[];
  outgoingLinks: PageLink[];
}

export interface LinkResolver {
  resolve(rawTarget: string): string | undefined;
}

export function extractWikilinks(body: string): string[] {
  const lines: string[] = [];
  let fence: string | undefined;
  for (const line of body.split(/\r\n?|\n/)) {
    const marker = /^[ \t]*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker?.[1].startsWith(fence) && !marker[2].trim()) fence = undefined;
      continue;
    }
    if (marker && (marker[1][0] === "~" || !marker[2].includes("`"))) {
      fence = marker[1];
      continue;
    }
    lines.push(line);
  }

  const text = lines.join("\n").replace(/`[^`\r\n]+`/g, "");
  const targets = new Set<string>();
  for (const match of text.matchAll(/\[\[([^\]|#\r\n]+)(?:#[^\]|\r\n]*)?(?:\|[^\]\r\n]*)?\]\]/g)) {
    const target = match[1].trim();
    if (target) targets.add(target);
  }
  return [...targets];
}

function pageTitle(rel: string, data: Record<string, string>, body: string): string {
  return (
    data.title?.trim() ||
    /^#[ \t]+(.+?)[ \t]*$/m.exec(body)?.[1].trim() ||
    path.posix.basename(rel, ".md")
  );
}

export function createLinkResolver(pages: Iterable<{ rel: string; content: string }>): LinkResolver {
  const byRel = new Map<string, string>();
  const byStem = new Map<string, string>();
  const byTitle = new Map<string, string>();
  const byAlias = new Map<string, string>();
  const add = (lookup: Map<string, string>, key: string, rel: string): void => {
    const norm = key.normalize("NFC").trim().toLowerCase();
    if (norm && !lookup.has(norm)) lookup.set(norm, rel);
  };

  for (const { rel, content } of pages) {
    const { data, body } = parseFrontmatter(content);
    const header = content.slice(0, content.length - body.length);
    const shortRel = rel.replace(/^wiki\//, "");
    for (const key of [rel, rel.replace(/\.md$/i, ""), shortRel, shortRel.replace(/\.md$/i, "")]) {
      add(byRel, key, rel);
    }
    add(byStem, path.posix.basename(rel).replace(/\.md$/i, ""), rel);
    add(byTitle, pageTitle(rel, data, body), rel);
    for (const alias of parseFrontmatterList(header, "aliases", data.aliases ?? "")) {
      add(byAlias, alias, rel);
    }
  }

  return {
    resolve(rawTarget) {
      let target = rawTarget.trim();
      const quote = target[0];
      if (target.length >= 2 && (quote === "'" || quote === '"') && target.endsWith(quote)) {
        target = target.slice(1, -1);
      }
      target = /\[\[([^\]\r\n]*)\]\]/.exec(target)?.[1] ?? target;
      const cleaned = target.split(/[|#]/, 1)[0]
        .replace(/\\/g, "/")
        .trim()
        .replace(/^(?:\.\/|\/)+/, "")
        .trim();
      if (!cleaned) return undefined;
      const norm = cleaned.normalize("NFC").toLowerCase();
      const normNoMd = norm.endsWith(".md") ? norm.slice(0, -3) : norm;
      return (
        byRel.get(norm) ?? byRel.get(normNoMd) ?? byStem.get(normNoMd) ??
        byTitle.get(norm) ?? byAlias.get(norm)
      );
    },
  };
}

export function extractPageLinks(rel: string, content: string, resolver: LinkResolver): LinkEdge[] {
  const { data, body } = parseFrontmatter(content);
  const edges: LinkEdge[] = [];
  const seen = new Set<string>();
  const add = (target: string, kind: LinkKind): void => {
    const toRel = resolver.resolve(target);
    if (!toRel || toRel === rel) return;
    const key = `${kind}\0${toRel}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ fromRel: rel, toRel, kind });
  };

  for (const target of extractWikilinks(body)) add(target, "wikilink");
  const supersededBy = data.superseded_by ?? data.supersededBy;
  if (supersededBy) add(supersededBy, "superseded_by");
  return edges;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function syncLinksTable(db: DatabaseSync, pages: Map<string, { content: string }>): number {
  const entries = [...pages].sort(([a], [b]) => compareText(a, b));
  const resolver = createLinkResolver(entries.map(([rel, { content }]) => ({ rel, content })));
  db.exec("DELETE FROM links");
  const insert = db.prepare("INSERT OR IGNORE INTO links (from_rel, to_rel, kind) VALUES (?, ?, ?)");
  let count = 0;
  for (const [rel, { content }] of entries) {
    for (const edge of extractPageLinks(rel, content, resolver)) {
      count += Number(insert.run(edge.fromRel, edge.toRel, edge.kind).changes);
    }
  }
  return count;
}

interface PageLinkRow {
  rel: string;
  kind: string;
  title?: string | null;
  category?: string | null;
  status?: string | null;
}

function pathCategory(rel: string): string {
  return /^wiki\/([^/]+)\//.exec(rel)?.[1].toLowerCase() ?? "other";
}

function collectPageLinks(rows: PageLinkRow[], ignorePatterns: string[], limit?: number): PageLink[] {
  const seen = new Set<string>();
  const links: PageLink[] = [];
  for (const { rel, kind, title, category, status } of rows) {
    if (typeof rel !== "string" || !safeWikiPath(rel) || isIgnored(rel, ignorePatterns)) continue;
    if (kind !== "wikilink" && kind !== "superseded_by") continue;
    const key = `${rel}\0${kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    links.push({
      rel,
      kind,
      title: title?.trim() || path.posix.basename(rel, ".md"),
      category: category?.trim() || pathCategory(rel),
      status: status?.trim() || "active",
    });
  }
  return links.slice(0, limit);
}

function queryLinks(
  db: DatabaseSync,
  rel: string,
  ignorePatterns: string[],
  limit?: number,
): PageLinksResult | undefined {
  try {
    db.exec("PRAGMA busy_timeout = 5000;");
  } catch {
    // Continue if this read-only connection cannot set a timeout.
  }
  // Read both directions from the same snapshot and always end the read transaction.
  db.exec("BEGIN");
  try {
    if (getMeta(db, "links_version") !== "1") return undefined;

    const normalizedRel = rel.normalize("NFC");
    const query = (direction: "incoming" | "outgoing"): PageLink[] => {
      const [source, target] = direction === "incoming" ? ["from_rel", "to_rel"] : ["to_rel", "from_rel"];
      const rows = db.prepare(`
        SELECT l.${source} AS rel, l.kind, p.category, c.title, c.status
        FROM links l
        LEFT JOIN pages p ON p.rel = l.${source}
        LEFT JOIN chunks c ON c.id = (
          SELECT id FROM chunks WHERE chunks.rel = l.${source} ORDER BY id ASC LIMIT 1
        )
        WHERE l.${target} = ? OR l.${target} = ?
        ORDER BY l.kind ASC, rel ASC
      `).all(rel, normalizedRel) as unknown as PageLinkRow[];
      return collectPageLinks(rows, ignorePatterns, limit);
    };

    return { backlinks: query("incoming"), outgoingLinks: query("outgoing") };
  } finally {
    try {
      db.exec("ROLLBACK");
    } catch {
      // Ignore rollback failure on read-only connection close.
    }
  }
}

function scanLinks(vaultDir: string, rel: string, ignorePatterns: string[], limit?: number): PageLinksResult {
  const entries: Array<{ rel: string; content: string }> = [];
  const metaByRel = new Map<string, Pick<PageLink, "title" | "category" | "status">>();
  for (const pageRel of walkMarkdown(path.join(vaultDir, "wiki"), vaultDir, ignorePatterns)) {
    const file = assertInsideVault(vaultDir, path.join(vaultDir, pageRel));
    let content: string;
    try {
      content = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const { data, body } = parseFrontmatter(content);
    entries.push({ rel: pageRel, content });
    metaByRel.set(pageRel, {
      title: pageTitle(pageRel, data, body),
      category: data.category?.trim().toLowerCase() || pathCategory(pageRel),
      status: data.status?.trim() || "active",
    });
  }

  const resolver = createLinkResolver(entries);
  const normalizedRel = rel.normalize("NFC");
  const backlinks: PageLinkRow[] = [];
  const outgoingLinks: PageLinkRow[] = [];
  for (const entry of entries) {
    for (const { fromRel, toRel, kind } of extractPageLinks(entry.rel, entry.content, resolver)) {
      if (toRel.normalize("NFC") === normalizedRel) {
        backlinks.push({ rel: fromRel, kind, ...metaByRel.get(fromRel) });
      }
      if (fromRel.normalize("NFC") === normalizedRel) {
        outgoingLinks.push({ rel: toRel, kind, ...metaByRel.get(toRel) });
      }
    }
  }

  const compareLinks = (a: PageLinkRow, b: PageLinkRow): number =>
    compareText(a.kind, b.kind) || compareText(a.rel, b.rel);
  return {
    backlinks: collectPageLinks(backlinks.sort(compareLinks), ignorePatterns, limit),
    outgoingLinks: collectPageLinks(outgoingLinks.sort(compareLinks), ignorePatterns, limit),
  };
}

export function getPageLinks(vault: string, rel: string, options?: { limit?: number }): PageLinksResult {
  const vaultDir = path.resolve(expandTilde(vault));
  const safeRel = safeWikiPath(rel);
  if (!safeRel || !fs.existsSync(vaultDir)) return { backlinks: [], outgoingLinks: [] };
  const ignorePatterns = loadIgnorePatterns(vaultDir);
  if (isIgnored(safeRel, ignorePatterns)) return { backlinks: [], outgoingLinks: [] };
  const limit = typeof options?.limit === "number" && Number.isFinite(options.limit) && options.limit > 0
    ? Math.floor(options.limit)
    : undefined;

  const rawDbPath = path.join(getMetaDir(vaultDir), "search.db");
  const dbPath = assertInsideVault(vaultDir, rawDbPath);
  for (const suffix of ["-wal", "-shm"]) {
    const sidecar = rawDbPath + suffix;
    if (fs.lstatSync(sidecar, { throwIfNoEntry: false })) assertInsideVault(vaultDir, sidecar);
  }
  if (fs.existsSync(dbPath) && fs.lstatSync(dbPath).isFile()) {
    try {
      const db = new DatabaseSync(dbPath, { readOnly: true });
      try {
        const result = queryLinks(db, safeRel, ignorePatterns, limit);
        if (result) return result;
      } finally {
        db.close();
      }
    } catch {
      // Fall back to Markdown when the index cannot serve link queries.
    }
  }

  return scanLinks(vaultDir, safeRel, ignorePatterns, limit);
}

export function getBacklinks(vault: string, rel: string, options?: { limit?: number }): PageLink[] {
  return getPageLinks(vault, rel, options).backlinks;
}

export function getOutgoingLinks(vault: string, rel: string, options?: { limit?: number }): PageLink[] {
  return getPageLinks(vault, rel, options).outgoingLinks;
}
