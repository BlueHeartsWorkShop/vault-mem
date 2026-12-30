# CLI & MCP Reference

[한국어](./cli-and-mcp.ko.md)

See also: [Getting started](./getting-started.md) · [Configuration](./configuration.md) · [Architecture](./architecture.md)

## Node vs Rust

| Feature | `vault-mem` (Node, npm) | `vault-mem-mcp` (Rust binary) |
| :--- | :--- | :--- |
| No argument | Prints help | Starts the stdio MCP server |
| `mcp` | Yes | Yes |
| `search` | Yes | Yes |
| `context` | Yes | Yes |
| `toc`, `note` | Yes | Yes |
| `init`, `install`, `uninstall`, `index`, `sync`, `promote`, `compile`, `review`, `lint`, `nightly`, `weekly`, `tick`, `status`, `pages`, `page`, `supersede`, `restore`, `setup`, `schedule`, `monitor`, `config` | Yes | No |
| MCP tools | `vault_search`, `vault_index`, `vault_note` | `vault_search`, `vault_index`, `vault_note` |
| `--config`, `--vault` flags | Yes | No (use env vars or config file) |
| Creates the index | Yes | No. Fails with "No search index yet. Run `vault-mem index` first." |
| Text output | title, heading, path, score, first 320 characters | title, path, full chunk text |
| `tokenizer` config key | Applied | Ignored (always behaves like `auto`) |

The two implement tokenization separately (the Rust suffix and stopword lists are shorter), so ranking can differ slightly for the same query. The Rust binary reads the index that Node built, so keep `tokenizer: "auto"` if you use both.

The Rust companion also supports `VAULT_MEM_CONFIG`, the same global file precedence (`config.yaml` → `config.yml` → `config.json`), and safe per-vault `vault-mem.yaml` overrides. See the [configuration reference](./configuration.md) for path selection and allowed fields.

## `vault-mem` commands

```
vault-mem install [<dir> | --vault <dir>] [--locale en|ko]
                  [--agent auto|all|claude|antigravity|cursor|codex|orca|none]
                  [--no-schedule] [--no-global] [--no-sync] [--no-git] [--dry-run] [--json]
                  [--pull-ollama] [--ollama-model <name>] [--ollama-embed <name>]
vault-mem uninstall [--keep-config] [--remove-vault] [--remove-global] [--dry-run] [--json]
vault-mem init [<dir> | --vault <dir>] [--locale en|ko]
vault-mem search <query> [--k 5] [--exclude-superseded] [--full] [--json]
vault-mem toc [--filter <keyword>] [--json]
vault-mem note <title> [--project <name>] [--content <text> | --file <path> | stdin] [--json]
vault-mem pages [--status <active|superseded|deprecated|all>] [--category <cat>] [--json]
vault-mem page <wiki/path.md> [--json]
vault-mem index
vault-mem sync
vault-mem promote [--dry-run]
vault-mem compile [--dry-run] [--agent | --single] [--max-steps <1..6>]
vault-mem review [list | approve <id|--all> | dismiss <id>] [--json]
vault-mem lint [--report]
vault-mem nightly
vault-mem weekly
vault-mem tick
vault-mem status [--json]
vault-mem supersede <wiki/path.md> [--by <target>] [--json]
vault-mem restore <wiki/path.md> [--json]
vault-mem mcp
vault-mem context
vault-mem setup <claude|antigravity|cursor|codex|orca> [--dry-run]
vault-mem schedule <install|remove|status>
vault-mem monitor [--port 4173]
vault-mem config <path|show|migrate|init-vault|schema>
```

`vault-mem help`, `--help`, or `-h` prints this list.

### MCP vs CLI parity

| MCP capability | CLI equivalent |
| :--- | :--- |
| `vault_search` | `vault-mem search <query> [--k 5] [--exclude-superseded] [--full] [--json]` or `vault-mem-mcp search` |
| `vault_index` | `vault-mem toc [--filter <keyword>] [--json]` or `vault-mem-mcp toc` |
| `vault_note` | `vault-mem note <title> [--project <name>] [--content <text> \| --file <path> \| stdin] [--json]` or `vault-mem-mcp note` |
| `vault_pages` | `vault-mem pages [--status <active\|superseded\|deprecated\|all>] [--category <cat>] [--json]` and `vault-mem page <wiki/path.md> [--json]` |
| `vault_page_status` | `vault-mem supersede <wiki/path.md> [--by <target>] [--json]` and `vault-mem restore <wiki/path.md> [--json]` |
| `vault_reviews` / `vault_review_decide` | `vault-mem review [list \| approve <id\|--all> \| dismiss <id>] [--json]` |
| `open_vault_monitor` / `vault_status_snapshot` | `vault-mem status [--json]` / `vault-mem monitor [--port 4173]` |

