# Architecture

[한국어](./architecture.ko.md)

See also: [Getting started](./getting-started.md) · [CLI & MCP reference](./cli-and-mcp.md) · [Configuration](./configuration.md)

vault-mem is a local-first memory system for AI agents. Knowledge lives in plain Markdown files. A disposable SQLite index makes them searchable, and an LLM pipeline turns raw session history into curated wiki pages. There is no hosted service and no database server.

Four principles shape the design:

| Principle | Consequence |
| :--- | :--- |
| **Files are the source of truth** | The search index can be deleted and rebuilt. You can read, edit, diff, and version your memory with ordinary tools. |
| **Degrade, do not fail** | Without an embedding endpoint, search still works on keywords. With several LLM endpoints, a dead host is skipped. |
| **Bounded LLM behavior** | The agent loop has a hard step limit and two read-only tools. |
| **Model output is untrusted** | Target paths are rebuilt and validated in code, categories are allowlisted, and supersede changes are queued for review by default. |

## System topology

```mermaid
flowchart LR
    subgraph Clients["Clients"]
        AI["MCP clients<br/>(AI agents)"]
        Term["Terminal and scheduler"]
        Browser["Browser"]
    end

    subgraph Front["Entry points"]
        NodeMCP["Node MCP server<br/>vault-mem mcp"]
        CLI["Node CLI<br/>vault-mem"]
        Rust["Rust binary<br/>vault-mem-mcp"]
        Monitor["Live Monitor<br/>(loopback web UI and MCP App)"]
    end

    subgraph Core["Core engine"]
        Pipeline["Pipeline<br/>promote, compile, sync, lint"]
        Search["Hybrid search and indexer"]
    end

    subgraph Storage["Vault on local disk"]
        MD[("Markdown files<br/>source of truth")]
        DB[("SQLite search.db<br/>FTS5 and vectors")]
    end

    subgraph Models["Model endpoints you configure"]
        Chain["LLM chain<br/>primary, then fallbacks"]
        Embed["Embedding endpoint<br/>(optional)"]
    end

    AI -->|stdio| NodeMCP
    AI -->|stdio| Rust
    AI -->|stdio| Monitor
    Term --> CLI
    Term --> Rust
    Browser -->|"HTTP on 127.0.0.1"| Monitor

    NodeMCP --> Search
    NodeMCP -->|vault_note| MD
    CLI --> Pipeline
    CLI --> Search
    Monitor -->|"CLI bridge"| CLI
    Rust --> DB
    Rust -->|vault_note| MD

    Pipeline --> MD
    Pipeline --> Chain
    Search --> DB
    MD -->|index| DB
    Search --> Embed
    CLI -.->|health probe| Chain
```

The Node CLI is bundled with esbuild and includes core and monitor. The Rust binary does not call into core: it is a separate implementation that reads the same `search.db` (there it writes only the query embedding cache) and saves notes to `raw/remote/`.

| Capability | Node (`vault-mem`) | Rust (`vault-mem-mcp`) |
| :--- | :--- | :--- |
| MCP tools | `vault_search`, `vault_index`, `vault_note` | `vault_search`, `vault_index`, `vault_note` |
| CLI commands | Full MCP parity plus pipeline commands | `search`, `toc`, `note`, `context` |
| Indexing and pipeline | Yes | No |
| Query tokenizer | Same code that built the index, honors `tokenizer` | Independent, simpler implementation |
| Embedding model mismatch | Reported as `modelMismatch`, keyword mode | Vectors from other models are filtered out |
| Vault override keys | Full allowlist | Full allowlist including `pipeline.compileMode` and `pipeline.compileMaxSteps` |

Because the two tokenizers are not identical, the same query can rank slightly differently in each.

### Monorepo layout

```
vault-mem/
├── packages/
│   ├── core/       @blueheartsworkshop/vault-mem-core (private; bundled into cli)
│   │   └── src/    config, db, search, tokenizer, vault,
│   │               redact, status, pipeline/, scheduler/,
│   │               ingestors/, providers/, i18n/
│   ├── cli/        @blueheartsworkshop/vault-mem
│   │               (bin: vault-mem)
│   │   └── src/    cli.ts, mcp-server.ts, setup.ts,
│   │               install.ts, vault-ops.ts
│   └── monitor/    @blueheartsworkshop/vault-mem-monitor (private; bundled into cli)
│       └── src/    status.ts, cli-bridge.ts, mcp-server.ts,
│                   web-server.ts, knowledge.ts, ui/
├── crates/
│   └── vault-mem-cli/   Rust crate (bin: vault-mem-mcp)
├── schemas/
│   └── config.schema.json
├── docs/
└── .github/workflows/   ci.yml, release.yml
```

