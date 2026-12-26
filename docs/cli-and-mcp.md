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
| `init`, `index`, `sync`, `promote`, `compile`, `lint`, `nightly`, `weekly`, `tick`, `status`, `supersede`, `setup`, `schedule`, `monitor` | Yes | No |
| MCP tools | `vault_search`, `vault_index`, `vault_note` | `vault_search` |
| `--config`, `--vault` flags | Yes | No (use env vars or config file) |
| Creates the index | Yes | No. Fails with "No search index yet. Run `vault-mem index` first." |
| Text output | title, heading, path, score, first 320 characters | title, path, full chunk text |
| `tokenizer` config key | Applied | Ignored (always behaves like `auto`) |

The two implement tokenization separately (the Rust suffix and stopword lists are shorter), so ranking can differ slightly for the same query. The Rust binary reads the index that Node built, so keep `tokenizer: "auto"` if you use both.

## `vault-mem` commands

```
vault-mem init [<dir> | --vault <dir>] [--locale en|ko]
vault-mem search <query> [--k 5] [--json]
vault-mem index
vault-mem sync
vault-mem promote [--dry-run]
vault-mem compile [--dry-run]
vault-mem lint [--report]
vault-mem nightly
vault-mem weekly
vault-mem tick
vault-mem status [--json]
vault-mem supersede <wiki/path.md> [--by <target>]
vault-mem mcp
vault-mem context
vault-mem setup <claude|antigravity|cursor> [--dry-run]
vault-mem schedule <install|remove|status>
vault-mem monitor [--port 4173]
```

`vault-mem help`, `--help`, or `-h` prints this list.

### Flag rules

- `--config <path>` and `--vault <dir>` work with every command except `help` and `setup`.
- Put boolean flags **last** (`--json`, `--dry-run`, `--report`, `--no-git`). A flag followed by a non-flag word takes that word as its value, so `--dry-run foo` is **not** a dry run.
- Use `--flag value`, not `--flag=value`.
- Unknown flags are ignored. `vault-mem init --help` therefore runs `init`.
- There is no per-command help.

### Vault and search

| Command | Options | Behavior |
| :--- | :--- | :--- |
| `init` | `<dir>` or `--vault <dir>` (`--vault` wins), `--locale en\|ko`, `--no-git` | Creates the vault layout, runs `git init` unless `--no-git`, saves the config file. |
| `index` / `sync` | none | Identical. Rewrites `recent-mem.md`, incrementally indexes `wiki/`, embeds chunks if enabled, commits if `pipeline.gitAutoCommit`. |
| `search <query>` | `--k <n>` (default 5), `--json` | Hybrid or keyword search. Does not re-index. |
| `status` | `--json` | Markdown summary or full JSON. Probes the LLM and embedding endpoints. |
| `context` | none | Prints `{"additionalContext": "..."}` with the first 40 lines of `index.md` and the first 20 of `recent-mem.md`. |
| `supersede <wiki/path.md>` | `--by <target>` | Sets `status: superseded`, `updated`, and `superseded_by`. The path must be relative, start with `wiki/`, and end with `.md`. |

`--json` output of `search`: `mode` (`hybrid`/`keyword`), `keywordHits`, `bestSimilarity`, `weak`, `results[]` (`rel`, `title`, `heading`, `text`, `score`, `status`, `supersededBy`), plus `vectorError` or `modelMismatch` when relevant.

### Pipeline

| Command | Options | Behavior | LLM |
| :--- | :--- | :--- | :--- |
| `promote` | `--dry-run` | Session turns → `raw/sessions/`. Dry run only counts pending turns. | Yes (not for dry run) |
| `compile` | `--dry-run` | `raw/` → `wiki/`. Dry run only lists the `raw/` files that would be compiled: no LLM call, no writes, no job lock. | Yes (not for dry run) |
| `lint` | `--report` | Prints JSON (broken links, orphans, missing summaries). `--report` writes `outputs/reports/YYYY-MM-DD-lint.md`. | No |
| `nightly` | none | `promote` → `compile` → `sync`. | If there is pending work |
| `weekly` | none | `lint` with report, then commit if `gitAutoCommit`. | No |
| `tick` | none | Runs `nightly`/`weekly` only if due. | As above |

