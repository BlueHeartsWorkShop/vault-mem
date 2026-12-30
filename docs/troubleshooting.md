---
description: Diagnose vault-mem search, model connectivity, locks, compilation, configuration, scheduling, and index recovery.
---

# Troubleshooting & Operations

[한국어](./troubleshooting.ko.md)

Start with the Node CLI for vault-mem v0.7.0. Run both commands in the same environment and use the same `--config` and `--vault` arguments as the failing command, if supplied. Compare the resolved vault and configuration before changing anything.

```sh
vault-mem status --json
vault-mem config show
```

```mermaid
flowchart TD
    A["vault-mem status --json and vault-mem config show"] --> B{"What symptom do you see?"}
    B -->|"Search returns keyword mode"| K["1. Check vectorError, modelMismatch, and vector coverage"]
    B -->|"LLM is unreachable or slow to respond"| L["2. Check endpoint health, timeouts, and cooldown"]
    B -->|"Another vault-mem job is already running."| J["3. Inspect job and review locks"]
    B -->|"Agent compile is slow or writes zero pages"| C["4. Check pending sources, step limits, and events"]
    B -->|"Vault setting is missing or validation fails"| V["5. Check the per-vault allowlist"]
    B -->|"Scheduled tick is missing or targets the wrong vault"| S["6. Check the task registration and command"]
    B -->|"SQLite errors or an index that needs a full reset"| R["7. Rebuild the search database"]
```

::: tip Before sharing diagnostics
`config show` masks API keys. Status, configuration, search results, and logs can still contain endpoint addresses, paths, or note excerpts. Remove private values before posting output publicly.
:::

## 1. Search falls back to keyword-only

```sh
vault-mem search "deployment rollback" --json
vault-mem status --json
```

- **`mode: "keyword"` and embeddings disabled.** This is expected with `embed.enabled: false`. Enable embeddings only if you want hybrid search.
- **`vectorError`.** Read the error from the query's vector phase. Check the embedding provider, endpoint, credentials, and model in the effective configuration. Check `embed` in status, then run `vault-mem index` after restoring the endpoint to fill any missing vectors.
- **`modelMismatch: true`.** The configured `embed.model` differs from the stored model. Once the new endpoint and model are ready, run `vault-mem index` with embeddings enabled. It detects the model change, clears the old vectors, and embeds chunks with the new model. Markdown and the existing keyword index can be retained.

::: tip Verify that vectors are populated
Check `searchDb.embedModel` and compare `searchDb.embeddedChunks` with `searchDb.chunks`. Indexing can continue through embedding failures. Look for `Embedding failed` in the `sync` events in `.vault-mem/events.jsonl`. After a successful index run, retry a non-empty query and confirm `mode: "hybrid"`. Hybrid mode alone does not prove every chunk has a vector.
:::

## 2. LLM endpoint unreachable, timing out, or on cooldown

1. Run `vault-mem monitor` and open the address printed by the command. Compare provider health with `vault-mem status --json`. When a chain is active, inspect `llm.chain[]` for each candidate's `online`, `modelReachable`, `onCooldown`, and `error` fields. With a single direct provider, inspect `llm`.
2. From the environment that runs the job, verify the endpoint is reachable, the model name matches a model served there, and any required credential is available. An online endpoint can still report an unavailable model. If scheduled runs alone fail, check the scheduler's environment.
3. In global `config.yaml`, tune `llm.probeTimeoutMs` (default 2,000 ms) if a working endpoint consistently responds too slowly to health probes. For generation timeouts, adjust `llm.timeoutMs` for the primary or `llm.fallbacks[].timeoutMs` for that fallback.
4. In a chain, a failed chat attempt starts that candidate's `llm.cooldownMs` window (default 60,000 ms). After fixing the cause, allow the window to expire before retrying in the same running provider. The last candidate that fits the input can still be tried despite a failed probe or cooldown.

::: details Why a fresh status command may show no cooldown
The cooldown and reachability cache are in memory per provider instance. CLI status and Monitor probe current health with their own provider instances and do not share live cooldown state with a separate compile or scheduler process. For a failed job, read its terminal or scheduler output and any matching error events as well.
:::

## 3. Another vault-mem job is already running

1. Run `vault-mem status --json` and look at `jobLock.active`, `jobLock.stale`, `jobLock.pid`, and `jobLock.command`. If the owner is active, let it finish or stop it gracefully through the tool that started it.
2. In the resolved vault, inspect `owner-*.json` (or legacy `owner.json`) inside `.vault-mem/job.lock/`. For review mutations, also inspect `.vault-mem/review.lock/`, which status does not report. Compare the recorded PID, command, and timestamp with the running process. On macOS or Linux use `ps -p <PID> -o pid,lstart,args`, replacing `<PID>` with the recorded number. On Windows use the Details tab in Task Manager to check the PID.
3. Once the owner is gone, retry the original command. Lock acquisition normally reclaims stale owner files and empty or corrupt lock directories. If a confirmed stale lock persists, pause scheduled jobs and close other vault-mem writers. Verify again that no process holds the lock, then move only the affected lock directory out of `.vault-mem/` before retrying. Resume scheduling after the retry succeeds.

::: warning Protect active writers
A long elapsed time on its own is insufficient evidence of a stale lock. If you cannot confirm the owner is gone or rule out an active writer, leave the lock in place.
:::

## 4. Agent compile is slow or writes zero pages

```sh
vault-mem compile --agent --dry-run
vault-mem compile --agent --max-steps 2
vault-mem compile --single
```