## Vault layout and source of truth

```
<vault>/
├── VAULT.md  index.md  log.md  recent-mem.md
├── .gitignore  .vaultmemignore (optional)
├── vault-mem.yaml             (optional per-vault overrides)
├── raw/                       unprocessed input
│   ├── articles/  attachments/
│   ├── sessions/              written by promote
│   └── remote/                written by vault_note
├── wiki/                      curated knowledge, the only indexed tree
│   └── projects/  concepts/  decisions/  howto/  queries/
├── outputs/reports/           lint reports
└── .vault-mem/
    ├── search.db              SQLite index (ignored by Git)
    ├── job.lock/              job lock (ignored by Git)
    ├── review.lock/           review queue lock (ignored by Git)
    ├── pending-reviews.json   queued supersede reviews
    ├── state.json             promotion watermark, compiled hashes
    ├── status.json            last job and schedule results
    └── events.jsonl           structured events (last 500)
```

::: info What is authoritative
`wiki/**/*.md` and `raw/**/*.md` are your data. `search.db` is derived from `wiki/` and can be rebuilt with `vault-mem index`. `index.md` is regenerated by the pipeline, so do not hand-edit it. The JSON files under `.vault-mem/` are operational state: deleting `state.json` makes the pipeline reprocess inputs, and deleting `pending-reviews.json` discards queued and dismissed reviews.
:::

A page's lifecycle is carried in its front matter, so it travels with the file:

```yaml
---
title: LLM endpoint policy
summary: Which host serves compile jobs
tags: [llm, infrastructure]
status: active          # active | superseded | deprecated
superseded_by: ""       # path or wikilink of the replacement
updated: 2026-01-15
---
```

## SQLite schema and indexing

### Schema (version 1)

```mermaid
erDiagram
    pages ||--o{ chunks : "split into"
    chunks ||--|| fts : "rowid equals id"
    meta ||--o{ chunks : "records embed model"
    meta ||--o{ qcache : "same embed model"

    meta {
        TEXT key PK "embed_model, embed_dim, tokenizer"
        TEXT value
    }
    pages {
        TEXT rel PK "vault-relative path"
        TEXT hash "SHA-1 of file content"
    }
    chunks {
        INTEGER id PK
        TEXT rel "indexed"
        TEXT title
        TEXT heading
        TEXT text
        TEXT model "embedding model"
        BLOB vec "float32 array, nullable"
        TEXT status "default active"
        TEXT superseded_by
    }
    fts {
        TEXT terms "FTS5, pre-tokenized"
    }
    qcache {
        TEXT model PK
        TEXT query PK "normalized query"
        BLOB vec
        INTEGER at "milliseconds, for eviction"
    }
```

The relationships are logical: the schema declares no foreign keys, and the indexer keeps the tables consistent inside its transactions.

| Table | Purpose |
| :--- | :--- |
| `meta` | Which embedding model, dimension, and tokenizer mode produced the index |
| `pages` | Change detection |
| `chunks` | Searchable units, vectors, and lifecycle status |
| `fts` | `unicode61 remove_diacritics 0` over terms that were already tokenized in application code |
| `qcache` | Query embedding cache, newest 500 entries |

The database uses WAL mode, a 5 s busy timeout, and `PRAGMA user_version` for migrations. Vectors are plain BLOBs in `chunks`, so no SQLite extension is needed.

### Indexing pipeline

