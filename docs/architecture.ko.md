# 아키텍처

[English](./architecture.md)

함께 보기: [시작하기](./getting-started.ko.md) · [CLI·MCP 레퍼런스](./cli-and-mcp.ko.md) · [설정](./configuration.ko.md)

vault-mem은 AI 에이전트를 위한 로컬 우선 메모리 시스템입니다. 지식은 일반 Markdown 파일에 저장합니다. 언제든 버리고 다시 만들 수 있는 SQLite 인덱스로 검색하며, LLM 파이프라인이 원본 세션 기록을 정리된 wiki 페이지로 바꿉니다. 호스팅 서비스나 데이터베이스 서버는 없습니다.

설계는 네 가지 원칙을 따릅니다.

| 원칙 | 결과 |
| :--- | :--- |
| **파일이 원본(source of truth)** | 검색 인덱스는 삭제하고 다시 만들 수 있습니다. 메모리를 일반 도구로 읽고, 편집하고, 비교하고, 버전 관리할 수 있습니다. |
| **실패하지 말고 기능을 낮추기** | 임베딩 엔드포인트가 없어도 키워드 검색은 동작합니다. LLM 엔드포인트가 여러 개면 죽은 호스트는 건너뜁니다. |
| **범위가 정해진 LLM 동작** | 에이전트 루프에는 엄격한 스텝 상한이 있고 도구는 읽기 전용 두 개뿐입니다. |
| **모델 출력은 신뢰하지 않음** | 대상 경로는 코드에서 다시 만들어 검증하고, 카테고리는 허용 목록으로 제한하며, 대체(supersede) 변경은 기본적으로 검토 큐에 넣습니다. |

## 시스템 토폴로지

```mermaid
flowchart LR
    subgraph Clients["클라이언트"]
        AI["MCP 클라이언트<br/>(AI 에이전트)"]
        Term["터미널과 스케줄러"]
        Browser["브라우저"]
    end

    subgraph Front["진입점"]
        NodeMCP["Node MCP 서버<br/>vault-mem mcp"]
        CLI["Node CLI<br/>vault-mem"]
        Rust["Rust 바이너리<br/>vault-mem-mcp"]
        Monitor["Live Monitor<br/>(loopback 웹 UI와 MCP App)"]
    end

    subgraph Core["Core 엔진"]
        Pipeline["파이프라인<br/>promote, compile, sync, lint"]
        Search["하이브리드 검색과 인덱서"]
    end

    subgraph Storage["로컬 디스크의 vault"]
        MD[("Markdown 파일<br/>원본")]
        DB[("SQLite search.db<br/>FTS5와 벡터")]
    end

    subgraph Models["직접 설정하는 모델 엔드포인트"]
        Chain["LLM 체인<br/>주 엔드포인트, 이어서 fallback"]
        Embed["임베딩 엔드포인트<br/>(선택)"]
    end

    AI -->|stdio| NodeMCP
    AI -->|stdio| Rust
    AI -->|stdio| Monitor
    Term --> CLI
    Term --> Rust
    Browser -->|"127.0.0.1 HTTP"| Monitor

    NodeMCP --> Search
    NodeMCP -->|vault_note| MD
    CLI --> Pipeline
    CLI --> Search
    Monitor -->|"CLI bridge"| CLI
    Rust --> DB
    Rust -->|vault_note| MD

    Pipeline --> MD
    Pipeline --> Chain
    Search --> DB
    MD -->|인덱싱| DB
    Search --> Embed
    CLI -.->|상태 확인| Chain
```

Node CLI는 esbuild로 번들되며 core와 monitor를 포함합니다. Rust 바이너리는 core를 호출하지 않습니다. 같은 `search.db`를 읽는 별도 구현이며(`search.db`에 쓰는 것은 질의 임베딩 캐시뿐), 노트는 `raw/remote/`에 저장합니다.

| 기능 | Node (`vault-mem`) | Rust (`vault-mem-mcp`) |
| :--- | :--- | :--- |
| MCP 도구 | `vault_search`, `vault_index`, `vault_note` | `vault_search`, `vault_index`, `vault_note` |
| CLI 명령 | 모든 MCP 기능과 파이프라인 명령 | `search`, `toc`, `note`, `context` |
| 인덱싱과 파이프라인 | 지원 | 미지원 |
| 질의 토크나이저 | 인덱스를 만든 코드와 동일하며 `tokenizer` 설정을 따름 | 더 단순한 독립 구현 |
| 임베딩 모델 불일치 | `modelMismatch`로 알리고 키워드 모드로 전환 | 다른 모델의 벡터를 걸러냄 |
| 볼트별 재정의 키 | 허용 목록 전체 | `pipeline.compileMode`와 `pipeline.compileMaxSteps`를 포함하는 전체 허용 목록 |

두 토크나이저가 동일하지 않으므로 같은 질의라도 순위가 조금 다를 수 있습니다.

### 모노레포 구조

