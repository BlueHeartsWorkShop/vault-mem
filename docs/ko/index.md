---
layout: home

hero:
  name: vault-mem
  text: "로컬 우선 LLM 위키 · 하이브리드 메모리"
  tagline: "순수 Markdown 볼트 + SQLite FTS5/벡터 하이브리드 검색 + MCP 서버 + 실시간 모니터. 노트는 기본적으로 내 기기에 남고, AI는 어제의 결정을 다시 찾아냅니다."
  actions:
    - theme: brand
      text: "시작하기"
      link: /ko/getting-started
    - theme: alt
      text: "아키텍처"
      link: /ko/architecture
    - theme: alt
      text: "엔지니어링 노트"
      link: https://blueheartsworkshop.github.io/notes/vault-mem-local-first.html

features:
  - title: "순수 Markdown 단일 진실 원천"
    details: "모든 노트는 YAML 프론트매터를 갖춘 Obsidian 호환 Markdown 파일이며, 검색 인덱스는 여기서 다시 만들 수 있습니다."
    link: /ko/architecture
  - title: "SQLite FTS5 + 벡터 하이브리드 검색"
    details: "BM25 키워드 검색과 임베딩을 RRF로 융합하고, 대체된 결정은 순위를 낮춥니다."
    link: /ko/architecture
  - title: "MCP 서버와 CLI"
    details: "vault_search, vault_note, vault_index 도구를 Claude Code, Antigravity, Cursor, Codex, Orca에서 사용합니다."
    link: /ko/cli-and-mcp
  - title: "바운디드 에이전트 컴파일"
    details: "선택형 에이전트 모드(1~6단계)가 읽기 전용 도구로 기존 위키를 확인하며 컴파일합니다."
    link: /ko/architecture
  - title: "다중 엔드포인트 LLM 폴백"
    details: "여러 기기의 OpenAI 호환 및 Ollama 엔드포인트에 우선순위를 지정하고 선언형 YAML로 관리합니다."
    link: /ko/configuration
  - title: "실시간 모니터"
    details: "인덱스 최신성, 청크 분포, 검색 테스트, 대체 검토를 대시보드에서 점검합니다. Antigravity, Claude, Codex, Orca용 MCP App 플러그인과 루프백 웹 UI를 제공합니다."
    link: /ko/monitor
  - title: "로컬 우선 선택 기준"
    details: "클라우드 메모리 API, 단독 벡터 DB와 무엇이 다른지 비교합니다."
    link: /ko/comparison
---

## 30초 빠른 시작

::: code-group

```bash [npm]
npm install -g @blueheartsworkshop/vault-mem
vault-mem install --dry-run   # 변경 사항 미리보기
vault-mem install             # vault, MCP 클라이언트, 첫 동기화, 스케줄러
```

```bash [npx]
npx @blueheartsworkshop/vault-mem install --dry-run
npx @blueheartsworkshop/vault-mem install
```

```bash [Rust Binary]
# 검색 전용 보조 도구: GitHub Releases에서 vault-mem-mcp를 내려받습니다.
# Node CLI로 만든 인덱스가 있어야 합니다.
vault-mem-mcp search "인덱스는 어떻게 만들어지나" --k 5
```

:::

`install`은 MCP 클라이언트와 스케줄러도 등록하며, 첫 동기화에서 로컬 AI 세션 기록을 읽습니다. 제외하려는 항목이 있다면 먼저 [시작하기](/ko/getting-started)를 확인하세요.

## 한눈에 보는 아키텍처

```mermaid
flowchart LR
    A["AI 에이전트 (Claude Code, Antigravity, Cursor, Codex, Orca)"] <-->|MCP| E["vault-mem 엔진"]
    E <--> M["Markdown 볼트 (진실 원천)"]
    E <--> S[("SQLite FTS5 + Vector")]
    E <--> L["LLM 체인 (로컬·원격 엔드포인트)"]
    V["실시간 모니터"] <--> E
```

## 실시간 모니터 · IDE 플러그인

Vault Mem 콘솔은 `vault-mem monitor`를 통한 루프백 웹 UI와 Antigravity, Claude, Codex, Orca용 MCP App 플러그인으로 모두 동작합니다.

![Vault Mem Console Overview](/images/monitor-overview.png)

```bash
vault-mem monitor --port 4173
```

[전체 가이드 및 IDE 플러그인 설정: 모니터 · 플러그인 가이드](/ko/monitor)

## 왜 로컬 우선 Markdown인가?

| 항목 | vault-mem | 클라우드 메모리 API | 단독 벡터 DB |
| :--- | :--- | :--- | :--- |
| 진실 원천 | 직접 소유한 Markdown 파일 | 제공사가 호스팅하는 저장소 | DB 레코드 |
| 사람의 검토·편집 | 모든 편집기, Git, Obsidian | 제공사 API·UI를 통해 | 대개 별도 도구 필요 |
| 오프라인 키워드 검색 | 가능 | 대부분 불가 | 배포 방식에 따라 다름 |
| 콘텐츠 전송 위치 | 원격 LLM·임베딩 엔드포인트를 설정하지 않으면 로컬에 유지 | 제공사로 전송 | 호스팅에 따라 다름 |

자세한 장단점: [비교 가이드](/ko/comparison)

## 하루의 흐름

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

다음: [시작하기](/ko/getting-started) · [아키텍처](/ko/architecture)
