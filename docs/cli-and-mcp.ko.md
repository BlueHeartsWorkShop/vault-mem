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
| `init`, `index`, `sync`, `promote`, `compile`, `lint`, `nightly`, `weekly`, `tick`, `status`, `supersede`, `setup`, `schedule`, `monitor` | 지원 | 미지원 |
| MCP 도구 | `vault_search`, `vault_index`, `vault_note` | `vault_search` |
| `--config`, `--vault` 플래그 | 지원 | 미지원 (환경 변수 또는 설정 파일 사용) |
| 인덱스 생성 | 가능 | 불가. "No search index yet. Run `vault-mem index` first." 오류 |
| 텍스트 출력 | 제목, 헤딩, 경로, 점수, 앞 320자 | 제목, 경로, 청크 전문 |
| `tokenizer` 설정 키 | 적용 | 무시 (항상 `auto`처럼 동작) |

토큰화는 두 구현이 별도로 되어 있어(Rust의 접미사·불용어 목록이 더 짧음) 같은 질의라도 순위가 약간 다를 수 있습니다. Rust 바이너리는 Node가 만든 인덱스를 읽으므로, 둘을 함께 쓴다면 `tokenizer: "auto"`를 유지하세요.

## `vault-mem` 명령

```
vault-mem init [<dir> | --vault <dir>] [--locale en|ko]
vault-mem search <query> [--k 5] [--json]
vault-mem index
vault-mem sync
vault-mem promote [--dry-run]
vault-mem compile [--dry-run]
vault-mem lint [--report]
vault-mem nightly
vault-mem weekly
vault-mem tick
vault-mem status [--json]
vault-mem supersede <wiki/path.md> [--by <target>]
vault-mem mcp
vault-mem context
vault-mem setup <claude|antigravity|cursor> [--dry-run]
vault-mem schedule <install|remove|status>
vault-mem monitor [--port 4173]
```

`vault-mem help`, `--help`, `-h`는 이 목록을 출력합니다.

### 플래그 규칙

- `--config <path>`와 `--vault <dir>`는 `help`, `setup`을 제외한 모든 명령에서 동작합니다.
- 불리언 플래그(`--json`, `--dry-run`, `--report`, `--no-git`)는 **맨 뒤에** 두세요. 플래그 뒤에 일반 단어가 오면 그 단어를 값으로 가져가므로 `--dry-run foo`는 dry run이 **아닙니다**.
- `--flag=value`가 아니라 `--flag value` 형식을 사용합니다.
- 알 수 없는 플래그는 무시됩니다. 따라서 `vault-mem init --help`는 `init`을 실행합니다.
- 명령별 도움말은 없습니다.

### vault와 검색

| 명령 | 옵션 | 동작 |
| :--- | :--- | :--- |
| `init` | `<dir>` 또는 `--vault <dir>` (`--vault` 우선), `--locale en\|ko`, `--no-git` | vault 구조 생성, `--no-git`이 없으면 `git init`, 설정 파일 저장 |
| `index` / `sync` | 없음 | 동일한 동작. `recent-mem.md` 재작성, `wiki/` 증분 인덱싱, 활성화 시 임베딩, `pipeline.gitAutoCommit`이면 커밋 |
| `search <query>` | `--k <n>` (기본 5), `--json` | 하이브리드 또는 키워드 검색. 재인덱싱하지 않음 |
| `status` | `--json` | Markdown 요약 또는 전체 JSON. LLM·임베딩 엔드포인트를 점검 |
| `context` | 없음 | `index.md` 앞 40줄과 `recent-mem.md` 앞 20줄을 `{"additionalContext": "..."}`로 출력 |
| `supersede <wiki/path.md>` | `--by <target>` | `status: superseded`, `updated`, `superseded_by` 설정. 경로는 상대 경로이며 `wiki/`로 시작하고 `.md`로 끝나야 함 |

`search`의 `--json` 출력: `mode`(`hybrid`/`keyword`), `keywordHits`, `bestSimilarity`, `weak`, `results[]`(`rel`, `title`, `heading`, `text`, `score`, `status`, `supersededBy`), 해당하는 경우 `vectorError`, `modelMismatch`.

### 파이프라인

| 명령 | 옵션 | 동작 | LLM |
| :--- | :--- | :--- | :--- |
| `promote` | `--dry-run` | 세션 턴 → `raw/sessions/`. dry run은 대기 턴 수만 계산 | 필요 (dry run 제외) |
| `compile` | `--dry-run` | `raw/` → `wiki/`. dry run은 컴파일 대상 `raw/` 파일 목록만 출력: LLM 호출, 파일 쓰기, 작업 lock 없음 | 필요 (dry run 제외) |
| `lint` | `--report` | JSON 출력(깨진 링크, 고아 페이지, summary 누락). `--report`는 `outputs/reports/YYYY-MM-DD-lint.md` 작성 | 불필요 |
| `nightly` | 없음 | `promote` → `compile` → `sync` | 대기 작업이 있으면 필요 |
| `weekly` | 없음 | 리포트를 포함한 `lint` 후, `gitAutoCommit`이면 커밋 | 불필요 |
| `tick` | 없음 | 실행 시점이 된 `nightly`/`weekly`만 수행 | 위와 동일 |