```
vault-mem/
├── packages/
│   ├── core/       @blueheartsworkshop/vault-mem-core (private; cli에 통합 번들)
│   │   └── src/    config, db, search, tokenizer, vault,
│   │               redact, status, pipeline/, scheduler/,
│   │               ingestors/, providers/, i18n/
│   ├── cli/        @blueheartsworkshop/vault-mem
│   │               (bin: vault-mem)
│   │   └── src/    cli.ts, mcp-server.ts, setup.ts,
│   │               install.ts, vault-ops.ts
│   └── monitor/    @blueheartsworkshop/vault-mem-monitor (private; cli에 통합 번들)
│       └── src/    status.ts, cli-bridge.ts, mcp-server.ts,
│                   web-server.ts, knowledge.ts, ui/
├── crates/
│   └── vault-mem-cli/   Rust crate (bin: vault-mem-mcp)
├── schemas/
│   └── config.schema.json
├── docs/
└── .github/workflows/   ci.yml, release.yml
```

## vault 구조와 원본 데이터

```
<vault>/
├── VAULT.md  index.md  log.md  recent-mem.md
├── .gitignore  .vaultmemignore (선택)
├── vault-mem.yaml             (선택, 볼트별 재정의)
├── raw/                       처리 전 입력
│   ├── articles/  attachments/
│   ├── sessions/              promote가 기록
│   └── remote/                vault_note가 기록
├── wiki/                      정리된 지식, 유일한 인덱싱 대상
│   └── projects/  concepts/  decisions/  howto/  queries/
├── outputs/reports/           lint 보고서
└── .vault-mem/
    ├── search.db              SQLite 인덱스 (Git 제외)
    ├── job.lock/              작업 lock (Git 제외)
    ├── review.lock/           검토 큐 lock (Git 제외)
    ├── pending-reviews.json   대기 중인 대체 검토 큐
    ├── state.json             승격 watermark, 컴파일 해시
    ├── status.json            마지막 작업·스케줄 결과
    └── events.jsonl           구조화 이벤트 (최근 500건)
```

::: info 무엇이 원본인가
`wiki/**/*.md`와 `raw/**/*.md`가 사용자의 데이터입니다. `search.db`는 `wiki/`에서 파생되며 `vault-mem index`로 다시 만들 수 있습니다. `index.md`는 파이프라인이 다시 생성하므로 직접 편집하지 마세요. `.vault-mem/` 아래 JSON 파일은 운영 상태입니다. `state.json`을 삭제하면 파이프라인이 입력을 다시 처리하고, `pending-reviews.json`을 삭제하면 대기 중인 검토와 기각 기록이 사라집니다.
:::

페이지의 수명 주기는 front matter에 담기므로 파일과 함께 이동합니다.

```yaml
---
title: LLM endpoint policy
summary: Which host serves compile jobs
tags: [llm, infrastructure]
status: active          # active | superseded | deprecated
superseded_by: ""       # path or wikilink of the replacement
updated: 2026-01-15
---
```

## SQLite 스키마와 인덱싱

### 스키마 (버전 1)

```mermaid
erDiagram
    pages ||--o{ chunks : "분할"
    chunks ||--|| fts : "rowid와 id 일치"
    meta ||--o{ chunks : "임베딩 모델 기록"
    meta ||--o{ qcache : "같은 임베딩 모델"

    meta {
        TEXT key PK "embed_model, embed_dim, tokenizer"
        TEXT value
    }
    pages {
        TEXT rel PK "vault 기준 상대 경로"
        TEXT hash "파일 내용의 SHA-1"
    }
    chunks {
        INTEGER id PK
        TEXT rel "인덱스 있음"
        TEXT title
        TEXT heading
        TEXT text
        TEXT model "임베딩 모델"
        BLOB vec "float32 배열, NULL 가능"
        TEXT status "기본값 active"
        TEXT superseded_by
    }
    fts {
        TEXT terms "FTS5, 사전 토큰화"
    }
    qcache {
        TEXT model PK
        TEXT query PK "정규화한 질의"
        BLOB vec
        INTEGER at "밀리초, 제거 순서 판단용"
    }
```

위 관계는 논리적 관계입니다. 스키마에는 외래 키가 없으며, 인덱서가 트랜잭션 안에서 테이블 간 일관성을 유지합니다.

| 테이블 | 용도 |
| :--- | :--- |
| `meta` | 인덱스를 만든 임베딩 모델, 차원, 토크나이저 모드 |
| `pages` | 변경 감지 |
| `chunks` | 검색 단위, 벡터, 수명 주기 상태 |
| `fts` | 애플리케이션 코드에서 미리 토큰화한 용어에 `unicode61 remove_diacritics 0` 적용 |
| `qcache` | 질의 임베딩 캐시, 최신 500건 |

데이터베이스는 WAL 모드, 5초 busy timeout, 마이그레이션용 `PRAGMA user_version`을 사용합니다. 벡터는 `chunks`의 일반 BLOB이므로 SQLite 확장 모듈이 필요 없습니다.

