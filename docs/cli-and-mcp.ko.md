# CLI·MCP 레퍼런스

[English](./cli-and-mcp.md)

함께 보기: [시작하기](./getting-started.ko.md) · [설정](./configuration.ko.md) · [아키텍처](./architecture.ko.md)

## Node vs Rust

| 기능 | `vault-mem` (Node, npm) | `vault-mem-mcp` (Rust 바이너리) |
| :--- | :--- | :--- |
| 인자 없이 실행 | 도움말 출력 | stdio MCP 서버 시작 |
| `mcp` | 지원 | 지원 |
| `search` | 지원 | 지원 |
| `context` | 지원 | 지원 |
| `toc`, `note` | 지원 | 지원 |
| `init`, `install`, `uninstall`, `index`, `sync`, `promote`, `compile`, `review`, `lint`, `nightly`, `weekly`, `tick`, `status`, `pages`, `page`, `supersede`, `restore`, `setup`, `schedule`, `monitor`, `config` | 지원 | 미지원 |
| MCP 도구 | `vault_search`, `vault_index`, `vault_note` | `vault_search`, `vault_index`, `vault_note` |
| `--config`, `--vault` 플래그 | 지원 | 미지원 (환경 변수 또는 설정 파일 사용) |
| 인덱스 생성 | 가능 | 불가. "No search index yet. Run `vault-mem index` first." 오류 |
| 텍스트 출력 | 제목, 헤딩, 경로, 점수, 앞 320자 | 제목, 경로, 청크 전문 |
| `tokenizer` 설정 키 | 적용 | 무시 (항상 `auto`처럼 동작) |

토큰화는 두 구현이 별도로 되어 있어(Rust의 접미사·불용어 목록이 더 짧음) 같은 질의라도 순위가 약간 다를 수 있습니다. Rust 바이너리는 Node가 만든 인덱스를 읽으므로, 둘을 함께 쓴다면 `tokenizer: "auto"`를 유지하세요.

Rust 바이너리도 `VAULT_MEM_CONFIG`와 전역 설정 파일 우선순위(`config.yaml` → `config.yml` → `config.json`), 볼트별 `vault-mem.yaml`의 안전한 재정의를 지원합니다. 경로 선택과 허용 필드는 [설정 레퍼런스](./configuration.ko.md)를 참고하세요.

## `vault-mem` 명령

```
vault-mem install [<dir> | --vault <dir>] [--locale en|ko]
                  [--agent auto|all|claude|antigravity|cursor|codex|orca|none]
                  [--no-schedule] [--no-global] [--no-sync] [--no-git] [--dry-run] [--json]
                  [--pull-ollama] [--ollama-model <name>] [--ollama-embed <name>]
vault-mem uninstall [--keep-config] [--remove-vault] [--remove-global] [--dry-run] [--json]
vault-mem init [<dir> | --vault <dir>] [--locale en|ko]
vault-mem search <query> [--k 5] [--exclude-superseded] [--full] [--json]
vault-mem toc [--filter <keyword>] [--json]
vault-mem note <title> [--project <name>] [--content <text> | --file <path> | stdin] [--json]
vault-mem pages [--status <active|superseded|deprecated|all>] [--category <cat>] [--json]
vault-mem page <wiki/path.md> [--json]
vault-mem index
vault-mem sync
vault-mem promote [--dry-run]
vault-mem compile [--dry-run] [--agent | --single] [--max-steps <1..6>]
vault-mem review [list | approve <id|--all> | dismiss <id>] [--json]
vault-mem lint [--report]
vault-mem nightly
vault-mem weekly
vault-mem tick
vault-mem status [--json]
vault-mem supersede <wiki/path.md> [--by <target>] [--json]
vault-mem restore <wiki/path.md> [--json]
vault-mem mcp
vault-mem context
vault-mem setup <claude|antigravity|cursor|codex|orca> [--dry-run]
vault-mem schedule <install|remove|status>
vault-mem monitor [--port 4173]
vault-mem config <path|show|migrate|init-vault|schema>
```

`vault-mem help`, `--help`, `-h`는 이 목록을 출력합니다.

### MCP와 CLI 기능 비교

