# Changelog

[한국어](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/CHANGELOG.ko.md)

This file records notable changes to vault-mem. It follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.10.0] - 2026-12-31

### Added

- **Scoped Search Filters & Project Boost**: Filter searches by `--project`, `--category`, `--tag`, and `--since <YYYY-MM-DD>`, with automatic git-root project boost (`search.projectBoost`, `--no-project-boost`) across SQLite schema v2+, TS CLI/MCP, Rust CLI/MCP, and Monitor Search Inspector.
- **SQLite Wikilink Graph & Backlinks**: Added schema v3 `links` table tracking wikilinks and `superseded_by` references, `page --links` / `raw` / JSON link metadata, Monitor Explorer connections panel, and bounded `compile` agent `get_backlinks` tool.
- **Temporal Validity & Recency Decay**: Added schema v4 `valid_until`, `review_after`, and `verified_at` tracking, `lint` stale review queueing (verifiable in Monitor Reviews), and opt-in category-aware `search.recencyDecay` (`--no-recency-decay`).
- **Progressive Disclosure & Page Timeline**: Added `search --compact` / `vault_search(compact: true)` across TS CLI, TS MCP, and Rust CLI/MCP (~50 tokens/result index snippets), plus `vault-mem timeline <wiki/path.md>` / `vault_timeline` combining git `--follow` history, multi-hop `replaces`/`superseded_by` lineage, date metadata, and connected links.
- **Core ↔ Archival Offload Bridge**: Added `vault-mem offload <file>` with code-fence-aware lossless Markdown parsing, secret/optional-PII (`ingestors.redactPii`) redaction, dry-run unified diff preview, `0o600` backup protection (`.vault-mem/backups/` excluded from git staging), atomic pointer replacement, search indexing, and `--restore <backup-file>`.
- **Knowledge Gap Tracking & Optional Search Reranker**: Added schema v5 `search_gaps` table (`vault-mem gaps`, Monitor Overview Knowledge Gaps card, `status` summary) and opt-in `search.rerank` (`llm`/`http` providers, fail-open fallback, vault-override secret isolation, `--rerank`/`--no-rerank`, Search Inspector `reranked` badge).

### Changed

- Updated `packages/core/README{,.ko}.md` and `packages/monitor/README{,.ko}.md` to remove outdated standalone install instructions and reflect the unified `@blueheartsworkshop/vault-mem` package, and refreshed root/CLI READMEs for v0.10.0.
- Aligned `.github/workflows/{ci,pages,release}.yml` to `actions/checkout@v5`, `actions/setup-node@v5`, Node 24, and pnpm 10 while preserving npm OIDC Trusted Publishing.

## [0.9.1] - 2026-12-30

### Added

- Added `PendingSupersedeNotice` (`reviewId`, `newRel`, `newTitle`, `confidence`) and `loadPendingSupersedeMap()` in `packages/core/src/search.ts`. Active search hits and `followedFrom` replacements now surface pending supersede proposals from `.vault-mem/pending-reviews.json` without demoting scores prior to approval (with `assertInsideVault`, a 2 MiB size cap, symlink and malformed-JSON guards, confidence sorting, and `newRel` deduplication).
- Achieved full `pendingSupersede` parity across Node CLI (`vault-mem search`), Node MCP (`vault_search`), and native Rust `vault-mem-mcp` (`search` and `vault_search`), including `[POSSIBLY SUPERSEDED, PENDING REVIEW -> ...]` tags in text output, `pendingSupersede` arrays in JSON output, Rust `followedFrom` parity, and unit test coverage (`run_search_followed_from_receives_pending_supersede`).
- Enhanced **Vault Mem Console** (Monitor UI) with end-to-end `pendingSupersede` review workflows:
  - `SearchTab`: non-collapsible warning `Banner` with candidate links, confidence badge, and `Open review` jump button, plus `REPLACES` badge and `replacedBy` links.
  - `ExplorerTab`: `Pending supersede` badge in the page list and warning `Banner` with candidate links, confidence, and `Open review` button in the detail pane.
  - `App.tsx` / `i18n.ts`: automatic pending review loading, direct `handleOpenReview` tab switching, immediate clearing of `searchResponse` warnings after approve/dismiss (with search re-run on approve), and EN/KO labels.

