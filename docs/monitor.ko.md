---
title: 실시간 모니터 · 플러그인
description: MCP App 및 루프백 웹 UI로 실행되는 로컬 상태 대시보드로, 전체 HTTP API, 검색, 검토 큐, 페이지 관리를 제공합니다.
---

# 실시간 모니터 · IDE 플러그인

[![npm version](https://img.shields.io/npm/v/@blueheartsworkshop/vault-mem)](https://www.npmjs.com/package/@blueheartsworkshop/vault-mem)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

[English](./monitor.md) · [GitHub에서 보기](https://github.com/BlueHeartsWorkShop/vault-mem/tree/main/docs)

## Vault Mem Console

v0.8.0부터 **Vault Mem Console**은 **`@blueheartsworkshop/vault-mem`** 단일 패키지에 CLI·통합 MCP 서버·에이전트 플러그인과 함께 내장됩니다. v0.9.0부터 React 19 + Meta Astryx(빌드 전용 — 런타임 의존성 추가 0건)로 구축되어 라이트/다크 호스트 테마, 반응형 사이드패널 레이아웃, 내장 EN/KO 언어 전환을 제공하며, AI IDE 내부에서는 MCP App(`ui://vault-mem/dashboard.html`)으로, 로컬에서는 `127.0.0.1:4173`의 루프백 웹 UI로 동일하게 동작합니다.

## 전달 모드

- **AI 클라이언트 → stdio MCP App → vault-mem**: 통합 `vault-mem` 플러그인이 단일 프로세스로 지식 도구와 Monitor UI 도구(`open_vault_monitor` / `vault_status_snapshot` / `app_get_status` / `app_run_action` / `app_search`)를 함께 등록·호출합니다.
- **브라우저 → 127.0.0.1:4173 HTTP API → vault-mem monitor → Markdown 볼트, SQLite search.db, LLM/임베딩 체인**: 전체 HTTP API 인터페이스를 제공하는 루프백 웹 UI입니다.
- MCP App 사이드 패널과 루프백 웹 UI는 얇은 UI 셸로 동작하며, 볼트 읽기·쓰기·작업을 `vault-mem` CLI `--json` 서브프로세스에 위임합니다. `VAULT_MEM_BIN`으로 실행 파일을 지정합니다(Node `vault-mem` CLI를 가리켜야 하며, Rust `vault-mem-mcp` 바이너리는 불가). 또한 `VAULT_MEM_MONITOR_TRANSPORT=in-process`로 프로세스 내 대체 경로를 사용할 수 있습니다.

```mermaid
flowchart LR
    AI["AI 클라이언트 (Claude Code, Antigravity, Cursor, Codex, Orca)"] <-->|stdio MCP| MA["vault-mem (통합 MCP + App)"]
    BR["브라우저"] <-->|HTTP API 127.0.0.1:4173| MA
    MA --> CLI["vault-mem CLI (--json)"]
    CLI <--> Vault["Markdown 볼트"]
    CLI <--> DB[("SQLite search.db")]
    CLI <--> LLM["LLM / 임베딩 체인"]
    CLI <--> Events[("events.jsonl")]
```

## 대화형 둘러보기

### 1. 개요 및 빠른 작업
볼트 상태, 동기화 상태를 확인하고 빠른 작업을 실행합니다.
![Vault Mem Console Overview](/images/monitor-overview.png)

### 2. 검토 큐
검토 후보 및 대체 권장 사항을 검토하고 관리합니다.
![Vault Mem Console Review Queue](/images/monitor-reviews.png)

### 3. 볼트 탐색기
볼트 페이지와 노트 상태를 탐색하고 관리합니다. 대기 중인 대체 제안이 있는 페이지는 목록에 `대체 검토 중` 배지를 표시하고, 상세 영역에 후보 링크·신뢰도·`검토하기` 직행 버튼이 포함된 경고 배너를 띄웁니다.
![Vault Mem Console Vault Explorer](/images/monitor-explorer.png)

### 4. 검색 검사기
볼트 인덱스를 대상으로 의미적 및 키워드 검색을 테스트하고 검사합니다. 대기 중인 대체 제안이 있는 활성 결과는 접히지 않는 경고 배너(`pendingSupersede`), 후보 링크, 신뢰도, `검토하기` 버튼을 표시하며, `REPLACES` 배지와 `replacedBy` 링크도 함께 제공합니다. 검토 승인·기각 후 검색 경고는 즉시 갱신됩니다.
![Vault Mem Console Search Inspector](/images/monitor-search.png)

### 5. 활동 및 작업 출력
`events.jsonl` 기반 구조화된 파이프라인 이벤트, 작업 잠금 상태, 복사 버튼이 있는 라이브 작업 콘솔 출력.


## 설치 및 설정 가이드

**루프백 웹 UI**

```sh
npm install -g @blueheartsworkshop/vault-mem
vault-mem monitor --port 4173
```

`http://127.0.0.1:4173`을 여세요. 웹 서버는 루프백 호스트만 허용하며 `Host` 및 `Origin` 헤더를 검증합니다.

**IDE / MCP App 플러그인**

> 참고: `vault-mem setup <client>`는 통합 `vault-mem` MCP 서버를 등록합니다. v0.8.0부터 `vault-mem plugin install <target>`은 `packages/cli/dist/plugins/<target>`에 번들된 자체 완결형 플러그인(MCP + Vault Mem Console + 범용 `vault-mem` 스킬)을 설치합니다.

- **Antigravity**: `vault-mem plugin install antigravity` 실행 (`~/.gemini/config/plugins/vault-mem` 설치, 구 `vault-mem-monitor` 및 중복 `mcp_config.json` 항목 자동 정리).
- **Claude Code**: `claude --plugin-dir "$(vault-mem plugin path claude)"` 또는 `vault-mem plugin install claude`.
- **Claude Desktop**: 설정 파일의 `mcpServers` 아래에 `vault-mem mcp` (또는 `node --no-warnings <절대경로>/packages/cli/dist/mcp-server.mjs`) 실행 항목 추가.
- **Codex App**: `vault-mem plugin install codex` 실행 또는 `~/.codex/config.toml`에 설정:
  ```toml
  [mcp_servers.vault-mem]
  command = "vault-mem"
  args = ["mcp"]
  ```
- **Orca**: 내장 브라우저 패널로 `http://127.0.0.1:4173` 접속 또는 `vault-mem plugin path orca`의 `orca-mcp.json` 병합.

## MCP 도구 테이블

| 도구 | 공개 여부 | 설명 |
| :--- | :--- | :--- |
| `open_vault_monitor` | 공개 (Public) | 대시보드 UI를 열고 Markdown 상태 요약을 반환합니다. |
| `vault_status_snapshot` | 공개 (Public) | 인라인 상태 카드와 Markdown 요약을 반환합니다. |
| `app_get_status` | 앱 전용 (App-only) | 현재 볼트 상태 조회. |
| `app_run_action` | 앱 전용 (App-only) | `sync`, `index`, `lint`, `nightly` 실행. |
| `app_search` | 앱 전용 (App-only) | 볼트 모니터 검색. |
| `vault_reviews` | 앱 전용 (App-only) | 검토 큐 항목 목록. |
| `vault_review_decide` | 앱 전용 (App-only) | 대체 후보 승인(`a`) 또는 무시(`d`). |
| `vault_pages` | 앱 전용 (App-only) | 볼트 페이지 목록. |
| `vault_page_status` | 앱 전용 (App-only) | 페이지 상태 변경 (supersede 또는 restore). |

## 루프백 HTTP API 테이블

| 메서드 | 경로 | 용도 |
| :--- | :--- | :--- |
| `GET` | `/api/status` | 현재 볼트 상태 조회 |
| `POST` | `/api/action` | sync, index, lint 또는 nightly 실행 |
| `POST` | `/api/search` | 볼트 본문 검색 `{ query, k, includeSuperseded }` |
| `GET` | `/api/reviews` | 검토 큐 항목 목록 조회 |
| `POST` | `/api/reviews/approve` | 대체 후보 승인 |
| `POST` | `/api/reviews/dismiss` | 대체 후보 무시 |
| `GET` | `/api/pages` | 볼트 페이지 목록 조회 |
| `GET` | `/api/page` | 페이지 내용 조회 |
| `POST` | `/api/pages/supersede` | 페이지 대체 (supersede) |
| `POST` | `/api/pages/restore` | 페이지 복원 (restore) |

**보안**: 루프백 전용, Host/Origin DNS 리바인딩 검증, 64 KiB 바디 제한, CSP 적용. 토큰은 `Authorization: Bearer` 또는 `X-Vault-Mem-Token` 헤더를 통해 타이밍 공격 방지(constant-time) 비교 방식으로 전달됩니다.

## 라이브러리 API

공개 프로그래밍 API는 `@blueheartsworkshop/vault-mem/core`에서 제공합니다 (`getVaultStatus`, `search`, `loadConfig` 및 파이프라인 헬퍼 포함). 모니터 HTTP/MCP 서버 팩토리는 워크스페이스 내부 패키지 `packages/monitor`에 있으며 `vault-mem mcp` 및 `vault-mem monitor`로 실행됩니다.

```js
import { getVaultStatus, search } from "@blueheartsworkshop/vault-mem/core";

const status = await getVaultStatus();
console.log(status.health);

const results = await search(status.vault, "architecture", { k: 5 });
console.log(results.results.length);
```

관련 문서: [시작하기](./getting-started.ko.md), [아키텍처](./architecture.ko.md), [설정](./configuration.ko.md), [CLI · 클라이언트](./cli-and-mcp.ko.md), [트러블슈팅](./troubleshooting.ko.md).
