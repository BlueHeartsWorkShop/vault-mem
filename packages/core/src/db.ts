import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expandTilde, getMetaDir } from "./config.js";
import { assertInsideVault } from "./vault.js";

export const SCHEMA_VERSION = 5;

function getUserVersion(db: DatabaseSync): number {
  const row = db.prepare("PRAGMA user_version").get() as unknown as
    | { user_version?: number | bigint }
    | undefined;
  return Number(row?.user_version ?? 0);
}

function migrate(db: DatabaseSync): void {
  const version = getUserVersion(db);
  if (version < 1) {
    db.exec("BEGIN");
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS meta (
          key TEXT PRIMARY KEY,
          value TEXT
        );
        CREATE TABLE IF NOT EXISTS pages (
          rel TEXT PRIMARY KEY,
          hash TEXT
        );
        CREATE TABLE IF NOT EXISTS chunks (
          id INTEGER PRIMARY KEY,
          rel TEXT,
          title TEXT,
          heading TEXT,
          text TEXT,
          model TEXT,
          vec BLOB,
          status TEXT DEFAULT 'active',
          superseded_by TEXT DEFAULT ''
        );
        CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(
          terms,
          tokenize='unicode61 remove_diacritics 0'
        );
        CREATE TABLE IF NOT EXISTS qcache (
          model TEXT,
          query TEXT,
          vec BLOB,
          at INTEGER,
          PRIMARY KEY (model, query)
        );
        CREATE INDEX IF NOT EXISTS idx_chunks_rel ON chunks(rel);
        PRAGMA user_version = 1;
      `);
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
  if (version < 2) {
    db.exec("BEGIN");
    try {
      // Inspect existing columns in pages
      const cols = db.prepare("PRAGMA table_info(pages)").all() as unknown as Array<{ name: string }>;
      const colNames = new Set(cols.map((c) => c.name));

      function addColumnIfMissing(col: string, def: string): void {
        if (!colNames.has(col)) {
          db.exec(`ALTER TABLE pages ADD COLUMN ${col} ${def}`);
        }
      }

      addColumnIfMissing("project", "TEXT DEFAULT ''");
      addColumnIfMissing("category", "TEXT DEFAULT ''");
      addColumnIfMissing("tags", "TEXT DEFAULT '[]'");
      addColumnIfMissing("updated_at", "TEXT DEFAULT ''");

      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_pages_project ON pages(project);
        CREATE INDEX IF NOT EXISTS idx_pages_category ON pages(category);
        CREATE INDEX IF NOT EXISTS idx_pages_updated_at ON pages(updated_at);
        PRAGMA user_version = 2;
      `);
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
  if (version < 3) {
    db.exec("BEGIN");
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS links (
          from_rel TEXT NOT NULL,
          to_rel TEXT NOT NULL,
          kind TEXT NOT NULL DEFAULT 'wikilink',
          PRIMARY KEY (from_rel, to_rel, kind)
        );
        CREATE INDEX IF NOT EXISTS idx_links_to_rel ON links(to_rel);
        CREATE INDEX IF NOT EXISTS idx_links_from_rel ON links(from_rel);
        PRAGMA user_version = 3;
      `);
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
  if (version < 4) {
    db.exec("BEGIN");
    try {
      const cols = db.prepare("PRAGMA table_info(pages)").all() as unknown as Array<{ name: string }>;
      const colNames = new Set(cols.map((c) => c.name));
      const addColumnIfMissing = (col: string, def: string): void => {
        if (!colNames.has(col)) {
          db.exec(`ALTER TABLE pages ADD COLUMN ${col} ${def}`);
        }
      };
      addColumnIfMissing("valid_until", "TEXT DEFAULT ''");
      addColumnIfMissing("review_after", "TEXT DEFAULT ''");
      addColumnIfMissing("verified_at", "TEXT DEFAULT ''");
      db.exec("PRAGMA user_version = 4;");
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
  if (version < 5) {
    db.exec("BEGIN");
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS search_gaps (
          query_norm TEXT PRIMARY KEY,
          query TEXT NOT NULL,
          count INTEGER NOT NULL DEFAULT 1,
          zero_hits INTEGER NOT NULL DEFAULT 0,
          weak_hits INTEGER NOT NULL DEFAULT 0,
          last_mode TEXT NOT NULL DEFAULT 'keyword',
          last_project TEXT NOT NULL DEFAULT '',
          last_best_similarity REAL,
          first_seen TEXT NOT NULL,
          last_seen TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_search_gaps_last_seen ON search_gaps(last_seen);
        CREATE INDEX IF NOT EXISTS idx_search_gaps_count ON search_gaps(count DESC);
        PRAGMA user_version = 5;
      `);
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
}

