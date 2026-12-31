import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { expandTilde } from "./config.js";
import { getMeta, openSearchDb, setMeta } from "./db.js";
import { recordSearchGap } from "./gaps.js";
import { syncLinksTable } from "./links.js";
import { loadIgnorePatterns } from "./redact.js";
import { validateRerankScores, type SearchRerankOptions } from "./rerank.js";
import {
  computeRecencyMultiplier,
  evaluateTemporalValidity,
  parseIsoDate,
  type RecencyDecayConfig,
} from "./temporal.js";
import { queryStopTokens, tokenize } from "./tokenizer.js";
import type { TokenizerMode } from "./tokenizer.js";
import { assertInsideVault, parseFrontmatter, walkMarkdown } from "./vault.js";

const CHUNK_SIZE = 1500;
const CHUNK_OVERLAP = 100;
const MAX_VECTOR_HITS = 30;
const MAX_KEYWORD_HITS = 30;
const QCache_LIMIT = 500;

export interface PageChunk {
  rel: string;
  title: string;
  heading: string;
  text: string;
  tags: string[];
  status: string;
  supersededBy: string;
}

export interface EmbedOptions {
  enabled: boolean;
  model: string;
  embedFn?: EmbedFn;
}

export type EmbedFn = (inputs: string[]) => Promise<number[][]>;

