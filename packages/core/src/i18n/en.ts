export interface Messages {
  locale: "en" | "ko";
  indexTitle: string;
  indexIntro: string;
  logTitle: string;
  vaultGuide: string;
  vault: {
    indexTitle: string;
    indexIntro: string;
    logTitle: string;
    vaultGuide: string;
  };
  search: {
    title: string;
    searching: string;
    indexing: string;
    results: string;
    noResults: string;
    hybrid: string;
    keyword: string;
    weak: string;
    keywordHits: string;
    bestSimilarity: string;
    vectorError: string;
    modelMismatch: string;
  };
  searchStatus: {
    title: string;
    searching: string;
    indexing: string;
    results: string;
    noResults: string;
    hybrid: string;
    keyword: string;
    weak: string;
    keywordHits: string;
    bestSimilarity: string;
    vectorError: string;
    modelMismatch: string;
  };
  monitor: {
    title: string;
    headings: {
      sync: string;
      index: string;
      lint: string;
      nightly: string;
    };
    labels: {
      sync: string;
      index: string;
      lint: string;
      nightly: string;
      vault: string;
      status: string;
      pages: string;
      chunks: string;
      embedded: string;
      dbSize: string;
      lastSync: string;
      nextRun: string;
      schedule: string;
      updated: string;
      results: string;
      keywordHits: string;
      similarity: string;
    };
    statuses: {
      sync: string;
      index: string;
      lint: string;
      nightly: string;
      ok: string;
      idle: string;
      running: string;
      pending: string;
      error: string;
      disabled: string;
      stale: string;
      synced: string;
      skipped: string;
    };
    actions: {
      sync: string;
      index: string;
      lint: string;
      nightly: string;
    };
  };
  errors: {
    generic: string;
    unknown: string;
    configLoad: string;
    configInvalid: string;
    configSave: string;
    vaultNotFound: string;
    vaultInit: string;
    gitInit: string;
    dbOpen: string;
    indexFailed: string;
    searchFailed: string;
    embedFailed: string;
    unknownLocale: string;
  };
}

const vaultGuide = [
  "# Vault Guide",
  "",
  "This is a local-first knowledge vault managed by `vault-mem`.",
  "",
  "## Layout",
  "",
  "- `raw/` — raw source material (articles, attachments, sessions, remote captures)",
  "- `wiki/` — curated notes: projects, concepts, decisions, howtos, queries",
  "- `outputs/` — generated reports",
  "- `.vault-mem/` — local search database and scheduler lock files",
  "",
  "## Conventions",
  "",
  "- Every wiki page is Markdown with YAML frontmatter.",
  "- Use `status` to mark pages as `active`, `superseded`, or `deprecated`.",
  "- Keep sources in a dedicated `## Sources` section so it can be skipped when indexing.",
  "- Never store secrets, credentials, or personal data in the vault.",
  "",
  "## Commands",
  "",
  "- `vault-mem init --vault <dir>` — initialize a vault",
  "- `vault-mem index` — rebuild the search index",
  "- `vault-mem search <query>` — search the vault",
  "- `vault-mem monitor` — open the live status view",
  "",
].join("\n");

export const en: Messages = {
  locale: "en",
  indexTitle: "Vault Index",
  indexIntro:
    "This vault is managed by vault-mem. Wiki pages live under `wiki/`, raw captures under `raw/`, and generated reports under `outputs/`.",
  logTitle: "Activity Log",
  vaultGuide,
  vault: {
    indexTitle: "Vault Index",
    indexIntro:
      "This vault is managed by vault-mem. Wiki pages live under `wiki/`, raw captures under `raw/`, and generated reports under `outputs/`.",
    logTitle: "Activity Log",
    vaultGuide,
  },
  search: {
    title: "Search",
    searching: "Searching…",
    indexing: "Indexing…",
    results: "{count} results",
    noResults: "No results found.",
    hybrid: "Hybrid search (keyword + vector)",
    keyword: "Keyword search",
    weak: "Weak match — results may be incomplete.",
    keywordHits: "Keyword hits",
    bestSimilarity: "Best similarity",
    vectorError: "Vector search failed; showing keyword results.",
    modelMismatch: "Embedding model changed; re-index required.",
  },
  searchStatus: {
    title: "Search",
    searching: "Searching…",
    indexing: "Indexing…",
    results: "{count} results",
    noResults: "No results found.",
    hybrid: "Hybrid search (keyword + vector)",
    keyword: "Keyword search",
    weak: "Weak match — results may be incomplete.",
    keywordHits: "Keyword hits",
    bestSimilarity: "Best similarity",
    vectorError: "Vector search failed; showing keyword results.",
    modelMismatch: "Embedding model changed; re-index required.",
  },
  monitor: {
    title: "Monitor",
    headings: {
      sync: "Sync",
      index: "Index",
      lint: "Lint",
      nightly: "Nightly",
    },
    labels: {
      sync: "Last sync",
      index: "Index",
      lint: "Lint",
      nightly: "Nightly",
      vault: "Vault",
      status: "Status",
      pages: "Pages",
      chunks: "Chunks",
      embedded: "Embedded",
      dbSize: "Database size",
      lastSync: "Last sync",
      nextRun: "Next run",
      schedule: "Schedule",
      updated: "Updated",
      results: "Results",
      keywordHits: "Keyword hits",
      similarity: "Best similarity",
    },
    statuses: {
      sync: "Synced",
      index: "Indexed",
      lint: "Checked",
      nightly: "Scheduled",
      ok: "OK",
      idle: "Idle",
      running: "Running",
      pending: "Pending",
      error: "Error",
      disabled: "Disabled",
      stale: "Stale",
      synced: "Synced",
      skipped: "Skipped",
    },
    actions: {
      sync: "Sync now",
      index: "Build index",
      lint: "Lint vault",
      nightly: "Run nightly",
    },
  },
  errors: {
    generic: "Something went wrong.",
    unknown: "Unknown error: {error}",
    configLoad: "Failed to load config: {error}",
    configInvalid: "Invalid configuration: {error}",
    configSave: "Failed to save config: {error}",
    vaultNotFound: "Vault not found: {path}",
    vaultInit: "Failed to initialize vault: {error}",
    gitInit: "Failed to initialize git repository: {error}",
    dbOpen: "Failed to open search database: {error}",
    indexFailed: "Indexing failed: {error}",
    searchFailed: "Search failed: {error}",
    embedFailed: "Embedding failed; falling back to keyword search: {error}",
    unknownLocale: "Unsupported locale: {locale}",
  },
};
