import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expandTilde } from "./config.js";
import { redact } from "./redact.js";
import { assertInsideVault } from "./vault.js";

export const MAX_GAP_QUERY_CHARS = 240;
export const MAX_GAPS_ROWS = 500;

export interface KnowledgeGapEntry {
  queryNorm: string;
  query: string;
  count: number;
  zeroHits: number;
  weakHits: number;
  lastMode: "hybrid" | "keyword";
  lastProject?: string;
  lastBestSimilarity: number | null;
  firstSeen: string;
  lastSeen: string;
}

export interface KnowledgeGapSummary {
  totalQueries: number;
  totalEvents: number;
  zeroHitQueries: number;
  weakQueries: number;
  topGaps: KnowledgeGapEntry[];
}

function cleanQuery(query: string): string {
  return redact(query).replace(/\s+/g, " ").normalize("NFC").trim().slice(0, MAX_GAP_QUERY_CHARS);
}

export function normalizeGapQuery(query: string): string {
  return cleanQuery(query).toLowerCase();
}

export function recordSearchGap(db: DatabaseSync, entry: {
  query: string;
  mode: KnowledgeGapEntry["lastMode"];
  resultCount: number;
  weak: boolean;
  bestSimilarity: number | null;
  project?: string;
  nowIso?: string;
}): void {
  const query = cleanQuery(entry.query);
  if (!query) return;

  const now = entry.nowIso ?? new Date().toISOString();
  db.exec("SAVEPOINT record_search_gap");
  try {
    db.prepare(`
      INSERT INTO search_gaps (
        query_norm, query, count, zero_hits, weak_hits, last_mode, last_project,
        last_best_similarity, first_seen, last_seen
      ) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(query_norm) DO UPDATE SET
        count = search_gaps.count + 1,
        zero_hits = search_gaps.zero_hits + excluded.zero_hits,
        weak_hits = search_gaps.weak_hits + excluded.weak_hits,
        last_mode = excluded.last_mode,
        last_project = excluded.last_project,
        last_best_similarity = excluded.last_best_similarity,
        last_seen = excluded.last_seen
    `).run(query.toLowerCase(), query, Number(entry.resultCount === 0), Number(entry.weak),
      entry.mode, redact(entry.project ?? ""), entry.bestSimilarity, now, now);
    db.prepare(`
      DELETE FROM search_gaps WHERE query_norm IN (
        SELECT query_norm FROM search_gaps ORDER BY last_seen DESC, count DESC, query_norm
        LIMIT -1 OFFSET ?
      )
    `).run(MAX_GAPS_ROWS);
    db.exec("RELEASE record_search_gap");
  } catch (err) {
    db.exec("ROLLBACK TO record_search_gap; RELEASE record_search_gap");
    throw err;
  }
}

function withGapTable<T>(vault: string, readOnly: boolean, fallback: T, action: (db: DatabaseSync) => T): T {
  const root = path.resolve(expandTilde(vault));
  if (!fs.existsSync(root)) return fallback;
  const dbPath = assertInsideVault(root, path.join(root, ".vault-mem", "search.db"));
  if (!fs.existsSync(dbPath)) return fallback;
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    assertInsideVault(root, dbPath + suffix);
  }
  const db = new DatabaseSync(dbPath, { readOnly });
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'search_gaps'").get()) {
      return fallback;
    }
    return action(db);
  } finally {
    db.close();
  }
}

export function getKnowledgeGaps(vault: string, options?: { limit?: number }): KnowledgeGapSummary {
  const requested = options?.limit ?? 10;
  const limit = Number.isNaN(requested) ? 10 : Math.max(1, Math.min(100, Math.trunc(requested)));
  const empty: KnowledgeGapSummary = {
    totalQueries: 0, totalEvents: 0, zeroHitQueries: 0, weakQueries: 0, topGaps: [],
  };
  return withGapTable(vault, true, empty, (db) => {
    db.exec("BEGIN");
    const totals = db.prepare(`
      SELECT COUNT(*) AS totalQueries, COALESCE(SUM(count), 0) AS totalEvents,
        COUNT(CASE WHEN zero_hits > 0 THEN 1 END) AS zeroHitQueries,
        COUNT(CASE WHEN weak_hits > 0 THEN 1 END) AS weakQueries
      FROM search_gaps
    `).get() as Omit<KnowledgeGapSummary, "topGaps">;
    const rows = db.prepare(`
      SELECT query_norm AS queryNorm, query, count, zero_hits AS zeroHits, weak_hits AS weakHits,
        last_mode AS lastMode, last_project AS lastProject, last_best_similarity AS lastBestSimilarity,
        first_seen AS firstSeen, last_seen AS lastSeen
      FROM search_gaps ORDER BY count DESC, last_seen DESC, query_norm LIMIT ?
    `).all(limit) as unknown as KnowledgeGapEntry[];
    db.exec("COMMIT");
    return {
      ...totals,
      topGaps: rows.map(({ lastProject, ...row }) => lastProject ? { ...row, lastProject } : row),
    };
  });
}

export function dismissKnowledgeGap(vault: string, query: string): boolean {
  const queryNorm = normalizeGapQuery(query);
  return Boolean(queryNorm) && withGapTable(vault, false, false, (db) =>
    Number(db.prepare("DELETE FROM search_gaps WHERE query_norm = ?").run(queryNorm).changes) > 0);
}

export function clearKnowledgeGaps(vault: string): number {
  return withGapTable(vault, false, 0, (db) => Number(db.prepare("DELETE FROM search_gaps").run().changes));
}