`promote`, `compile`, `nightly`, `weekly`는 작업 lock을 잡습니다. 중복 실행 시 "Another vault-mem job is already running."으로 실패합니다.

### 연동과 운영

| 명령 | 옵션 | 동작 |
| :--- | :--- | :--- |
| `mcp` | `--config`, `--vault` | stdio로 Memory MCP 서버 시작 |
| `setup <target>` | `--dry-run` | `claude`, `antigravity`, `cursor`에 MCP 항목 등록. `{target, configPath, dryRun, entry, written}` 출력 |
| `schedule <sub>` | `install`, `remove`, `status` (기본) | 주기 `tick` 작업 관리. `install`은 `--config`/`--vault`를 작업에 전달 |
| `monitor` | `--port <n>` (기본 4173) | loopback 웹 대시보드. `--host` 플래그는 없음 |

## `vault-mem-mcp` 명령

```
vault-mem-mcp                                      # stdio MCP 서버
vault-mem-mcp mcp                                  # 동일
vault-mem-mcp search <query> [--k 5] [--json]
vault-mem-mcp context
```

첫 번째 `--` 플래그 앞의 모든 인자가 질의입니다. `--json` 출력은 Node와 비슷하지만 다음이 다릅니다. 벡터 검색을 하지 않으면 `bestSimilarity`가 `null`이고, 벡터 적중 결과에는 `similarity`가 붙으며, `status`는 `active`가 아닐 때만, `supersededBy`는 값이 있을 때만 나타납니다.

## MCP 레퍼런스

### Memory MCP (`vault-mem mcp`, 서버 이름 `vault-mem`)

| 도구 | 파라미터 | 결과 |
| :--- | :--- | :--- |
| `vault_search` | `query`(문자열, 필수), `k`(정수 1–15, 기본 5) | 모드·건수 한 줄과 일치하는 청크 |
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

네이티브 `vault-mem-mcp` 서버는 `vault_search`만 제공하며(파라미터 동일, `k`는 1–15로 제한) 검색 결과를 JSON 텍스트로 반환합니다.

### Monitor MCP (서버 이름 `vault-mem-monitor`)

별도의 서버입니다. `vault-mem` 하위 명령이 아니며 번들 파일을 Node로 실행합니다. 설정 파일과 환경 변수만 읽습니다.

| 도구 | 파라미터 | 노출 대상 | 용도 |
| :--- | :--- | :--- | :--- |
| `open_vault_monitor` | 없음 | 모델·앱 | 대시보드를 열고 Markdown 상태 요약 반환 |
| `vault_status_snapshot` | 없음 | 모델·앱 | 인라인 상태 카드와 Markdown 요약 |
| `app_get_status` | 없음 | 앱 전용 | 전체 상태를 structured content로 반환 |
| `app_run_action` | `action`: `sync` \| `index` \| `lint` \| `nightly` | 앱 전용 | 허용 목록의 작업 실행 |
| `app_search` | `query`(1–300자), `k`(1–10, 기본 5) | 앱 전용 | 검색 테스터 |

리소스: `ui://vault-mem/dashboard.html` (`text/html;profile=mcp-app`). "앱 전용"은 클라이언트가 `_meta.ui.visibility`를 준수해야 적용됩니다.

```json
{ "name": "vault_status_snapshot", "arguments": {} }
```

```json
{ "name": "app_search", "arguments": { "query": "scheduler", "k": 3 } }
```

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

네이티브 바이너리 (검색 전용):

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

Monitor MCP, 소스 빌드:

```json
{
  "mcpServers": {
    "vault-mem-monitor": {
      "command": "node",
      "args": ["--no-warnings", "/path/to/vault-mem/packages/monitor/dist/mcp-server.mjs"]
    }
  }
}
```

`args`와 `env`에는 절대 경로를 사용하세요. 모든 클라이언트가 `~`를 확장하지는 않습니다.

빌드하면 `packages/monitor/dist/plugins/claude`, `packages/monitor/dist/plugins/antigravity`에 플러그인 폴더도 생성됩니다. [아키텍처](./architecture.ko.md#monitor)를 참고하세요.

## Monitor HTTP API

`vault-mem monitor`가 `127.0.0.1`에서 제공합니다.

| 메서드·경로 | 본문 | 응답 |
| :--- | :--- | :--- |
| `GET /`, `GET /index.html` | | 대시보드 HTML |
| `GET /api/status` | | 상태 JSON |
| `POST /api/action` | `{"action": "sync"}` (`sync`, `index`, `lint`, `nightly`) | `{ok, action, message, busy?}`. 작업 중이면 `409` |
| `POST /api/search` | `{"query": "...", "k": 5}` (`k`는 1–10으로 제한) | `{ok, query, response?, error?}` |

오류: `400` 잘못된 요청, `401` 토큰 누락·불일치, `403` loopback이 아닌 `Host`/`Origin`, `404` 없는 경로, `413` 본문 64 KiB 초과, `500` 상태 조회 실패. 토큰 설정: [설정](./configuration.ko.md#모니터-토큰).
