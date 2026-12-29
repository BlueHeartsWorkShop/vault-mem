# 아키텍처

[English](./architecture.md)

함께 보기: [시작하기](./getting-started.ko.md) · [CLI·MCP 레퍼런스](./cli-and-mcp.ko.md) · [설정](./configuration.ko.md)

## 모노레포 구조

```
vault-mem/
├── packages/
│   ├── core/       @blueheartsworkshop/vault-mem-core
│   │   └── src/    config, db, search, tokenizer, vault, redact,
│   │               pipeline/, scheduler/, ingestors/, providers/, i18n/
│   ├── cli/        @blueheartsworkshop/vault-mem          (bin: vault-mem)
│   │   └── src/    cli.ts, mcp-server.ts, setup.ts
│   └── monitor/    @blueheartsworkshop/vault-mem-monitor
│       └── src/    status.ts, mcp-server.ts, web-server.ts, ui/
├── crates/
│   └── vault-mem-cli/   Rust crate (bin: vault-mem-mcp)
├── schemas/
│   └── config.schema.json
├── docs/
└── .github/workflows/   ci.yml, release.yml
```

```
AI 클라이언트 ──stdio──> Memory MCP (Node 또는 Rust) ──┐
터미널        ─────────> vault-mem CLI ───────────────┤
스케줄러      ─────────> vault-mem tick ──────────────┼──> core ──> vault (Markdown)
브라우저      ──HTTP───> Monitor 웹 서버 ─────────────┤              └─ .vault-mem/search.db
AI 클라이언트 ──stdio──> Monitor MCP App ─────────────┘
```

CLI는 esbuild로 번들되며 core와 monitor를 포함합니다. Rust 바이너리는 같은 `search.db`를 읽는 독립 구현입니다.

## vault 저장 구조

```
<vault>/
├── VAULT.md  index.md  log.md  recent-mem.md
├── .gitignore  .vaultmemignore (선택)
├── raw/{articles,attachments,sessions,remote}/
├── wiki/{projects,concepts,decisions,howto,queries}/
├── outputs/reports/
└── .vault-mem/
    ├── search.db          SQLite 인덱스 (Git 제외)
    ├── job.lock/          작업 lock (Git 제외)
    ├── review.lock/       검토 큐 lock (Git 제외)
    ├── pending-reviews.json  대기 중인 대체 검토 큐
    ├── state.json         승격 watermark, 컴파일 해시
    ├── status.json        마지막 작업·스케줄 결과
    └── events.jsonl       구조화 이벤트 (최근 500건)
```

원본(source of truth)은 Markdown입니다. `search.db`는 `vault-mem index`로 다시 만들 수 있습니다.

## SQLite 스키마 (버전 1)

| 테이블 | 컬럼 | 용도 |
| :--- | :--- | :--- |
| `meta` | `key`, `value` | `embed_model`, `embed_dim`, `tokenizer` |
| `pages` | `rel`, `hash` (SHA-1) | 변경 감지 |
| `chunks` | `id`, `rel`, `title`, `heading`, `text`, `model`, `vec` (float32 BLOB), `status`, `superseded_by` | 검색 단위. `rel` 인덱스 |
| `fts` | `terms` (FTS5, `unicode61 remove_diacritics 0`) | 사전 토큰화한 텍스트. `rowid` = `chunks.id` |
| `qcache` | `model`, `query`, `vec`, `at` | 질의 임베딩 캐시 (500건) |

WAL 모드, 5초 busy timeout, `PRAGMA user_version`을 사용합니다. 벡터는 `chunks`에 저장하며 벡터 확장 모듈은 쓰지 않습니다.

## 인덱싱

1. `wiki/**/*.md`를 순회합니다. 점(.) 파일, 심볼릭 링크, ignore 경로는 건너뜁니다.
2. SHA-1 해시를 비교해 변경 페이지를 교체하고 삭제된 페이지를 제거합니다(단일 트랜잭션).
3. `## ` 헤딩 단위로 분할합니다. 1500자를 넘는 섹션은 100자 겹침으로 나눕니다. `Sources`/`출처` 섹션은 제외합니다.
4. 제목은 front matter, 첫 H1, 파일 이름 순으로 결정합니다. 태그는 FTS 용어에 추가합니다.
5. 임베딩이 활성화되면 대기 청크를 64개씩 임베딩합니다. 모델이 바뀌면 기존 벡터를 지웁니다. 실패해도 키워드 검색으로 계속 진행합니다.