| MCP 기능 | CLI 대응 명령 |
| :--- | :--- |
| `vault_search` | `vault-mem search <query> [--k 5] [--exclude-superseded] [--full] [--json]` 또는 `vault-mem-mcp search` |
| `vault_index` | `vault-mem toc [--filter <keyword>] [--json]` 또는 `vault-mem-mcp toc` |
| `vault_note` | `vault-mem note <title> [--project <name>] [--content <text> \| --file <path> \| stdin] [--json]` 또는 `vault-mem-mcp note` |
| `vault_pages` | `vault-mem pages [--status <active\|superseded\|deprecated\|all>] [--category <cat>] [--json]` 및 `vault-mem page <wiki/path.md> [--json]` |
| `vault_page_status` | `vault-mem supersede <wiki/path.md> [--by <target>] [--json]` 및 `vault-mem restore <wiki/path.md> [--json]` |
| `vault_reviews` / `vault_review_decide` | `vault-mem review [list \| approve <id\|--all> \| dismiss <id>] [--json]` |
| `open_vault_monitor` / `vault_status_snapshot` | `vault-mem status [--json]` / `vault-mem monitor [--port 4173]` |

### 플래그 규칙

- `--config <path>`와 `--vault <dir>`는 `help`, `setup`을 제외한 모든 명령에서 동작합니다.
- 알려진 불리언 플래그(`--dry-run`, `--json`, `--no-schedule`, `--no-global`, `--no-sync`, `--no-git`, `--keep-config`, `--remove-vault`, `--remove-global`, `--pull-ollama`, `--exclude-superseded`, `--all`, `--report`, `--keep-json`, `--force`, `--agent`, `--single`, `--full`)는 뒤따르는 위치 인자를 소비하지 않습니다.
- 불리언이 아닌 플래그는 `--flag value` 또는 `--flag=value` 형식을 모두 허용합니다.
- 알 수 없는 플래그는 무시됩니다. 따라서 `vault-mem init --help`는 `init`을 실행합니다.
- 명령별 도움말은 없습니다.

### vault와 검색

| 명령 | 옵션 | 동작 |
| :--- | :--- | :--- |
| `init` | `<dir>` 또는 `--vault <dir>` (`--vault` 우선), `--locale en\|ko`, `--no-git` | vault 구조 생성, `--no-git`이 없으면 `git init`, 설정 파일 저장 |
| `index` / `sync` | 없음 | 동일한 동작. `recent-mem.md` 재작성, `wiki/` 증분 인덱싱, 활성화 시 임베딩, `pipeline.gitAutoCommit`이면 커밋 |
| `search <query>` | `--k <n>` (기본 5), `--exclude-superseded`, `--full`, `--json` | 하이브리드 또는 키워드 검색. 재인덱싱하지 않음. 대체된 페이지의 활성 대체 문서를 자동으로 따라감 |
| `toc` | `[<keyword> \| --filter <keyword>]`, `--json` | 목차를 출력하며 키워드로 필터링할 수 있음. 위치 인자 `<keyword>`는 `--filter <keyword>`의 축약형 |
| `note <title>` | `--project <name>`, `--content <text>` 또는 `--file <path>` (생략 시 stdin), `--json` | raw inbox에 노트를 저장 |
| `pages` / `page <wiki/path.md>` | `--status <active\|superseded\|deprecated\|all>`, `--category <cat>`, `--json` | 위키 페이지 목록 또는 단일 페이지 출력 |
| `status` | `--json` | Markdown 요약 또는 전체 JSON. LLM·임베딩 엔드포인트를 점검 |
| `context` | 없음 | `index.md` 앞 40줄과 `recent-mem.md` 앞 20줄을 `{"additionalContext": "..."}`로 출력 |
| `supersede <wiki/path.md>` / `restore <wiki/path.md>` | `--by <target>`, `--json` | 페이지를 대체됨으로 표시하거나 복원. 경로는 상대 경로이며 `wiki/`로 시작하고 `.md`로 끝나야 함 |

`search`의 `--json` 출력: `mode`(`hybrid`/`keyword`), `keywordHits`, `bestSimilarity`, `weak`, `results[]`(`rel`, `title`, `heading`, `text`, `score`, `status`, `supersededBy`, 선택적 `followedFrom`, 선택적 `pendingSupersede[]`: `{ reviewId, newRel, newTitle?, confidence? }`), 해당하는 경우 `vectorError`, `modelMismatch`. 텍스트 출력은 대기 중인 대체 제안이 있는 활성 결과에 `[POSSIBLY SUPERSEDED, PENDING REVIEW -> ...]` 태그를 붙입니다.

### 파이프라인