### Flag rules

- `--config <path>` and `--vault <dir>` work with every command except `help` and `setup`.
- Known boolean flags (`--dry-run`, `--json`, `--no-schedule`, `--no-global`, `--no-sync`, `--no-git`, `--keep-config`, `--remove-vault`, `--remove-global`, `--pull-ollama`, `--exclude-superseded`, `--all`, `--report`, `--keep-json`, `--force`, `--agent`, `--single`, `--full`) never consume the following positional argument.
- Non-boolean flags accept `--flag value` or `--flag=value`.
- Unknown flags are ignored. `vault-mem init --help` therefore runs `init`.
- There is no per-command help.

### Vault and search

| Command | Options | Behavior |
| :--- | :--- | :--- |
| `init` | `<dir>` or `--vault <dir>` (`--vault` wins), `--locale en\|ko`, `--no-git` | Creates the vault layout, runs `git init` unless `--no-git`, saves the config file. |
| `index` / `sync` | none | Identical. Rewrites `recent-mem.md`, incrementally indexes `wiki/`, embeds chunks if enabled, commits if `pipeline.gitAutoCommit`. |
| `search <query>` | `--k <n>` (default 5), `--exclude-superseded`, `--full`, `--json` | Hybrid or keyword search. Does not re-index. Active replacements of superseded pages are auto-followed. |
| `toc` | `[<keyword> \| --filter <keyword>]`, `--json` | Prints the table of contents, optionally filtered by keyword. A positional `<keyword>` is shorthand for `--filter <keyword>`. |
| `note <title>` | `--project <name>`, `--content <text>` or `--file <path>` (stdin if omitted), `--json` | Saves a note to the raw inbox. |
| `pages` / `page <wiki/path.md>` | `--status <active\|superseded\|deprecated\|all>`, `--category <cat>`, `--json` | Lists wiki pages or prints one page. |
| `status` | `--json` | Markdown summary or full JSON. Probes the LLM and embedding endpoints. |
| `context` | none | Prints `{"additionalContext": "..."}` with the first 40 lines of `index.md` and the first 20 of `recent-mem.md`. |
| `supersede <wiki/path.md>` / `restore <wiki/path.md>` | `--by <target>`, `--json` | Marks a page superseded or restores it. The path must be relative, start with `wiki/`, and end with `.md`. |

`--json` output of `search`: `mode` (`hybrid`/`keyword`), `keywordHits`, `bestSimilarity`, `weak`, `results[]` (`rel`, `title`, `heading`, `text`, `score`, `status`, `supersededBy`, optional `followedFrom`, optional `pendingSupersede[]` with `{ reviewId, newRel, newTitle?, confidence? }`), plus `vectorError` or `modelMismatch` when relevant. Text output appends `[POSSIBLY SUPERSEDED, PENDING REVIEW -> ...]` to active hits that have queued supersede proposals.

### Pipeline

| Command | Options | Behavior | LLM |
| :--- | :--- | :--- | :--- |
| `promote` | `--dry-run` | Session turns → `raw/sessions/`. Dry run only counts pending turns. | Yes (not for dry run) |
| `compile` | `--dry-run`, `--agent \| --single`, `--max-steps <1..6>` | `raw/` → `wiki/`. Dry run only lists the `raw/` files that would be compiled: no LLM call, no writes, no job lock. `--agent` enables bounded tool-loop mode; `--single` forces single-shot (default). `--max-steps` sets `compileMaxSteps` 1..6 (default 3). `--agent` and `--single` are mutually exclusive. Output includes tool-call count when `toolCalls > 0`. | Yes (not for dry run) |
| `review` | `list` (default), `approve <id\|--all>`, `dismiss <id>`, `--json` | Inspect, approve, or dismiss pending supersede reviews queued by `compile`. | No |
| `lint` | `--report` | Prints JSON (broken links, orphans, missing summaries). `--report` writes `outputs/reports/YYYY-MM-DD-lint.md`. | No |
| `nightly` | none | `promote` → `compile` → `sync`. | If there is pending work |
| `weekly` | none | `lint` with report, then commit if `gitAutoCommit`. | No |
| `tick` | none | Runs `nightly`/`weekly` only if due, and triggers auto-promote when threshold/cooldown conditions are met. | As above |

`index`, `sync`, `promote`, `compile`, `nightly`, `weekly`, and `auto-promote` acquire `.vault-mem/job.lock/`; a second concurrent job fails with "Another vault-mem job is already running." Review queue mutations acquire `.vault-mem/review.lock/`.

### Integration and operations

