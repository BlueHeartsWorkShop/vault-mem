# Configuration reference

[한국어](./configuration.ko.md)

Configure your vault, model endpoints, and background jobs. For installation and command usage, see [Getting started](./getting-started.md), [CLI & MCP reference](./cli-and-mcp.md), and [Architecture](./architecture.md).

## Configuration resolution & precedence

The diagram reads from highest to lowest priority for the Node CLI. Environment variables apply only to the settings listed in [Environment variables](#environment-variables).

```mermaid
flowchart TD
  CLI["CLI flags (highest priority)"] --> ENV["Environment variable overrides"]
  ENV --> VAULT["vault-mem.yaml (allowlisted fields)"]
  VAULT --> YAML["config.yaml"]
  YAML --> YML["config.yml"]
  YML --> JSON["config.json"]
  JSON --> DEFAULTS["Built-in defaults"]
```

1. **Select the global file.** `--config <path>` takes precedence over `VAULT_MEM_CONFIG`. If neither is set, the CLI selects the first file it finds in `$XDG_CONFIG_HOME/vault-mem` or, if XDG is unset, `~/.config/vault-mem`: `config.yaml`, `config.yml`, then `config.json`. Only one global file is loaded. New configs default to `config.yaml`. Existing JSON files remain supported.
2. **Select the vault.** `--vault <dir>` takes precedence over `VAULT_MEM_VAULT`, then the global `vault` value and its built-in default. A leading `~` expands to your home directory. A relative vault path resolves against the working directory.
3. **Apply overrides.** Inside the selected vault, the loader uses the first file it finds: `vault-mem.yaml`, `vault-mem.yml`, then `.vault-mem/config.yaml`. It merges explicitly supplied, allowlisted fields into the global config. Supported environment variables and applicable CLI flags then take precedence.

::: tip YAML validation and autocomplete
Put this comment on the first line of your YAML file to enable schema hints in editors with YAML Language Server support. The schema describes the global config. Check the [per-vault allowlist](#per-vault-security-boundary) when editing a vault file.
```yaml
# yaml-language-server: $schema=https://raw.githubusercontent.com/BlueHeartsWorkShop/vault-mem/main/schemas/config.schema.json
```
:::

The native `vault-mem-mcp` companion shares global filename discovery and supports vault overrides. Its vault validator rejects `pipeline.compileMode` and `pipeline.compileMaxSteps`. Keep those fields in the global file if both clients read the same vault.

## Production recipes {#provider-recipes}

Save one of the first three examples as your global `config.yaml`. The last tab belongs in `vault-mem.yaml` at the root of an existing vault. For the multi-device recipe, replace the LAN addresses and model IDs with those served by your endpoints. For the cloud recipe, provide `OPENAI_API_KEY` to the process running vault-mem.

::: code-group

```yaml [Single Local (Ollama)]
vault: ~/wiki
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

```yaml [Multi-Device Fallback Chain]
vault: ~/wiki
llm:
  provider: ollama
  url: http://192.168.1.50:11434
  model: qwen2.5:7b
  probeTimeoutMs: 2500
  cooldownMs: 60000
  fallbacks:
    - id: workstation
      provider: openai-compatible
      url: http://10.0.0.20:8010/v1
      model: Qwen2.5-14B-Instruct
      timeoutMs: 120000
    - id: local-mlx
      provider: openai-compatible
      url: http://127.0.0.1:8010/v1
      model: mlx-community/Qwen2.5-7B-Instruct-4bit
      timeoutMs: 120000
pipeline:
  compileMode: agent
```

```yaml [Local-First + Cloud Backup]
vault: ~/wiki
llm:
  provider: ollama
  url: http://127.0.0.1:11434
  model: qwen2.5:7b
  fallbacks:
    - id: cloud
      provider: openai-compatible
      url: https://api.openai.com/v1
      model: gpt-4o-mini
      apiKeyEnv: OPENAI_API_KEY
      timeoutMs: 30000
```

```yaml [Per-Vault vault-mem.yaml]
locale: en
pipeline:
  compileMode: agent
  compileMaxSteps: 4
  supersedeMode: review
```

:::

- **Single local.** Run `ollama pull qwen2.5:7b` and `ollama pull nomic-embed-text`. Run `vault-mem index` to build the search index with embeddings.
- **Multi-device.** Requests try edge Ollama, then the OpenAI-compatible workstation, then local MLX. Both OpenAI-compatible servers need to support the structured responses used by the pipeline.
- **Cloud backup.** The cloud provider receives the LLM request when the chain reaches that endpoint. Enable it only for vault content you can send to that provider.
- **Per-vault.** The example configures the Node CLI to compile with up to four agent steps and queue proposed supersessions for review.

Run `vault-mem config path` to confirm the paths and `vault-mem config show` to inspect the effective settings. For full-text search without a model server, leave embeddings disabled. `init`, `index`, `search`, and `vault_note` can run without an LLM. `compile` requires one when `raw/` contains uncompiled sources.

## Field reference

Defaults below are configuration defaults. **Unset** means the schema supplies no value. Any resulting runtime behavior is listed in the notes. Unless a tighter range is shown, integer fields are capped at `9007199254740991`. Vault override status refers to the Node CLI.

### Top-level

| Key | Type / Range | Default | Vault Override | Notes / Tuning |
| --- | --- | --- | --- | --- |
| `vault` | String | `~/vault-mem` | No | Root directory of the vault. |
| `locale` | `en` \| `ko` | `en` | Yes | Language for generated files, prompts, and status text where localized. |
| `tokenizer` | `auto` \| `en` \| `latin` \| `ko` \| `cjk` | `auto` | Yes | `auto` detects the script. `en` and `latin` use plain words, `ko` uses Korean stemming and bigrams, and `cjk` uses Chinese and kana bigrams. Run `vault-mem index` after a change to rebuild full-text terms. Existing embeddings are retained. |
| `llm` | Object | `{}` | Allowlisted fields | Model provider and fallback chain. Omitted fields use the defaults below. |
| `embed` | Object | `{}` | Allowlisted fields | Embedding provider and vector search. Omitted fields use the defaults below. |
| `ingestors` | Object | `{}` | Allowlisted fields | Session and Markdown sources. Omitted fields use the defaults below. |
| `pipeline` | Object | `{}` | Allowlisted fields | Compilation, promotion, and Git settings. Omitted fields use the defaults below. |
| `scheduler` | Object | `{}` | No | Scheduler job settings. Omitted fields use the defaults below. |

### `llm`

| Key | Type / Range | Default | Vault Override | Notes / Tuning |
| --- | --- | --- | --- | --- |
| `llm.provider` | `openai-compatible` \| `ollama` | `openai-compatible` | No | Chooses the chat and health API. |
| `llm.url` | String | `http://127.0.0.1:11434/v1` | No | API base URL. Use the native server root for Ollama and the API base, usually ending in `/v1`, for OpenAI-compatible servers. |
| `llm.model` | String | `qwen2.5:7b` | Yes | Model ID served by the primary endpoint. |
| `llm.maxTokens` | Integer ≥ 1 | Unset | Yes | Accepted by the schema. The Node pipeline currently uses provider request defaults for the output token limit. |
| `llm.temperature` | Number, 0–1 | Unset | Yes | Accepted by the schema. The Node pipeline currently uses provider request defaults for sampling temperature. |
| `llm.timeoutMs` | Integer ≥ 1 | `120000` | Yes | Primary chat timeout in milliseconds. |
| `llm.apiKeyEnv` | String | Unset | No | Name of the environment variable holding the primary API key. |
| `llm.apiKey` | String | Unset | No | Literal primary API key. Prefer `apiKeyEnv`. |
| `llm.fallbacks` | Array of objects | Unset | No | Ordered endpoints to try after the primary. |
| `llm.fallbackUrl` | String | Unset | No | Legacy fallback base URL. Uses the primary URL when omitted and a legacy fallback model is set. Prefer `llm.fallbacks`. |
| `llm.fallbackModel` | String | Unset | No | Legacy fallback model. Uses the primary model when omitted and a legacy fallback URL is set. |
| `llm.maxInputChars` | Integer ≥ 0 | Unset | No | Combined message text limit for the primary. Omission or `0` means unlimited. |
| `llm.probeTimeoutMs` | Integer ≥ 1 | Unset | No | Endpoint health probe timeout. Runtime default is `2000` ms. |
| `llm.cooldownMs` | Integer ≥ 0 | Unset | No | How long a failed candidate is skipped when a later eligible candidate exists. Runtime default is `60000` ms. Use `0` to disable cooldown. |

### `llm.fallbacks[]`

The chain tries enabled entries in array order, followed by the legacy fallback if configured. Endpoints with the same provider, normalized URL, and model are deduplicated. The last eligible endpoint is attempted even if a health probe or cooldown would have skipped it earlier in the chain.

| Key | Type / Range | Default | Vault Override | Notes / Tuning |
| --- | --- | --- | --- | --- |
| `id` | Non-empty string | Unset | No | Status label. Omitted or conflicting IDs are assigned a generated ID such as `fallback-1`. |
| `key` | Non-empty string | Unset | No | Accepted by the schema. Use `id` to identify an endpoint at runtime. |
| `enabled` | Boolean | `true` | No | Set to `false` to omit the endpoint from the chain. |
| `provider` | `openai-compatible` \| `ollama` | Unset | No | Inherits the primary provider when omitted. |
| `url` | HTTP(S) URL string | Unset | No | Inherits the primary URL when omitted. Specify it when switching servers or API formats. |
| `model` | Non-empty string | Unset | No | Inherits the primary model when omitted. |
| `apiKeyEnv` | String | Unset | No | Name of the environment variable holding this endpoint’s key. |
| `apiKey` | String | Unset | No | Literal key. With no `apiKeyEnv`, `""` disables same-origin key inheritance. |
| `maxRetries` | Integer ≥ 0 | `0` | No | Number of additional chat retry attempts on the same fallback endpoint before moving to the next endpoint. |
| `timeoutMs` | Integer ≥ 1 | Unset | No | Chat timeout in milliseconds. Inherits `llm.timeoutMs` (default `120000`) when omitted. Increase for cold model loads or slower inference. |
| `enableTimeout` | Boolean | `true` | No | Set to `false` to disable chat request timeouts on this fallback endpoint. Health probes still use `probeTimeoutMs`. |
| `maxInputChars` | Integer ≥ 0 | Unset | No | Skip this endpoint when combined message text exceeds the limit. Omission or `0` means unlimited. |

### `embed`

| Key | Type / Range | Default | Vault Override | Notes / Tuning |
| --- | --- | --- | --- | --- |
| `embed.enabled` | Boolean | `false` | Yes | Enables embeddings for indexing and vector search. |
| `embed.provider` | `openai-compatible` \| `ollama` | `openai-compatible` | No | Chooses the embedding API independently of `llm.provider`. |
| `embed.url` | String | `http://127.0.0.1:11434/v1` | No | Embedding API base URL. |
| `embed.model` | String | `nomic-embed-text` | Yes | Changing the model triggers re-embedding on the next `vault-mem index`. |
| `embed.dimensions` | Integer ≥ 1 | Unset | Yes | Accepted by the schema. The Node embedding providers use the dimensions returned by the server. |
| `embed.minSimilarity` | Number, 0–1 | `0.42` | Yes | Minimum cosine similarity for vector hits. Raise to filter weaker matches. |
| `embed.timeoutMs` | Integer ≥ 1 | Unset | Yes | Accepted by the schema. The configured Node providers currently use their own `60000` ms request default. |
| `embed.apiKeyEnv` | String | Unset | No | Name of the environment variable holding the embedding API key. |
| `embed.apiKey` | String | Unset | No | Literal embedding API key. Prefer `apiKeyEnv`. |

### `ingestors`

| Key | Type / Range | Default | Vault Override | Notes / Tuning |
| --- | --- | --- | --- | --- |
| `ingestors.claudeCode` | Boolean | `true` | Yes | Reads Claude Code session transcripts. |
| `ingestors.antigravity` | Boolean | `true` | Yes | Reads Antigravity session transcripts. |
| `ingestors.codex` | Boolean | Unset | Yes | Accepted by the schema. The Node CLI currently has no Codex session ingestor. |
| `ingestors.claudeDesktop` | Boolean | Unset | Yes | Accepted by the schema. The Node CLI currently has no Claude Desktop session ingestor. |
| `ingestors.markdownDirs` | Array of strings | `[]` | No | Additional Markdown source directories. A leading `~` expands to your home directory. |

### `pipeline`

| Key | Type / Range | Default | Vault Override | Notes / Tuning |
| --- | --- | --- | --- | --- |
| `pipeline.supersedeMode` | `review` \| `auto` | `review` | Yes | `review` queues proposed replacements. `auto` applies valid replacements during compilation. |
| `pipeline.maxTurnsPerBatch` | Integer ≥ 1 | `200` | Yes | Maximum turns per promotion batch. Lower it if batches exceed model context limits. |
| `pipeline.maxPagesPerSource` | Integer ≥ 1 | `4` | Yes | Maximum wiki pages written per compiled source. |
| `pipeline.compileMode` | `single` \| `agent` | `single` | Yes | `single` compiles each source in one structured request. `agent` uses a bounded loop that can consult the vault. Start with `single` on 4B–8B models. Try `agent` on 14B–30B models when lookup improves the output. |
| `pipeline.compileMaxSteps` | Integer, 1–6 | `3` | Yes | Step limit in `agent` mode. Start with 2–3 steps on 4B–8B models if using `agent`, or 3–4 on 14B–30B models. Raise toward 6 only if extra steps improve results enough to justify the latency. |
| `pipeline.nightHour` | Integer, 0–23 | `3` | Yes | Local start hour of the daily six-hour `nightly` window. The window ends at midnight if fewer than six hours remain. |
| `pipeline.weekHour` | Integer, 0–23 | `4` | Yes | Local start hour of the Sunday six-hour `weekly` window. The window ends at midnight if fewer than six hours remain. |
| `pipeline.autoPromoteThreshold` | Integer ≥ 0 | `30` | Yes | Minimum pending turns for `tick` to trigger auto-promotion. `0` disables it. |
| `pipeline.autoPromoteCooldownMinutes` | Integer ≥ 0 | `60` | Yes | Minimum wait between auto-promotion runs, in minutes. |
| `pipeline.gitAutoCommit` | Boolean | `false` | No | Automatically commits eligible changes during `sync` and `weekly`. |
| `pipeline.gitAutoPush` | Boolean | `false` | No | Enables pushing in the auto-commit step. Requires `gitAutoCommit`. |

### `scheduler`

| Key | Type / Range | Default | Vault Override | Notes / Tuning |
| --- | --- | --- | --- | --- |
| `scheduler.label` | String | `dev.vault-mem.tick` | No | OS job identifier. Scheduler adapters validate labels against `[A-Za-z0-9._-]+`. |
| `scheduler.intervalSeconds` | Integer ≥ 1 | `900` | No | Interval between scheduler ticks. launchd uses a minimum of 60 seconds. systemd and Windows round to the nearest minute, with a one-minute minimum. |

## Per-vault security boundary {#per-vault-security-boundary}

::: warning Vault files can change only allowlisted settings
A blocked or unknown key causes the vault override to fail validation. Keep endpoints, credentials, extra ingestion directories, Git automation, and OS scheduling in trusted global configuration. The loaders reject symbolic links to config files and enforce a 1 MiB file size limit.
:::

The table covers the Node CLI. Any key outside the allowed column is blocked.

| Section | Allowed | Blocked |
| --- | --- | --- |
| Top-level | `locale`, `tokenizer`, and the listed fields in `llm`, `embed`, `ingestors`, and `pipeline` | `vault`, `scheduler`, unknown sections |
| `llm` | `model`, `maxTokens`, `temperature`, `timeoutMs` | `provider`, `url`, `fallbackUrl`, `fallbackModel`, `fallbacks` and all entries, `apiKey`, `apiKeyEnv`, `maxInputChars`, `probeTimeoutMs`, `cooldownMs` |
| `embed` | `enabled`, `model`, `dimensions`, `minSimilarity`, `timeoutMs` | `provider`, `url`, `apiKey`, `apiKeyEnv` |
| `ingestors` | `claudeCode`, `antigravity`, `codex`, `claudeDesktop` | `markdownDirs` |
| `pipeline` | `supersedeMode`, `maxTurnsPerBatch`, `maxPagesPerSource`, `compileMode`, `compileMaxSteps`, `nightHour`, `weekHour`, `autoPromoteThreshold`, `autoPromoteCooldownMinutes` | `gitAutoCommit`, `gitAutoPush` |
| `scheduler` | — | All fields |

## Secrets & environment variable references

Set `apiKeyEnv: OPENAI_API_KEY` in the global configuration and inject the secret into the vault-mem process environment. Scheduled jobs need the variable in their own environment. The value `apiKey: env:OPENAI_API_KEY` is treated as a literal API key by the current loader.

- **Primary LLM and embeddings.** In normal Node CLI runs, a non-blank `VAULT_MEM_LLM_API_KEY` or `VAULT_MEM_EMBED_API_KEY` takes precedence over the corresponding `apiKey`, followed by the variable named by `apiKeyEnv`.
- **Fallbacks.** If either key field is present, the endpoint resolves its own credentials, using a non-blank `apiKey` first. If both fields are omitted, the primary key is inherited only for the same origin (scheme, host, and port). The legacy fallback uses the same origin rule.
- **Providers.** OpenAI-compatible clients use a Bearer key when configured. Native Ollama clients send requests without an API key. `promote` and `compile` redact recognized secret patterns before sending source text. Remote embeddings receive wiki chunks and search queries as supplied.

`vault-mem init` can persist environment overrides such as URLs and models. It excludes keys supplied through `VAULT_MEM_LLM_API_KEY` and `VAULT_MEM_EMBED_API_KEY`. The Node CLI writes configuration files with mode `0600`.

### Environment variables {#environment-variables}

| Variable | Effect in the Node CLI | Native MCP |
| --- | --- | --- |
| `VAULT_MEM_CONFIG` | Selects the global config file. | Yes |
| `XDG_CONFIG_HOME` | Sets the base for the config directory and systemd user unit directory. | Config directory |
| `VAULT_MEM_VAULT` | Overrides `vault`. | Yes |
| `VAULT_MEM_LOCALE` | Overrides `locale` with `en` or `ko`. | — |
| `VAULT_MEM_LLM_URL` | Overrides `llm.url`. | — |
| `VAULT_MEM_LLM_MODEL` | Overrides `llm.model`. | — |
| `VAULT_MEM_LLM_FALLBACK_URL` | Overrides `llm.fallbackUrl`. | — |
| `VAULT_MEM_LLM_API_KEY` | Overrides `llm.apiKey`. | — |
| `VAULT_MEM_EMBED_ENABLED` | Overrides `embed.enabled`. Accepts `1/true/yes/on` and `0/false/no/off`, ignoring case and whitespace. Unrecognized values leave the setting unchanged. | Yes. Unrecognized values disable embeddings. |
| `VAULT_MEM_EMBED_URL` | Overrides `embed.url`. | Yes |
| `VAULT_MEM_EMBED_MODEL` | Overrides `embed.model`. | Yes |
| `VAULT_MEM_EMBED_API_KEY` | Overrides `embed.apiKey`. | Yes |
| `VAULT_MEM_MONITOR_TOKEN` | Requires a token on monitor `/api/*` routes. | — |
| `VAULT_MEM_MONITOR_PORT` | Port for standalone `web-server.mjs`. Use `--port` with `vault-mem monitor`. | — |
| `VAULT_MEM_MONITOR_HTML` | Selects a custom dashboard HTML file. | — |

## Config CLI commands

| Command | What it does |
| --- | --- |
| `vault-mem config path [--json]` | Shows the selected global and vault config paths and whether each file exists. |
| `vault-mem config show [--json]` | Prints effective configuration as YAML by default. Redacts API key values and masks URL userinfo. |
| `vault-mem config migrate [--keep-json] [--dry-run] [--json]` | Converts legacy JSON to YAML and renames the source to `config.json.bak` by default. `--keep-json` retains the source. `--dry-run` previews the operation. If the target YAML exists, migration skips it. |
| `vault-mem config init-vault [--vault <dir>] [--force]` | Writes a commented `vault-mem.yaml` template at the root of an existing vault. `--force` replaces an existing file. |
| `vault-mem config schema` | Prints the JSON Schema for the global configuration. |

Preview a migration with `vault-mem config migrate --dry-run`. If `VAULT_MEM_CONFIG` points at the source JSON, update it to the new YAML path after migration.

## Monitor token {#monitor-token}

```bash
export VAULT_MEM_MONITOR_TOKEN="$(openssl rand -hex 24)"
vault-mem monitor
curl -H "Authorization: Bearer $VAULT_MEM_MONITOR_TOKEN" http://127.0.0.1:4173/api/status
# or: -H "X-Vault-Mem-Token: $VAULT_MEM_MONITOR_TOKEN"
```

The token protects `/api/*` only. When the server answers `401`, the built-in browser dashboard asks for the token and sends it as `Authorization: Bearer <token>`. It is kept in `sessionStorage` for that tab only; **Clear token** removes it. The Monitor MCP App is unaffected.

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

## Secret redaction {#secret-redaction}

Matches are replaced with `[REDACTED]`:

- PEM private keys and PuTTY key files
- `Authorization: Bearer` values and URL basic-auth credentials
- JWTs
- `sk-` keys
- GitHub tokens (`ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_`, `github_pat_`) and npm tokens
- AWS access key IDs and `AWS_SECRET_ACCESS_KEY` assignments
- Google API keys and Slack tokens

Redaction runs on ingested session turns and Markdown folders, `recent-mem.md`, `promote`, `compile`, and `vault_note`. It does **not** rewrite pages you write by hand, and indexing does not redact them. Email addresses and phone numbers are not redacted by the CLI, and there is no setting to enable that. Pattern matching is a safety net, not a guarantee.