## 다국어 토크나이저

FTS5에 넣기 전에 텍스트를 NFC 정규화하고 문자 체계별로 나눕니다.

| 문자 체계 | 토큰 |
| :--- | :--- |
| 한글 | 접미사를 제거한 어간(`k…`, 한 음절이면 `u…`)과 문자 bigram(`b…`) |
| 한자 / 일본어 가나 | 연속 문자열과 bigram(`c…`) |
| 그 외 문자·숫자 | 2글자 이상의 소문자 단어 |

영어·한국어 불용어는 질의에서만 제거합니다. 형태소 분석이 아닌 휴리스틱 어간 추출입니다.

## RRF 하이브리드 검색

1. **키워드:** 질의 토큰을 OR로 결합해 FTS5에서 BM25 순위를 매깁니다(상위 30).
2. **벡터(선택):** 저장된 벡터 전체에 코사인 유사도를 계산하고 `minSimilarity` 이상만 남깁니다(상위 30).
3. **결합:** Reciprocal Rank Fusion, `score = Σ 1 / (60 + rank)`.
4. `superseded`, `deprecated` 페이지는 점수에 0.35를 곱합니다.

임베딩이 실패하거나 Node CLI가 모델 불일치를 감지하면 키워드 모드로 전환합니다. `weak: true`는 양쪽 모두 일치가 없다는 뜻입니다.

## 메모리 파이프라인

```
세션 기록 ──────┐
markdown 폴더 ──┼─ promote ─> raw/sessions/ ─┐
                                             ├─ compile ─> wiki/ + index.md
vault_note ───────────────> raw/remote/ ─────┘                  │
                                                sync ─> search.db, recent-mem.md
                                                lint ─> outputs/reports/
```

- **promote:** 새 턴을 프로젝트별로 묶어 LLM에서 지속 가치가 있는 지식을 추출합니다. 턴은 발화자별 1200자로 자릅니다. `state.json`의 watermark와 ID로 재처리를 막습니다.
- **compile:** 해시가 바뀐 `raw/` 파일을 처리합니다(본문 앞 7000자). 프롬프트에서 원본은 신뢰할 수 없는 데이터로 감쌉니다. 결과는 다섯 개 wiki 카테고리에만 기록하며, 기존 페이지는 병합하고 `superseded` 페이지는 건드리지 않습니다.

### 바운디드 툴-루프 (`agent` 모드)

기본적으로 `compile`은 싱글샷 모드(`single`)로 동작합니다: 변경된 파일에 대해 한 번 실행된 후 출력을 한 번 씁니다. `--agent`(또는 `pipeline.compileMode: agent`)와 `pipeline.compileMaxSteps`(1..6, 기본값 3)를 사용하면 바운디드 툴-루프 모드가 활성화됩니다. 각 단계에서:

- 읽기 전용 도구 호출: `search_wiki`(로컬 FTS5 BM25 키워드 검색)와 `read_page`(`safeWikiPath` + `assertInsideVault` + `redact` + 3,500자 제한).
- 동일한 컴파일 실행 내 중복 도구 호출을 자동 중복 제거.
- 프롬프트 인젝션 경계 태그 이스케이프: `<untrusted_source>`, `<existing_decisions>`, `<vault_context>` 태그를 프롬프트 삽입 전 `&lt;`/`&gt;`로 이스케이프 처리.
- 마지막 단계에서 `pages` JSON 강제 수렴: 중간 도구 호출 횟수와 무관하게 상한 스텝 내에서 안전하게 종료되도록 최종 단계는 `pages` 스키마만 허용.

가드레일:
- **중복 콜 deduplication:** 동일한 컴파일 주기 내 동일한 `search_wiki`/`read_page` 호출은 충돌됨.
- **프롬프트 인젝션 태그 이스케이핑:** `<untrusted_source>`와 `<vault_context>`는 중화됨.
- **강제 최종-step `pages` JSON 수렴:** 루프는 항상 마지막 단계에서 완전한 `pages` JSON을 출력함.
- **sync:** 스냅샷, 인덱싱, 선택적 커밋.
- **lint:** 깨진 `[[위키링크]]`, 고아 페이지, summary 누락.

`nightly` = promote → compile → sync. `weekly` = lint + 선택적 커밋. `tick`은 시점이 된 작업을 실행합니다.

### LLM 장애 전환

