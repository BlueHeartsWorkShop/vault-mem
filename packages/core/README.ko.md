# @blueheartsworkshop/vault-mem-core

[![npm 버전](https://img.shields.io/npm/v/@blueheartsworkshop/vault-mem-core)](https://www.npmjs.com/package/@blueheartsworkshop/vault-mem-core)
[![MIT 라이선스](https://img.shields.io/badge/License-MIT-blue.svg)](../../LICENSE)

[English](./README.md) · [GitHub에서 보기](https://github.com/BlueHeartsWorkShop/vault-mem/tree/main/packages/core)

로컬 Markdown 저장소를 위한 TypeScript 엔진입니다. SQLite FTS5 인덱스로 키워드 검색을 제공하며, 임베딩 제공자를 설정하면 키워드 검색 결과와 벡터 검색 결과를 결합할 수 있습니다.

## 설치

Node.js 22.13.0 이상이 필요합니다. TypeScript 선언 파일과 함께 ES 모듈을 제공합니다.

```sh
npm install @blueheartsworkshop/vault-mem-core
```

## Markdown 인덱싱 및 검색

아래 코드를 `search.mjs`로 저장하고 프로젝트 디렉터리에서 `node search.mjs`를 실행합니다.

```js
import { writeFile } from "node:fs/promises";
import { buildIndex, initVault, search } from "@blueheartsworkshop/vault-mem-core";

const { vault } = initVault("./demo-vault");
await writeFile(
  `${vault}/wiki/howto/first-note.md`,
  "# 첫 노트\n\n검색 인덱스는 SQLite FTS5를 사용합니다.\n",
);
await buildIndex(vault);

const { results } = await search(vault, "SQLite", { k: 3 });
console.log(results.map(({ rel, text }) => ({ rel, text })));
```

인덱싱 대상은 `wiki/` 아래의 Markdown입니다. 문서를 수정한 뒤에는 `buildIndex()`를 다시 실행합니다. 이 예제는 키워드 검색을 사용하므로 임베딩이나 LLM 엔드포인트 없이 실행할 수 있습니다.

`loadConfig()` 같은 설정 함수, `createEmbedProvider()` 같은 제공자 팩토리, 비밀값을 가리는 `redact()`, 그리고 `sync()`, `promote()`, `compile()`, `lint()` 같은 파이프라인 함수도 내보냅니다.

[아키텍처](../../docs/architecture.ko.md) · [설정](../../docs/configuration.ko.md) · [시작하기](../../docs/getting-started.ko.md)
