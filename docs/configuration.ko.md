# 설정 레퍼런스

[English](./configuration.md)

함께 보기: [시작하기](./getting-started.ko.md) · [CLI·MCP 레퍼런스](./cli-and-mcp.ko.md) · [아키텍처](./architecture.ko.md)

## 설정 파일 위치

Node CLI는 `--config <path>`, `VAULT_MEM_CONFIG` 순서로 설정 파일 경로를 확인합니다. 둘 다 없으면 `$XDG_CONFIG_HOME/vault-mem`에서, XDG가 설정되지 않았으면 `~/.config/vault-mem`에서 `config.yaml` → `config.yml` → `config.json` 순으로 처음 발견한 파일을 읽습니다. 새 설정 파일의 기본 이름은 `config.yaml`입니다. 기존 `config.json`도 계속 사용할 수 있으며, 해당 경로로 읽고 쓸 때는 JSON 형식을 유지합니다.

Rust 바이너리 `vault-mem-mcp`도 `VAULT_MEM_CONFIG`와 동일한 파일 검색 우선순위를 사용하며 볼트별 재정의를 지원합니다. Node CLI와 Rust 바이너리 모두 전역 및 볼트별 설정 파일의 심볼릭 링크를 거부하고, 파일 크기를 1 MiB로 제한합니다.

### 값 적용 순서

낮은 우선순위부터 내장 기본값 → 전역 설정 → 볼트 오버라이드 → 환경 변수 → `--vault` 같은 CLI 플래그 또는 코드에서 전달한 오버라이드 순으로 적용합니다.

볼트 디렉터리는 전역 설정, `VAULT_MEM_VAULT`, `--vault` 순으로 먼저 결정합니다. `vault`와 `ingestors.markdownDirs`의 앞쪽 `~`는 홈 디렉터리로 확장하며, 상대 `vault` 경로는 현재 디렉터리를 기준으로 해석합니다.

### 볼트별 오버라이드

선택된 볼트에서 `vault-mem.yaml` → `vault-mem.yml` → `.vault-mem/config.yaml` 순으로 처음 발견한 파일을 읽습니다. 두 CLI 모두 중첩 객체를 필드별로 병합하며 아래 필드만 허용합니다.

- `locale`, `tokenizer`
- `llm.model`, `llm.maxTokens`, `llm.temperature`, `llm.timeoutMs`
- `embed.enabled`, `embed.model`, `embed.dimensions`, `embed.minSimilarity`, `embed.timeoutMs`
- `ingestors.claudeCode`, `ingestors.antigravity`, `ingestors.codex`, `ingestors.claudeDesktop`
- `pipeline.compileMode`, `pipeline.compileMaxSteps`, `pipeline.supersedeMode`, `pipeline.maxTurnsPerBatch`, `pipeline.maxPagesPerSource`, `pipeline.nightHour`, `pipeline.weekHour`, `pipeline.autoPromoteThreshold`, `pipeline.autoPromoteCooldownMinutes`

두 CLI 모두 `vault`, `scheduler`, `llm` 및 `embed`의 `provider`, `url`, `apiKey`, `apiKeyEnv`, 그리고 `ingestors.markdownDirs`, `pipeline.gitAutoCommit`, `pipeline.gitAutoPush` 등 허용 목록 밖의 필드를 거부합니다. 아래 예시는 전역 URL과 타임아웃을 유지하면서 모델만 바꿉니다.

```yaml
llm:
  model: your-local-model
```

`vault-mem init`은 URL·모델 같은 환경 변수 값을 전역 설정에 반영하며, `VAULT_MEM_*_API_KEY`로 전달한 키는 저장 대상에서 제외합니다. 설정 파일은 `0600` 모드로 기록하며, 저장 대상이 심볼릭 링크면 거부합니다.

## 설정 명령어