| Command | Options | Behavior |
| :--- | :--- | :--- |
| `install` | `[<dir> \| --vault <dir>]`, `--locale en\|ko`, `--agent auto\|all\|claude\|antigravity\|cursor\|codex\|orca\|none`, `--no-schedule`, `--no-global`, `--no-sync`, `--no-git`, `--pull-ollama`, `--ollama-model <name>`, `--ollama-embed <name>`, `--dry-run`, `--json` | One-line setup: initializes vault, optionally installs global binary, configures MCP agents, syncs, and installs scheduler. |
| `uninstall` | `--keep-config`, `--remove-vault`, `--remove-global`, `--dry-run`, `--json` | Removes scheduler and MCP registrations; keeps vault Markdown files unless `--remove-vault` is set. |
| `mcp` | `--config`, `--vault` | Starts the Memory MCP server on stdio. |
| `setup <target>` | `--dry-run` | Registers the MCP entry for `claude`, `antigravity`, `cursor`, `codex`, or `orca`. Prints `{target, configPath, dryRun, entry, written}`. |
| `schedule <sub>` | `install`, `remove`, `status` (default) | Manages the periodic `tick` job. `install` carries `--config`/`--vault` into the job. |
| `monitor` | `--port <n>` (default 4173) | Loopback web dashboard. There is no `--host` flag. |

### Configuration

| Command | Purpose |
| :--- | :--- |
| `vault-mem config path [--json]` | Show the global and vault config paths and whether each file exists. |
| `vault-mem config show [--json]` | Print the merged configuration and redact literal LLM and embedding API keys and URL userinfo. YAML is the default. |
| `vault-mem config migrate [--keep-json] [--dry-run] [--json]` | Convert legacy JSON to YAML. By default, the source is renamed to `config.json.bak`. `--keep-json` retains it and `--dry-run` previews the operation. An existing YAML target is skipped. |
| `vault-mem config init-vault [--vault <dir>] [--force]` | Write a commented `vault-mem.yaml` template at the vault root. `--force` replaces an existing file. |
| `vault-mem config schema` | Print the JSON Schema. |

## `vault-mem-mcp` commands

```
vault-mem-mcp                                      # stdio MCP server
vault-mem-mcp mcp                                  # same
vault-mem-mcp search <query> [--k 5] [--exclude-superseded] [--json]
vault-mem-mcp toc [--filter <keyword>] [--json]
vault-mem-mcp note <title> [--project <name>] [--content <text> | --file <path> | stdin] [--json]
vault-mem-mcp context
```

The query is every argument before the first `--` flag. `--json` output matches the Node shape (including `pendingSupersede` notices on active hits and `followedFrom` replacements) with these differences: `bestSimilarity` is `null` without vector search; results carry `similarity` for vector hits; `status` appears only when not `active`; `supersededBy` only when set.

## MCP reference

### Memory MCP (`vault-mem mcp`, server name `vault-mem`)

| Tool | Parameters | Result |
| :--- | :--- | :--- |
| `vault_search` | `query` (string, required), `k` (integer 1–15, default 5), `includeSuperseded` (boolean, optional, default `true`) | Mode/count line followed by matching chunks |
| `vault_index` | `filter` (string, optional) | `index.md` (with `filter`: `## ` headings and matching lines) plus the first 35 lines of `recent-mem.md` |
| `vault_note` | `title` (string, required), `content` (string, required), `project` (string, default `general`) | Writes `raw/remote/YYYY-MM-DD-<slug>.md`; secrets are redacted. Same title on the same day appends. |

Arguments for `tools/call`:

```json
{ "name": "vault_search", "arguments": { "query": "how is the index built", "k": 5 } }
```

```json
{ "name": "vault_index", "arguments": { "filter": "decisions" } }
```

```json
{ "name": "vault_note", "arguments": { "title": "Use WAL mode", "project": "my-app", "content": "- Decision: enable SQLite WAL\n- Reason: concurrent readers" } }
```

The native `vault-mem-mcp` server supports all three core tools (`vault_search`, `vault_index`, and `vault_note`) in MCP mode and the corresponding `search`, `toc`, and `note` commands in CLI mode.

### Monitor UI tools (unified `vault-mem` MCP server since v0.8.0)

Since v0.8.0, these tools and the `ui://vault-mem/dashboard.html` MCP App resource are registered directly inside `vault-mem mcp` via `registerMonitorTools(server, configOverrides)`. They respect `--vault` and `--config` passed to `vault-mem mcp`.