### 인덱싱 파이프라인

```mermaid
flowchart LR
    Walk["wiki/ 순회<br/>점 파일, 심볼릭 링크,<br/>ignore 경로 제외"] --> Diff{"pages와<br/>SHA-1 비교"}
    Diff -->|변경 없음| Keep["기존 행 유지"]
    Diff -->|변경 또는 삭제| Split

    subgraph Tx["단일 트랜잭션 (WAL)"]
        Split["H2 헤딩 분할<br/>1500자, 100자 겹침"] --> Tok["다국어 토크나이저"]
        Tok --> Write["chunks, fts, pages 기록"]
    end

    Write --> Pending["vec가 NULL인<br/>청크 선택"]
    Keep --> Pending
    Pending -->|임베딩 활성화| Batch["64개씩 임베딩"]
    Batch --> VecTx["배치마다 트랜잭션<br/>조건부 벡터 갱신"]
```

1. **순회.** `wiki/**/*.md`를 순회합니다. 점(.) 파일, 심볼릭 링크, `.vaultmemignore`에 해당하는 경로는 건너뜁니다.
2. **비교.** 각 파일의 SHA-1을 `pages.hash`와 비교합니다. 변경되거나 삭제된 페이지만 처리합니다.
3. **분할.** `## ` 헤딩 단위로 나눕니다. 첫 헤딩 앞의 본문은 별도 섹션이 됩니다. 1500자를 넘는 섹션은 100자씩 겹치는 구간으로 자릅니다. `Sources`/`출처` 섹션과 빈 섹션은 제외합니다. 제목은 front matter, 첫 H1, 파일 이름 순으로 결정합니다.
4. **토큰화와 기록.** 제목, 헤딩, 본문, 태그를 토큰화해 `fts`에 넣습니다. 텍스트 관련 변경은 하나의 트랜잭션으로 커밋하므로, 읽는 쪽은 이전 인덱스나 새 인덱스 중 하나만 보게 됩니다.
5. **임베딩.** 벡터가 없는 청크를 제목, 헤딩, 본문으로 구성해 64개씩 보냅니다. 배치마다 따로 커밋합니다. 읽은 이후 청크와 페이지 해시가 바뀌지 않은 경우에만 벡터를 갱신합니다.

임베딩은 이어서 할 수 있습니다. 엔드포인트가 중간에 실패해도 새 내용은 이미 키워드 검색 대상이고, 커밋된 배치는 유지되며, 다음 실행에서는 빠진 것만 임베딩합니다. 다음 두 가지 변경은 더 넓은 재작업을 일으킵니다.

- **임베딩 모델 변경:** 모든 벡터를 지우고 다시 임베딩합니다.
- **토크나이저 모드 변경:** 청크 id와 벡터는 유지하고 FTS 용어만 다시 만듭니다.

## 다국어 토크나이저와 하이브리드 검색

FTS5 내장 토크나이저는 단어 경계로 나누기 때문에 교착어인 한국어나 띄어쓰기가 없는 중국어·일본어에는 잘 맞지 않습니다. 그래서 vault-mem은 애플리케이션 코드에서 토큰화한 뒤 공백으로 구분한 용어 목록을 FTS5에 넘깁니다.

```mermaid
flowchart TD
    Q["질의"] --> N["NFC 정규화, 소문자 변환,<br/>공백 정리"]
    N --> Runs["문자 체계별 분할<br/>한글, 한자와 가나, 그 외 문자"]
    Runs --> Stop["영어·한국어 불용어 제거"]
    Stop --> KW["키워드 검색<br/>FTS5 BM25, 상위 30"]
    N --> Emb{"임베딩 사용 가능?"}
    Emb -->|예| Vec["저장된 벡터와 코사인 유사도<br/>minSimilarity 이상, 상위 30"]
    Emb -->|"아니오 또는 오류"| Only["키워드 모드"]
    KW --> RRF["Reciprocal Rank Fusion<br/>score = 1/(60+rank)의 합"]
    Vec --> RRF
    Only --> RRF
    RRF --> Pen["superseded 또는 deprecated<br/>score x 0.35"]
    Pen --> Follow["superseded_by를 따라<br/>유효한 대체 페이지 추가"]
    Follow --> Top["상위 k개 청크"]
```

### 토큰 규칙

| 문자 체계 구간 | 생성 토큰 | 예시 |
| :--- | :--- | :--- |
| 한글 | 접미사를 제거한 어간(`k…`, 한 음절이면 `u…`)과 원래 구간의 bigram(`b…`) | `설정에서` → `k설정 b설정 b정에 b에서` |
| 한자 / 일본어 가나 | 2글자 이상인 구간의 전체 문자열과 bigram(`c…`) | `設定` → `設定 c設定` |
| 그 외 문자·숫자 | 2글자 이상의 소문자 단어 | `SQLite` → `sqlite` |

