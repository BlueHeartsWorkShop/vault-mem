# Configuration Reference

[한국어](./configuration.ko.md)

See also: [Getting started](./getting-started.md) · [CLI & MCP reference](./cli-and-mcp.md) · [Architecture](./architecture.md)

## Config file location

The Node CLI uses `--config <path>` first, then `VAULT_MEM_CONFIG`. Without either, it searches `$XDG_CONFIG_HOME/vault-mem` or, if XDG is unset, `~/.config/vault-mem`. The search order is `config.yaml`, `config.yml`, `config.json`. New configs default to `config.yaml`. Existing JSON files remain supported and are parsed and saved as JSON.

The Rust companion, `vault-mem-mcp`, also uses `VAULT_MEM_CONFIG` and the same file search order, and supports per-vault overrides. Both the Node CLI and the Rust companion reject symlinked global and per-vault config files and enforce a 1 MiB file size limit.

### Value precedence

In ascending priority, the loader applies built-in defaults, global config, vault override, environment variables, then CLI flags such as `--vault` or programmatic overrides.

The global setting, `VAULT_MEM_VAULT`, and `--vault` determine the vault directory before the loader looks for an override. It expands a leading `~` in `vault` and `ingestors.markdownDirs` and resolves a relative `vault` against the current directory.

### Per-vault overrides

In the selected vault, both CLIs read the first file found in this order: `vault-mem.yaml`, `vault-mem.yml`, `.vault-mem/config.yaml`. They merge nested objects field by field and accept only the following keys.

- `locale`, `tokenizer`
- `llm.model`, `llm.maxTokens`, `llm.temperature`, `llm.timeoutMs`
- `embed.enabled`, `embed.model`, `embed.dimensions`, `embed.minSimilarity`, `embed.timeoutMs`
- `ingestors.claudeCode`, `ingestors.antigravity`, `ingestors.codex`, `ingestors.claudeDesktop`
- `pipeline.compileMode`, `pipeline.compileMaxSteps`, `pipeline.supersedeMode`, `pipeline.maxTurnsPerBatch`, `pipeline.maxPagesPerSource`, `pipeline.nightHour`, `pipeline.weekHour`, `pipeline.autoPromoteThreshold`, `pipeline.autoPromoteCooldownMinutes`

Both CLIs reject fields outside the allowlist, including `vault`, `scheduler`, `provider`, `url`, `apiKey`, and `apiKeyEnv` under either `llm` or `embed`, plus `ingestors.markdownDirs`, `pipeline.gitAutoCommit`, and `pipeline.gitAutoPush`. This example changes the local model and keeps the global URL and timeout.

```yaml
llm:
  model: your-local-model
```

`vault-mem init` saves the global configuration with environment settings such as URLs and models, excluding API keys supplied via `VAULT_MEM_*_API_KEY`. Config files are written with mode `0600`, and symbolic links are rejected as save targets.

## Configuration commands

| Command | Purpose |
| :--- | :--- |
| `vault-mem config path [--json]` | Show the global and vault config paths and whether each file exists. |
| `vault-mem config show [--json]` | Print the merged configuration and redact literal LLM and embedding API keys and URL userinfo. YAML is the default. |
| `vault-mem config migrate [--keep-json] [--dry-run] [--json]` | Convert legacy JSON to YAML. By default, the source is renamed to `config.json.bak`. `--keep-json` retains it and `--dry-run` previews the operation. An existing YAML target is skipped. |
| `vault-mem config init-vault [--vault <dir>] [--force]` | Write a commented `vault-mem.yaml` template at the vault root. `--force` replaces an existing file. |
| `vault-mem config schema` | Print the JSON Schema. |

If `VAULT_MEM_CONFIG` points to the migrated JSON file, update it to the YAML path after migration. Global and vault templates include a schema directive that enables validation and autocomplete in editors with YAML language server support.

## Schema and defaults

| Key | Type | Default | Notes |
| :--- | :--- | :--- | :--- |
| `vault` | string | `~/vault-mem` | Vault directory |
| `locale` | `en` \| `ko` | `en` | Language of generated files, prompts and status |
| `tokenizer` | `auto` \| `en` \| `latin` \| `ko` \| `cjk` | `auto` | `auto`: rules by detected script. `en`/`latin`: plain words only. `ko`: Korean stemming and bigrams. `cjk`: Chinese/kana bigrams. Run `vault-mem index` after changing it (embeddings are kept) |
| `llm.provider` | `openai-compatible` \| `ollama` | `openai-compatible` | |
| `llm.url` | string | `http://127.0.0.1:11434/v1` | Base URL |
| `llm.model` | string | `qwen2.5:7b` | |
| `llm.fallbacks` | array | unset | Ordered fallback endpoints |
| `llm.fallbackUrl` | string | unset | Legacy fallback base URL |
| `llm.fallbackModel` | string | unset | Legacy fallback model |
| `llm.maxInputChars` | non-negative integer | unlimited | Primary endpoint input limit. `0` means unlimited |
| `llm.probeTimeoutMs` | positive integer | `2000` | Reachability probe timeout in milliseconds |
| `llm.cooldownMs` | non-negative integer | `60000` | Cooldown per failed candidate in milliseconds. `0` disables cooldown |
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
| `pipeline.compileMode` | `single` \| `agent` | `single` | Single-shot (`single`) or bounded tool-loop (`agent`) compile mode |
| `pipeline.compileMaxSteps` | integer 1–6 | `3` | Maximum iterations for bounded tool-loop mode (`agent`) |
| `pipeline.autoPromoteThreshold` | non-negative integer | `30` | Pending turn threshold that triggers `auto-promote` during `tick` (`0` disables) |
| `pipeline.autoPromoteCooldownMinutes` | non-negative integer | `60` | Minimum minutes between `auto-promote` runs |
| `scheduler.label` | string | `dev.vault-mem.tick` | Letters, digits, `.`, `_`, `-` |
| `scheduler.intervalSeconds` | positive integer | `900` | launchd: minimum 60; systemd and Windows: rounded to minutes |