| 명령 | 옵션 | 동작 | LLM |
| :--- | :--- | :--- | :--- |
| `promote` | `--dry-run` | 세션 턴 → `raw/sessions/`. dry run은 대기 턴 수만 계산 | 필요 (dry run 제외) |
| `compile` | `--dry-run`, `--agent \| --single`, `--max-steps <1..6>` | `raw/` → `wiki/`. dry run은 컴파일 대상 `raw/` 파일 목록만 출력: LLM 호출, 파일 쓰기, 작업 lock 없음. `--agent`는 바운디드 툴-루프 모드를 활성화하고, `--single`은 싱글샷 강제(기본값). `--max-steps`는 `compileMaxSteps` 1..6(기본값 3)을 설정. `--agent`와 `--single`은 상호 배타적이며, `toolCalls > 0`일 때 도구 호출 횟수를 출력 | 필요 (dry run 제외) |
| `review` | `list`(기본), `approve <id\|--all>`, `dismiss <id>`, `--json` | `compile`이 큐에 넣은 대체 검토 항목 조회·승인·무시 | 불필요 |
| `lint` | `--report` | JSON 출력(깨진 링크, 고아 페이지, summary 누락). `--report`는 `outputs/reports/YYYY-MM-DD-lint.md` 작성 | 불필요 |
| `nightly` | 없음 | `promote` → `compile` → `sync` | 대기 작업이 있으면 필요 |
| `weekly` | 없음 | 리포트를 포함한 `lint` 후, `gitAutoCommit`이면 커밋 | 불필요 |
| `tick` | 없음 | 실행 시점이 된 `nightly`/`weekly`를 수행하고, 임계값·쿨다운 조건을 충족하면 `auto-promote`를 실행 | 위와 동일 |

`index`, `sync`, `promote`, `compile`, `nightly`, `weekly`, `auto-promote`는 `.vault-mem/job.lock/`을 잡습니다. 중복 실행 시 "Another vault-mem job is already running."으로 실패합니다. 검토 큐 변경은 `.vault-mem/review.lock/`을 사용합니다.

### 연동과 운영

| 명령 | 옵션 | 동작 |
| :--- | :--- | :--- |
| `install` | `[<dir> \| --vault <dir>]`, `--locale en\|ko`, `--agent auto\|all\|claude\|antigravity\|cursor\|codex\|orca\|none`, `--no-schedule`, `--no-global`, `--no-sync`, `--no-git`, `--pull-ollama`, `--ollama-model <name>`, `--ollama-embed <name>`, `--dry-run`, `--json` | 원라인 설치: vault 초기화, 전역 바이너리 설치, MCP 에이전트 등록, 동기화, 스케줄러 등록 |
| `uninstall` | `--keep-config`, `--remove-vault`, `--remove-global`, `--dry-run`, `--json` | 스케줄러와 MCP 등록 제거. `--remove-vault`가 없으면 vault Markdown 파일은 유지 |
| `mcp` | `--config`, `--vault` | stdio로 Memory MCP 서버 시작 |
| `setup <target>` | `--dry-run` | `claude`, `antigravity`, `cursor`, `codex`, `orca`에 MCP 항목 등록. `{target, configPath, dryRun, entry, written}` 출력 |
| `schedule <sub>` | `install`, `remove`, `status` (기본) | 주기 `tick` 작업 관리. `install`은 `--config`/`--vault`를 작업에 전달 |
| `monitor` | `--port <n>` (기본 4173) | loopback 웹 대시보드. `--host` 플래그는 없음 |

### 설정

| 명령 | 동작 |
| :--- | :--- |
| `vault-mem config path [--json]` | 전역 설정과 볼트 설정의 경로 및 존재 여부를 표시합니다. |
| `vault-mem config show [--json]` | 병합된 설정을 출력하며 LLM·임베딩 API 키 값과 URL의 사용자 인증 정보(userinfo)를 가립니다. 기본 출력 형식은 YAML입니다. |
| `vault-mem config migrate [--keep-json] [--dry-run] [--json]` | 기존 JSON을 YAML로 변환합니다. 기본적으로 원본 이름을 `config.json.bak`으로 바꿉니다. `--keep-json`은 원본을 유지하고 `--dry-run`은 작업을 미리 보여 줍니다. 대상 YAML이 이미 있으면 변환을 건너뜁니다. |
| `vault-mem config init-vault [--vault <dir>] [--force]` | 볼트 루트에 주석이 달린 `vault-mem.yaml` 템플릿을 생성합니다. `--force`를 주면 기존 파일을 교체합니다. |
| `vault-mem config schema` | JSON Schema를 출력합니다. |