`k`, `u`, `b`, `c` 접두사는 토큰 종류끼리 충돌하지 않게 합니다. bigram은 어간 추측이 틀려도 부분 일치를 찾게 해 줍니다. 형태소 분석이 아닌 휴리스틱 어간 추출입니다. 불용어는 질의에서만 제거하며 인덱스에서는 제거하지 않습니다. `tokenizer` 설정으로 특수 규칙을 제한할 수 있습니다. `ko`나 `cjk`는 해당 계열만 켜고, `en`(별칭 `latin`)은 모든 구간을 일반 단어로 처리합니다.

### 결합과 순위

BM25 점수와 코사인 유사도는 척도가 서로 무관하므로, vault-mem은 점수가 아니라 **순위**를 결합합니다.

```
score(chunk) = Σ 1 / (60 + rank)        rank는 1부터 시작, 두 목록에 걸쳐 합산
```

키워드 1위, 벡터 3위인 청크의 점수는 `1/61 + 1/63 ≈ 0.0323`입니다. 해당 페이지가 superseded라면 `0.0323 × 0.35 ≈ 0.0113`이 되어, 오래된 페이지는 여전히 찾을 수 있지만 비슷한 수준의 최신 페이지보다 아래로 내려갑니다. 벡터 검색은 전수 탐색(brute-force)입니다. 개인 vault 규모에서는 단순하고 정확하며, 비용은 청크 수에 비례해 늘어납니다.

### 대체된 페이지 따라가기

오래된 결과에 `superseded_by` 대상(경로, 파일 이름 또는 `[[위키링크]]`)이 있으면, 대체 페이지의 첫 청크를 바로 앞에 넣고 `followedFrom`으로 표시합니다. 한 단계만 따라갑니다. `includeSuperseded: false`이면 오래된 페이지는 제외하지만 대체 페이지는 그대로 추가합니다.

### 대기 중인 대체 알림 (`pendingSupersede`)

상위 `k`개 청크를 반환하기 전에 검색 엔진은 `.vault-mem/pending-reviews.json`을 읽습니다(`assertInsideVault`, 2 MiB 상한, 심볼릭 링크 검사, 손상 JSON 폴백 적용). `followedFrom` 대체 결과를 포함한 활성 결과에 대기 중인 `supersede` 제안이 있으면 `pendingSupersede`(`reviewId`, `newRel`, `newTitle`, `confidence`)로 부착하며, 신뢰도 내림차순 정렬과 `newRel` 중복 제거를 수행합니다. 승인 전까지는 검색 점수를 감점하지 않습니다.

### 응답 읽기

| 필드 | 의미 |
| :--- | :--- |
| `mode` | `hybrid` 또는 `keyword` |
| `vectorError` | 질의 임베딩이 실패해 키워드 결과만 반환 |
| `modelMismatch` | 설정한 임베딩 모델이 인덱싱에 쓴 모델과 다름 (Node만 해당) |
| `weak` | 키워드와 벡터 검색 모두 일치 항목이 없음 |

::: tip 키워드 검색으로의 자연스러운 전환
검색은 모델의 온라인 여부에 의존하지 않습니다. 임베딩이 꺼져 있거나, 연결할 수 없거나, 모델이 다르면 같은 인덱스에서 같은 수명 주기 순위를 적용한 BM25 결과를 받습니다.
:::

## 메모리 파이프라인과 바운디드 툴-루프

### 개요

```mermaid
flowchart LR
    T["세션 기록"] --> P["promote"]
    F["Markdown 폴더"] --> P
    P --> S["raw/sessions/"]
    N["vault_note"] --> R["raw/remote/"]
    S --> C["compile"]
    R --> C
    C --> W["wiki/와 index.md"]
    C --> Q["대체 검토 큐"]
    W --> Y["sync"]
    Y --> D["search.db와 recent-mem.md"]
    W --> L["lint"]
    L --> O["outputs/reports/"]
```

| 작업 | 하는 일 |
| :--- | :--- |
| `promote` | 새 턴을 프로젝트별로 묶어 LLM에서 지속 가치가 있는 지식을 추출합니다. 턴은 발화자별 1200자로 자릅니다. `state.json`의 watermark와 턴 ID로 재처리를 막습니다. |
| `compile` | 해시가 바뀐 `raw/` 파일의 본문 앞 7000자를 처리해 다섯 개 wiki 카테고리에 페이지를 씁니다. |
| `sync` | 최근 세션 스냅샷을 쓰고, 인덱싱하고, 설정에 따라 커밋합니다. |
| `lint` | 깨진 `[[위키링크]]`, 고아 페이지, summary 누락을 보고합니다. |

`nightly` = promote → compile → sync. `weekly` = lint + 선택적 커밋. `tick`은 시점이 된 작업을 실행합니다. nightly는 `nightHour`부터 6시간 이내, weekly는 일요일 `weekHour`부터 6시간 이내에 실행하고, 그 밖에는 대기 턴이 충분히 쌓였을 때 auto-promote를 실행합니다.

