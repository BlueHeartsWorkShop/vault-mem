---
layout: home

hero:
  name: vault-mem
  text: "로컬 우선 LLM 위키와 하이브리드 메모리"
  tagline: "AI 코딩 에이전트가 어제의 결정을 매번 잊지 않도록. Claude Code, Cursor, Codex, Antigravity, Orca가 함께 쓰는 로컬 우선 Markdown 기억 저장소 — 클라우드 종속 없음, MIT 오픈소스."
  actions:
    - theme: brand
      text: "30초 만에 시작하기"
      link: /ko/getting-started
    - theme: alt
      text: "GitHub에서 보기"
      link: https://github.com/BlueHeartsWorkShop/vault-mem
    - theme: alt
      text: "v0.9.1 릴리스"
      link: https://github.com/BlueHeartsWorkShop/vault-mem/releases/tag/v0.9.1

features:
  - title: "순수 Markdown 단일 원본"
    details: "모든 노트는 YAML 프론트매터를 갖춘 Obsidian 호환 Markdown 파일이며, 검색 인덱스는 여기서 다시 만들 수 있습니다."
    link: /ko/architecture
  - title: "SQLite FTS5 + 벡터 하이브리드 검색"
    details: "BM25 키워드 검색은 오프라인에서도 동작합니다. 임베딩을 더하면 상호 순위 융합(RRF)으로 결합하며, 새 결정으로 대체된 이전 문서는 검색 순위를 자동으로 낮춥니다."
    link: /ko/architecture
  - title: "Node · Rust의 CLI와 MCP"
    details: "Node CLI는 모든 MCP 기능을 그대로 제공합니다. Rust 바이너리는 핵심 세 가지인 vault_search, vault_index, vault_note를 지원합니다."
    link: /ko/cli-and-mcp
  - title: "에이전트 컴파일 · LLM 폴백"
    details: "선택형 에이전트 모드는 컴파일 전에 기존 위키 노트를 확인하며, 지정한 우선순위에 따라 Ollama·OpenAI 호환 엔드포인트로 자동 폴백합니다."
    link: /ko/configuration
  - title: "실시간 모니터 · IDE 플러그인"
    details: "루프백 웹 UI 또는 Antigravity, Claude, Codex, Orca용 MCP App 플러그인에서 인덱스 상태 확인, 검색 테스트, 문서 대체 제안 검토를 합니다."
    link: /ko/monitor
  - title: "로컬 우선 프라이버시"
    details: "원격 엔드포인트를 설정하지 않으면 콘텐츠는 로컬에 남습니다. 클라우드 메모리 API, 벡터 DB와 무엇이 다른지 비교합니다."
    link: /ko/comparison
---

## 한눈에 보는 아키텍처

```mermaid
flowchart LR
    A["AI 에이전트 (Claude Code, Antigravity, Cursor, Codex, Orca)"] <-->|MCP| E["vault-mem 엔진"]
    V["실시간 모니터"] --> B["CLI 브리지 (vault-mem CLI)"] --> E
    E <--> M["Markdown 볼트 (진실 원천)"]
    E <--> S[("SQLite FTS5 + Vector")]
    E <--> L["LLM 체인 (로컬·원격 엔드포인트)"]
```

## 왜 로컬 우선 Markdown인가?

| 항목 | vault-mem | 클라우드 메모리 API | 단독 벡터 DB |
| :--- | :--- | :--- | :--- |
| 진실 원천 | 로컬 Markdown (재생성 가능한 SQLite 인덱스) | 제공사 호스팅 저장소 | DB 레코드 |
| 가격·계정 | $0 · 계정 불필요 | 유료 플랜 · 계정 필요 | 자체 호스팅 또는 유료 클라우드 · 클라우드는 계정 필요 |
| 사람의 검토·Git | 모든 편집기, Git diff·PR, Obsidian | 제공사 API·웹 UI 전용 | 별도 도구 필요 |
| 오프라인 키워드 검색 | 내장 FTS5 (BM25) | 네트워크 필요 | 배포 방식에 따라 다름 |
| 데이터 보관 위치 | 기본적으로 로컬 디스크 | 제공사 서버 | 호스팅에 따라 다름 |

자세한 장단점: [비교 가이드](/ko/comparison) · 설계 배경: [엔지니어링 노트](https://blueheartsworkshop.github.io/notes/vault-mem-local-first.html)

## 하루의 흐름

원시 세션 노트(`raw/sessions/`)는 컴파일을 거쳐 지식 페이지(`wiki/`)가 됩니다.

```mermaid
flowchart LR
    P["promote"] --> C["compile --agent"] --> R["review"] --> Y["sync"] --> Q["vault_search"]
    Q -.->|"다음 세션"| P
```

| 단계 | 하는 일 |
| :--- | :--- |
| `vault-mem promote` | 세션 기록을 `raw/sessions/` 노트로 변환 |
| `vault-mem compile --agent` | `raw/`를 `wiki/` 페이지로 컴파일 |
| `vault-mem review` | 제안된 대체 항목을 확인해 승인·무시 |
| `vault-mem sync` | 검색 인덱스 갱신 |
| `vault_search` | AI 클라이언트가 MCP로 결과를 다시 조회 |

<HomeCta />