1. Start with the dry run. It lists new or changed sources without writing pages or calling the LLM. With zero pending sources, choose a new source or improve the affected raw note and confirm it appears in the next dry run.
2. If a run processes sources but writes zero pages, check the latest `job: "compile"` event in `.vault-mem/events.jsonl` for `data.sources`, `data.pages`, `data.mode`, and `data.toolCalls`. The model can finish with an empty `pages` array. An existing superseded target is also skipped. A source processed with zero pages can already have its hash recorded, so rerunning on identical content may skip it. Check direct CLI output for failures, and look for `nightly` or `auto-promote` error events for scheduled compilation.
3. For slow runs, test `--max-steps 2` on a representative pending source. Set `pipeline.compileMaxSteps` to persist the chosen limit (1–6, default 3, including the final generation). Each source has its own loop.
4. If an endpoint reports that the input exceeds its cap, check `llm.maxInputChars` and the limits in `llm.fallbacks[]`. These limits skip an endpoint without shortening the prompt. Lowering the step count can reduce accumulated tool context. Raise an endpoint's cap only if its model can handle the prompt, or configure a fallback that can.
5. To isolate tool-loop overhead, use `compile --single` on a pending source, or set `pipeline.compileMode: single` for subsequent runs. A one-step agent run has no intermediate lookups and still uses the agent's final-step prompt.

::: tip Compare comparable runs
A successful compile records the source hash and may write or merge pages. For a fair comparison, use equivalent pending sources in a test vault and compare pages written, tool calls, and elapsed time.
:::

## 5. A per-vault configuration key has no effect

```sh
vault-mem config path
vault-mem config show
```

1. Check which global and vault files were selected. The first existing per-vault file wins, in order `vault-mem.yaml`, `vault-mem.yml`, then `.vault-mem/config.yaml`.
2. Keep allowed overrides such as `tokenizer`, `embed.enabled`, and `pipeline.compileMaxSteps` in `vault-mem.yaml`. The allowlist prevents a vault from redirecting model traffic or configuring credentials. Keys outside it are rejected by validation in the Node CLI. If the commands fail together, inspect the named key in the selected vault file.
3. Remove disallowed keys from the vault file and move endpoint URLs, fallback entries, and credential settings such as `llm.apiKeyEnv` or `embed.apiKeyEnv` into the selected global `config.yaml`. Set the referenced environment variable in the process that runs vault-mem. Confirm the effective settings with `config show`, checking for environment overrides if an allowed value still differs. [Configuration](./configuration.md)

## 6. The scheduler does not fire or uses the wrong Node or vault

1. Run `vault-mem schedule status` using the configuration for the registered task. Check `backend`, `label`, `loaded`, and `state`. A loaded task can run `tick` successfully with `nothing due`. Check job results in `runtime.schedule` and compare the current time with the configured nightly or weekly window. [Configuration](./configuration.md)
2. Check the registered command and the native scheduler's output. Verify that Node and the CLI still exist, the arguments target the intended configuration and vault, and any required environment variables are available in the task's execution context.
3. Switch to the intended Node installation and verify it with `node -p "process.execPath"`. Use the intended `vault-mem` installation to reinstall the task. Installation captures the running Node executable and the resolved CLI entry, plus explicit `--config` and `--vault` arguments. Substitute your configuration file and vault directory in the example. If the label changed, remove the old task using its original label from its configuration before installing the new task.

```sh
vault-mem schedule remove --config "<CONFIG_FILE>" --vault "<VAULT_DIR>"
vault-mem schedule install --config "<CONFIG_FILE>" --vault "<VAULT_DIR>"
vault-mem schedule status --config "<CONFIG_FILE>" --vault "<VAULT_DIR>"
```

::: details Native scheduler checks
- **macOS (launchd).** In the login session that installed the job, inspect the LaunchAgent's wrapper and check the `tick.log` selected by its `StandardOutPath` and `StandardErrorPath`.
- **Linux (systemd).** Use `systemctl --user list-timers`, inspect `ExecStart` with `systemctl --user cat <LABEL>.service`, and read output with `journalctl --user -u <LABEL>.service`. Substitute the configured label.
- **Windows (Task Scheduler).** Inspect Actions, Last Run Result, and History for the configured task. Confirm the action's program and arguments and the account it runs under.
:::

## 7. Rebuild the search database from scratch

::: warning Limit the reset to SQLite
Keep your Markdown, configuration, pipeline state, and review queue. The search database is derived from Markdown. Deleting it also discards the query embedding cache.
:::

1. Confirm the vault using `vault-mem config show`. Pause scheduling, let in-flight jobs finish, and close Monitor, MCP clients using the index, and other SQLite readers or writers for the vault.
2. In the confirmed vault, remove `.vault-mem/search.db`. If `.vault-mem/search.db-wal` or `.vault-mem/search.db-shm` remains after all connections are closed, remove those sidecars with the database. To keep a rollback copy, move the database and any accompanying sidecars together to a backup folder outside the vault instead.
3. Run `vault-mem index` with the same vault and configuration. It rebuilds the index from eligible Markdown under `wiki/` and embeds chunks if enabled. In v0.7.0, `index` runs the same workflow as `sync`. It refreshes `recent-mem.md` and can commit or push if Git automation is enabled. Check these settings before running it.
4. Check `searchDb.pages`, `searchDb.chunks`, and, if enabled, `searchDb.embeddedChunks` in `vault-mem status --json`. Search for a term from a known wiki page, then reopen clients and resume scheduling. [Architecture](./architecture.md)