| Tool | Parameters | Visibility | Purpose |
| :--- | :--- | :--- | :--- |
| `open_vault_monitor` | none | Model and app | Opens the dashboard and returns a Markdown status summary |
| `vault_status_snapshot` | none | Model and app | Inline status card and Markdown summary |
| `app_get_status` | none | App only | Full status as structured content |
| `app_run_action` | `action`: `sync` \| `index` \| `lint` \| `nightly` | App only | Runs a whitelisted action |
| `app_search` | `query` (1–300 chars), `k` (1–15, default 5), `includeSuperseded` (boolean, optional) | App only | Search tester |
| `vault_reviews` | none | App only | Lists pending supersede reviews |
| `vault_review_decide` | `action`: `approve` \| `dismiss`, `id` (string) | App only | Approves or dismisses a pending supersede review |
| `vault_pages` | `rel` (string, optional) | App only | Lists wiki pages or reads a single page detail |
| `vault_page_status` | `action`: `supersede` \| `restore`, `rel` (string), `by` (string, optional) | App only | Marks a wiki page superseded or restores it |

Resource: `ui://vault-mem/dashboard.html` (`text/html;profile=mcp-app`). "App only" relies on the client honoring `_meta.ui.visibility`.

```json
{ "name": "vault_status_snapshot", "arguments": {} }
```

```json
{ "name": "app_search", "arguments": { "query": "scheduler", "k": 3 } }
```

## MCP call flow

```mermaid
sequenceDiagram
    actor U as You
    participant C as AI client
    participant S as vault-mem mcp
    participant F as Vault
    participant W as vault-mem monitor
    C->>S: vault_index
    S->>F: Read index.md and recent-mem.md
    S-->>C: Overview of the vault
    C->>S: vault_search
    S->>F: Query the search index
    S-->>C: Matching chunks
    C->>S: vault_note
    S->>F: Write raw/remote/ note
    S-->>C: Saved
    U->>W: Open 127.0.0.1:4173
    W->>F: Read status, pages and reviews
    W-->>U: Dashboard
```

A note saved with `vault_note` is not searchable until it is compiled into `wiki/` and indexed. `vault-mem monitor` is a separate process from the MCP server and reads the same vault.

## MCP client snippets

Memory MCP, npm install:

```json
{
  "mcpServers": {
    "vault-mem": { "command": "vault-mem", "args": ["mcp"] }
  }
}
```

With an explicit vault:

```json
{
  "mcpServers": {
    "vault-mem": {
      "command": "vault-mem",
      "args": ["mcp", "--vault", "/path/to/vault-mem"]
    }
  }
}
```

Native binary (`vault_search`, `vault_index`, `vault_note`):

```json
{
  "mcpServers": {
    "vault-mem": {
      "command": "/path/to/vault-mem-mcp",
      "args": [],
      "env": { "VAULT_MEM_VAULT": "/path/to/vault-mem" }
    }
  }
}
```

Unified MCP bundle (source build):

```json
{
  "mcpServers": {
    "vault-mem": {
      "command": "node",
      "args": ["--no-warnings", "/path/to/vault-mem/packages/cli/dist/mcp-server.mjs"]
    }
  }
}
```

Use absolute paths in `args` and `env`; `~` is not expanded by every client.

The build also produces self-contained plugin folders under `packages/cli/dist/plugins/{antigravity,claude,codex,orca}` (manage with `vault-mem plugin <list|path|install|uninstall>`). See [Monitor & Plugins](./monitor.md) and [Architecture](./architecture.md#monitor).

## Monitor HTTP API

Served by `vault-mem monitor` on `127.0.0.1`.

| Method and path | Body | Response |
| :--- | :--- | :--- |
| `GET /`, `GET /index.html` | | Dashboard HTML |
| `GET /api/status` | | Status JSON |
| `POST /api/action` | `{"action": "sync"}` (`sync`, `index`, `lint`, `nightly`) | `{ok, action, message, busy?}`; `409` when busy |
| `POST /api/search` | `{"query": "...", "k": 5, "includeSuperseded": true}` (`k` clamped to 1–15) | `{ok, query, response?, error?}` |
| `GET /api/reviews` | | `{reviews: PendingReview[]}` |
| `POST /api/reviews/approve` | `{"id": "..."}` | `{ok, review?, error?}` |
| `POST /api/reviews/dismiss` | `{"id": "..."}` | `{ok, review?, error?}` |
| `GET /api/pages` | | `{pages: VaultPageSummary[]}` |
| `GET /api/page?rel=wiki/...` | | `{page: VaultPageDetail}`; `404` if missing |
| `POST /api/pages/supersede` | `{"rel": "wiki/...", "by": "..."}` | `{ok, path?, error?}` |
| `POST /api/pages/restore` | `{"rel": "wiki/..."}` | `{ok, page}` |

Errors: `400` bad request, `401` missing or wrong token, `403` non-loopback `Host`/`Origin`, `404` unknown route, `413` body over 64 KiB, `500` status failure. Token setup: [Configuration](./configuration.md#monitor-token).