컴파일한 페이지가 기존 파일과 겹치면 본문을 이어 붙이고 출처와 태그를 합칩니다. 이미 `superseded`로 표시된 페이지는 덮어쓰지 않습니다. `supersedeMode: review`(기본값)에서는 대체 제안이 `vault-mem review`용 큐에서 대기합니다. `auto`에서는 즉시 적용합니다.

### 싱글샷 모드와 agent 모드

기본적으로 `compile`은 `single` 모드로 동작하며 원본 하나당 LLM 요청을 한 번 보냅니다. `--agent`(또는 `pipeline.compileMode: agent`)를 사용하면, 원본당 `pipeline.compileMaxSteps`회의 LLM 요청 범위 안에서(1..6, 기본값 3, CLI에서는 `--max-steps`) 모델이 먼저 기존 wiki를 살펴볼 수 있습니다.

```mermaid
sequenceDiagram
    autonumber
    participant C as compile
    participant L as runBoundedCompileLoop
    participant M as LLM
    participant V as vault

    C->>L: 마스킹한 원본, 유효한 결정 목록, maxSteps
    Note over L: 1..6으로 제한하고 seen 집합 초기화
    loop 1부터 maxSteps - 1 스텝
        L->>M: 지금까지의 context, ACTION_SCHEMA
        alt action이 finish이거나 pages 반환
            M-->>L: pages
            L-->>C: pages (조기 종료)
        else search_wiki 또는 read_page
            M-->>L: 도구 요청
            alt seen에 이미 있는 키
                L->>L: "이미 가져옴" 안내 추가
            else 새 요청
                L->>V: 키워드 검색 또는 페이지 읽기
                V-->>L: 마스킹한 결과
                L->>L: 태그 이스케이프, 3500자 제한
            end
        end
    end
    L->>M: 마지막 스텝, COMPILE_PAGES_SCHEMA만 허용
    M-->>L: pages
    L-->>C: maxPagesPerSource로 제한한 pages
```

| 도구 | 입력 | 동작 |
| :--- | :--- | :--- |
| `search_wiki` | `query`, `k` (1..8, 기본값 5) | 임베딩 호출 없는 로컬 FTS5 검색입니다. superseded 결과는 제외합니다. 경로, 제목, 200자 발췌를 반환합니다. |
| `read_page` | `wiki/decisions/example.md` 형태의 정확한 경로 | `safeWikiPath` → `.vaultmemignore` 확인 → `assertInsideVault` → `redact` → 앞 3500자. 안전하지 않은 경로와 없는 경로에는 같은 오류 문구를 반환합니다. |

보장 사항과 한계:

- **엄격한 상한.** 원본 하나에 드는 루프 요청은 최대 `maxSteps`회입니다(장애 전환 시 요청 하나가 여러 엔드포인트를 시도할 수 있습니다). `maxSteps: 1`이면 도구를 실행하지 않습니다.
- **중복 제거.** `seen`의 범위는 원본 하나입니다. 반복 호출은 다시 실행하지 않지만 스텝은 소모합니다.
- **쓰기 도구 없음.** 모델은 페이지 초안만 반환할 수 있습니다. 카테고리 결정, 제목 기반 파일 이름 생성, 경로 검증은 코드가 합니다.
- **강제 마지막 스텝.** 마지막 요청에서는 action 스키마를 빼고 `pages`만 요구합니다. 루프의 길이를 제한할 뿐, 쓸모 있는 내용까지 보장하지는 않습니다.

도구 결과는 `<vault_context>`, 입력은 `<untrusted_source>`, 결정 목록은 `<existing_decisions>`로 감쌉니다. 내용 안에 이 태그 이름이 있으면 먼저 HTML 이스케이프하므로(`<` → `&lt;`, `>` → `&gt;`), 문서가 자기 데이터 블록을 닫고 지시문으로 위장할 수 없습니다.

::: warning 실패 시 동작
LLM 또는 파싱 오류가 나면 실행을 중단합니다. 먼저 끝난 원본은 `state.json`에 기록되어 있으므로 다음 실행에서는 나머지부터 이어갑니다. 응답이 파싱되었지만 페이지가 없으면 해당 원본을 컴파일 완료로 표시하며, 내용이 바뀌어야 다시 시도합니다. 스키마는 엔드포인트에 전달하지만 로컬에서 다시 검증하지는 않습니다.
:::

## 다중 엔드포인트 LLM 장애 전환

체인은 `llm`(주 엔드포인트), 순서대로의 `llm.fallbacks`, 이전 방식의 `llm.fallbackUrl`/`fallbackModel` 순으로 구성합니다. provider, URL, model 조합이 같으면 중복을 제거합니다. 엔드포인트가 둘 이상이거나 `llm.maxInputChars`를 설정하면 `ChainedLlmProvider`를 사용하고, 그렇지 않으면 단일 클라이언트를 직접 호출합니다.

