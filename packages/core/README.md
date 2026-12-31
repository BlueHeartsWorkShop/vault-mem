# @blueheartsworkshop/vault-mem-core

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

[한국어](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/packages/core/README.ko.md) · [View on GitHub](https://github.com/BlueHeartsWorkShop/vault-mem/tree/main/packages/core)

The TypeScript engine for building and searching a local Markdown knowledge vault. It provides SQLite FTS5 indexing, optional hybrid vector search, configuration and provider helpers, Markdown vault utilities, secret redaction, and maintenance pipelines.

Declarative YAML configuration supports allowlisted per-vault `vault-mem.yaml` overrides. Use `loadConfig` and `saveConfig` to read and write configuration, `formatConfigYaml` to generate YAML, `migrateConfigToYaml` to convert legacy JSON, and `getConfigJsonSchema` to retrieve the JSON Schema.

Use `llm.fallbacks[]` to try OpenAI-compatible and Ollama endpoints in priority order across devices.

For bounded `compile` agent runs, use `runBoundedCompileLoop` with `pipeline.compileMode` (`single` or `agent`) and `pipeline.compileMaxSteps` (`1..6`).

## Install

`@blueheartsworkshop/vault-mem-core` is bundled in the unified `@blueheartsworkshop/vault-mem` package. Requires Node.js 22.13.0 or newer.

```sh
npm install @blueheartsworkshop/vault-mem
```

## Quick example

```js
import { buildIndex, initVault, search } from "@blueheartsworkshop/vault-mem/core";
import { mkdir, writeFile } from "node:fs/promises";

const { vault } = initVault("./demo-vault");
await mkdir(`${vault}/wiki/howto`, { recursive: true });
await writeFile(
  `${vault}/wiki/howto/first-note.md`,
  "# First note\n\nThe search index uses SQLite FTS5.\n",
);

await buildIndex(vault);
const response = await search(vault, "SQLite", { k: 3 });
console.log(response.results);
```

`buildIndex()` creates `.vault-mem/search.db` and indexes Markdown under `wiki/`. Run it again after vault pages change. Searches use SQLite FTS5 by default; configure an embedding provider to enable hybrid search.

The package exports configuration and vault helpers, SQLite/database utilities, search and tokenization APIs, provider factories, redaction utilities, scheduler functions, ingestors, and pipeline functions. Import public APIs from `@blueheartsworkshop/vault-mem/core`.

## v0.10.0 APIs

- `search()` supports project, category, tag, and date filters, project boost, temporal validity from frontmatter (`valid_until`, `review_after`, `verified_at`), optional recency decay, and `compact` results.
- Query the SQLite wikilink graph with `getPageLinks()` and `getBacklinks()`. Read page history with `getPageTimeline()`.
- Use `offloadCoreFile()` and `restoreOffloadBackup()` for the Core ↔ Archival bridge. Read tracked gaps with `getKnowledgeGaps()` and configure opt-in `search.rerank` with `createRerankFn()` and an `llm` or `http` provider.

[Getting started](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/getting-started.md) · [Architecture](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/architecture.md) · [Configuration](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/configuration.md)