`ChainedLlmProvider`는 주 엔드포인트부터 설정된 우선순위에 따라 적격 후보를 순서대로 시도합니다. 사용할 수 없는 후보를 빠르게 건너뛰기 위해 접근성 확인 결과를 성공 시 15초, 실패 시 60초 동안 캐시하고, 후보별로 진행 중인 확인 요청을 공유합니다. 채팅 요청 실패 시 해당 후보에 재시도 대기 시간을 적용합니다. 입력 길이 조건을 충족하는 마지막 후보는 프로브 실패 또는 재시도 대기 중에도 시도할 수 있습니다. `chatJson()`은 동일한 장애 전환 루프에서 각 응답을 파싱합니다.

### 잠금(locking)

작업 lock은 원자적 rename으로 게시하는 디렉터리이며, PID가 담긴 `owner-<uuid>.json`을 가집니다. 프로세스가 종료되었거나 손상/비어 있는 lock 디렉터리는 회수합니다. `index`, `sync`, `promote`, `compile`, `nightly`, `weekly`, `auto-promote` 및 모니터 액션은 `.vault-mem/job.lock/`을 잡고, 검토 큐 변경은 `.vault-mem/review.lock/`을 잡습니다.

### 이벤트

작업은 `events.jsonl`(`timestamp`, `level`, `job`, `message`, `data`)에 기록하고 `status.json`을 갱신합니다. 모니터가 둘 다 읽습니다.

### Git 자동 커밋

`gitAutoCommit`이 켜져 있고 vault에 자체 `.git`이 있을 때만, ignore되지 않은 변경 파일을 **명시적 경로로** 스테이징·커밋합니다. 따라서 목록 밖에서 미리 스테이징한 파일은 커밋에 포함되지 않습니다. 직접 편집한 내용을 포함해 vault의 모든 해당 변경이 대상입니다. 이후 `gitAutoPush`면 `git push`를 실행합니다.

## Monitor

하나의 상태 모듈과 HTML 대시보드를 두 가지 프런트엔드가 공유합니다.

- **MCP App:** `ui://vault-mem/dashboard.html`. 앱 전용 도구를 호출합니다.
- **Loopback 웹 UI:** `vault-mem monitor`. `/api/*`를 호출합니다.

`pnpm build`는 단일 파일 `dashboard.html`과 다음 플러그인 폴더를 생성합니다.

```
packages/monitor/dist/plugins/
├── claude/        .claude-plugin/plugin.json, .mcp.json, dist/
├── antigravity/   plugin.json, mcp_config.json, dist/
├── codex/         mcp.json, dist/
└── orca/          orca-mcp.json, README.md, dist/
```

매니페스트는 `node --no-warnings <플러그인 루트>/dist/mcp-server.mjs`를 실행하며, 각각 `${CLAUDE_PLUGIN_ROOT}`와 `${PLUGIN_ROOT}`를 사용합니다.

## 보안과 프라이버시

| 영역 | 설계 |
| :--- | :--- |
| 로컬 우선 | 자체 서비스가 없습니다. 네트워크 호출은 설정한 LLM·임베딩 URL과, 활성화한 경우의 `git push`뿐입니다. |
| 비밀정보 | 파이프라인·노트 입력에 패턴 마스킹 적용([상세](./configuration.ko.md#비밀정보-마스킹)). 인덱싱되는 wiki 본문은 마스킹하지 않습니다. |
| 경로 | vault 경로의 상위 이동·심볼릭 링크 탈출을 검사합니다. |
| 프롬프트 인젝션 | `compile`은 원본을 신뢰할 수 없는 데이터로 표시합니다. 위험을 줄일 뿐 없애지는 않으므로 생성된 페이지를 검토하세요. |
| 웹 서버 | loopback 바인딩, `Host`·`Origin` 검증, 본문 64 KiB 제한, 작업 허용 목록, 선택적 상수 시간 토큰 비교. |
| 파일 | 전역 설정은 `config.yaml` → `config.yml` → `config.json` 순으로 찾습니다. 볼트별 `vault-mem.yaml` 재정의는 엄격한 허용 목록을 따릅니다. 전역 및 볼트별 설정 파일의 심볼릭 링크를 거부하고 크기를 1 MiB로 제한합니다. 설정 파일은 `0600`으로 기록하고, 새 설정 디렉터리는 `0700`으로 생성합니다. MCP 클라이언트 설정은 수정 전에 백업합니다. |

vault 파일과 `search.db`는 **암호화되지 않습니다**. 문제 신고는 [SECURITY.md](../SECURITY.md)를 참고하세요.