| 명령어 | 동작 |
| :--- | :--- |
| `vault-mem config path [--json]` | 전역 설정과 볼트 설정의 경로 및 존재 여부를 표시합니다. |
| `vault-mem config show [--json]` | 병합된 설정을 출력하며 LLM·임베딩 API 키 값과 URL의 사용자 인증 정보(userinfo)를 가립니다. 기본 출력 형식은 YAML입니다. |
| `vault-mem config migrate [--keep-json] [--dry-run] [--json]` | 기존 JSON을 YAML로 변환합니다. 기본적으로 원본 이름을 `config.json.bak`으로 바꿉니다. `--keep-json`은 원본을 유지하고 `--dry-run`은 작업을 미리 보여 줍니다. 대상 YAML이 이미 있으면 변환을 건너뜁니다. |
| `vault-mem config init-vault [--vault <dir>] [--force]` | 볼트 루트에 주석이 달린 `vault-mem.yaml` 템플릿을 생성합니다. `--force`를 주면 기존 파일을 교체합니다. |
| `vault-mem config schema` | JSON Schema를 출력합니다. |

`VAULT_MEM_CONFIG`가 변환한 JSON 파일을 가리키는 경우 마이그레이션 뒤 YAML 경로로 바꿉니다. 전역 및 볼트 템플릿에는 스키마 지시문이 들어 있어 YAML Language Server를 지원하는 편집기에서 유효성 검사와 자동완성을 사용할 수 있습니다.

## 스키마와 기본값

| 키 | 타입 | 기본값 | 비고 |
| :--- | :--- | :--- | :--- |
| `vault` | string | `~/vault-mem` | vault 디렉터리 |
| `locale` | `en` \| `ko` | `en` | 생성 파일, 프롬프트, 상태 표시 언어 |
| `tokenizer` | `auto` \| `en` \| `latin` \| `ko` \| `cjk` | `auto` | `auto`: 감지한 문자 체계별 규칙. `en`/`latin`: 단어 단위만. `ko`: 한국어 어간 추출·bigram. `cjk`: 한자·가나 bigram. 변경 후 `vault-mem index` 실행 (임베딩은 유지) |
| `llm.provider` | `openai-compatible` \| `ollama` | `openai-compatible` | |
| `llm.url` | string | `http://127.0.0.1:11434/v1` | 기본 URL |
| `llm.model` | string | `qwen2.5:7b` | |
| `llm.fallbacks` | 배열 | 미설정 | 우선순위순 대체 엔드포인트 |
| `llm.fallbackUrl` | 문자열 | 미설정 | 기존 방식의 대체 엔드포인트 기본 URL |
| `llm.fallbackModel` | 문자열 | 미설정 | 기존 방식의 대체 모델 |
| `llm.maxInputChars` | 0 이상의 정수 | 무제한 | 주 엔드포인트 입력 제한. `0`은 무제한 |
| `llm.probeTimeoutMs` | 양의 정수 | `2000` | 접근성 확인 제한 시간(ms) |
| `llm.cooldownMs` | 0 이상의 정수 | `60000` | 실패한 후보별 재시도 대기 시간(ms). `0`은 비활성화 |
| `llm.apiKeyEnv` | string | 없음 | 키가 담긴 환경 변수 이름 |
| `llm.apiKey` | string | 없음 | 키 직접 입력 (비권장) |
| `llm.timeoutMs` | 양의 정수 | `120000` | |
| `embed.enabled` | boolean | `false` | |
| `embed.provider` | `openai-compatible` \| `ollama` | `openai-compatible` | |
| `embed.url` | string | `http://127.0.0.1:11434/v1` | |
| `embed.model` | string | `nomic-embed-text` | 변경하면 다음 `index`에서 전체 재임베딩 |
| `embed.apiKeyEnv` / `embed.apiKey` | string | 없음 | |
| `embed.minSimilarity` | 0–1 숫자 | `0.42` | 벡터 적중 코사인 임계값 |
| `ingestors.claudeCode` | boolean | `true` | `~/.claude/projects/**/*.jsonl` 읽기 |
| `ingestors.antigravity` | boolean | `true` | `~/.gemini/antigravity/brain/**/transcript.jsonl` 읽기 |
| `ingestors.markdownDirs` | string[] | `[]` | 추가 Markdown 폴더 |
| `pipeline.maxTurnsPerBatch` | 양의 정수 | `200` | `promote` 1회당 턴 수 |
| `pipeline.maxPagesPerSource` | 양의 정수 | `4` | 원본 하나당 컴파일 페이지 수 |
| `pipeline.nightHour` | 0–23 정수 | `3` | 이 시각부터 6시간이 nightly 창 (자정을 넘어가지 않음) |
| `pipeline.weekHour` | 0–23 정수 | `4` | 일요일 weekly 창, 6시간 |
| `pipeline.gitAutoCommit` | boolean | `false` | `sync`, `weekly` 후 커밋 |
| `pipeline.gitAutoPush` | boolean | `false` | 자동 커밋 단계 후 push. `gitAutoCommit` 필요 |
| `pipeline.supersedeMode` | `review` \| `auto` | `review` | `review`: 대체 후보를 검토 큐에 추가, `auto`: `compile` 중 즉시 대체 표시 |
| `pipeline.compileMode` | `single` \| `agent` | `single` | 싱글샷 (`single`) 또는 바운드드 툴-루프 (`agent`) 컴파일 모드 |
| `pipeline.compileMaxSteps` | 정수 1–6 | `3` | 바운드드 툴-루프 모드 (`agent`)를 위한 최대 반복 횟수 |
| `pipeline.autoPromoteThreshold` | 0 이상 정수 | `30` | `tick` 중 `auto-promote`를 실행할 대기 턴 임계값 (`0`이면 비활성화) |
| `pipeline.autoPromoteCooldownMinutes` | 0 이상 정수 | `60` | `auto-promote` 실행 간 최소 쿨다운(분) |
| `scheduler.label` | string | `dev.vault-mem.tick` | 영문, 숫자, `.`, `_`, `-` |
| `scheduler.intervalSeconds` | 양의 정수 | `900` | launchd는 최소 60, systemd·Windows는 분 단위로 반올림 |