```yaml
llm:
  url: http://llm-host.local:11434/v1
  model: qwen2.5:14b
  probeTimeoutMs: 2000
  cooldownMs: 60000
  fallbacks:
    - url: http://192.168.1.50:11434/v1
      model: qwen2.5:7b
      timeoutMs: 60000
    - url: http://127.0.0.1:11434/v1
      model: qwen2.5:7b
      timeoutMs: 120000
```

::: tip 폴백 타임아웃 상속
`timeoutMs`가 없는 fallback 항목은 주 엔드포인트의 `llm.timeoutMs`(기본 **120000 ms**)를 상속합니다. 특정 엔드포인트에 다른 제한 시간이 필요할 때만 `timeoutMs`를 지정하거나, 채팅 요청 제한 시간을 끄려면 `enableTimeout: false`를 설정하세요.
:::

### 요청 하나가 체인을 통과하는 과정

```mermaid
stateDiagram-v2
    state "후보 선택 (주 엔드포인트부터)" as Candidate
    state "재시도 대기 확인" as Gate
    state "상태 확인" as Probe
    state "요청 전송" as Request
    state "재시도 대기 설정" as Cooling
    state "후보 건너뛰기" as Skipped
    state "전부 실패" as Failed
    state "성공" as Succeeded

    [*] --> Candidate
    Candidate --> Skipped : 입력이 maxInputChars 초과
    Candidate --> Gate : 입력 조건 충족
    Gate --> Request : 마지막 적격 엔드포인트는 확인 생략
    Gate --> Skipped : 재시도 대기 중
    Gate --> Probe : 대기 중이 아님
    Probe --> Request : 온라인이고 모델 사용 가능
    Probe --> Skipped : probeTimeoutMs 초과 또는 모델 없음
    Request --> Succeeded : 비어 있지 않고 해석 가능한 응답
    Request --> Cooling : 오류, 빈 응답, 잘못된 JSON
    Cooling --> Skipped : cooldownMs 시작
    Skipped --> Candidate : 다음 fallback으로
    Skipped --> Failed : 남은 후보 없음
    Succeeded --> [*] : 재시도 대기 해제
    Failed --> [*] : 오류를 합쳐서 throw
```

### 엔드포인트가 복구되는 과정

```mermaid
stateDiagram-v2
    state "사용 가능" as Eligible
    state "재시도 대기" as Cooling
    state "접속 불가 캐시" as Down

    [*] --> Eligible
    Eligible --> Cooling : 모든 요청 실패
    Eligible --> Down : 상태 확인 실패 또는 네트워크 계열 요청 오류
    Cooling --> Eligible : cooldownMs 경과
    Down --> Eligible : 60초 캐시 만료 후 다시 확인
    Cooling --> Eligible : 마지막 수단으로 호출해 성공
```

네트워크 계열 오류(HTTP 429 또는 5xx, 타임아웃, abort, 연결·메모리 오류)는 재시도 대기와 접속 불가 캐시를 함께 설정합니다. 둘 다 만료된 뒤의 다음 요청은 다시 주 엔드포인트부터 시도합니다.

| 타이머 | 기본값 | 설정 |
| :--- | :--- | :--- |
| 상태 확인 타임아웃 | 2초 | `llm.probeTimeoutMs` |
| 요청 실패 후 재시도 대기 | 60초 | `llm.cooldownMs` |
| "접속 가능" 결과 캐시 | 15초 | 고정 |
| "접속 불가" 결과 캐시 | 60초 | 고정 |

알아 두면 좋은 동작:

- **폴백별 재시도 및 타임아웃 제어.** 기본값(`maxRetries: 0`)에서는 엔드포인트당 한 번씩 시도합니다. fallback 항목에 `maxRetries`를 지정하면 쿨다운 기록 및 다음 엔드포인트 이동 전에 같은 엔드포인트를 최대 `maxRetries`회 추가 재시도합니다. `enableTimeout: false`를 설정하면 해당 fallback 엔드포인트의 채팅 요청 제한 시간을 비활성화하며, 헬스 프로브는 계속 `probeTimeoutMs`를 사용합니다.
- **마지막 수단.** 입력 길이 조건을 충족하는 마지막 엔드포인트는 재시도 대기 중이거나 접속 불가 상태여도 시도합니다.
- **상태 확인 공유.** 동시에 호출하면 진행 중인 같은 확인 요청을 함께 기다립니다.
- **JSON도 같은 루프.** `chatJson()`은 장애 전환 루프 안에서 파싱하므로, 잘못된 JSON을 반환하는 모델은 다음 모델로 넘어갑니다.
- **상태는 메모리에만.** 재시도 대기는 provider 인스턴스에 속하며 프로세스나 작업 간에 유지되지 않습니다. Monitor의 상태 확인은 자체 인스턴스로 모든 엔드포인트를 확인합니다.
- **키 격리.** 자체 키가 없는 fallback은 두 URL의 origin이 같을 때만 주 엔드포인트의 키를 물려받습니다.