## [0.9.0] - 2026-12-30

### Changed

- Redesigned **Vault Mem Console** with React 19 and Meta Astryx (`@astryxdesign/core`, `@astryxdesign/theme-neutral`, and `@stylexjs/stylex` as build-time `devDependencies` only — zero new runtime dependencies on the published `@blueheartsworkshop/vault-mem` package).
- Modularized `packages/monitor/src/ui/` into `App.tsx`, `main.tsx`, `i18n.ts`, `transport.ts`, `host-bridge.css`, and `components/{OverviewTab,ReviewsTab,ExplorerTab,SearchTab,ActivityTab,MarkdownView}.tsx`, replacing the monolithic `app.ts`.
- Added light/dark theme host bridging and container-query responsive layouts verified across desktop and narrow side-panel viewports (`420px` / `560px`): balanced 2×2 KPI grids, single-column split stacks, flush-left KPI links, clean search row wrapping, ellipsis truncation with pinned badges, and stacked activity timestamps.
- Preserved the single self-contained inline `dist/dashboard.html` bundle (within the MCP App 10 MiB limit) with zero external CSS `url()` references and verified XSS safety.

## [0.8.0] - 2026-12-30

### Added

- Unified all public distribution into the single `@blueheartsworkshop/vault-mem` npm package (`dist/cli.mjs`, `dist/mcp-server.mjs`, `dist/core.mjs` + `dist/core.d.ts`, `dist/dashboard.html`, `dist/web-server.mjs`, and `dist/plugins/{antigravity,claude,codex,orca}/`).
- Added first-class CLI plugin management: `vault-mem plugin <list|path|install|uninstall> [target] [--dry-run] [--json]` plus automatic Antigravity plugin installation during `vault-mem install` (`--no-plugin` to skip) and cleanup during `vault-mem uninstall`.
- Added a portable, path-neutral `vault-mem` agent skill (`skills/vault-mem/SKILL.md`) bundled into all agent plugins with CLI-first and unified MCP guidance.
- Exported `registerMonitorTools(server)` from `packages/monitor` so the CLI's single MCP server (`vault-mem mcp`) exposes both knowledge tools and Monitor UI tools/resources in one process.

### Changed

- Marked internal workspace packages (`@blueheartsworkshop/vault-mem-core`, `@blueheartsworkshop/vault-mem-monitor`) as `private: true` so CI/release publishes only `@blueheartsworkshop/vault-mem`.
- Renamed bundled agent plugins from `vault-mem-monitor` to `vault-mem` and added legacy `vault-mem-monitor` cleanup during Antigravity plugin installation.

## [0.7.1] - 2026-12-30

### Added

- Added Official MCP Registry metadata (`server.json` at the repo root and `mcpName: "io.github.BlueHeartsWorkShop/vault-mem"` in `@blueheartsworkshop/vault-mem`) so the npm package can be verified and discovered via `registry.modelcontextprotocol.io`.
- Added a `publish-mcp-registry` job to `.github/workflows/release.yml` using GitHub OIDC (`id-token: write`) and `mcp-publisher` after npm registry propagation.

## [0.7.0] - 2026-12-30

### Added

- Completed Node CLI parity with MCP through shared `vault-ops.ts` helpers: `vault-mem toc`, `note`, `pages`, `page`, `restore`, `search --full`, and `supersede --json`. Users and agents can choose MCP or CLI for every capability.
- Added core three-tool parity to native Rust `vault-mem-mcp`: MCP (`vault_search`, `vault_index`, `vault_note`) and CLI (`search`, `toc`, `note`) modes with secret redaction and symlink-escape protection.
- Added a thin CLI bridge (`packages/monitor/src/cli-bridge.ts`) so the Monitor MCP App side panel and loopback Web UI run vault operations through the `vault-mem` CLI `--json` subprocess, with `VAULT_MEM_BIN` override and `VAULT_MEM_MONITOR_TRANSPORT=in-process` fallback.