```mermaid
flowchart LR
    Walk["Walk wiki/<br/>skip dotfiles, symlinks,<br/>ignored paths"] --> Diff{"SHA-1 diff<br/>against pages"}
    Diff -->|unchanged| Keep["Keep existing rows"]
    Diff -->|changed or deleted| Split

    subgraph Tx["One transaction (WAL)"]
        Split["Split at H2 headings<br/>1500 chars, 100 overlap"] --> Tok["Multilingual tokenizer"]
        Tok --> Write["Write chunks, fts, pages"]
    end

    Write --> Pending["Select chunks<br/>where vec is NULL"]
    Keep --> Pending
    Pending -->|embeddings enabled| Batch["Embed in batches of 64"]
    Batch --> VecTx["One transaction per batch<br/>guarded vector update"]
```

1. **Scan.** Walk `wiki/**/*.md`, skipping dotfiles, symlinks, and `.vaultmemignore` matches.
2. **Diff.** Compare each file's SHA-1 with `pages.hash`. Only changed and deleted pages are touched.
3. **Chunk.** Split at `## ` headings. Text before the first heading becomes its own section. Sections over 1500 characters are cut into windows that overlap by 100 characters. `Sources`/`출처` sections and empty sections are skipped. The title comes from front matter, then the first H1, then the file name.
4. **Tokenize and write.** Title, heading, text, and tags are tokenized into `fts`. All text-side changes commit in a single transaction, so readers see either the old index or the new one.
5. **Embed.** Chunks without a vector are sent in batches of 64, as title, heading, and text. Each batch commits separately. An update applies only if the chunk and its page hash are unchanged since it was read.

Embedding is resumable: if the endpoint fails midway, keyword search already covers the new content, committed batches are kept, and the next run embeds only what is still missing. Two changes trigger wider rework:

- **Embedding model changed:** all vectors are cleared and re-embedded.
- **Tokenizer mode changed:** FTS terms are rebuilt while chunk ids and vectors are preserved.

## Multilingual tokenizer and hybrid search

FTS5's built-in tokenizers split on word boundaries, which works poorly for agglutinative Korean and unspaced Chinese or Japanese. vault-mem therefore tokenizes in application code and hands FTS5 a space-separated term list.

```mermaid
flowchart TD
    Q["Query"] --> N["NFC normalize, lowercase,<br/>collapse whitespace"]
    N --> Runs["Split into script runs<br/>Hangul, Han and Kana, other letters"]
    Runs --> Stop["Drop English and Korean stopwords"]
    Stop --> KW["Keyword search<br/>FTS5 BM25, top 30"]
    N --> Emb{"Embeddings usable?"}
    Emb -->|yes| Vec["Cosine similarity over stored vectors<br/>at or above minSimilarity, top 30"]
    Emb -->|"no or error"| Only["Keyword mode"]
    KW --> RRF["Reciprocal Rank Fusion<br/>score = sum of 1/(60+rank)"]
    Vec --> RRF
    Only --> RRF
    RRF --> Pen["superseded or deprecated<br/>score x 0.35"]
    Pen --> Follow["Auto-follow superseded_by<br/>to the active replacement"]
    Follow --> Top["Top k chunks"]
```

### Token rules

| Script run | Tokens emitted | Example |
| :--- | :--- | :--- |
| Hangul | suffix-stripped stem (`k…`, or `u…` for one syllable) plus bigrams of the original run (`b…`) | `설정에서` → `k설정 b설정 b정에 b에서` |
| Chinese characters / kana | the run plus bigrams (`c…`), for runs of 2+ characters | `設定` → `設定 c設定` |
| Other letters and digits | lowercased words of 2+ characters | `SQLite` → `sqlite` |

The `k`, `u`, `b`, and `c` prefixes keep the token families from colliding. Bigrams give partial-match recall when stemming guesses wrong. This is heuristic stemming, not morphological analysis. Stopwords are removed from queries only, never from the index. The `tokenizer` setting can restrict the special rules: `ko` or `cjk` enables only that family, and `en` (alias `latin`) treats every run as a plain word.

### Fusion and ranking

BM25 scores and cosine similarities are on unrelated scales, so vault-mem fuses **ranks** instead of scores:

```
score(chunk) = Σ 1 / (60 + rank)        rank starts at 1, summed over both lists
```

A chunk ranked 1st by keyword and 3rd by vector scores `1/61 + 1/63 ≈ 0.0323`. If its page is superseded, that becomes `0.0323 × 0.35 ≈ 0.0113`, so the stale page stays discoverable but drops below comparable current ones. Vector search is a brute-force scan, which is simple and exact at personal-vault size and grows linearly with the chunk count.

