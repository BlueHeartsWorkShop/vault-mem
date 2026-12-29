# Architecture

[한국어](./architecture.ko.md)

See also: [Getting started](./getting-started.md) · [CLI & MCP reference](./cli-and-mcp.md) · [Configuration](./configuration.md)

## Monorepo layout

```
vault-mem/
├── packages/
│   ├── core/       @blueheartsworkshop/vault-mem-core
│   │   └── src/    config, db, search, tokenizer, vault, redact,
│   │               pipeline/, scheduler/, ingestors/, providers/, i18n/
│   ├── cli/        @blueheartsworkshop/vault-mem          (bin: vault-mem)
│   │   └── src/    cli.ts, mcp-server.ts, setup.ts
│   └── monitor/    @blueheartsworkshop/vault-mem-monitor
│       └── src/    status.ts, mcp-server.ts, web-server.ts, ui/
├── crates/
│   └── vault-mem-cli/   Rust crate (bin: vault-mem-mcp)
├── schemas/
│   └── config.schema.json
├── docs/
└── .github/workflows/   ci.yml, release.yml
```

```
AI client ──stdio──> Memory MCP (Node or Rust) ──┐
Terminal  ─────────> vault-mem CLI ──────────────┤
Scheduler ─────────> vault-mem tick ─────────────┼──> core ──> vault (Markdown)
Browser   ──HTTP───> Monitor web server ─────────┤              └─ .vault-mem/search.db
AI client ──stdio──> Monitor MCP App ────────────┘
```

The CLI is bundled with esbuild and includes core and monitor. The Rust binary is an independent reader of the same `search.db`.

## Vault storage

```
<vault>/
├── VAULT.md  index.md  log.md  recent-mem.md
├── .gitignore  .vaultmemignore (optional)
├── raw/{articles,attachments,sessions,remote}/
├── wiki/{projects,concepts,decisions,howto,queries}/
├── outputs/reports/
└── .vault-mem/
    ├── search.db          SQLite index (ignored by Git)
    ├── job.lock/          job lock (ignored by Git)
    ├── review.lock/       review queue lock (ignored by Git)
    ├── pending-reviews.json  queued supersede reviews
    ├── state.json         promotion watermark, compiled hashes
    ├── status.json        last job and schedule results
    └── events.jsonl       structured events (last 500)
```

Markdown is the source of truth. `search.db` can be rebuilt with `vault-mem index`.

## SQLite schema (version 1)

| Table | Columns | Purpose |
| :--- | :--- | :--- |
| `meta` | `key`, `value` | `embed_model`, `embed_dim`, `tokenizer` |
| `pages` | `rel`, `hash` (SHA-1) | Change detection |
| `chunks` | `id`, `rel`, `title`, `heading`, `text`, `model`, `vec` (float32 BLOB), `status`, `superseded_by` | Searchable units; index on `rel` |
| `fts` | `terms` (FTS5, `unicode61 remove_diacritics 0`) | Pre-tokenized text; `rowid` = `chunks.id` |
| `qcache` | `model`, `query`, `vec`, `at` | Query embedding cache (500 entries) |

The database uses WAL mode, a 5 s busy timeout, and `PRAGMA user_version`. Vectors live in `chunks`; no vector extension is used.

## Indexing

1. Walk `wiki/**/*.md`, skipping dotfiles, symlinks, and ignored paths.
2. Compare SHA-1 hashes; replace changed pages and remove deleted ones in one transaction.
3. Split each page at `## ` headings. Sections over 1500 characters are split with a 100-character overlap. `Sources`/`출처` sections are skipped.
4. The title comes from front matter, then the first H1, then the file name. Tags are added to the FTS terms.
5. If embeddings are enabled, embed pending chunks in batches of 64. A model change clears old vectors. On failure, indexing continues with keyword search.

## Multilingual tokenizer

Text is NFC-normalized and split into script runs before FTS5 sees it.

| Script | Tokens |
| :--- | :--- |
| Hangul | suffix-stripped stem (`k…`, or `u…` for one syllable) plus character bigrams (`b…`) |
| Chinese characters / Japanese kana | the run plus bigrams (`c…`) |
| Other letters and digits | lowercased words of 2+ characters |

English and Korean stopwords are removed from queries only. This is heuristic stemming, not morphological analysis.

## Hybrid search with RRF

1. **Keyword:** query tokens are OR-ed into FTS5 and ranked by BM25 (top 30).
2. **Vector (optional):** brute-force cosine similarity over stored vectors, keeping hits ≥ `minSimilarity` (top 30).
3. **Fusion:** Reciprocal Rank Fusion, `score = Σ 1 / (60 + rank)`.
4. Pages marked `superseded` or `deprecated` are multiplied by 0.35.

If embedding fails, or the Node CLI finds a model mismatch, results fall back to keyword mode. `weak: true` means neither side matched.

## Memory pipeline

```
session transcripts ─┐
markdown folders ────┼─ promote ─> raw/sessions/ ─┐
                                                  ├─ compile ─> wiki/ + index.md
vault_note ────────────────────> raw/remote/ ─────┘                  │
                                                     sync ─> search.db, recent-mem.md
                                                     lint ─> outputs/reports/
```