### 전체 예시

```yaml
# yaml-language-server: $schema=https://raw.githubusercontent.com/BlueHeartsWorkShop/vault-mem/main/schemas/config.schema.json
vault: ~/vault-mem
locale: ko
tokenizer: auto
llm:
  provider: openai-compatible
  url: http://127.0.0.1:11434/v1
  model: qwen2.5:7b
  timeoutMs: 120000
embed:
  enabled: false
  provider: openai-compatible
  url: http://127.0.0.1:11434/v1
  model: nomic-embed-text
  minSimilarity: 0.42
ingestors:
  claudeCode: true
  antigravity: true
  markdownDirs: []
pipeline:
  maxTurnsPerBatch: 200
  maxPagesPerSource: 4
  compileMode: single
  compileMaxSteps: 3
  nightHour: 3
  weekHour: 4
  gitAutoCommit: false
  gitAutoPush: false
  supersedeMode: review
  autoPromoteThreshold: 30
  autoPromoteCooldownMinutes: 60
scheduler:
  label: dev.vault-mem.tick
  intervalSeconds: 900
```

## 환경 변수

| 변수 | 덮어쓰는 값 / 효과 | 네이티브 바이너리 |
| :--- | :--- | :--- |
| `VAULT_MEM_CONFIG` | 설정 파일 경로 | 지원 |
| `XDG_CONFIG_HOME` | 설정 디렉터리 기준. systemd 유닛 디렉터리에도 적용 | 지원 (설정) |
| `VAULT_MEM_VAULT` | `vault` | 지원 |
| `VAULT_MEM_LOCALE` | `locale` (`en` \| `ko`) | 미지원 |
| `VAULT_MEM_LLM_URL` | `llm.url` | 미지원 |
| `VAULT_MEM_LLM_FALLBACK_URL` | `llm.fallbackUrl` | 미지원 |
| `VAULT_MEM_LLM_MODEL` | `llm.model` | 미지원 |
| `VAULT_MEM_LLM_API_KEY` | `llm.apiKey` | 미지원 |
| `VAULT_MEM_EMBED_ENABLED` | `embed.enabled`: `1/true/yes/on` 또는 `0/false/no/off` | 지원 (그 외 값은 모두 off) |
| `VAULT_MEM_EMBED_URL` | `embed.url` | 지원 |
| `VAULT_MEM_EMBED_MODEL` | `embed.model` | 지원 |
| `VAULT_MEM_EMBED_API_KEY` | `embed.apiKey` | 지원 |
| `VAULT_MEM_MONITOR_TOKEN` | `/api/*`에 토큰 요구 | 미지원 |
| `VAULT_MEM_MONITOR_PORT` | 단독 실행 `web-server.mjs`의 포트 전용. `vault-mem monitor`는 `--port` 사용 | 미지원 |
| `VAULT_MEM_MONITOR_HTML` | 대체 대시보드 HTML 파일 | 미지원 |