export function openSearchDb(vault: string): DatabaseSync {
  const vaultPath = path.resolve(expandTilde(vault));
  const rawMetaDir = path.join(vaultPath, ".vault-mem");
  const metaDir = assertInsideVault(vaultPath, rawMetaDir);
  fs.mkdirSync(metaDir, { recursive: true });
  const rawDbPath = path.join(rawMetaDir, "search.db");
  // Also validate sidecar files (including dangling symlinks) if present
  for (const suffix of ["-wal", "-shm"]) {
    const rawSidecar = rawDbPath + suffix;
    if (fs.lstatSync(rawSidecar, { throwIfNoEntry: false })) {
      assertInsideVault(vaultPath, rawSidecar);
    }
  }
  const dbPathValidated = assertInsideVault(vaultPath, rawDbPath);
  const db = new DatabaseSync(dbPathValidated);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA busy_timeout = 5000;");
  migrate(db);
  return db;
}

export function getMeta(db: DatabaseSync, key: string): string | null {
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as unknown as
    | { value?: string | null }
    | undefined;
  if (row?.value === undefined || row.value === null) return null;
  return String(row.value);
}

export function setMeta(db: DatabaseSync, key: string, value: string): void {
  db.prepare(
    "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, value);
}

export interface DbStats {
  exists: boolean;
  bytes: number;
  pages: number;
  chunks: number;
  embeddedChunks: number;
  qcache: number;
  links: number;
  schemaVersion: number;
  embedModel: string | null;
  embedDim: number | null;
}

export function getDbStats(vault: string): DbStats {
  const resolvedVault = path.resolve(expandTilde(vault));
  const empty: DbStats = {
    exists: false,
    bytes: 0,
    pages: 0,
    chunks: 0,
    embeddedChunks: 0,
    qcache: 0,
    links: 0,
    schemaVersion: 0,
    embedModel: null,
    embedDim: null,
  };
  if (!fs.existsSync(resolvedVault)) {
    return empty;
  }
  const dbPath = assertInsideVault(resolvedVault, path.join(getMetaDir(resolvedVault), "search.db"));
  if (!fs.existsSync(dbPath)) {
    return empty;
  }

  const bytes = fs.statSync(dbPath).size;
  const db = openSearchDb(resolvedVault);
  try {
    const count = (sql: string): number => {
      const row = db.prepare(sql).get() as unknown as { c?: number | bigint } | undefined;
      return Number(row?.c ?? 0);
    };
    const embedModel = getMeta(db, "embed_model");
    const embedDimRaw = getMeta(db, "embed_dim");
    const embedDimNum = embedDimRaw === null ? NaN : Number.parseInt(embedDimRaw, 10);

    return {
      exists: true,
      bytes,
      pages: count("SELECT COUNT(*) AS c FROM pages"),
      chunks: count("SELECT COUNT(*) AS c FROM chunks"),
      embeddedChunks: count("SELECT COUNT(*) AS c FROM chunks WHERE vec IS NOT NULL"),
      qcache: count("SELECT COUNT(*) AS c FROM qcache"),
      links: count("SELECT COUNT(*) AS c FROM links"),
      schemaVersion: getUserVersion(db),
      embedModel: embedModel && embedModel.length > 0 ? embedModel : null,
      embedDim: Number.isFinite(embedDimNum) ? embedDimNum : null,
    };
  } finally {
    db.close();
  }
}
