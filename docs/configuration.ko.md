# 설정 레퍼런스

[English](./configuration.md)

함께 보기: [시작하기](./getting-started.ko.md) · [CLI·MCP 레퍼런스](./cli-and-mcp.ko.md) · [아키텍처](./architecture.ko.md)

## 적용 순서

### 설정 파일 위치

1. `--config <path>` (Node CLI 전용)
2. `VAULT_MEM_CONFIG`
3. `$XDG_CONFIG_HOME/vault-mem/config.json`
4. `~/.config/vault-mem/config.json`

파일은 하나만 읽습니다. 파일이 없거나 비어 있으면 모두 기본값을 사용합니다. 잘못된 JSON이나 값은 오류입니다.

### 값 우선순위 (높은 순)

1. CLI 플래그 (`--vault`)
2. 환경 변수
3. `config.json`
4. 내장 기본값

`vault`와 `ingestors.markdownDirs`의 앞쪽 `~`는 확장됩니다. 상대 경로 `vault`는 현재 디렉터리를 기준으로 해석되므로 절대 경로나 `~` 경로를 권장합니다.

`vault-mem init`은 URL·모델 같은 환경 변수 오버라이드까지 반영된 설정을 저장합니다. `VAULT_MEM_*_API_KEY`에서 읽은 API 키는 저장하지 **않습니다**. 파일은 `0600` 권한으로 기록되며, 대상이 심볼릭 링크면 거부합니다.

## 스키마와 기본값

| 키 | 타입 | 기본값 | 비고 |
| :--- | :--- | :--- | :--- |
| `vault` | string | `~/vault-mem` | vault 디렉터리 |
| `locale` | `en` \| `ko` | `en` | 생성 파일, 프롬프트, 상태 표시 언어 |
| `tokenizer` | `auto` \| `en` \| `latin` \| `ko` \| `cjk` | `auto` | `auto`: 감지한 문자 체계별 규칙. `en`/`latin`: 단어 단위만. `ko`: 한국어 어간 추출·bigram. `cjk`: 한자·가나 bigram. 변경 후 `vault-mem index` 실행 (임베딩은 유지) |
| `llm.provider` | `openai-compatible` \| `ollama` | `openai-compatible` | |
| `llm.url` | string | `http://127.0.0.1:11434/v1` | 기본 URL |
| `llm.model` | string | `qwen2.5:7b` | |
| `llm.fallbackModel` | string | 없음 | `openai-compatible` 전용. 429/503/507, 메모리·타임아웃 오류, 잘못된 JSON일 때 사용 |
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
| `pipeline.autoPromoteThreshold` | 0 이상 정수 | `30` | `tick` 중 `auto-promote`를 실행할 대기 턴 임계값 (`0`이면 비활성화) |
| `pipeline.autoPromoteCooldownMinutes` | 0 이상 정수 | `60` | `auto-promote` 실행 간 최소 쿨다운(분) |
| `scheduler.label` | string | `dev.vault-mem.tick` | 영문, 숫자, `.`, `_`, `-` |
| `scheduler.intervalSeconds` | 양의 정수 | `900` | launchd는 최소 60, systemd·Windows는 분 단위로 반올림 |

### 전체 예시

```json
{
  "vault": "~/vault-mem",
  "locale": "ko",
  "tokenizer": "auto",
  "llm": {
    "provider": "openai-compatible",
    "url": "http://127.0.0.1:11434/v1",
    "model": "qwen2.5:7b",
    "timeoutMs": 120000
  },
  "embed": {
    "enabled": false,
    "provider": "openai-compatible",
    "url": "http://127.0.0.1:11434/v1",
    "model": "nomic-embed-text",
    "minSimilarity": 0.42
  },
  "ingestors": {
    "claudeCode": true,
    "antigravity": true,
    "markdownDirs": []
  },
  "pipeline": {
    "maxTurnsPerBatch": 200,
    "maxPagesPerSource": 4,
    "nightHour": 3,
    "weekHour": 4,
    "gitAutoCommit": false,
    "gitAutoPush": false,
    "supersedeMode": "review",
    "autoPromoteThreshold": 30,
    "autoPromoteCooldownMinutes": 60
  },
  "scheduler": {
    "label": "dev.vault-mem.tick",
    "intervalSeconds": 900
  }
}
```

## 환경 변수

| 변수 | 덮어쓰는 값 / 효과 | 네이티브 바이너리 |
| :--- | :--- | :--- |
| `VAULT_MEM_CONFIG` | 설정 파일 경로 | 지원 |
| `XDG_CONFIG_HOME` | 설정 디렉터리 기준. systemd 유닛 디렉터리에도 적용 | 지원 (설정) |
| `VAULT_MEM_VAULT` | `vault` | 지원 |
| `VAULT_MEM_LOCALE` | `locale` (`en` \| `ko`) | 미지원 |
| `VAULT_MEM_LLM_URL` | `llm.url` | 미지원 |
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

## 프로바이더 레시피

### 무설정 (FTS5 전용)

`init`, `index`, `search`, `vault_note`는 설정 없이 동작합니다. LLM이 없다면 `nightly`가 처리할 세션 턴이 생기지 않도록 ingestor도 끄세요.

```json
{ "ingestors": { "claudeCode": false, "antigravity": false } }
```

단, `raw/`에 컴파일되지 않은 파일이 있으면 `compile`(따라서 `nightly`)에는 여전히 LLM이 필요합니다.

### Ollama

```bash
ollama pull qwen2.5:7b
ollama pull nomic-embed-text
```

```json
{
  "llm": { "provider": "ollama", "url": "http://127.0.0.1:11434", "model": "qwen2.5:7b" },
  "embed": {
    "enabled": true,
    "provider": "ollama",
    "url": "http://127.0.0.1:11434",
    "model": "nomic-embed-text"
  }
}
```

`ollama` 프로바이더는 `/api/chat`, `/api/embed`, `/api/tags`를 사용하며 끝의 `/v1`은 제거합니다. 설정 후 `vault-mem index`를 실행하세요.

### OpenAI 호환

```json
{
  "llm": {
    "provider": "openai-compatible",
    "url": "https://api.example.com/v1",
    "model": "your-chat-model",
    "fallbackModel": "your-fallback-model",
    "apiKeyEnv": "EXAMPLE_API_KEY"
  },
  "embed": {
    "enabled": true,
    "provider": "openai-compatible",
    "url": "https://api.example.com/v1",
    "model": "your-embedding-model",
    "apiKeyEnv": "EXAMPLE_API_KEY"
  }
}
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