`promote`, `compile`, `nightly` and `weekly` take a job lock; a second job fails with "Another vault-mem job is already running."

### Integration and operations

| Command | Options | Behavior |
| :--- | :--- | :--- |
| `mcp` | `--config`, `--vault` | Starts the Memory MCP server on stdio. |
| `setup <target>` | `--dry-run` | Registers the MCP entry for `claude`, `antigravity`, or `cursor`. Prints `{target, configPath, dryRun, entry, written}`. |
| `schedule <sub>` | `install`, `remove`, `status` (default) | Manages the periodic `tick` job. `install` carries `--config`/`--vault` into the job. |
| `monitor` | `--port <n>` (default 4173) | Loopback web dashboard. There is no `--host` flag. |

## `vault-mem-mcp` commands

```
vault-mem-mcp                                      # stdio MCP server
vault-mem-mcp mcp                                  # same
vault-mem-mcp search <query> [--k 5] [--json]
vault-mem-mcp context
```

The query is every argument before the first `--` flag. `--json` output matches the Node shape with these differences: `bestSimilarity` is `null` without vector search; results carry `similarity` for vector hits; `status` appears only when not `active`; `supersededBy` only when set.

## MCP reference

### Memory MCP (`vault-mem mcp`, server name `vault-mem`)

| Tool | Parameters | Result |
| :--- | :--- | :--- |
| `vault_search` | `query` (string, required), `k` (integer 1–15, default 5) | Mode/count line followed by matching chunks |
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

The native `vault-mem-mcp` server exposes only `vault_search` (same parameters; `k` is clamped to 1–15) and returns the search result as JSON text.

### Monitor MCP (server name `vault-mem-monitor`)

This is a separate server. It is not a `vault-mem` subcommand; run its bundle with Node. It reads the config file and environment variables only.

| Tool | Parameters | Visibility | Purpose |
| :--- | :--- | :--- | :--- |
| `open_vault_monitor` | none | Model and app | Opens the dashboard and returns a Markdown status summary |
| `vault_status_snapshot` | none | Model and app | Inline status card and Markdown summary |
| `app_get_status` | none | App only | Full status as structured content |
| `app_run_action` | `action`: `sync` \| `index` \| `lint` \| `nightly` | App only | Runs a whitelisted action |
| `app_search` | `query` (1–300 chars), `k` (1–10, default 5) | App only | Search tester |

Resource: `ui://vault-mem/dashboard.html` (`text/html;profile=mcp-app`). "App only" relies on the client honoring `_meta.ui.visibility`.

```json
{ "name": "vault_status_snapshot", "arguments": {} }
```

```json
{ "name": "app_search", "arguments": { "query": "scheduler", "k": 3 } }
```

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

Native binary (search only):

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

Monitor MCP, source build:

```json
{
  "mcpServers": {
    "vault-mem-monitor": {
      "command": "node",
      "args": ["--no-warnings", "/path/to/vault-mem/packages/monitor/dist/mcp-server.mjs"]
    }
  }
}
```

Use absolute paths in `args` and `env`; `~` is not expanded by every client.

The build also produces ready-made plugin folders under `packages/monitor/dist/plugins/claude` and `packages/monitor/dist/plugins/antigravity`. See [Architecture](./architecture.md#monitor).

## Monitor HTTP API

Served by `vault-mem monitor` on `127.0.0.1`.

| Method and path | Body | Response |
| :--- | :--- | :--- |
| `GET /`, `GET /index.html` | | Dashboard HTML |
| `GET /api/status` | | Status JSON |
| `POST /api/action` | `{"action": "sync"}` (`sync`, `index`, `lint`, `nightly`) | `{ok, action, message, busy?}`; `409` when busy |
| `POST /api/search` | `{"query": "...", "k": 5}` (`k` clamped to 1–10) | `{ok, query, response?, error?}` |

Errors: `400` bad request, `401` missing or wrong token, `403` non-loopback `Host`/`Origin`, `404` unknown route, `413` body over 64 KiB, `500` status failure. Token setup: [Configuration](./configuration.md#monitor-token).
