# @blueheartsworkshop/vault-mem-core

[![npm version](https://img.shields.io/npm/v/@blueheartsworkshop/vault-mem-core)](https://www.npmjs.com/package/@blueheartsworkshop/vault-mem-core)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](../../LICENSE)

[한국어](./README.ko.md) · [View on GitHub](https://github.com/BlueHeartsWorkShop/vault-mem/tree/main/packages/core)

The TypeScript engine for local Markdown vaults. Build a SQLite FTS5 index, search it by keyword, or combine keyword and vector results with an optional embedding provider.

## Install

Requires Node.js 22.13.0 or newer. The package exports an ES module with TypeScript declarations.

```sh
npm install @blueheartsworkshop/vault-mem-core
```

## Index and search Markdown

Save as `search.mjs` and run `node search.mjs` from your project directory.

```js
import { writeFile } from "node:fs/promises";
import { buildIndex, initVault, search } from "@blueheartsworkshop/vault-mem-core";

const { vault } = initVault("./demo-vault");
await writeFile(
  `${vault}/wiki/howto/first-note.md`,
  "# First note\n\nThe search index uses SQLite FTS5.\n",
);
await buildIndex(vault);

const { results } = await search(vault, "SQLite", { k: 3 });
console.log(results.map(({ rel, text }) => ({ rel, text })));
```

The index covers Markdown in `wiki/`. Run `buildIndex()` again after editing pages. This example uses keyword search and runs without an embedding or LLM endpoint.

The package also exports configuration helpers such as `loadConfig()`, provider factories such as `createEmbedProvider()`, secret redaction via `redact()`, and pipeline functions including `sync()`, `promote()`, `compile()`, and `lint()`.

[Architecture](../../docs/architecture.md) · [Configuration](../../docs/configuration.md) · [Getting started](../../docs/getting-started.md)