## `vault-mem-mcp` 명령

```
vault-mem-mcp                                      # stdio MCP 서버
vault-mem-mcp mcp                                  # 동일
vault-mem-mcp search <query> [--k 5] [--exclude-superseded] [--json]
vault-mem-mcp toc [--filter <keyword>] [--json]
vault-mem-mcp note <title> [--project <name>] [--content <text> | --file <path> | stdin] [--json]
vault-mem-mcp context
```

첫 번째 `--` 플래그 앞의 모든 인자가 질의입니다. `--json` 출력은 Node와 같은 형태(활성 결과 및 `followedFrom` 대체 결과의 `pendingSupersede` 알림 포함)이지만 다음이 다릅니다. 벡터 검색을 하지 않으면 `bestSimilarity`가 `null`이고, 벡터 적중 결과에는 `similarity`가 붙으며, `status`는 `active`가 아닐 때만, `supersededBy`는 값이 있을 때만 나타납니다.

## MCP 레퍼런스

### Memory MCP (`vault-mem mcp`, 서버 이름 `vault-mem`)

| 도구 | 파라미터 | 결과 |
| :--- | :--- | :--- |
| `vault_search` | `query`(문자열, 필수), `k`(정수 1–15, 기본 5), `includeSuperseded`(불리언, 선택, 기본 `true`) | 모드·건수 한 줄과 일치하는 청크 |
| `vault_index` | `filter`(문자열, 선택) | `index.md`(`filter` 지정 시 `## ` 헤딩과 일치하는 줄)와 `recent-mem.md` 앞 35줄 |
| `vault_note` | `title`(문자열, 필수), `content`(문자열, 필수), `project`(문자열, 기본 `general`) | `raw/remote/YYYY-MM-DD-<slug>.md` 작성. 비밀정보 마스킹. 같은 날 같은 제목이면 덧붙임 |

`tools/call` 인자 예시:

```json
{ "name": "vault_search", "arguments": { "query": "인덱스는 어떻게 만들어지나", "k": 5 } }
```

```json
{ "name": "vault_index", "arguments": { "filter": "decisions" } }
```

```json
{ "name": "vault_note", "arguments": { "title": "WAL 모드 사용", "project": "my-app", "content": "- 결정: SQLite WAL 활성화\n- 이유: 동시 읽기" } }
```

네이티브 `vault-mem-mcp`는 MCP 모드에서 세 가지 핵심 도구(`vault_search`, `vault_index`, `vault_note`)를 모두 제공하며, CLI 모드에서도 대응하는 `search`, `toc`, `note` 명령을 지원합니다.

### Monitor UI 도구 (v0.8.0부터 통합 `vault-mem` MCP 서버에 포함)

v0.8.0부터 이 도구들과 `ui://vault-mem/dashboard.html` MCP App 리소스는 `registerMonitorTools(server, configOverrides)`를 통해 `vault-mem mcp`에 직접 등록됩니다. `vault-mem mcp`에 전달한 `--vault` 및 `--config` 옵션을 그대로 따릅니다.

| 도구 | 파라미터 | 노출 대상 | 용도 |
| :--- | :--- | :--- | :--- |
| `open_vault_monitor` | 없음 | 모델·앱 | 대시보드를 열고 Markdown 상태 요약 반환 |
| `vault_status_snapshot` | 없음 | 모델·앱 | 인라인 상태 카드와 Markdown 요약 |
| `app_get_status` | 없음 | 앱 전용 | 전체 상태를 structured content로 반환 |
| `app_run_action` | `action`: `sync` \| `index` \| `lint` \| `nightly` | 앱 전용 | 허용 목록의 작업 실행 |
| `app_search` | `query`(1–300자), `k`(1–15, 기본 5), `includeSuperseded`(불리언, 선택) | 앱 전용 | 검색 테스터 |
| `vault_reviews` | 없음 | 앱 전용 | 대기 중인 대체 검토 목록 조회 |
| `vault_review_decide` | `action`: `approve` \| `dismiss`, `id`(문자열) | 앱 전용 | 대기 중인 대체 검토 승인·무시 |
| `vault_pages` | `rel`(문자열, 선택) | 앱 전용 | 위키 페이지 목록 또는 단일 페이지 상세 조회 |
| `vault_page_status` | `action`: `supersede` \| `restore`, `rel`(문자열), `by`(문자열, 선택) | 앱 전용 | 위키 페이지 대체 표시 또는 복원 |