### Full example

```yaml
# yaml-language-server: $schema=https://raw.githubusercontent.com/BlueHeartsWorkShop/vault-mem/main/schemas/config.schema.json
vault: ~/vault-mem
locale: en
tokenizer: auto
llm:
  provider: openai-compatible
  url: http://127.0.0.1:11434/v1
  model: qwen2.5:7b
  timeoutMs: 120000
embed:
  enabled: false
  provider: openai-compatible
  url: http://127.0.0.1:11434/v1
  model: nomic-embed-text
  minSimilarity: 0.42
ingestors:
  claudeCode: true
  antigravity: true
  markdownDirs: []
pipeline:
  maxTurnsPerBatch: 200
  maxPagesPerSource: 4
  compileMode: single
  compileMaxSteps: 3
  nightHour: 3
  weekHour: 4
  gitAutoCommit: false
  gitAutoPush: false
  supersedeMode: review
  autoPromoteThreshold: 30
  autoPromoteCooldownMinutes: 60
scheduler:
  label: dev.vault-mem.tick
  intervalSeconds: 900
```

## Environment variables

| Variable | Overrides / effect | Native binary |
| :--- | :--- | :--- |
| `VAULT_MEM_CONFIG` | Config file path | Yes |
| `XDG_CONFIG_HOME` | Config directory base; also the systemd unit directory | Yes (config) |
| `VAULT_MEM_VAULT` | `vault` | Yes |
| `VAULT_MEM_LOCALE` | `locale` (`en` \| `ko`) | No |
| `VAULT_MEM_LLM_URL` | `llm.url` | No |
| `VAULT_MEM_LLM_FALLBACK_URL` | `llm.fallbackUrl` | No |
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

## Multi-Endpoint Fallback Chain (`llm.fallbacks[]`)

In the global configuration, list fallback endpoints in priority order after the primary `llm` endpoint. Each candidate can use a different provider, model, and base URL.

```yaml
llm:
  provider: openai-compatible
  url: http://127.0.0.1:8010/v1
  model: primary-model
  probeTimeoutMs: 2000
  cooldownMs: 60000
  fallbacks:
    - id: node-a
      provider: ollama
      url: http://node-a.local:11434
      model: qwen2.5:7b
      timeoutMs: 45000
      maxInputChars: 24000
    - id: node-b
      provider: openai-compatible
      url: http://node-b.local:11434/v1
      model: qwen2.5:7b
      apiKey: ""
    - id: hosted
      enabled: true
      provider: openai-compatible
      url: https://api.example.com/v1
      model: hosted-model
      apiKeyEnv: HOSTED_LLM_API_KEY
```

| Field | Behavior |
| :--- | :--- |
| `id` | Optional label for status output. An ID is generated when omitted. |
| `enabled` | Defaults to `true`. Set `false` to skip the entry. |
| `provider` | `openai-compatible` or `ollama`. Defaults to the primary provider. |
| `url` | HTTP(S) base URL. Defaults to the primary URL. Use the native server base URL for Ollama. |
| `model` | Defaults to the primary model. |
| `timeoutMs` | Positive chat timeout in milliseconds. Defaults to the primary timeout. |
| `maxInputChars` | Skip this candidate if the combined message text exceeds this limit. Omit or use `0` for unlimited input. |
| `apiKeyEnv` / `apiKey` | Environment variable name or literal key for OpenAI-compatible requests. Prefer an environment variable. |

A fallback inherits the primary API key only when both key fields are omitted and its URL shares the primary URL's origin (scheme, host, and port). Set `apiKey: ""` without `apiKeyEnv` to suppress inheritance and send requests without a Bearer key. The per-vault `vault-mem.yaml` allowlist excludes `llm.fallbacks`, endpoint URLs, and API keys to prevent vault content from redirecting requests.

Existing `llm.fallbackUrl`, `llm.fallbackModel`, and `VAULT_MEM_LLM_FALLBACK_URL` settings still work. The legacy candidate is appended after `llm.fallbacks[]` and skipped if the same provider, normalized URL, and model already appear in the chain.

## Provider recipes

### Zero-config (FTS5 only)

No configuration is needed for `init`, `index`, `search`, and `vault_note`. Without an LLM, also turn off the ingestors so `nightly` has no session turns to process:

```yaml
ingestors:
  claudeCode: false
  antigravity: false
```

`compile` (and therefore `nightly`) still needs an LLM while `raw/` has uncompiled files.

### Ollama

```bash
ollama pull qwen2.5:7b
ollama pull nomic-embed-text
```

```yaml
llm:
  provider: ollama
  url: http://127.0.0.1:11434
  model: qwen2.5:7b
embed:
  enabled: true
  provider: ollama
  url: http://127.0.0.1:11434
  model: nomic-embed-text
```

The `ollama` provider uses `/api/chat`, `/api/embed`, and `/api/tags`; a trailing `/v1` is stripped. Then run `vault-mem index`.

### OpenAI-compatible

```yaml
llm:
  provider: openai-compatible
  url: https://api.example.com/v1
  model: your-chat-model
  fallbackModel: your-fallback-model
  apiKeyEnv: EXAMPLE_API_KEY
embed:
  enabled: true
  provider: openai-compatible
  url: https://api.example.com/v1
  model: your-embedding-model
  apiKeyEnv: EXAMPLE_API_KEY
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