- **promote:** groups new turns by project and asks the LLM for durable knowledge. Each turn is cut to 1200 characters per side. A watermark and IDs in `state.json` prevent reprocessing.
- **compile:** processes `raw/` files whose hash changed (first 7000 characters of the body). Source text is wrapped as untrusted data in the prompt. Output goes only to the five wiki categories; existing pages are merged, and `superseded` pages are left alone.

### Bounded Tool-Loop (`agent` mode)

By default, `compile` runs in single-shot mode (`single`): one pass over changed files, output written once. With `--agent` (or `pipeline.compileMode: agent`), the compiler enters a bounded tool-loop with `pipeline.compileMaxSteps` (1..6, default 3). Each iteration:

- Calls read-only tools: `search_wiki` (local FTS5 BM25 keyword search) and `read_page` (`safeWikiPath` + `assertInsideVault` + `redact` + 3,500-char cap).
- Deduplicates identical tool calls within the same compile run.
- Escapes prompt-injection boundary tags: `<untrusted_source>`, `<existing_decisions>`, and `<vault_context>` are HTML-escaped (`&lt;`/`&gt;`) before prompt insertion.
- Converges to a final `pages` JSON output at the forced last step, ensuring bounded termination regardless of intermediate tool calls.

Guardrails:
- **Duplicate call deduplication:** identical `search_wiki`/`read_page` calls in one compile cycle are collapsed.
- **Prompt-injection tag escaping:** `<untrusted_source>` and `<vault_context>` are neutralized.
- **Forced final-step `pages` JSON convergence:** the loop always produces a complete `pages` JSON on the last step, preventing partial outputs.
- **sync:** snapshot, index, optional commit.
- **lint:** broken `[[wikilinks]]`, orphan pages, missing summaries.

`nightly` = promote → compile → sync. `weekly` = lint + optional commit. `tick` runs whichever is due.

### LLM failover

`ChainedLlmProvider` tries eligible endpoints sequentially, starting with the primary and following the configured fallback order. To skip unavailable candidates quickly, it caches successful reachability probes for 15 seconds and failed probes for 60 seconds and shares in-flight checks for each candidate. A chat failure starts a per-candidate cooldown. The last candidate that fits the input limit can still be tried when its probe or cooldown would otherwise block it. `chatJson()` parses each response within the same failover loop.

### Locking

A job lock is a directory published by atomic rename, holding an `owner-<uuid>.json` with the PID. A lock whose process has died or whose directory is corrupted/empty is reclaimed. `index`, `sync`, `promote`, `compile`, `nightly`, `weekly`, `auto-promote`, and monitor actions lock `.vault-mem/job.lock/`; review queue mutations lock `.vault-mem/review.lock/`.

### Events

Jobs append to `events.jsonl` (`timestamp`, `level`, `job`, `message`, `data`) and update `status.json`. The monitor reads both.

### Git auto-commit

With `gitAutoCommit`, and only if the vault has its own `.git`, changed files that are not ignored are staged and committed **by explicit path**, so files already staged outside that list are not included in the commit. This covers all such changes in the vault, including your manual edits. `gitAutoPush` then runs `git push`.

## Monitor

One status module backs two front ends and one HTML dashboard:

- **MCP App:** `ui://vault-mem/dashboard.html`, calling app-only tools.
- **Loopback web UI:** `vault-mem monitor`, calling `/api/*`.

`pnpm build` bundles a self-contained `dashboard.html` and these plugin folders:

```
packages/monitor/dist/plugins/
├── claude/        .claude-plugin/plugin.json, .mcp.json, dist/
├── antigravity/   plugin.json, mcp_config.json, dist/
├── codex/         mcp.json, dist/
└── orca/          orca-mcp.json, README.md, dist/
```

The manifests start `node --no-warnings <plugin root>/dist/mcp-server.mjs`, using `${CLAUDE_PLUGIN_ROOT}` and `${PLUGIN_ROOT}` respectively.

## Security and privacy

| Area | Design |
| :--- | :--- |
| Local first | No service of its own. Network calls go to the LLM/embedding URLs you configure, plus `git push` if enabled. |
| Secrets | Pattern redaction on pipeline and note input ([details](./configuration.md#secret-redaction)). Indexed wiki text is not redacted. |
| Paths | Vault paths are checked against traversal and symlink escape. |
| Prompt injection | `compile` marks source text as untrusted. This reduces, but does not remove, the risk. Review generated pages. |
| Web server | Loopback bind only, `Host` and `Origin` validation, 64 KiB body limit, action whitelist, optional constant-time token check. |
| Files | Global config is discovered in order: `config.yaml` → `config.yml` → `config.json`. Per-vault `vault-mem.yaml` overrides follow a strict allowlist. Global and per-vault config files reject symlinks and are capped at 1 MiB. Config files are written with mode `0600` and new config directories are created with mode `0700`. MCP client configs are backed up before editing. |

Vault files and `search.db` are **not encrypted**. See [SECURITY.md](../SECURITY.md) to report issues.