### Changed

- Moved pure status inspection and summary helpers (`getVaultStatus`, `formatMarkdownSummary`, `formatLocalTime`) into `@blueheartsworkshop/vault-mem-core` to remove the circular dependency between `@blueheartsworkshop/vault-mem` and `@blueheartsworkshop/vault-mem-monitor`.
- Aligned `vault-mem supersede` with Monitor behavior (review job lock and automatic wiki and search index refresh) and added job-lock protection to `vault-mem lint --report`.
- Updated bilingual CLI, MCP, and Monitor documentation with an MCP ↔ CLI parity matrix and thin CLI-bridge architecture notes.

## [0.6.1] - 2026-12-30

### Added

- Per-fallback `maxRetries` (default `0`) retry loop and chat-only `enableTimeout` (default `true`; reachability probes keep a fixed timeout) in the multi-endpoint LLM fallback chain.
- Interactive Mermaid diagram zoom/pan lightbox modal and dedicated bilingual Monitor & Plugins guides (`docs/monitor.md`, `docs/monitor.ko.md`) with live walkthrough screenshots in the VitePress docs site.

### Changed

- Removed the hardcoded 5,000 ms default on fallback `timeoutMs`; omitted fallback timeouts now inherit `llm.timeoutMs` (default 120,000 ms).
- Allowed `pipeline.compileMode` and `pipeline.compileMaxSteps` in Rust `vault-mem-mcp` per-vault `vault-mem.yaml` overrides to match the Node CLI.

### Security

- Enforced `.vaultmemignore` checks in bounded agent `read_page` (`compile-agent.ts`) and review page reading (`review.ts`).

### Fixed

- Eliminated a parallel Rust test race condition in `ConfigTestDir::new()` by adding an atomic sequence suffix to temporary directory names.

## [0.6.0] - 2026-12-30

### Added

- Added an optional zero-dependency bounded tool-loop agent mode for `compile`. `runBoundedCompileLoop` in `packages/core/src/pipeline/compile-agent.ts` provides read-only `search_wiki` access through local FTS5 and `read_page` access with vault-path validation, secret redaction, and a 3,500-character cap.
- Added loop guardrails: configurable `compileMaxSteps` (`1..6`, default `3`), duplicate tool-call deduplication, escaping for `<untrusted_source>` and `<vault_context>` tags, and forced final-step `pages` JSON schema convergence.
- Added declarative configuration and per-vault overrides with `pipeline.compileMode` (`single` | `agent`, default `single`) and `pipeline.compileMaxSteps` (`1..6`, default `3`), synchronized with `schemas/config.schema.json`.
- Added `vault-mem compile [--agent | --single] [--max-steps <1..6>]`, tool-call count reporting, and compile event telemetry with `mode` and `toolCalls` fields.

## [0.5.0] - 2026-12-29

### Added

- Device-agnostic multi-endpoint LLM fallback with `llm.fallbacks[]`. Configure any number of endpoints in priority order, mix `openai-compatible` and `ollama` providers, and set per-endpoint `id`, `enabled`, `timeoutMs`, `maxInputChars`, and `apiKeyEnv` or `apiKey`.
- Fast reachability probes share in-flight checks for the same candidate to prevent probe stampedes. Failed probes have an independent 60-second cache TTL, and chat failures trigger a per-candidate cooldown controlled by `llm.cooldownMs`. `chatJson()` proceeds to the next endpoint after invalid JSON without repeating the request to the same candidate.
- Monitor UI and CLI status show per-endpoint chain health in English and Korean, with online, model missing, cooldown, and offline states.

### Changed