API 키 우선순위: `VAULT_MEM_*_API_KEY`, `apiKey`, `apiKeyEnv`가 가리키는 변수 순입니다. `ollama` 프로바이더는 키를 보내지 않습니다.

## 모니터 토큰

```bash
export VAULT_MEM_MONITOR_TOKEN="$(openssl rand -hex 24)"
vault-mem monitor
curl -H "Authorization: Bearer $VAULT_MEM_MONITOR_TOKEN" http://127.0.0.1:4173/api/status
# 또는: -H "X-Vault-Mem-Token: $VAULT_MEM_MONITOR_TOKEN"
```

토큰은 `/api/*`만 보호합니다. 서버가 `401`을 반환하면 내장 브라우저 대시보드가 토큰 입력란을 표시하고, 이후 `Authorization: Bearer <token>`으로 전송합니다. 토큰은 해당 탭의 `sessionStorage`에만 보관되며 **토큰 지우기**로 삭제합니다. Monitor MCP App은 영향을 받지 않습니다.

## 다중 엔드포인트 폴백 체인 (`llm.fallbacks[]`)

전역 설정에서 주 `llm` 엔드포인트 다음에 시도할 후보를 우선순위대로 나열합니다. 후보마다 프로바이더, 모델, 기본 URL을 다르게 지정할 수 있습니다.

```yaml
llm:
  provider: openai-compatible
  url: http://127.0.0.1:8010/v1
  model: primary-model
  probeTimeoutMs: 2000
  cooldownMs: 60000
  fallbacks:
    - id: node-a
      provider: ollama
      url: http://node-a.local:11434
      model: qwen2.5:7b
      timeoutMs: 45000
      maxInputChars: 24000
    - id: node-b
      provider: openai-compatible
      url: http://node-b.local:11434/v1
      model: qwen2.5:7b
      apiKey: ""
    - id: hosted
      enabled: true
      provider: openai-compatible
      url: https://api.example.com/v1
      model: hosted-model
      apiKeyEnv: HOSTED_LLM_API_KEY
```

| 필드 | 동작 |
| :--- | :--- |
| `id` | 상태 출력에 표시할 선택 항목입니다. 생략하면 ID를 생성합니다. |
| `enabled` | 기본값은 `true`입니다. `false`이면 후보에서 제외합니다. |
| `provider` | `openai-compatible` 또는 `ollama`입니다. 기본값은 주 프로바이더입니다. |
| `url` | HTTP(S) 기본 URL입니다. 생략하면 주 URL을 사용합니다. Ollama에는 네이티브 서버의 기본 URL을 사용합니다. |
| `model` | 기본값은 주 모델입니다. |
| `timeoutMs` | 양의 채팅 제한 시간(ms)입니다. 생략하면 주 엔드포인트의 값을 사용합니다. |
| `maxInputChars` | 메시지 전체 텍스트가 이 한도를 넘으면 해당 후보를 건너뜁니다. 생략하거나 `0`을 지정하면 무제한입니다. |
| `apiKeyEnv` / `apiKey` | OpenAI 호환 요청에 사용할 키가 담긴 환경 변수 이름 또는 키 값입니다. 환경 변수를 권장합니다. |

두 키 필드를 모두 생략하고 URL의 출처(origin)가 주 URL과 같을 때만 기본 API 키를 상속합니다. 출처는 스킴, 호스트, 포트로 결정됩니다. `apiKeyEnv` 없이 `apiKey: ""`를 지정하면 키 상속이 꺼지고 Bearer 키 없이 요청을 보냅니다. 볼트 콘텐츠가 요청 대상을 바꾸지 못하도록 볼트별 `vault-mem.yaml` 허용 목록에서 `llm.fallbacks`, 엔드포인트 URL, API 키를 제외합니다.