### Following superseded pages

When a stale hit names a `superseded_by` target (a path, file name, or `[[wikilink]]`), search inserts the replacement's first chunk just ahead of it and marks it `followedFrom`. This follows one hop. With `includeSuperseded: false` the stale page is removed, but its replacement is still added.

### Pending supersede notices

Before returning the top `k` chunks, search reads `.vault-mem/pending-reviews.json` (guarded by `assertInsideVault`, a 2 MiB cap, symlink check, and malformed-JSON fallback). Any queued `supersede` proposal targeting an active hit—including a `followedFrom` replacement—is attached as `pendingSupersede` (`reviewId`, `newRel`, `newTitle`, `confidence`), sorted by confidence descending and deduplicated by `newRel`. Pending proposals do not demote search scores until approved.

### Reading the response

| Field | Meaning |
| :--- | :--- |
| `mode` | `hybrid` or `keyword` |
| `vectorError` | Query embedding failed, so results are keyword only |
| `modelMismatch` | The configured embedding model differs from the indexed one (Node only) |
| `weak` | Neither keyword nor vector search matched anything |

::: tip Graceful keyword fallback
Search never depends on a model being online. If embeddings are disabled, unreachable, or mismatched, you get BM25 results from the same index with the same lifecycle ranking.
:::

## Memory pipeline and bounded tool-loop

### Overview

```mermaid
flowchart LR
    T["Session transcripts"] --> P["promote"]
    F["Markdown folders"] --> P
    P --> S["raw/sessions/"]
    N["vault_note"] --> R["raw/remote/"]
    S --> C["compile"]
    R --> C
    C --> W["wiki/ and index.md"]
    C --> Q["Supersede review queue"]
    W --> Y["sync"]
    Y --> D["search.db and recent-mem.md"]
    W --> L["lint"]
    L --> O["outputs/reports/"]
```

| Job | What it does |
| :--- | :--- |
| `promote` | Groups new turns by project and asks the LLM for durable knowledge. Each side of a turn is cut to 1200 characters. A watermark and turn IDs in `state.json` prevent reprocessing. |
| `compile` | Processes `raw/` files whose hash changed, using the first 7000 characters of each body, and writes pages into the five wiki categories. |
| `sync` | Writes the recent-session snapshot, indexes, and optionally commits. |
| `lint` | Reports broken `[[wikilinks]]`, orphan pages, and missing summaries. |

`nightly` = promote → compile → sync. `weekly` = lint plus optional commit. `tick` runs whichever is due: nightly within 6 hours of `nightHour`, weekly on Sunday within 6 hours of `weekHour`, and otherwise an auto-promote when enough turns are pending.

When a compiled page matches an existing file, the bodies are appended and source references and tags are merged. A page already marked `superseded` is never overwritten. With `supersedeMode: review` (the default), proposed replacements wait in a queue for `vault-mem review`. With `auto`, they are applied immediately.

### Single-shot and agent modes

By default, `compile` runs in `single` mode: one LLM request per source. With `--agent` (or `pipeline.compileMode: agent`), the model may first look at the existing wiki, within `pipeline.compileMaxSteps` LLM requests per source (1..6, default 3; `--max-steps` on the CLI).

```mermaid
sequenceDiagram
    autonumber
    participant C as compile
    participant L as runBoundedCompileLoop
    participant M as LLM
    participant V as Vault

    C->>L: redacted source, active decisions, maxSteps
    Note over L: clamp to 1..6 and reset the seen set
    loop steps 1 to maxSteps - 1
        L->>M: context so far, ACTION_SCHEMA
        alt action is finish, or pages returned
            M-->>L: pages
            L-->>C: pages (early exit)
        else search_wiki or read_page
            M-->>L: tool request
            alt key already in seen
                L->>L: append "already fetched" notice
            else new request
                L->>V: keyword search or page read
                V-->>L: redacted result
                L->>L: escape tags, cap at 3500 chars
            end
        end
    end
    L->>M: final step, COMPILE_PAGES_SCHEMA only
    M-->>L: pages
    L-->>C: pages, capped at maxPagesPerSource
```