리소스: `ui://vault-mem/dashboard.html` (`text/html;profile=mcp-app`). "앱 전용"은 클라이언트가 `_meta.ui.visibility`를 준수해야 적용됩니다.

```json
{ "name": "vault_status_snapshot", "arguments": {} }
```

```json
{ "name": "app_search", "arguments": { "query": "scheduler", "k": 3 } }
```

## MCP 호출 흐름

```mermaid
sequenceDiagram
    actor U as 사용자
    participant C as AI 클라이언트
    participant S as vault-mem mcp
    participant F as Vault
    participant W as vault-mem monitor
    C->>S: vault_index
    S->>F: index.md와 recent-mem.md 읽기
    S-->>C: vault 개요
    C->>S: vault_search
    S->>F: 검색 인덱스 조회
    S-->>C: 일치하는 청크
    C->>S: vault_note
    S->>F: raw/remote/ 노트 작성
    S-->>C: 저장 완료
    U->>W: 127.0.0.1:4173 열기
    W->>F: 상태, 페이지, 검토 항목 읽기
    W-->>U: 대시보드
```

`vault_note`로 저장한 노트는 `wiki/`로 컴파일하고 인덱싱하기 전까지 검색되지 않습니다. `vault-mem monitor`는 MCP 서버와 별개의 프로세스이며 같은 vault를 읽습니다.

## MCP 클라이언트 설정 예시

Memory MCP, npm 설치:

```json
{
  "mcpServers": {
    "vault-mem": { "command": "vault-mem", "args": ["mcp"] }
  }
}
```

vault를 명시:

```json
{
  "mcpServers": {
    "vault-mem": {
      "command": "vault-mem",
      "args": ["mcp", "--vault", "/path/to/vault-mem"]
    }
  }
}
```

네이티브 바이너리 (`vault_search`, `vault_index`, `vault_note`):

```json
{
  "mcpServers": {
    "vault-mem": {
      "command": "/path/to/vault-mem-mcp",
      "args": [],
      "env": { "VAULT_MEM_VAULT": "/path/to/vault-mem" }
    }
  }
}
```

통합 MCP 번들, 소스 빌드:

```json
{
  "mcpServers": {
    "vault-mem": {
      "command": "node",
      "args": ["--no-warnings", "/path/to/vault-mem/packages/cli/dist/mcp-server.mjs"]
    }
  }
}
```

`args`와 `env`에는 절대 경로를 사용하세요. 모든 클라이언트가 `~`를 확장하지는 않습니다.

빌드하면 `packages/cli/dist/plugins/{antigravity,claude,codex,orca}`에 자체 완결형 플러그인 폴더도 생성됩니다 (`vault-mem plugin <list|path|install|uninstall>`로 관리). [모니터 · 플러그인](./monitor.ko.md)과 [아키텍처](./architecture.ko.md#monitor)를 참고하세요.

## Monitor HTTP API

`vault-mem monitor`가 `127.0.0.1`에서 제공합니다.

| 메서드·경로 | 본문 | 응답 |
| :--- | :--- | :--- |
| `GET /`, `GET /index.html` | | 대시보드 HTML |
| `GET /api/status` | | 상태 JSON |
| `POST /api/action` | `{"action": "sync"}` (`sync`, `index`, `lint`, `nightly`) | `{ok, action, message, busy?}`. 작업 중이면 `409` |
| `POST /api/search` | `{"query": "...", "k": 5, "includeSuperseded": true}` (`k`는 1–15로 제한) | `{ok, query, response?, error?}` |
| `GET /api/reviews` | | `{reviews: PendingReview[]}` |
| `POST /api/reviews/approve` | `{"id": "..."}` | `{ok, review?, error?}` |
| `POST /api/reviews/dismiss` | `{"id": "..."}` | `{ok, review?, error?}` |
| `GET /api/pages` | | `{pages: VaultPageSummary[]}` |
| `GET /api/page?rel=wiki/...` | | `{page: VaultPageDetail}`. 없으면 `404` |
| `POST /api/pages/supersede` | `{"rel": "wiki/...", "by": "..."}` | `{ok, path?, error?}` |
| `POST /api/pages/restore` | `{"rel": "wiki/..."}` | `{ok, page}` |

오류: `400` 잘못된 요청, `401` 토큰 누락·불일치, `403` loopback이 아닌 `Host`/`Origin`, `404` 없는 경로, `413` 본문 64 KiB 초과, `500` 상태 조회 실패. 토큰 설정: [설정](./configuration.ko.md#모니터-토큰).