- Existing `llm.fallbackUrl`, `llm.fallbackModel`, and `VAULT_MEM_LLM_FALLBACK_URL` settings remain supported. The legacy candidate follows the configured fallback list, with duplicate targets removed.

### Security

- Isolated API keys by origin, including support for explicit `apiKey: ""` to suppress inheritance. Fallback URLs accept HTTP(S) only. The per-vault `vault-mem.yaml` allowlist continues to prevent endpoint and credential overrides, preserving the SSRF boundary.
- Redacted URL credentials and Bearer tokens in config and health output and error strings, including the paths through `redactConfigSecrets()`, `formatConfigYaml()`, `health()`, and `chain[]`.

## [0.4.1] - 2026-12-29

### Changed

- Highlighted declarative YAML configuration on the GitHub Pages (VitePress) homepage and linked the configuration guide in navigation.
- Documented the JSON Schema path, config file precedence, per-vault override allowlist, and file safeguards in the architecture docs.
- Updated the English and Korean npm package READMEs with declarative YAML configuration, CLI commands, and core configuration APIs, and corrected links to Korean docs.

## [0.4.0] - 2026-12-29

### Added

- Declarative YAML configuration with file precedence `config.yaml` → `config.yml` → `config.json`, and safe per-vault overrides in `vault-mem.yaml`.
- JSON Schema at `schemas/config.schema.json` and the `vault-mem config` subcommands `path`, `show`, `migrate`, `init-vault`, and `schema`.
- YAML configuration and per-vault override support in the Rust companion, with the same file precedence as the Node CLI.

### Changed

- `vault-mem init` and `vault-mem install` default to `config.yaml` for new configurations. Existing `config.json` files remain fully supported.

### Security

- Both CLIs enforce a strict per-vault override allowlist that blocks privileged settings, including `vault`, `scheduler`, provider endpoints and API keys, `ingestors.markdownDirs`, `pipeline.gitAutoCommit`, and `pipeline.gitAutoPush`.
- Reject symbolic links with time-of-check to time-of-use (TOCTOU) mitigations, cap config files at 1 MiB, and limit YAML alias expansion.
- Harden config file and directory permissions with modes `0600` and `0700`, respectively.
- Redact URL userinfo and API keys in `vault-mem config show`.
- Isolate uninstall operations that use `--config` from the default installation.

## [0.3.0] - 2026-12-29

### Added

- Attach live `comparison` (old vs. new summary, added/removed section headings, tag deltas, character count, updated timestamps, and category changes) and `contentDiff` to pending reviews in `listPendingReviews()` (`packages/core/src/pipeline/review.ts`), with a **Document diff | Frontmatter patch** scope toggle in Monitor Reviews.
- Reading-first Vault Explorer redesign: safe DOM-only Markdown reader (`Formatted | Raw` toggle with clickable `[[wikilink]]` navigation), one-click path copy, filter result counter with reset button, collapsible Frontmatter & Supersede management sections, and a prominent restore banner for superseded pages.
- Actionable Overview & Search/Activity UX polish: clickable KPI tiles (`Pages`, `Superseded`, `Pending reviews`) and category legend filters, structured System Health status grid, descriptive Quick Action tiles, centered Reviews empty state, relative relevance percentage badges in Search results, status-dot Activity timeline with output copy, `/` search focus shortcut, and dismissible toasts.

### Fixed

- Eliminated horizontal overflow across all five Monitor Console tabs from `360px` sidepanels to `1100px` wide viewports, stacked split diffs below `560px`, kept tabs on a single scrollable row with non-color active indicator (WCAG 1.4.1), and respected `prefers-reduced-motion`.

## [0.2.5] - 2026-12-29

### Fixed

- Treat `EPERM` and `EACCES` from `fs.renameSync` as an existing-target collision when `dir` already exists in `acquireJobLock` (`packages/core/src/pipeline/lock.ts`), fixing Windows NTFS stale/corrupt lock recovery while still rethrowing genuine permission errors.
- Guard the POSIX `0o600` file-mode assertion in `packages/core/test/audit-round1.test.ts` with `process.platform !== "win32"` and add regression tests simulating Windows `EPERM`/`EACCES` lock rename collisions and missing-target rethrows.