| Tool | Input | Behavior |
| :--- | :--- | :--- |
| `search_wiki` | `query`, `k` (1..8, default 5) | Local FTS5 search with no embedding call. Superseded hits are excluded. Returns path, title, and a 200-character excerpt. |
| `read_page` | exact path such as `wiki/decisions/example.md` | `safeWikiPath` → `.vaultmemignore` check → `assertInsideVault` → `redact` → first 3500 characters. Unsafe and missing paths get the same error text. |

Guarantees and limits:

- **Hard bound.** A source costs at most `maxSteps` loop requests (failover may try several endpoints per request). With `maxSteps: 1`, no tools run.
- **Deduplication.** `seen` is scoped to one source. A repeated call is not executed again, but still consumes a step.
- **No write tools.** The model can only return page drafts. Code chooses the category, derives the file name from the title, and validates the path.
- **Forced final step.** The last request drops the action schema and asks only for `pages`. This bounds the loop; it does not guarantee useful content.

Tool results are wrapped in `<vault_context>`, the input in `<untrusted_source>`, and the decision list in `<existing_decisions>`. Any of these tag names found inside the content is HTML-escaped first (`<` → `&lt;`, `>` → `&gt;`), so a document cannot close its own data block and pose as instructions.

::: warning Failure behavior
An LLM or parse error aborts the run. Sources finished earlier stay recorded in `state.json`, so the next run resumes with the rest. A response that parses but contains no pages marks the source as compiled; it is retried only when its content changes. Schemas are sent to the endpoint but not re-validated locally.
:::

## Multi-endpoint LLM failover

The chain is built from `llm` (primary), `llm.fallbacks` in order, then the legacy `llm.fallbackUrl`/`fallbackModel`. Duplicate provider, URL, and model combinations are dropped. `ChainedLlmProvider` is used when there are two or more endpoints or `llm.maxInputChars` is set; otherwise the single client is called directly.

```yaml
llm:
  url: http://llm-host.local:11434/v1
  model: qwen2.5:14b
  probeTimeoutMs: 2000
  cooldownMs: 60000
  fallbacks:
    - url: http://192.168.1.50:11434/v1
      model: qwen2.5:7b
      timeoutMs: 60000
    - url: http://127.0.0.1:11434/v1
      model: qwen2.5:7b
      timeoutMs: 120000
```

::: tip Fallback timeout inheritance
A fallback entry without `timeoutMs` inherits the primary's `llm.timeoutMs` (default **120000 ms**). Set `timeoutMs` per fallback only when a specific endpoint needs a different limit, or `enableTimeout: false` to disable chat request timeouts on that endpoint.
:::

### One request through the chain

```mermaid
stateDiagram-v2
    state "Candidate (primary first)" as Candidate
    state "Cooldown gate" as Gate
    state "Probe health" as Probe
    state "Send request" as Request
    state "Set cooldown" as Cooling
    state "Skip candidate" as Skipped
    state "All failed" as Failed
    state "Succeeded" as Succeeded

    [*] --> Candidate
    Candidate --> Skipped : input exceeds maxInputChars
    Candidate --> Gate : input fits
    Gate --> Request : last eligible endpoint, gates bypassed
    Gate --> Skipped : on cooldown
    Gate --> Probe : not on cooldown
    Probe --> Request : online and model available
    Probe --> Skipped : probeTimeoutMs exceeded or model missing
    Request --> Succeeded : non-empty reply that decodes
    Request --> Cooling : error, empty reply, or bad JSON
    Cooling --> Skipped : cooldownMs starts
    Skipped --> Candidate : fall back to next
    Skipped --> Failed : none left
    Succeeded --> [*] : clear cooldown
    Failed --> [*] : throw combined error
```

### How an endpoint recovers

```mermaid
stateDiagram-v2
    state "Eligible" as Eligible
    state "Cooling down" as Cooling
    state "Cached unreachable" as Down

    [*] --> Eligible
    Eligible --> Cooling : any request failure
    Eligible --> Down : probe failed, or network-class request error
    Cooling --> Eligible : cooldownMs elapsed
    Down --> Eligible : 60 s cache expired, probed again
    Cooling --> Eligible : success while used as last resort
```

A network-class error (HTTP 429 or 5xx, timeout, abort, connection or memory errors) sets both the cooldown and the unreachable cache. The next request after both expire tries the primary first again.