임베딩 엔드포인트는 별도로 설정하며 이 체인에 포함되지 않습니다.

## 보안 경계와 위협 모델

보호 대상은 vault, 컴퓨터의 다른 파일, API 키입니다. 신뢰할 수 없는 입력은 세션 기록, 가져온 문서, 모델 출력이며, Monitor의 경우에는 브라우저의 웹 페이지가 localhost로 보낼 수 있는 모든 것입니다.

```mermaid
flowchart TD
    subgraph Untrusted["신뢰할 수 없는 입력"]
        In["세션 기록, 노트, 가져온 파일"]
        Out["LLM 출력"]
        Web["브라우저의 웹 페이지"]
        Cfg["저장소에 딸려 온 vault 설정"]
    end

    subgraph Controls["통제 수단"]
        Red["redact()"]
        Esc["태그 이스케이프"]
        Path["safeWikiPath와 assertInsideVault"]
        Allow["볼트별 허용 목록"]
        Loop["loopback 바인딩, Host·Origin 검사,<br/>선택적 토큰"]
        Lock["job.lock과 review.lock"]
    end

    subgraph Protected["보호 대상"]
        LLM["모델 엔드포인트"]
        Vault["vault 파일"]
        FS["나머지 파일 시스템"]
        Keys["엔드포인트와 API 키"]
    end

    In --> Red --> Esc --> LLM
    Out --> Path --> Vault
    Path -.->|탈출 차단| FS
    Cfg --> Allow -.->|우회 연결 차단| Keys
    Web --> Loop --> Vault
    Loop --> Lock --> Vault
```

