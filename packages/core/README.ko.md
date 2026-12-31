# @blueheartsworkshop/vault-mem-core

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

[English](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/packages/core/README.md) · [GitHub에서 보기](https://github.com/BlueHeartsWorkShop/vault-mem/tree/main/packages/core)

로컬 Markdown 지식 저장소를 구축하고 검색하는 TypeScript 엔진입니다. SQLite FTS5 인덱싱, 선택적 하이브리드 벡터 검색, 설정 및 프로바이더 헬퍼, Markdown 저장소 유틸리티, 비밀정보 비식별화, 유지보수 파이프라인을 제공합니다.

선언형 YAML 설정은 허용 목록을 적용하는 볼트별 `vault-mem.yaml` 재정의를 지원합니다. `loadConfig`와 `saveConfig`로 설정을 읽고 저장하고, `formatConfigYaml`로 YAML을 생성하고, `migrateConfigToYaml`로 기존 JSON을 변환하고, `getConfigJsonSchema`로 JSON Schema를 가져올 수 있습니다.

여러 기기의 OpenAI 호환 및 Ollama 엔드포인트를 우선순위대로 시도하려면 `llm.fallbacks[]`를 설정하세요.

제한된 `compile` 에이전트 실행에는 `runBoundedCompileLoop`과 `pipeline.compileMode`(`single` 또는 `agent`), `pipeline.compileMaxSteps`(`1..6`)를 사용하세요.

## 설치

`@blueheartsworkshop/vault-mem-core`는 통합 `@blueheartsworkshop/vault-mem` 패키지에 번들됩니다. Node.js 22.13.0 이상이 필요합니다.

```sh
npm install @blueheartsworkshop/vault-mem
```

## 빠른 예제

```js
import { buildIndex, initVault, search } from "@blueheartsworkshop/vault-mem/core";
import { mkdir, writeFile } from "node:fs/promises";

const { vault } = initVault("./demo-vault");
await mkdir(`${vault}/wiki/howto`, { recursive: true });
await writeFile(
  `${vault}/wiki/howto/first-note.md`,
  "# 첫 번째 노트\n\n검색 인덱스는 SQLite FTS5를 사용합니다.\n",
);

await buildIndex(vault);
const response = await search(vault, "SQLite", { k: 3 });
console.log(response.results);
```

`buildIndex()`는 `.vault-mem/search.db`를 만들고 `wiki/` 아래의 Markdown을 인덱싱합니다. 저장소 페이지가 바뀌면 다시 실행하세요. 기본 검색은 SQLite FTS5를 사용하며, 임베딩 프로바이더를 설정하면 하이브리드 검색을 사용할 수 있습니다.

이 패키지는 설정 및 저장소 헬퍼, SQLite/데이터베이스 유틸리티, 검색 및 토크나이저 API, 프로바이더 팩토리, 비식별화 유틸리티, 스케줄러 함수, 수집기와 파이프라인 함수를 내보냅니다. 공개 API는 `@blueheartsworkshop/vault-mem/core`에서 가져옵니다.

## v0.10.0 API

- `search()`는 프로젝트·카테고리·태그·날짜 필터, 프로젝트 가중치, 프런트매터의 시간 기반 유효성(`valid_until`, `review_after`, `verified_at`), 선택형 최신성 감쇠 및 `compact` 결과를 지원합니다.
- SQLite 위키링크 그래프는 `getPageLinks()`와 `getBacklinks()`로, 페이지 이력은 `getPageTimeline()`으로 조회합니다.
- Core ↔ Archival 연동에는 `offloadCoreFile()`과 `restoreOffloadBackup()`을 사용합니다. `getKnowledgeGaps()`로 지식 공백을 조회하고, `createRerankFn()`으로 선택형 `search.rerank` 프로바이더(`llm` 또는 `http`)를 연결할 수 있습니다.

[시작하기](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/getting-started.ko.md) · [아키텍처](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/architecture.ko.md) · [설정](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/configuration.ko.md)