| Timer | Default | Setting |
| :--- | :--- | :--- |
| Health probe timeout | 2 s | `llm.probeTimeoutMs` |
| Cooldown after a failed request | 60 s | `llm.cooldownMs` |
| Cached "reachable" result | 15 s | fixed |
| Cached "unreachable" result | 60 s | fixed |

Behavior worth knowing:

- **Per-fallback retries and timeouts.** By default, the chain makes one attempt per endpoint (`maxRetries: 0`). Setting `maxRetries` on a fallback entry retries that endpoint up to `maxRetries` additional times before marking cooldown and moving on. Setting `enableTimeout: false` disables chat request timeouts for that fallback endpoint while health probes still use `probeTimeoutMs`.
- **Last resort.** The last endpoint that fits the input limit is tried even while cooling down or unreachable.
- **Shared probes.** Concurrent callers await the same in-flight probe.
- **Same loop for JSON.** `chatJson()` parses inside the failover loop, so a model that returns invalid JSON hands over to the next one.
- **State is in memory.** Cooldowns belong to one provider instance and do not persist across processes or jobs. The Monitor's health check probes every endpoint with its own instance.
- **Key isolation.** A fallback without its own key inherits the primary key only when both URLs share an origin.

The embedding endpoint is configured separately and is not part of this chain.

## Security boundaries and threat model

The assets are your vault, your machine's other files, and your API keys. The untrusted inputs are session transcripts, imported documents, model output, and, for the Monitor, anything a web page in your browser can send to localhost.

```mermaid
flowchart TD
    subgraph Untrusted["Untrusted inputs"]
        In["Transcripts, notes, imported files"]
        Out["LLM output"]
        Web["Web pages in your browser"]
        Cfg["Vault config shipped with a repo"]
    end

    subgraph Controls["Controls"]
        Red["redact()"]
        Esc["Tag escaping"]
        Path["safeWikiPath and assertInsideVault"]
        Allow["Per-vault allowlist"]
        Loop["Loopback bind, Host and Origin checks,<br/>optional token"]
        Lock["job.lock and review.lock"]
    end

    subgraph Protected["Protected"]
        LLM["Model endpoint"]
        Vault["Vault files"]
        FS["Rest of the file system"]
        Keys["Endpoints and API keys"]
    end

    In --> Red --> Esc --> LLM
    Out --> Path --> Vault
    Path -.->|blocks escape| FS
    Cfg --> Allow -.->|blocks redirect| Keys
    Web --> Loop --> Vault
    Loop --> Lock --> Vault
```

