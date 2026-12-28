# Configuration Reference

[한국어](./configuration.ko.md)

See also: [Getting started](./getting-started.md) · [CLI & MCP reference](./cli-and-mcp.md) · [Architecture](./architecture.md)

## Resolution order

### Config file location

1. `--config <path>` (Node CLI only)
2. `VAULT_MEM_CONFIG`
3. `$XDG_CONFIG_HOME/vault-mem/config.json`
4. `~/.config/vault-mem/config.json`

Only one file is read. A missing or empty file means all defaults. Invalid JSON or an invalid value is an error.

### Value precedence (highest first)

1. CLI flags (`--vault`)
2. Environment variables
3. `config.json`
4. Built-in defaults

A leading `~` is expanded in `vault` and `ingestors.markdownDirs`. A relative `vault` is resolved against the current directory, so prefer absolute or `~` paths.

`vault-mem init` saves the resolved configuration, including environment overrides such as URLs and models. API keys taken from `VAULT_MEM_*_API_KEY` are **not** saved. The file is written with mode `0600`, and a symlinked config target is refused.

## Schema and defaults

| Key | Type | Default | Notes |
| :--- | :--- | :--- | :--- |
| `vault` | string | `~/vault-mem` | Vault directory |
| `locale` | `en` \| `ko` | `en` | Language of generated files, prompts and status |
| `tokenizer` | `auto` \| `en` \| `latin` \| `ko` \| `cjk` | `auto` | `auto`: rules by detected script. `en`/`latin`: plain words only. `ko`: Korean stemming and bigrams. `cjk`: Chinese/kana bigrams. Run `vault-mem index` after changing it (embeddings are kept) |
| `llm.provider` | `openai-compatible` \| `ollama` | `openai-compatible` | |
| `llm.url` | string | `http://127.0.0.1:11434/v1` | Base URL |
| `llm.model` | string | `qwen2.5:7b` | |
| `llm.fallbackModel` | string | unset | `openai-compatible` only; used on 429/503/507, memory/timeout errors, or invalid JSON |
| `llm.apiKeyEnv` | string | unset | Name of an env var holding the key |
| `llm.apiKey` | string | unset | Literal key (avoid) |
| `llm.timeoutMs` | positive integer | `120000` | |
| `embed.enabled` | boolean | `false` | |
| `embed.provider` | `openai-compatible` \| `ollama` | `openai-compatible` | |
| `embed.url` | string | `http://127.0.0.1:11434/v1` | |
| `embed.model` | string | `nomic-embed-text` | Changing it re-embeds everything on the next `index` |
| `embed.apiKeyEnv` / `embed.apiKey` | string | unset | |
| `embed.minSimilarity` | number 0–1 | `0.42` | Cosine threshold for vector hits |
| `ingestors.claudeCode` | boolean | `true` | Reads `~/.claude/projects/**/*.jsonl` |
| `ingestors.antigravity` | boolean | `true` | Reads `~/.gemini/antigravity/brain/**/transcript.jsonl` |
| `ingestors.markdownDirs` | string[] | `[]` | Extra Markdown folders |
| `pipeline.maxTurnsPerBatch` | positive integer | `200` | Turns per `promote` |
| `pipeline.maxPagesPerSource` | positive integer | `4` | Pages per compiled source |
| `pipeline.nightHour` | integer 0–23 | `3` | Nightly window is 6 hours from this hour (does not wrap past midnight) |
| `pipeline.weekHour` | integer 0–23 | `4` | Sunday weekly window, 6 hours |
| `pipeline.gitAutoCommit` | boolean | `false` | Commit after `sync` and `weekly` |
| `pipeline.gitAutoPush` | boolean | `false` | Push after an auto-commit step; requires `gitAutoCommit` |
| `pipeline.supersedeMode` | `review` \| `auto` | `review` | `review`: queue candidate supersedes for approval; `auto`: mark superseded immediately during `compile` |
| `pipeline.autoPromoteThreshold` | non-negative integer | `30` | Pending turn threshold that triggers `auto-promote` during `tick` (`0` disables) |
| `pipeline.autoPromoteCooldownMinutes` | non-negative integer | `60` | Minimum minutes between `auto-promote` runs |
| `scheduler.label` | string | `dev.vault-mem.tick` | Letters, digits, `.`, `_`, `-` |
| `scheduler.intervalSeconds` | positive integer | `900` | launchd: minimum 60; systemd and Windows: rounded to minutes |

### Full example

```json
{
  "vault": "~/vault-mem",
  "locale": "en",
  "tokenizer": "auto",
  "llm": {
    "provider": "openai-compatible",
    "url": "http://127.0.0.1:11434/v1",
    "model": "qwen2.5:7b",
    "timeoutMs": 120000
  },
  "embed": {
    "enabled": false,
    "provider": "openai-compatible",
    "url": "http://127.0.0.1:11434/v1",
    "model": "nomic-embed-text",
    "minSimilarity": 0.42
  },
  "ingestors": {
    "claudeCode": true,
    "antigravity": true,
    "markdownDirs": []
  },
  "pipeline": {
    "maxTurnsPerBatch": 200,
    "maxPagesPerSource": 4,
    "nightHour": 3,
    "weekHour": 4,
    "gitAutoCommit": false,
    "gitAutoPush": false,
    "supersedeMode": "review",
    "autoPromoteThreshold": 30,
    "autoPromoteCooldownMinutes": 60
  },
  "scheduler": {
    "label": "dev.vault-mem.tick",
    "intervalSeconds": 900
  }
}
```