기존 `llm.fallbackUrl`, `llm.fallbackModel`, `VAULT_MEM_LLM_FALLBACK_URL`도 계속 사용할 수 있습니다. 기존 방식의 후보는 `llm.fallbacks[]` 뒤에 추가되며, 프로바이더, 정규화된 URL, 모델이 모두 같은 후보가 있으면 건너뜁니다.

## 프로바이더 레시피

### 무설정 (FTS5 전용)

`init`, `index`, `search`, `vault_note`는 설정 없이 동작합니다. LLM이 없다면 `nightly`가 처리할 세션 턴이 생기지 않도록 ingestor도 끄세요.

```yaml
ingestors:
  claudeCode: false
  antigravity: false
```

단, `raw/`에 컴파일되지 않은 파일이 있으면 `compile`(따라서 `nightly`)에는 여전히 LLM이 필요합니다.

### Ollama

```bash
ollama pull qwen2.5:7b
ollama pull nomic-embed-text
```

```yaml
llm:
  provider: ollama
  url: http://127.0.0.1:11434
  model: qwen2.5:7b
embed:
  enabled: true
  provider: ollama
  url: http://127.0.0.1:11434
  model: nomic-embed-text
```

`ollama` 프로바이더는 `/api/chat`, `/api/embed`, `/api/tags`를 사용하며 끝의 `/v1`은 제거합니다. 설정 후 `vault-mem index`를 실행하세요.

### OpenAI 호환

```yaml
llm:
  provider: openai-compatible
  url: https://api.example.com/v1
  model: your-chat-model
  fallbackModel: your-fallback-model
  apiKeyEnv: EXAMPLE_API_KEY
embed:
  enabled: true
  provider: openai-compatible
  url: https://api.example.com/v1
  model: your-embedding-model
  apiKeyEnv: EXAMPLE_API_KEY
```

사용하는 엔드포인트: `/chat/completions`(`json_schema` 응답 형식), `/embeddings`, `/models`.

원격 프로바이더는 데이터를 전달받습니다. `promote`와 `compile`은 비밀정보를 마스킹한 텍스트를 보냅니다. **임베딩은 위키 청크와 검색 질의를 그대로 보냅니다.** 스케줄 작업에서는 셸에 설정한 `apiKeyEnv` 변수가 보이지 않을 수 있습니다.

## `.vaultmemignore`

vault 루트에 `.vaultmemignore`를 둡니다.

```gitignore
# 주석
private/
wiki/drafts/**
*.secret.md
/raw/attachments
```

- `*`는 경로 한 구간 안에서, `**`는 여러 구간에 걸쳐, `?`는 한 글자와 일치합니다.
- `/`가 포함된 패턴은 vault 루트 기준이며, 없으면 모든 깊이에서 일치합니다.
- 디렉터리가 일치하면 하위 내용도 제외됩니다.
- `!` 부정 패턴은 **지원하지 않습니다**(해당 줄은 무시).
- ignore 파일이 심볼릭 링크면 읽지 않습니다.

인덱싱, `compile` 원본, `index.md` 생성, `lint`, 상태 집계, 자동 커밋 스테이징에 적용됩니다. `ingestors.markdownDirs`에는 적용되지 **않습니다**. 변경 후 `vault-mem index`를 실행해야 새로 제외한 페이지가 인덱스에서 빠집니다. 이미 Git에 커밋된 파일의 추적은 해제하지 않습니다.

## 비밀정보 마스킹

다음 항목은 `[REDACTED]`로 치환됩니다.

- PEM 개인 키, PuTTY 키 파일
- `Authorization: Bearer` 값, URL basic-auth 자격 증명
- JWT
- `sk-` 키
- GitHub 토큰(`ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_`, `github_pat_`), npm 토큰
- AWS access key ID, `AWS_SECRET_ACCESS_KEY` 대입문
- Google API 키, Slack 토큰

마스킹은 수집한 세션 턴과 Markdown 폴더, `recent-mem.md`, `promote`, `compile`, `vault_note`에 적용됩니다. 직접 작성한 페이지는 **수정하지 않으며** 인덱싱 시에도 마스킹하지 않습니다. CLI는 이메일 주소와 전화번호를 마스킹하지 않으며 이를 켜는 설정도 없습니다. 패턴 일치는 안전망일 뿐 보장이 아닙니다.