| Threat | Defense |
| :--- | :--- |
| **Path traversal and symlink escape** | `safeWikiPath` accepts only relative `wiki/…*.md` paths without `..`, drive letters, `~`, or NUL. `assertInsideVault` rejects symlinked path segments and checks real-path containment. The database and its WAL sidecar files are checked too. |
| **Secret leakage** | `redact` masks private keys, bearer headers, URL credentials, JWTs, and common provider tokens in ingested turns, notes, compile input, and agent tool results ([details](./configuration.md#secret-redaction)). |
| **Prompt injection** | Data is delimited, delimiter tags inside it are escaped, and the system prompt says to ignore embedded instructions. The model has no write or network tools. |
| **Hostile vault config** | `vault-mem.yaml` can override only an allowlist of behavior settings. URLs, providers, API keys, fallbacks, ingest directories, the vault path, and Git auto-commit/push are refused. Config files reject symlinks and are capped at 1 MiB. |
| **Credential forwarding** | The primary API key is never inherited by a fallback on a different origin. Endpoint credentials are masked in errors and health output. |
| **DNS rebinding and cross-site requests** | The Monitor binds only to loopback, validates `Host` first and then `Origin`, caps bodies at 64 KiB, allowlists actions, sends a CSP, and can require a token on `/api/*` (`VAULT_MEM_MONITOR_TOKEN`, constant-time comparison). |
| **Concurrent writers** | `job.lock` serializes pipeline jobs and `review.lock` serializes review queue changes. |

Config files are written with mode `0600` and new config directories with `0700`. MCP client configs are backed up before editing. Global config is discovered in the order `config.yaml` → `config.yml` → `config.json`.

::: warning Residual risks
- Escaping and instructions **reduce** prompt-injection risk; they cannot remove it. Review generated pages.
- Redaction is pattern based. Unknown secret formats and personal data such as email addresses are not masked by the pipeline.
- Indexed wiki text is not redacted: it is returned by search and sent to the embedding endpoint as written.
- `.vaultmemignore` excludes matching paths from indexing, compile inputs, `readVaultPage`, and the compile agent's `read_page` tool.
- Vault files and `search.db` are **not encrypted**, and without a token any local process can call the Monitor API.
:::

Network traffic goes only to the LLM and embedding URLs you configure, plus `git push` if enabled. See [SECURITY.md](../SECURITY.md) to report issues.

## Operations

### Locking

A job lock is a directory published by atomic rename, holding an `owner-<uuid>.json` with the PID. A lock whose process has died, or whose directory is corrupted or empty, is reclaimed. `index`, `sync`, `promote`, `compile`, `nightly`, `weekly`, `auto-promote`, `restore`, `lint --report`, `supersede`, review decisions on the CLI, and Monitor actions lock `.vault-mem/job.lock/`. Review queue mutations lock `.vault-mem/review.lock/`. `supersede` acquires both `review.lock` and `job.lock`, so its page edit and index rebuild cannot race with other jobs over the index or the SQLite database. A busy lock makes the second job exit instead of waiting.

### Events

Jobs append to `events.jsonl` (`timestamp`, `level`, `job`, `message`, `data`) and update `status.json`. The monitor reads both.

### Git auto-commit

With `gitAutoCommit`, and only if the vault has its own `.git`, changed files that are not ignored are staged and committed **by explicit path**, so files already staged outside that list are not included in the commit. This covers all such changes in the vault, including your manual edits. `gitAutoPush` then runs `git push`.

## Monitor

Two front ends share one HTML dashboard:

- **MCP App:** `ui://vault-mem/dashboard.html`, calling app-only tools.
- **Loopback web UI:** `vault-mem monitor` (default port 4173), calling `/api/*`.

Both show health, backlog, index statistics, and recent events, run the allowlisted actions (`sync`, `index`, `lint`, `nightly`), test searches, and manage pages and supersede reviews.

### CLI bridge

Since v0.7.0, both front ends run vault operations (status, actions, search, reviews, and page changes) as `vault-mem` CLI subprocesses and read their `--json` or text output, so they share the CLI's locking and behavior.

```mermaid
flowchart LR
    UI["Web UI and MCP App"] --> Bridge["cli-bridge.ts"] -->|subprocess| CLI["vault-mem CLI"] --> Engine["core engine"]
```

- **Which CLI:** `VAULT_MEM_BIN` if set. Otherwise the bridge looks for the workspace or installed package, then `vault-mem` on `PATH` and in common bin directories.
- **In-process fallback:** set `VAULT_MEM_MONITOR_TRANSPORT=in-process` to call core directly. The switch is explicit: a missing CLI is reported as an error. Library calls that override settings other than `vault` and `configPath` also run in-process. In this mode, page restore takes only `review.lock`.
- **Shared status:** `getVaultStatus` lives in `packages/core/src/status.ts`, which removes the circular dependency between the `cli` and `monitor` packages.

`pnpm build` bundles a self-contained `dashboard.html` and these unified `vault-mem` plugin folders (each containing `mcp-server.mjs`, `dashboard.html`, `assets/logo.svg`, and `skills/vault-mem/SKILL.md`):

```
packages/cli/dist/plugins/
├── antigravity/   plugin.json, mcp_config.json, dist/, assets/, skills/vault-mem/
├── claude/        .claude-plugin/plugin.json, .mcp.json, dist/, assets/, skills/vault-mem/
├── codex/         plugin.json, .codex-plugin/, mcp.json, dist/, assets/, skills/vault-mem/
└── orca/          orca-mcp.json, README.md, dist/, assets/, skills/vault-mem/
```

Every manifest starts `node --no-warnings …/dist/mcp-server.mjs`. Claude uses `${CLAUDE_PLUGIN_ROOT}`, Antigravity uses `${PLUGIN_ROOT}`, and Codex and Orca use a relative path.