## Environment variables

| Variable | Overrides / effect | Native binary |
| :--- | :--- | :--- |
| `VAULT_MEM_CONFIG` | Config file path | Yes |
| `XDG_CONFIG_HOME` | Config directory base; also the systemd unit directory | Yes (config) |
| `VAULT_MEM_VAULT` | `vault` | Yes |
| `VAULT_MEM_LOCALE` | `locale` (`en` \| `ko`) | No |
| `VAULT_MEM_LLM_URL` | `llm.url` | No |
| `VAULT_MEM_LLM_MODEL` | `llm.model` | No |
| `VAULT_MEM_LLM_API_KEY` | `llm.apiKey` | No |
| `VAULT_MEM_EMBED_ENABLED` | `embed.enabled`: `1/true/yes/on` or `0/false/no/off` | Yes (any other value means off) |
| `VAULT_MEM_EMBED_URL` | `embed.url` | Yes |
| `VAULT_MEM_EMBED_MODEL` | `embed.model` | Yes |
| `VAULT_MEM_EMBED_API_KEY` | `embed.apiKey` | Yes |
| `VAULT_MEM_MONITOR_TOKEN` | Requires a token on `/api/*` | No |
| `VAULT_MEM_MONITOR_PORT` | Port for the standalone `web-server.mjs` only; `vault-mem monitor` uses `--port` | No |
| `VAULT_MEM_MONITOR_HTML` | Alternative dashboard HTML file | No |

API key precedence: `VAULT_MEM_*_API_KEY`, then `apiKey`, then the variable named by `apiKeyEnv`. The `ollama` provider sends no key.

## Monitor token

```bash
export VAULT_MEM_MONITOR_TOKEN="$(openssl rand -hex 24)"
vault-mem monitor
curl -H "Authorization: Bearer $VAULT_MEM_MONITOR_TOKEN" http://127.0.0.1:4173/api/status
# or: -H "X-Vault-Mem-Token: $VAULT_MEM_MONITOR_TOKEN"
```

The token protects `/api/*` only. When the server answers `401`, the built-in browser dashboard asks for the token and sends it as `Authorization: Bearer <token>`. It is kept in `sessionStorage` for that tab only; **Clear token** removes it. The Monitor MCP App is unaffected.

## Provider recipes

### Zero-config (FTS5 only)

No configuration is needed for `init`, `index`, `search`, and `vault_note`. Without an LLM, also turn off the ingestors so `nightly` has no session turns to process:

```json
{ "ingestors": { "claudeCode": false, "antigravity": false } }
```

`compile` (and therefore `nightly`) still needs an LLM while `raw/` has uncompiled files.

### Ollama

```bash
ollama pull qwen2.5:7b
ollama pull nomic-embed-text
```

```json
{
  "llm": { "provider": "ollama", "url": "http://127.0.0.1:11434", "model": "qwen2.5:7b" },
  "embed": {
    "enabled": true,
    "provider": "ollama",
    "url": "http://127.0.0.1:11434",
    "model": "nomic-embed-text"
  }
}
```

The `ollama` provider uses `/api/chat`, `/api/embed`, and `/api/tags`; a trailing `/v1` is stripped. Then run `vault-mem index`.

### OpenAI-compatible

```json
{
  "llm": {
    "provider": "openai-compatible",
    "url": "https://api.example.com/v1",
    "model": "your-chat-model",
    "fallbackModel": "your-fallback-model",
    "apiKeyEnv": "EXAMPLE_API_KEY"
  },
  "embed": {
    "enabled": true,
    "provider": "openai-compatible",
    "url": "https://api.example.com/v1",
    "model": "your-embedding-model",
    "apiKeyEnv": "EXAMPLE_API_KEY"
  }
}
```

Endpoints used: `/chat/completions` (with a `json_schema` response format), `/embeddings`, `/models`.

A remote provider receives your data. `promote` and `compile` send secret-redacted text. **Embedding sends wiki chunks and search queries as they are.** Scheduled jobs may not see `apiKeyEnv` variables from your shell.

## `.vaultmemignore`

Place `.vaultmemignore` in the vault root:

```gitignore
# comment
private/
wiki/drafts/**
*.secret.md
/raw/attachments
```

- `*` matches within one path segment, `**` across segments, `?` one character.
- A pattern containing `/` is anchored to the vault root; otherwise it matches at any depth.
- Matching a directory also excludes its contents.
- `!` negation is **not** supported (such lines are ignored).
- A symlinked ignore file is not read.

It applies to indexing, `compile` sources, `index.md` generation, `lint`, status counts, and auto-commit staging. It does **not** apply to `ingestors.markdownDirs`. Run `vault-mem index` after changing it to drop newly ignored pages. It does not untrack files already committed to Git.

## Secret redaction

Matches are replaced with `[REDACTED]`:

- PEM private keys and PuTTY key files
- `Authorization: Bearer` values and URL basic-auth credentials
- JWTs
- `sk-` keys
- GitHub tokens (`ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_`, `github_pat_`) and npm tokens
- AWS access key IDs and `AWS_SECRET_ACCESS_KEY` assignments
- Google API keys and Slack tokens

Redaction runs on ingested session turns and Markdown folders, `recent-mem.md`, `promote`, `compile`, and `vault_note`. It does **not** rewrite pages you write by hand, and indexing does not redact them. Email addresses and phone numbers are not redacted by the CLI, and there is no setting to enable that. Pattern matching is a safety net, not a guarantee.