| 위협 | 방어 |
| :--- | :--- |
| **경로 상위 이동·심볼릭 링크 탈출** | `safeWikiPath`는 `..`, 드라이브 문자, `~`, NUL이 없는 상대 `wiki/…*.md` 경로만 허용합니다. `assertInsideVault`는 심볼릭 링크인 경로 구간을 거부하고 실제 경로가 vault 안인지 확인합니다. 데이터베이스와 WAL 보조 파일도 검사합니다. |
| **비밀정보 유출** | `redact`가 수집한 턴, 노트, 컴파일 입력, agent 도구 결과에서 개인 키, bearer 헤더, URL 자격 증명, JWT, 주요 서비스 토큰을 마스킹합니다([상세](./configuration.ko.md#비밀정보-마스킹)). |
| **프롬프트 인젝션** | 데이터를 구분자로 감싸고, 내부의 구분 태그를 이스케이프하며, 시스템 프롬프트에서 포함된 지시를 무시하도록 합니다. 모델에는 쓰기·네트워크 도구가 없습니다. |
| **악의적인 vault 설정** | `vault-mem.yaml`은 허용 목록의 동작 설정만 재정의할 수 있습니다. URL, provider, API 키, fallback, 수집 디렉터리, vault 경로, Git 자동 커밋·푸시는 거부합니다. 설정 파일의 심볼릭 링크를 거부하고 크기를 1 MiB로 제한합니다. |
| **자격 증명 전달** | origin이 다른 fallback은 주 API 키를 물려받지 않습니다. 오류와 상태 출력에서 엔드포인트 자격 증명은 마스킹합니다. |
| **DNS 리바인딩·교차 사이트 요청** | Monitor는 loopback에만 바인딩하고, `Host`를 먼저 확인한 뒤 `Origin`을 검증합니다. 본문은 64 KiB로 제한하고, 작업 허용 목록과 CSP를 적용하며, `/api/*`에 토큰을 요구할 수 있습니다(`VAULT_MEM_MONITOR_TOKEN`, 상수 시간 비교). |
| **동시 쓰기** | `job.lock`은 파이프라인 작업을, `review.lock`은 검토 큐 변경을 직렬화합니다. |

설정 파일은 `0600`으로 기록하고, 새 설정 디렉터리는 `0700`으로 생성합니다. MCP 클라이언트 설정은 수정 전에 백업합니다. 전역 설정은 `config.yaml` → `config.yml` → `config.json` 순으로 찾습니다.

::: warning 남아 있는 위험
- 이스케이프와 지시문은 프롬프트 인젝션 위험을 **줄일 뿐** 없애지는 못합니다. 생성된 페이지를 검토하세요.
- 마스킹은 패턴 기반입니다. 알려지지 않은 비밀 형식과 이메일 주소 같은 개인정보는 파이프라인에서 마스킹하지 않습니다.
- 인덱싱되는 wiki 본문은 마스킹하지 않습니다. 작성된 그대로 검색 결과에 반환되고 임베딩 엔드포인트로 전송됩니다.
- `.vaultmemignore`는 인덱싱, 컴파일 입력, `readVaultPage`, 그리고 compile agent의 `read_page` 도구 모두에서 일치하는 경로를 제외합니다.
- vault 파일과 `search.db`는 **암호화되지 않으며**, 토큰이 없으면 모든 로컬 프로세스가 Monitor API를 호출할 수 있습니다.
:::

네트워크 통신은 직접 설정한 LLM·임베딩 URL과, 활성화한 경우의 `git push`뿐입니다. 문제 신고는 [SECURITY.md](../SECURITY.md)를 참고하세요.

## 운영

### 잠금(locking)

작업 lock은 원자적 rename으로 게시하는 디렉터리이며, PID가 담긴 `owner-<uuid>.json`을 가집니다. 프로세스가 종료되었거나 디렉터리가 손상되었거나 비어 있는 lock은 회수합니다. `index`, `sync`, `promote`, `compile`, `nightly`, `weekly`, `auto-promote`, `restore`, `lint --report`, `supersede`, CLI의 검토 결정, Monitor 작업은 `.vault-mem/job.lock/`을 잡습니다. 검토 큐 변경은 `.vault-mem/review.lock/`을 잡습니다. `supersede`는 `review.lock`과 `job.lock`을 모두 잡으므로, 페이지 수정과 인덱스 재생성이 다른 작업과 인덱스·SQLite 데이터베이스를 두고 경합하지 않습니다. lock이 사용 중이면 두 번째 작업은 기다리지 않고 종료합니다.

### 이벤트

작업은 `events.jsonl`(`timestamp`, `level`, `job`, `message`, `data`)에 기록하고 `status.json`을 갱신합니다. 모니터가 둘 다 읽습니다.

### Git 자동 커밋

`gitAutoCommit`이 켜져 있고 vault에 자체 `.git`이 있을 때만, ignore되지 않은 변경 파일을 **명시적 경로로** 스테이징·커밋합니다. 따라서 목록 밖에서 미리 스테이징한 파일은 커밋에 포함되지 않습니다. 직접 편집한 내용을 포함해 vault의 모든 해당 변경이 대상입니다. 이후 `gitAutoPush`면 `git push`를 실행합니다.

## Monitor

두 가지 프런트엔드가 하나의 HTML 대시보드를 공유합니다.

- **MCP App:** `ui://vault-mem/dashboard.html`. 앱 전용 도구를 호출합니다.
- **Loopback 웹 UI:** `vault-mem monitor`(기본 포트 4173). `/api/*`를 호출합니다.

두 프런트엔드 모두 상태, 대기열, 인덱스 통계, 최근 이벤트를 보여 주고, 허용된 작업(`sync`, `index`, `lint`, `nightly`)을 실행하며, 검색을 시험하고, 페이지와 대체 검토를 관리합니다.

### CLI 브리지

v0.7.0부터 두 프런트엔드는 볼트 작업(상태, 작업 실행, 검색, 검토, 페이지 변경)을 `vault-mem` CLI 서브프로세스로 실행하고 `--json` 또는 텍스트 출력을 읽습니다. 따라서 CLI와 같은 잠금과 동작을 따릅니다.

```mermaid
flowchart LR
    UI["웹 UI와 MCP App"] --> Bridge["cli-bridge.ts"] -->|서브프로세스| CLI["vault-mem CLI"] --> Engine["core 엔진"]
```

- **사용할 CLI:** `VAULT_MEM_BIN`이 설정되어 있으면 그 값을 씁니다. 없으면 워크스페이스 또는 설치된 패키지를 찾고, 이어서 `PATH`와 일반적인 bin 디렉터리의 `vault-mem`을 찾습니다.
- **In-process 폴백:** `VAULT_MEM_MONITOR_TRANSPORT=in-process`를 설정하면 core를 직접 호출합니다. 명시적으로 켜는 옵션이며, CLI가 없으면 오류로 알립니다. `vault`, `configPath` 외의 설정을 재정의하는 라이브러리 호출도 in-process로 실행합니다. 이 모드에서 페이지 복원은 `review.lock`만 잡습니다.
- **공유 상태 모듈:** `getVaultStatus`는 `packages/core/src/status.ts`에 있어 `cli`와 `monitor` 패키지 사이의 순환 의존성이 없습니다.

`pnpm build`는 단일 파일 `dashboard.html`과 다음 통합 `vault-mem` 플러그인 폴더를 생성합니다 (각 폴더에 `mcp-server.mjs`, `dashboard.html`, `assets/logo.svg`, `skills/vault-mem/SKILL.md` 포함):

```
packages/cli/dist/plugins/
├── antigravity/   plugin.json, mcp_config.json, dist/, assets/, skills/vault-mem/
├── claude/        .claude-plugin/plugin.json, .mcp.json, dist/, assets/, skills/vault-mem/
├── codex/         plugin.json, .codex-plugin/, mcp.json, dist/, assets/, skills/vault-mem/
└── orca/          orca-mcp.json, README.md, dist/, assets/, skills/vault-mem/
```

모든 매니페스트는 `node --no-warnings …/dist/mcp-server.mjs`를 실행합니다. Claude는 `${CLAUDE_PLUGIN_ROOT}`, Antigravity는 `${PLUGIN_ROOT}`, Codex와 Orca는 상대 경로를 사용합니다.