## [0.2.4] - 2026-12-28

### Fixed

- Reclaim corrupt, empty, or junk-only `.vault-mem/job.lock/` directories safely without risking a live-lock clobbering TOCTOU race (`cleanCorruptOrJunkEntries` + atomic `rmdirSync`).
- Acquire `job.lock` in `runMonitorAction` (`sync`/`index`/`lint`) and CLI `index`/`sync`, and propagate `busy: true` from `runNightly`/`runAutoPromote` so monitor HTTP returns `409 Conflict` under contention.
- Extracted shared `writeAtomically`, `parseTags`, and `updateFrontmatter` helpers in `packages/core/src/vault.ts` and applied them across config, pipeline state, events, wiki index, `compile`, `runner`, `review`, `vault_note`, and `setup.ts` to prevent partial writes and YAML `tags` list corruption.
- Escaped SQL `LIKE` wildcards (`%`, `_`, `\`) and ordered exact `rel` matches ahead of basename fallbacks in `resolveReplacement`.
- Hardened `getDbStats` (validate `assertInsideVault` before `statSync`), `supersedePage` (reject control characters/traversal in `supersededBy`), `parseFrontmatter` (`Object.create(null)` + block-list `tags`), `formatFrontmatter` (reject invalid keys, quote `\r`), `promote` (`<untrusted_source>` prompt-injection framing), and `setupAgent` (validate plain objects, abort on backup failure).
- Flushed trailing user turns in `ClaudeCodeIngestor.readTurns` (respecting `limit`), aligned `readVaultPage` to return `null` on `ENOENT` (with HTTP `404` in `GET /api/page`), added `Content-Security-Policy` + `Cache-Control: no-store` on `dashboard.html`, cleaned `packages/monitor/dist` with `--emitDeclarationOnly` (no stale `dist/ui/app.js` or `*.map`), and added `"report"` to `BOOLEAN_FLAGS`.
- Changed normal `buildIndex` log level from `"warn"` to `"info"` and gated `, best similarity ...` in `vault_search` to hybrid mode.

### Docs

- Synced EN/KO `cli-and-mcp`, `configuration`, and `architecture` docs with v0.2.4 CLI commands, MCP tools, Monitor HTTP routes, `pipeline.*` config defaults/types, and locking behavior.

## [0.2.3] - 2026-12-28

### Added

- Added `pipeline.supersedeMode` (`"review"` default / `"auto"`), supersede review queue (`vault-mem review list|approve|dismiss`), `wiki-index.ts`, and `codex` / `orca` setup targets with backup-safe TOML editing.
- Expanded monitor dashboard UI and MCP/HTTP endpoints for reviewing pending supersedes, browsing wiki pages, and restoring/superseding pages.

### Fixed

- Validated `requireWikiPath` and `assertInsideVault` before `fs.existsSync` in `listPendingReviews`, and acquired the `review` lock with a fresh queue re-read before pruning stale entries.
- Checked `ok` return values in `vault-mem review approve|dismiss|--all` and set `process.exitCode = 1` on failure.
- Converted language-switch link in `CHANGELOG.md` to an absolute GitHub URL.

## [0.2.2] - 2026-12-27

### Added

- Auto-follow `superseded_by` links in hybrid/keyword search (TypeScript core & Rust companion CLI/MCP): when a stale page matches, its active replacement page is automatically surfaced above it with a `[REPLACES <old>]` banner (`followedFrom` in JSON) alongside `[SUPERSEDED -> <target>]` stale warnings.
- `--exclude-superseded` CLI flag and `includeSuperseded: false` MCP `vault_search` option to omit superseded/deprecated pages while still returning their auto-followed active replacements.
- Automatic `supersedes` marking during `compile()` when a newer decision supersedes an older wiki page.

### Fixed

- Normalize Obsidian wikilink `superseded_by` targets (e.g., `[[target|Alias]]`, `[[path/target#heading|Alias]]`, quoted values) in both TypeScript and Rust search resolvers so real-world Obsidian vaults auto-follow replacements reliably.

## [0.2.1] - 2026-12-27

### Added

- `--pull-ollama` (with optional `--ollama-model` and `--ollama-embed`) in `vault-mem install` to pull the recommended Ollama LLM and embedding models (`qwen2.5:7b`, `nomic-embed-text`) and wire them automatically. Install output now reports detected/pulled/existing/none LLM & embedding status, with a quick setup hint when no local model is found.

### Fixed

- Guard `launchctl bootout` in `LaunchdScheduler.uninstall()` so isolated custom-HOME uninstalls do not unload an unrelated host `launchd` job when no plist exists.

## [0.2.0] - 2026-12-27

### Added

- One-line install via `npx @blueheartsworkshop/vault-mem install` or `install.sh`, with `--dry-run` preview: registers vault-mem MCP entries for supported agents and sets up the scheduler.
- Easy uninstall via `vault-mem uninstall` or `uninstall.sh`, with `--dry-run` preview: removes MCP entries, the scheduler, the wrapper, and the CLI while preserving user Markdown notes.

### Changed

- macOS `launchd` job `dev.vault-mem.tick` now invokes the `~/Library/Application Support/vault-mem/vault-mem` wrapper, so macOS Login Items display `vault-mem` instead of `node`.

## [0.1.6] - 2026-12-27

### Added

- Threshold-based daytime auto-promote in `vault-mem tick`: automatically runs `promote -> compile -> sync` whenever unpromoted session turns reach `pipeline.autoPromoteThreshold` (default `30`, `0` to disable), guarded by `pipeline.autoPromoteCooldownMinutes` (default `60`) and `schedule.autoPromote` status tracking.

### Fixed

- Persist `compiledSources` incrementally after each compiled source file in `compile()` so partial progress is preserved if a later LLM call times out.

## [0.1.5] - 2026-12-27

### Added

- Bilingual (`en` / `ko`) internationalization for the Vault Mem Monitor dashboard with automatic host/browser locale detection (`localStorage` -> `hostContext.locale` -> `status.locale` -> `navigator.language`) and a header **EN / KO** toggle button.

## [0.1.4] - 2026-12-27

### Added

- Antigravity MCP App side panel (`aux_pane`) and global sidebar (`global`) entrypoints, `assets/logo.svg` plugin icon, `suggestedPrompts`, and `author` metadata so Vault Mem Monitor appears natively in Antigravity with zero strict validation warnings.
- Rich Monitor dashboard UI with host theme integration (`applyDocumentTheme` & `applyHostStyleVariables`), brand & section SVG icons, colored pipeline health banner, model & schedule chips, category distribution bar & legend, expandable uncompiled backlog list, tabbed activity log (`Events` / `Git Commits`), and adaptive auto-refresh polling.

### Changed

- Shortened the Antigravity `mcp_config.json` server key to `"monitor"` to satisfy strict tool-name prefix limits, and included `structuredContent` in `open_vault_monitor` and `vault_status_snapshot` responses.

## [0.1.3] - 2026-12-27

### Changed

- Transferred the GitHub repository to the `BlueHeartsWorkShop` organization (`https://github.com/BlueHeartsWorkShop/vault-mem`) and migrated published npm packages to the `@blueheartsworkshop` scope (`@blueheartsworkshop/vault-mem`, `@blueheartsworkshop/vault-mem-core`, `@blueheartsworkshop/vault-mem-monitor`).

## [0.1.2] - 2026-12-27

### Added

- Full bilingual (English & Korean) open-source documentation across root guides, `docs/` (`getting-started`, `cli-and-mcp`, `configuration`, `architecture`, `releasing`), per-package READMEs, and npm package search keywords. ([`2272efa`](https://github.com/BlueHeartsWorkShop/vault-mem/commit/2272efa))
- Inline bearer token authentication UI in the Monitor web dashboard when `VAULT_MEM_MONITOR_TOKEN` is enabled (stored in `sessionStorage` with a clear-token button).

### Fixed

- `compile --dry-run` now lists candidate `raw/` files without invoking the configured LLM provider, writing files, or acquiring the pipeline lock.
- The `tokenizer` configuration option (`auto`, `en`/`latin`, `ko`, `cjk`) now controls FTS5 tokenization and automatically rebuilds the keyword index when the mode changes while preserving embeddings.
- `vault-mem init` now accepts an optional positional directory argument (`vault-mem init [dir]`) in addition to `--vault <dir>`, and generated `VAULT.md` templates document `--vault <dir>`.

## [0.1.1] - 2026-12-27

### Changed

- Published package names use the `@blueheart0` scope. Dependencies bundled into the CLI are declared as development dependencies. ([`cf038c3`](https://github.com/BlueHeartsWorkShop/vault-mem/commit/cf038c3))
- The npm publish job runs in the GitHub Actions `npm` environment. The npm packages, Rust crate, MCP servers, and Monitor App report version `0.1.1`. ([`2f2413f`](https://github.com/BlueHeartsWorkShop/vault-mem/commit/2f2413f))

### Fixed

- Scheduler installation resolves symlinks to the Node.js executable and CLI script before registering the job. The Antigravity Monitor manifest uses `PLUGIN_ROOT` to locate its bundled server. ([`d0fccdb`](https://github.com/BlueHeartsWorkShop/vault-mem/commit/d0fccdb))

## [0.1.0] - 2026-12-26

### Added

- Initial public release of the TypeScript CLI and stdio MCP server, Markdown vault, SQLite FTS5 and optional vector search, and ingestion and scheduling pipelines. ([`d900d05`](https://github.com/BlueHeartsWorkShop/vault-mem/commit/d900d05))
- Monitor dashboard for MCP Apps and local web use, plus a native Rust companion for search over the shared SQLite index. ([`d900d05`](https://github.com/BlueHeartsWorkShop/vault-mem/commit/d900d05))
- Release automation for npm and crates.io packages and native archives for macOS Apple Silicon, Linux x86_64, and Windows x86_64. ([`fcf30f2`](https://github.com/BlueHeartsWorkShop/vault-mem/commit/fcf30f2), [`ce37180`](https://github.com/BlueHeartsWorkShop/vault-mem/commit/ce37180), [`9dbb299`](https://github.com/BlueHeartsWorkShop/vault-mem/commit/9dbb299))

### Security

- Added vault path and SQLite symlink checks, expanded secret redaction, and hardened Monitor host and origin checks. ([`fcf30f2`](https://github.com/BlueHeartsWorkShop/vault-mem/commit/fcf30f2), [`ce37180`](https://github.com/BlueHeartsWorkShop/vault-mem/commit/ce37180))
- Added optional Monitor API token authentication, restricted automatic Git commits to selected vault paths, and protected existing notes against pipeline filename collisions. ([`9034d84`](https://github.com/BlueHeartsWorkShop/vault-mem/commit/9034d84))

[Unreleased]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.10.0...HEAD
[0.10.0]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.9.1...v0.10.0
[0.9.1]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.7.1...v0.8.0
[0.7.1]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.6.1...v0.7.0
[0.6.1]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.4.1...v0.5.0
[0.4.1]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.2.5...v0.3.0
[0.2.5]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.2.4...v0.2.5
[0.2.4]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.1.6...v0.2.0
[0.1.6]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.1.5...v0.1.6
[0.1.5]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.1.4...v0.1.5
[0.1.4]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/BlueHeartsWorkShop/vault-mem/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/BlueHeartsWorkShop/vault-mem/releases/tag/v0.1.0