function parseTags(raw: string | undefined): string[] {
  if (!raw) return [];
  const trimmed = raw.trim().replace(/^\[/, "").replace(/\]$/, "").trim();
  if (!trimmed) return [];
  const parts = trimmed.includes(",") ? trimmed.split(",") : trimmed.split(/\s+/);
  return parts
    .map((part) => part.trim().replace(/^["']|["']$/g, ""))
    .filter((part) => part.length > 0);
}

export interface PageMeta {
  project: string;
  category: string;
  tags: string[];
  updatedAt: string;
  validUntil: string;
  reviewAfter: string;
  verifiedAt: string;
}

export function extractPageMeta(
  rel: string,
  content: string,
  absPath?: string,
): PageMeta {
  const { data } = parseFrontmatter(content);
  const project = (data.project ?? "").trim();
  const rawCategory = (data.category ?? "").trim().toLowerCase();
  let category = rawCategory;
  if (!category) {
    const wikiMatch = /^wiki\/([^/]+)\//i.exec(rel);
    if (wikiMatch) {
      category = wikiMatch[1].toLowerCase();
    } else {
      category = "other";
    }
  }

  const tags = [...new Set(parseTags(data.tags).map((t) => t.toLowerCase()))];

  const rawDate = (
    data.updated ??
    data.updated_at ??
    data.date ??
    data.created ??
    ""
  ).trim();
  const dateMatch = /^(\d{4}-\d{2}-\d{2})/.exec(rawDate);
  let updatedAt = dateMatch ? dateMatch[1] : "";

  if (!updatedAt && absPath) {
    try {
      const stat = fs.statSync(absPath);
      updatedAt = stat.mtime.toISOString().slice(0, 10);
    } catch {
      // Ignore stat error.
    }
  }

  const validUntil = parseIsoDate(data.valid_until ?? data.validUntil) ?? "";
  const reviewAfter = parseIsoDate(data.review_after ?? data.reviewAfter) ?? "";
  const verifiedAt = parseIsoDate(data.verified_at ?? data.verifiedAt) ?? "";

  return { project, category, tags, updatedAt, validUntil, reviewAfter, verifiedAt };
}

export function detectCurrentProject(cwd = process.cwd()): string | undefined {
  let dir = path.resolve(cwd);
  const root = path.parse(dir).root;
  while (true) {
    try {
      if (fs.existsSync(path.join(dir, ".git"))) {
        const base = path.basename(dir);
        if (base) return base;
      }
    } catch {
      // Ignore access error.
    }
    if (dir === root) break;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
}

export function chunkPage(rel: string, text: string): PageChunk[] {
  const { data, body } = parseFrontmatter(text);
  const tags = parseTags(data.tags);
  const status = (data.status ?? "active").trim() || "active";
  const supersededBy = (data.superseded_by ?? data.supersededBy ?? "").trim();

  let title = (data.title ?? "").trim();
  let content = body;

  const h1Match = /^#[ \t]+(.+?)[ \t]*$/m.exec(body);
  if (h1Match) {
    if (!title) title = h1Match[1].trim();
    content = body.replace(h1Match[0], "");
  }
  if (!title) {
    const file = rel.split("/").pop() ?? rel;
    title = file.replace(/\.md$/i, "");
  }

  const sections: Array<{ heading: string; text: string }> = [];
  const parts = content.split(/^##[ \t]+/m);

  const preamble = (parts[0] ?? "").trim();
  if (preamble) {
    sections.push({ heading: title, text: preamble });
  }

  for (let i = 1; i < parts.length; i++) {
    const part = parts[i] ?? "";
    const newline = part.search(/\r?\n/);
    let heading: string;
    let sectionText: string;
    if (newline === -1) {
      heading = part.trim();
      sectionText = "";
    } else {
      heading = part.slice(0, newline).trim();
      sectionText = part.slice(newline + 1).trim();
    }
    if (!sectionText) continue;
    if (/^(sources?|출처)\b/i.test(heading) || heading.startsWith("출처")) continue;
    sections.push({ heading, text: sectionText });
  }

  const chunks: PageChunk[] = [];
  const pushChunk = (heading: string, chunkText: string): void => {
    const trimmed = chunkText.trim();
    if (!trimmed) return;
    chunks.push({
      rel,
      title,
      heading,
      text: trimmed,
      tags: [...tags],
      status,
      supersededBy,
    });
  };

  for (const section of sections) {
    if (section.text.length <= CHUNK_SIZE) {
      pushChunk(section.heading, section.text);
      continue;
    }
    const step = CHUNK_SIZE - CHUNK_OVERLAP;
    for (let start = 0; start < section.text.length; start += step) {
      const end = Math.min(start + CHUNK_SIZE, section.text.length);
      pushChunk(section.heading, section.text.slice(start, end));
      if (end >= section.text.length) break;
    }
  }

  return chunks;
}

export function normQuery(q: string): string {
  return q.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
}

export function toBlob(vec: Float32Array): Uint8Array {
  const out = new Uint8Array(vec.byteLength);
  out.set(new Uint8Array(vec.buffer, vec.byteOffset, vec.byteLength));
  return out;
}

export function fromBlob(blob: Uint8Array): Float32Array {
  const copy = new Uint8Array(blob.byteLength);
  copy.set(blob);
  return new Float32Array(copy.buffer);
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  if (normA === 0 || normB === 0) return 0;
  const sim = dot / Math.sqrt(normA * normB);
  return Math.max(-1, Math.min(1, sim));
}

export interface BuildIndexOptions {
  tokenizer?: TokenizerMode;
  embed?: EmbedOptions;
  onLog?: (msg: string) => void;
}

export interface BuildIndexResult {
  total: number;
  indexed: number;
  skipped: number;
  unchanged: number;
  removed: number;
  chunks: number;
  totalChunks: number;
  embedded: number;
  embeddedChunks: number;
  mode: "hybrid" | "keyword";
  embedModel: string | null;
  embedError?: string;
  warnings: string[];
}

interface PageRow {
  rel: string;
  hash: string | null;
}

interface PendingChunkRow {
  id: number | bigint;
  rel: string;
  hash: string | null;
  title: string | null;
  heading: string | null;
  text: string | null;
}

interface ChunkRow {
  id: number | bigint;
  rel: string | null;
  title: string | null;
  heading: string | null;
  text: string | null;
  status: string | null;
  superseded_by: string | null;
}

interface ChunkVecRow extends ChunkRow {
  vec: Uint8Array | null;
  model: string | null;
}

function sha1(text: string): string {
  return createHash("sha1").update(text).digest("hex");
}

function ftsTerms(chunk: PageChunk, mode: TokenizerMode): string {
  const source = [chunk.title, chunk.heading, chunk.text, ...chunk.tags]
    .filter((s) => s.length > 0)
    .join(" ");
  return tokenize(source, mode);
}

export async function buildIndex(
  vault: string,
  options: BuildIndexOptions = {},
): Promise<BuildIndexResult> {
  const vaultDir = expandTilde(vault);
  const wikiDir = path.join(vaultDir, "wiki");
  const tokenizerMode = options.tokenizer ?? "auto";
  const log = options.onLog ?? ((): void => {});
  const warnings: string[] = [];

  const ignorePatterns = loadIgnorePatterns(vaultDir);
  const files = fs.existsSync(wikiDir)
    ? walkMarkdown(wikiDir, vaultDir, ignorePatterns)
    : [];

  const current = new Map<string, { hash: string; content: string; meta: PageMeta }>();
  for (const rel of files) {
    try {
      const absPath = path.join(vaultDir, rel);
      const content = fs.readFileSync(absPath, "utf8");
      current.set(rel, {
        hash: sha1(content),
        content,
        meta: extractPageMeta(rel, content, absPath),
      });
    } catch {
      // Skip unreadable files.
    }
  }

  const db = openSearchDb(vaultDir);
  try {
    const existingRows = db.prepare("SELECT rel, hash FROM pages").all() as unknown as PageRow[];
    const existing = new Map<string, string>();
    for (const row of existingRows) {
      existing.set(row.rel, row.hash ?? "");
    }

    const deleted = [...existing.keys()].filter((rel) => !current.has(rel));
    const changed = [...current.keys()].filter(
      (rel) => existing.get(rel) !== current.get(rel)?.hash,
    );
    const unchanged = current.size - changed.length;

    // FTS terms depend on the tokenizer mode; indexes without this key were built as "auto".
    const tokenizerKey = tokenizerMode === "latin" ? "en" : tokenizerMode;
    const retokenize = (getMeta(db, "tokenizer") ?? "auto") !== tokenizerKey;

    let chunksIndexed = 0;
    let removed = 0;

    const selectIds = db.prepare("SELECT id FROM chunks WHERE rel = ?");
    const deleteFts = db.prepare("DELETE FROM fts WHERE rowid = ?");
    const deleteChunks = db.prepare("DELETE FROM chunks WHERE rel = ?");
    const deletePage = db.prepare("DELETE FROM pages WHERE rel = ?");
    const insertChunk = db.prepare(
      "INSERT INTO chunks (rel, title, heading, text, model, vec, status, superseded_by) VALUES (?, ?, ?, ?, NULL, NULL, ?, ?)",
    );
    const insertFts = db.prepare("INSERT INTO fts (rowid, terms) VALUES (?, ?)");
    const upsertPage = db.prepare(
      `INSERT INTO pages (rel, hash, project, category, tags, updated_at, valid_until, review_after, verified_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(rel) DO UPDATE SET
         hash = excluded.hash,
         project = excluded.project,
         category = excluded.category,
         tags = excluded.tags,
         updated_at = excluded.updated_at,
         valid_until = excluded.valid_until,
         review_after = excluded.review_after,
         verified_at = excluded.verified_at`,
    );

    const removePage = (rel: string): void => {
      const ids = selectIds.all(rel) as unknown as Array<{ id: number | bigint }>;
      for (const idRow of ids) {
        deleteFts.run(Number(idRow.id));
      }
      deleteChunks.run(rel);
      deletePage.run(rel);
    };

    db.exec("BEGIN");
    try {
      for (const rel of deleted) {
        removePage(rel);
        removed++;
      }

      for (const rel of changed) {
        const entry = current.get(rel);
        if (!entry) continue;
        removePage(rel);

        const chunks = chunkPage(rel, entry.content);
        for (const chunk of chunks) {
          const info = insertChunk.run(
            chunk.rel,
            chunk.title,
            chunk.heading,
            chunk.text,
            chunk.status,
            chunk.supersededBy,
          );
          const id = Number(info.lastInsertRowid);
          insertFts.run(id, ftsTerms(chunk, tokenizerMode));
          chunksIndexed++;
        }

        upsertPage.run(
          rel,
          entry.hash,
          entry.meta.project,
          entry.meta.category,
          JSON.stringify(entry.meta.tags),
          entry.meta.updatedAt,
          entry.meta.validUntil,
          entry.meta.reviewAfter,
          entry.meta.verifiedAt,
        );
      }

      if (getMeta(db, "page_meta_version") !== "3") {
        const updatePageMeta = db.prepare(
          "UPDATE pages SET project = ?, category = ?, tags = ?, updated_at = ?, valid_until = ?, review_after = ?, verified_at = ? WHERE rel = ?",
        );
        for (const [rel, entry] of current) {
          updatePageMeta.run(
            entry.meta.project,
            entry.meta.category,
            JSON.stringify(entry.meta.tags),
            entry.meta.updatedAt,
            entry.meta.validUntil,
            entry.meta.reviewAfter,
            entry.meta.verifiedAt,
            rel,
          );
        }
        setMeta(db, "page_meta_version", "3");
      }

      const linksNeedSync =
        changed.length > 0 ||
        deleted.length > 0 ||
        getMeta(db, "links_version") !== "1";
      if (linksNeedSync) {
        syncLinksTable(db, current);
        setMeta(db, "links_version", "1");
      }

      if (retokenize) {
        // Rebuild terms only, so chunk ids and embeddings survive.
        const changedSet = new Set(changed);
        const selectOrderedIds = db.prepare("SELECT id FROM chunks WHERE rel = ? ORDER BY id");
        for (const [rel, entry] of current) {
          if (changedSet.has(rel)) continue;
          const ids = selectOrderedIds.all(rel) as unknown as Array<{ id: number | bigint }>;
          chunkPage(rel, entry.content).forEach((chunk, i) => {
            const row = ids[i];
            if (!row) return;
            deleteFts.run(Number(row.id));
            insertFts.run(Number(row.id), ftsTerms(chunk, tokenizerMode));
          });
        }
      }
      setMeta(db, "tokenizer", tokenizerKey);
      db.exec("COMMIT");
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // Ignore rollback failure.
      }
      throw err;
    }

    if (changed.length > 0 || deleted.length > 0) {
      log(
        `Indexed ${changed.length} page(s), removed ${deleted.length} page(s), ${chunksIndexed} chunk(s).`,
      );
    }

    let embedded = 0;
    let embedError: string | undefined;
    let embedActive = false;
    let embedModel: string | null = null;

    const embedCfg = options.embed;
    const embedFn = embedCfg?.embedFn;
    if (embedCfg?.enabled && embedFn) {
      embedModel = embedCfg.model;
      const storedModel = getMeta(db, "embed_model");
      if (storedModel && storedModel !== embedCfg.model) {
        const msg = `Embedding model changed (${storedModel} -> ${embedCfg.model}); clearing old vectors and re-embedding.`;
        warnings.push(msg);
        log(msg);
        db.exec("UPDATE chunks SET vec = NULL, model = NULL");
        db.prepare("DELETE FROM qcache WHERE model <> ?").run(embedCfg.model);
        db.prepare(
          "DELETE FROM meta WHERE key IN ('embed_model', 'embed_dim')",
        ).run();
      }

      const pending = db
        .prepare(`SELECT c.id, c.rel, p.hash, c.title, c.heading, c.text
          FROM chunks c JOIN pages p ON p.rel = c.rel WHERE c.vec IS NULL`)
        .all() as unknown as PendingChunkRow[];

      if (pending.length > 0) {
        try {
          const batchSize = 64;
          let dim: number | null = null;
          for (let i = 0; i < pending.length; i += batchSize) {
            const batch = pending.slice(i, i + batchSize);
            const inputs = batch.map((row) =>
              [row.title ?? "", row.heading ?? "", row.text ?? ""]
                .filter((s) => s.length > 0)
                .join("\n"),
            );
            const vectors = await embedFn(inputs);
            if (!Array.isArray(vectors) || vectors.length !== batch.length) {
              throw new Error(
                `embedding returned ${Array.isArray(vectors) ? vectors.length : "invalid"} vector(s) for ${batch.length} input(s)`,
              );
            }
            const updateChunk = db.prepare(
              `UPDATE chunks SET vec = ?, model = ?
               WHERE id = ? AND rel = ? AND title IS ? AND heading IS ? AND text IS ? AND vec IS NULL
                 AND EXISTS (SELECT 1 FROM pages WHERE rel = chunks.rel AND hash IS ?)`,
            );
            db.exec("BEGIN");
            try {
              for (let j = 0; j < batch.length; j++) {
                const rawVec = vectors[j];
                if (!rawVec || (typeof rawVec.length !== "number")) {
                  throw new Error("embedding returned an invalid vector");
                }
                const vec =
                  rawVec instanceof Float32Array
                    ? rawVec
                    : Float32Array.from(rawVec as number[]);
                if (vec.length === 0) throw new Error("embedding returned an empty vector");
                const row = batch[j];
                const update = updateChunk.run(
                  toBlob(vec), embedCfg.model, row.id, row.rel, row.title, row.heading, row.text, row.hash,
                );
                if (update.changes) {
                  dim = vec.length;
                  embedded++;
                }
              }
              db.exec("COMMIT");
            } catch (err) {
              try {
                db.exec("ROLLBACK");
              } catch {
                // Ignore rollback failure.
              }
              throw err;
            }
          }
          if (dim !== null) {
            setMeta(db, "embed_model", embedCfg.model);
            setMeta(db, "embed_dim", String(dim));
          }
          embedActive = true;
        } catch (err) {
          embedError = err instanceof Error ? err.message : String(err);
          const msg = `Embedding failed (${embedError}); continuing with FTS5 only.`;
          warnings.push(msg);
          log(msg);
          embedError = msg;
        }
      } else {
        embedActive = true;
      }
    }

    const totalChunksRow = db.prepare("SELECT COUNT(*) AS c FROM chunks").get() as unknown as
      | { c?: number | bigint }
      | undefined;

    return {
      total: files.length,
      indexed: changed.length,
      skipped: unchanged,
      unchanged,
      removed,
      chunks: chunksIndexed,
      totalChunks: Number(totalChunksRow?.c ?? 0),
      embedded,
      embeddedChunks: embedded,
      mode: embedActive ? "hybrid" : "keyword",
      embedModel,
      ...(embedError === undefined ? {} : { embedError }),
      warnings,
    };
  } finally {
    db.close();
  }
}

export interface SearchOptions {
  k?: number;
  tokenizer?: TokenizerMode;
  minSimilarity?: number;
  embed?: EmbedOptions;
  includeSuperseded?: boolean;
  followSuperseded?: boolean;
  project?: string;
  category?: string;
  tag?: string;
  since?: string;
  boostProject?: string;
  projectBoost?: number;
  recencyDecay?: RecencyDecayConfig;
  today?: string;
  compact?: boolean;
  rerank?: SearchRerankOptions;
  recordGap?: boolean;
}

export interface PendingSupersedeNotice {
  reviewId: string;
  newRel: string;
  newTitle?: string;
  confidence?: number;
}

export interface SearchResult {
  rel: string;
  title: string;
  heading: string;
  text: string;
  score: number;
  status: string;
  supersededBy: string;
  followedFrom?: string;
  pendingSupersede?: PendingSupersedeNotice[];
  project?: string;
  category?: string;
  tags?: string[];
  updatedAt?: string;
  validUntil?: string;
  reviewAfter?: string;
  verifiedAt?: string;
  expired?: boolean;
  snippet?: string;
  // keep text for backward compatibility
}

const MAX_PENDING_REVIEWS_BYTES = 2 * 1024 * 1024;

function loadPendingSupersedeMap(vaultDir: string): Map<string, PendingSupersedeNotice[]> {
  const result = new Map<string, PendingSupersedeNotice[]>();
  try {
    const queuePath = assertInsideVault(vaultDir, path.join(vaultDir, ".vault-mem", "pending-reviews.json"));
    const stat = fs.lstatSync(queuePath);
    if (!stat.isFile() || stat.size > MAX_PENDING_REVIEWS_BYTES) return result;
    const raw = fs.readFileSync(queuePath, "utf8");
    const parsed = JSON.parse(raw) as { pending?: unknown };
    if (!Array.isArray(parsed?.pending)) return result;

    const seen = new Map<string, Set<string>>();
    for (const entry of parsed.pending) {
      if (!entry || typeof entry !== "object") continue;
      const item = entry as Record<string, unknown>;
      if (item.kind !== "supersede") continue;
      const oldRel = typeof item.oldRel === "string" ? item.oldRel.trim() : "";
      const newRel = typeof item.newRel === "string" ? item.newRel.trim() : "";
      if (!oldRel || !newRel) continue;
      let seenForOld = seen.get(oldRel);
      if (!seenForOld) {
        seenForOld = new Set<string>();
        seen.set(oldRel, seenForOld);
      }
      if (seenForOld.has(newRel)) continue;
      seenForOld.add(newRel);

      const notice: PendingSupersedeNotice = {
        reviewId: typeof item.id === "string" ? item.id : "",
        newRel,
      };
      if (typeof item.newTitle === "string" && item.newTitle.trim()) {
        notice.newTitle = item.newTitle.trim();
      }
      if (typeof item.confidence === "number" && Number.isFinite(item.confidence)) {
        notice.confidence = item.confidence;
      }
      const list = result.get(oldRel) ?? [];
      list.push(notice);
      result.set(oldRel, list);
    }

    for (const list of result.values()) {
      list.sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0) || a.newRel.localeCompare(b.newRel));
    }
  } catch {
    // Missing, unsafe, or malformed pending-reviews.json must not break search.
  }
  return result;
}

function loadPageMetaMap(db: DatabaseSync): Map<string, PageMeta> {
  const metaMap = new Map<string, PageMeta>();
  let hasProject = false;
  let hasCategory = false;
  let hasTags = false;
  let hasUpdated = false;
  let hasValidUntil = false;
  let hasReviewAfter = false;
  let hasVerifiedAt = false;
  try {
    const info = db.prepare("PRAGMA table_info(pages)").all() as unknown as Array<{ name: string }>;
    for (const row of info) {
      if (row.name === "project") hasProject = true;
      if (row.name === "category") hasCategory = true;
      if (row.name === "tags") hasTags = true;
      if (row.name === "updated_at") hasUpdated = true;
      if (row.name === "valid_until") hasValidUntil = true;
      if (row.name === "review_after") hasReviewAfter = true;
      if (row.name === "verified_at") hasVerifiedAt = true;
    }
  } catch {
    return metaMap;
  }
  if (!hasProject || !hasCategory || !hasTags || !hasUpdated) return metaMap;
  try {
    const hasTemporal = hasValidUntil && hasReviewAfter && hasVerifiedAt;
    const sql = hasTemporal
      ? "SELECT rel, project, category, tags, updated_at, valid_until, review_after, verified_at FROM pages"
      : "SELECT rel, project, category, tags, updated_at FROM pages";
    const rows = db.prepare(sql).all() as unknown as Array<{
      rel: string | null;
      project: string | null;
      category: string | null;
      tags: string | null;
      updated_at: string | null;
      valid_until?: string | null;
      review_after?: string | null;
      verified_at?: string | null;
    }>;
    for (const row of rows) {
      if (!row.rel) continue;
      let tags: string[] = [];
      try {
        const parsed: unknown = typeof row.tags === "string" ? JSON.parse(row.tags) : [];
        if (Array.isArray(parsed)) {
          tags = parsed.filter((t): t is string => typeof t === "string" && t.length > 0);
        }
      } catch {
        tags = [];
      }
      metaMap.set(row.rel, {
        project: String(row.project ?? "").trim(),
        category: String(row.category ?? "").trim(),
        tags: [...new Set(tags.map((t) => t.toLowerCase()))],
        updatedAt: String(row.updated_at ?? "").slice(0, 10),
        validUntil: parseIsoDate(row.valid_until ?? "") ?? "",
        reviewAfter: parseIsoDate(row.review_after ?? "") ?? "",
        verifiedAt: parseIsoDate(row.verified_at ?? "") ?? "",
      });
    }
  } catch {
    // Ignore unreadable page metadata on legacy DBs.
  }
  return metaMap;
}

function matchesProject(rel: string, meta: PageMeta | undefined, targetLower: string): boolean {
  if (!targetLower) return false;
  if (meta?.project.toLowerCase() === targetLower) return true;
  if (Array.isArray(meta?.tags) && meta.tags.includes(targetLower)) return true;
  const base = path.posix.basename(rel, '.md').toLowerCase();
  const escaped = targetLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp('(?:^|[-_])' + escaped + '(?:[-_]|$)').test(base)) return true;
  return false;
}

export interface SearchResponse {
  mode: "hybrid" | "keyword";
  keywordHits: number;
  vectorError?: string;
  modelMismatch?: boolean;
  bestSimilarity: number;
  weak: boolean;
  results: SearchResult[];
  boostedProject?: string;
  compact?: boolean;
  reranked?: boolean;
  rerankError?: string;
}

function loadCachedVector(
  db: DatabaseSync,
  model: string,
  query: string,
): Float32Array | null {
  const row = db
    .prepare("SELECT vec FROM qcache WHERE model = ? AND query = ?")
    .get(model, query) as unknown as { vec?: Uint8Array | null } | undefined;
  if (!row?.vec) return null;
  return fromBlob(row.vec);
}

function storeCachedVector(
  db: DatabaseSync,
  model: string,
  query: string,
  vec: Float32Array,
): void {
  db.prepare(
    "INSERT OR REPLACE INTO qcache (model, query, vec, at) VALUES (?, ?, ?, ?)",
  ).run(model, query, toBlob(vec), Date.now());
  db.prepare(
    `DELETE FROM qcache WHERE rowid NOT IN (
      SELECT rowid FROM qcache ORDER BY at DESC, rowid DESC LIMIT ${QCache_LIMIT}
    )`,
  ).run();
}

export function normalizeSupersededTarget(targetRef: string): string {
  let result = targetRef.trim();
  if (
    result.length >= 2 &&
    ((result.startsWith('"') && result.endsWith('"')) ||
      (result.startsWith("'") && result.endsWith("'")))
  ) {
    result = result.slice(1, -1).trim();
  }
  const wikilinkMatch = result.match(/\[\[([^\]]+)\]\]/);
  if (wikilinkMatch) {
    result = wikilinkMatch[1];
  }
  result = result.replace(/\|.*$/, "").replace(/#.*$/, "").trim();
  result = result.replace(/^(?:\.\/|\/)+/, "");
  return result;
}

export function buildCompactSnippet(text: string, maxChars = 100): string {
  let cleaned = text.replace(/\s+/g, " ").trim();
  cleaned = cleaned.replace(/^(?:#{1,6}\s+|[-*+]\s+|>\s+)+/, "").trim();
  const codePoints = Array.from(cleaned);
  if (codePoints.length > maxChars) {
    const sliceEnd = Math.max(1, maxChars - 1);
    return codePoints.slice(0, sliceEnd).join("").trimEnd() + "…";
  }
  return cleaned;
}

export function formatCompactSearchResults(
  res: SearchResponse,
  options?: { includeBestSimilarity?: boolean; showTip?: boolean }
): string {
  const parts: string[] = [`${res.mode} search`, `${res.results.length} results`, "compact"];
  if (res.boostedProject) {
    parts.push(`project boost: ${res.boostedProject}`);
  }
  if (options?.includeBestSimilarity && res.mode === "hybrid" && res.bestSimilarity !== null && res.bestSimilarity !== undefined) {
    parts.push(`best similarity ${res.bestSimilarity}`);
  }
  if (res.reranked) parts.push("reranked");
  const header = `(${parts.join(", ")})`;
  if (res.results.length === 0) return header;

  const lines: string[] = [];
  for (let idx = 0; idx < res.results.length; idx++) {
    const r = res.results[idx];
    const titlePart = `${r.title}${r.heading && r.heading !== r.title ? ` > ${r.heading}` : ""}`;
    const metaParts: string[] = [];
    if (r.category) metaParts.push(r.category);
    if (r.project) metaParts.push(`project:${r.project}`);
    if (r.updatedAt) metaParts.push(r.updatedAt);
    metaParts.push(`score ${Math.round(r.score * 10000) / 10000}`);
    const st = r.status.trim().toLowerCase();
    const staleTag = (st === "superseded" || st === "deprecated")
      ? (r.supersededBy ? ` [${st.toUpperCase()} -> ${r.supersededBy}]` : ` [${st.toUpperCase()}]`)
      : "";
    const expiredTag = r.expired ? (r.validUntil ? ` [EXPIRED ${r.validUntil}]` : " [EXPIRED]") : "";
    const pendingTag = (!staleTag && r.pendingSupersede && r.pendingSupersede.length > 0)
      ? ` [POSSIBLY SUPERSEDED, PENDING REVIEW -> ${r.pendingSupersede.map((p) => p.newRel).join(", ")}]`
      : "";
    const replacesTag = r.followedFrom ? ` [REPLACES ${r.followedFrom}]` : "";
    lines.push(`${idx + 1}. ${r.rel} — ${titlePart} [${metaParts.join(" | ")}]${staleTag}${expiredTag}${pendingTag}${replacesTag}`);
    const snip = r.snippet !== undefined ? r.snippet : buildCompactSnippet(r.text ?? "", 100);
    if (snip) {
      lines.push(`   ${snip}`);
    }
  }

  const result = `${header}\n${lines.join("\n")}`;
  if (options?.showTip !== false && res.results.length > 0) {
    return `${result}\n\nTip: use \`vault-mem page <rel>\` for full content or \`vault-mem timeline <rel>\` for history.`;
  }
  return result;
}

export async function search(
  vault: string,
  query: string,
  options: SearchOptions = {},
): Promise<SearchResponse> {
  const vaultDir = expandTilde(vault);
  const trimmedQuery = query.trim();
  const nq = normQuery(query);
  const tokenizerMode = options.tokenizer ?? "auto";
  const k = Math.max(1, options.k ?? 8);
  const minSimilarity = options.minSimilarity ?? 0.42;

  const projectFilter = (options.project ?? "").trim().toLowerCase();
  const categoryFilter = (options.category ?? "").trim().toLowerCase();
  const tagFilter = (options.tag ?? "").trim().toLowerCase();
  const sinceFilter = (options.since ?? "").trim();
  if (sinceFilter && !/^\d{4}-\d{2}-\d{2}$/.test(sinceFilter)) {
    throw new Error("since must be in YYYY-MM-DD format.");
  }
  const hasHardFilter = Boolean(projectFilter || categoryFilter || tagFilter || sinceFilter);
  const boostProjectRaw = (options.boostProject ?? "").trim();
  const boostFactor =
    typeof options.projectBoost === "number" && Number.isFinite(options.projectBoost)
      ? options.projectBoost
      : 1;
  const applyBoost = !projectFilter && Boolean(boostProjectRaw) && boostFactor > 1;
  const boostLower = boostProjectRaw.toLowerCase();

  if (!nq) {
    const result: SearchResponse = {
      mode: "keyword",
      keywordHits: 0,
      bestSimilarity: 0,
      weak: true,
      results: [],
    };
    if (options.compact) {
      result.compact = true;
    }
    if (applyBoost) result.boostedProject = boostProjectRaw;
    return result;
  }

  const db = openSearchDb(vaultDir);
  try {
    const pageMetaMap = loadPageMetaMap(db);
    let allowedRels: Set<string> | undefined;
    if (hasHardFilter) {
      allowedRels = new Set<string>();
      for (const [rel, meta] of pageMetaMap) {
        if (projectFilter && !matchesProject(rel, meta, projectFilter)) continue;
        if (categoryFilter && meta.category.toLowerCase() !== categoryFilter) continue;
        if (tagFilter && !meta.tags.includes(tagFilter)) continue;
        if (sinceFilter && (!meta.updatedAt || meta.updatedAt < sinceFilter)) continue;
        allowedRels.add(rel);
      }
    }

    const rawTokens = tokenize(nq, tokenizerMode).split(" ").filter(Boolean);
    const stops = queryStopTokens(tokenizerMode);
    const filtered = rawTokens.filter((token) => !stops.has(token));
    const tokens = [...new Set(filtered.length > 0 ? filtered : [])];

    const keywordRows: ChunkRow[] = [];
    if (tokens.length > 0 && (!allowedRels || allowedRels.size > 0)) {
      const match = tokens.map((token) => `"${token.replace(/"/g, "")}"`).join(" OR ");
      try {
        const getChunk = db.prepare(
          "SELECT id, rel, title, heading, text, status, superseded_by FROM chunks WHERE id = ?",
        );
        if (allowedRels) {
          const hits = db
            .prepare(
              `SELECT f.rowid AS id, c.rel AS rel, bm25(fts) AS rank
               FROM fts f
               JOIN chunks c ON c.id = f.rowid
               WHERE fts MATCH ?
               ORDER BY rank
               LIMIT 500`,
            )
            .all(match) as unknown as Array<{ id: number | bigint; rel: string | null }>;
          for (const hit of hits) {
            if (!hit.rel || !allowedRels.has(hit.rel)) continue;
            const row = getChunk.get(Number(hit.id)) as unknown as ChunkRow | undefined;
            if (row) keywordRows.push(row);
            if (keywordRows.length >= MAX_KEYWORD_HITS) break;
          }
        } else {
          const hits = db
            .prepare(
              `SELECT rowid AS id, bm25(fts) AS rank FROM fts WHERE fts MATCH ? ORDER BY rank LIMIT ${MAX_KEYWORD_HITS}`,
            )
            .all(match) as unknown as Array<{ id: number | bigint }>;
          for (const hit of hits) {
            const row = getChunk.get(Number(hit.id)) as unknown as ChunkRow | undefined;
            if (row) keywordRows.push(row);
          }
        }
      } catch {
        // Malformed FTS queries fall back to no keyword hits.
      }
    }

    const keywordHits = keywordRows.length;
    const vectorHits: Array<{ row: ChunkVecRow; sim: number }> = [];
    let mode: "hybrid" | "keyword" = "keyword";
    let bestSimilarity = 0;
    let vectorError: string | undefined;
    let modelMismatch: boolean | undefined;

    const embedCfg = options.embed;
    if (embedCfg?.enabled && embedCfg.embedFn && (!allowedRels || allowedRels.size > 0)) {
      const metaModel = getMeta(db, "embed_model");
      if (metaModel && metaModel !== embedCfg.model) {
        modelMismatch = true;
      } else {
        try {
          let qvec = loadCachedVector(db, embedCfg.model, nq);
          if (!qvec) {
            const response = await embedCfg.embedFn([nq]);
            if (!Array.isArray(response) || response.length === 0 || !response[0]) {
              throw new Error("embedding returned no vector");
            }
            const first = response[0];
            qvec =
              first instanceof Float32Array
                ? new Float32Array(first)
                : Float32Array.from(first as number[]);
            if (qvec.length === 0) throw new Error("embedding returned an empty vector");
            storeCachedVector(db, embedCfg.model, nq, qvec);
          }

          const rows = db
            .prepare(
              "SELECT id, rel, title, heading, text, status, superseded_by, vec, model FROM chunks WHERE vec IS NOT NULL AND (model IS NULL OR model = '' OR model = ?)",
            )
            .all(embedCfg.model) as unknown as ChunkVecRow[];
          for (const row of rows) {
            if (allowedRels && (!row.rel || !allowedRels.has(row.rel))) continue;
            if (!row.vec) continue;
            const vec = fromBlob(row.vec);
            if (vec.length !== qvec.length) continue;
            const sim = cosineSimilarity(qvec, vec);
            if (sim > bestSimilarity) bestSimilarity = sim;
            if (sim >= minSimilarity) vectorHits.push({ row, sim });
          }
          vectorHits.sort((a, b) => b.sim - a.sim);
          vectorHits.splice(MAX_VECTOR_HITS);
          mode = "hybrid";
        } catch (err) {
          vectorError = err instanceof Error ? err.message : String(err);
          mode = "keyword";
        }
      }
    }

    const fused = new Map<number, { row: ChunkRow; score: number }>();
    keywordRows.forEach((row, rank) => {
      const id = Number(row.id);
      const current = fused.get(id) ?? { row, score: 0 };
      current.score += 1 / (60 + rank + 1);
      fused.set(id, current);
    });
    vectorHits.forEach(({ row }, rank) => {
      const id = Number(row.id);
      const current = fused.get(id) ?? { row, score: 0 };
      current.score += 1 / (60 + rank + 1);
      fused.set(id, current);
    });

    const today = options.today ?? new Date().toLocaleDateString("sv-SE");
    const attachPageMeta = (item: SearchResult): SearchResult => {
      const meta = pageMetaMap.get(item.rel);
      if (!meta) return item;
      if (meta.project) item.project = meta.project;
      if (meta.category) item.category = meta.category;
      if (meta.tags.length > 0) item.tags = meta.tags;
      if (meta.updatedAt) item.updatedAt = meta.updatedAt;
      if (meta.validUntil) item.validUntil = meta.validUntil;
      if (meta.reviewAfter) item.reviewAfter = meta.reviewAfter;
      if (meta.verifiedAt) item.verifiedAt = meta.verifiedAt;
      const validity = evaluateTemporalValidity(
        {
          validUntil: meta.validUntil || undefined,
          reviewAfter: meta.reviewAfter || undefined,
          verifiedAt: meta.verifiedAt || undefined,
        },
        today,
      );
      if (validity.stale && validity.reason === "expired") {
        item.expired = true;
      }
      return item;
    };

    const scored = [...fused.entries()].map(([id, { row, score }]) => {
      const rel = row.rel ?? "";
      const meta = pageMetaMap.get(rel);
      const status = String(row.status ?? "active").trim() || "active";
      const normalizedStatus = status.toLowerCase();
      const penalty =
        normalizedStatus === "superseded" || normalizedStatus === "deprecated" ? 0.35 : 1;
      const boost =
        applyBoost && matchesProject(rel, meta, boostLower) ? boostFactor : 1;
      const freshnessDate =
        meta?.verifiedAt && meta?.updatedAt
          ? (meta.verifiedAt >= meta.updatedAt ? meta.verifiedAt : meta.updatedAt)
          : (meta?.verifiedAt || meta?.updatedAt || undefined);
      const recencyMultiplier = computeRecencyMultiplier(
        meta?.category ?? "",
        freshnessDate,
        options.recencyDecay,
        today,
      );
      const result: SearchResult = attachPageMeta({
        rel,
        title: row.title ?? "",
        heading: row.heading ?? "",
        text: row.text ?? "",
        score: score * penalty * boost * recencyMultiplier,
        status,
        supersededBy: row.superseded_by ?? "",
      });
      return { id, result };
    });
    scored.sort((a, b) => b.result.score - a.result.score || a.id - b.id);

    const isStale = (status: string): boolean => {
      const s = status.trim().toLowerCase();
      return s === "superseded" || s === "deprecated";
    };

    const resolveReplacement = (targetRef: string): ChunkRow | undefined => {
      const cleaned = normalizeSupersededTarget(targetRef);
      if (!cleaned) return undefined;
      const withMd = cleaned.endsWith(".md") ? cleaned : `${cleaned}.md`;
      const baseName = path.posix.basename(withMd);
      const escapedBaseName = baseName.replace(/[\\%_]/g, "\\$&");
      return db
        .prepare(
          `SELECT id, rel, title, heading, text, status, superseded_by
           FROM chunks
           WHERE lower(coalesce(status, 'active')) NOT IN ('superseded', 'deprecated')
             AND (rel = ? OR rel = ? OR rel = ? OR rel LIKE ? ESCAPE '\\')
           ORDER BY
             CASE
               WHEN rel = ? THEN 0
               WHEN rel = ? THEN 1
               WHEN rel = ? THEN 2
               ELSE 3
             END,
             id ASC
           LIMIT 1`,
        )
        .get(
          cleaned,
          withMd,
          `wiki/${withMd}`,
          `%/${escapedBaseName}`,
          cleaned,
          withMd,
          `wiki/${withMd}`,
        ) as unknown as ChunkRow | undefined;
    };

    const includeSuperseded = options.includeSuperseded !== false;
    const followSuperseded = options.followSuperseded !== false;
    const candidateLimit = Math.max(k * 2, 16);
    const seenRels = new Set(scored.slice(0, candidateLimit).map((e) => e.result.rel));
    let finalResults: SearchResult[] = [];

    for (const entry of scored) {
      const item = entry.result;
      const stale = isStale(item.status);
      if (stale && followSuperseded && item.supersededBy && finalResults.length < candidateLimit) {
        const rep = resolveReplacement(item.supersededBy);
        if (rep && rep.rel && !seenRels.has(rep.rel)) {
          seenRels.add(rep.rel);
          finalResults.push(
            attachPageMeta({
              rel: rep.rel,
              title: rep.title ?? "",
              heading: rep.heading ?? "",
              text: rep.text ?? "",
              score: item.score + 0.0001,
              status: String(rep.status ?? "active").trim() || "active",
              supersededBy: rep.superseded_by ?? "",
              followedFrom: item.rel,
            }),
          );
        }
      }
      if (!stale || includeSuperseded) {
        finalResults.push(item);
      }
    }

    let reranked: boolean | undefined;
    let rerankError: string | undefined;
    const rerank = options.rerank;
    if (rerank?.enabled && rerank.rerankFn && finalResults.length > 1) {
      const topN = Math.max(k, Math.min(50, rerank.topN ?? 15));
      const head = finalResults.slice(0, topN);
      const candidates = head.map(({ rel, title, heading, text, score }, index) =>
        ({ index, rel, title, heading, text, score }));
      try {
        const scores = validateRerankScores(await rerank.rerankFn(trimmedQuery, candidates, topN), head.length);
        reranked = scores.length > 0;
        if (reranked) {
          const ranked = scores.map(({ index, score }) => ({
            index, score: score * (isStale(head[index].status) ? 0.35 : 1),
          }));
          ranked.sort((a, b) => b.score - a.score || a.index - b.index);
          const scoredIndices = new Set(ranked.map(({ index }) => index));
          finalResults = [
            ...ranked.map(({ index }) => head[index]),
            ...head.filter((_, index) => !scoredIndices.has(index)),
            ...finalResults.slice(head.length),
          ];
        }
      } catch (err) {
        reranked = false;
        rerankError = err instanceof Error ? err.message : String(err);
      }
    }

    const sliced = finalResults.slice(0, k);
    if (sliced.some((item) => !isStale(item.status))) {
      const pendingMap = loadPendingSupersedeMap(vaultDir);
      if (pendingMap.size > 0) {
        for (const item of sliced) {
          if (isStale(item.status)) continue;
          const notices = pendingMap.get(item.rel);
          if (notices && notices.length > 0) {
            item.pendingSupersede = notices;
          }
        }
      }
    }

    const weak = keywordHits === 0 && vectorHits.length === 0;
    if (options.recordGap !== false && (weak || sliced.length === 0)) {
      try {
        recordSearchGap(db, {
          query: trimmedQuery,
          mode,
          resultCount: sliced.length,
          weak,
          bestSimilarity,
          project: options.project ?? (applyBoost ? boostProjectRaw : undefined),
        });
      } catch {
        // Gap tracking is best-effort.
      }
    }
    const response: SearchResponse = {
      mode,
      keywordHits,
      bestSimilarity,
      weak,
      results: sliced,
    };
    if (applyBoost) response.boostedProject = boostProjectRaw;
    if (vectorError !== undefined) response.vectorError = vectorError;
    if (modelMismatch) response.modelMismatch = true;
    if (reranked !== undefined) response.reranked = reranked;
    if (rerankError !== undefined) response.rerankError = rerankError;
    if (options.compact) {
      for (const item of sliced) {
        item.snippet = buildCompactSnippet(item.text, 100);
        item.text = "";
      }
      response.compact = true;
    }
    return response;
  } finally {
    db.close();
  }
}
