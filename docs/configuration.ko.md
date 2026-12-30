# 설정 레퍼런스

[English](./configuration.md)

볼트, 모델 엔드포인트, 백그라운드 작업을 설정합니다. 설치와 명령 사용법은 [시작하기](./getting-started.ko.md), [CLI·MCP 레퍼런스](./cli-and-mcp.ko.md), [아키텍처](./architecture.ko.md)를 참고하세요.

## 설정 탐색 및 적용 우선순위

도식은 Node CLI에서 우선순위가 높은 항목부터 보여 줍니다. 환경 변수는 [환경 변수](#환경-변수) 표에 나온 설정에만 적용됩니다.

```mermaid
flowchart TD
  CLI["CLI 플래그 (최우선)"] --> ENV["환경 변수 오버라이드"]
  ENV --> VAULT["vault-mem.yaml (허용 필드)"]
  VAULT --> YAML["config.yaml"]
  YAML --> YML["config.yml"]
  YML --> JSON["config.json"]
  JSON --> DEFAULTS["내장 기본값"]
```

1. **전역 파일을 선택합니다.** `--config <path>`가 `VAULT_MEM_CONFIG`보다 우선합니다. 둘 다 없으면 `$XDG_CONFIG_HOME/vault-mem`에서, XDG가 설정되지 않았으면 `~/.config/vault-mem`에서 `config.yaml`, `config.yml`, `config.json` 순으로 처음 발견한 파일 하나를 읽습니다. 새 설정의 기본 파일 이름은 `config.yaml`입니다. 기존 JSON 파일도 계속 사용할 수 있습니다.
2. **볼트를 선택합니다.** `--vault <dir>`, `VAULT_MEM_VAULT`, 전역 파일의 `vault`, 내장 기본값 순으로 확인합니다. 경로 앞의 `~`는 홈 디렉터리로 확장하고, 상대 경로는 현재 작업 디렉터리를 기준으로 해석합니다.
3. **오버라이드를 적용합니다.** 선택한 볼트에서 `vault-mem.yaml`, `vault-mem.yml`, `.vault-mem/config.yaml` 순으로 처음 발견한 파일을 읽습니다. 허용 목록에 있고 파일에 명시한 필드만 전역 설정에 병합합니다. 지원하는 환경 변수와 해당 명령의 CLI 플래그가 그 위에 적용됩니다.

::: tip YAML 유효성 검사 및 자동완성
YAML 파일의 첫 줄에 아래 주석을 넣으면 YAML Language Server를 지원하는 편집기에서 스키마 안내를 받을 수 있습니다. 이 스키마는 전역 설정을 설명합니다. 볼트 파일을 편집할 때는 [볼트별 허용 목록](#볼트별-보안-경계)을 확인하세요.
```yaml
# yaml-language-server: $schema=https://raw.githubusercontent.com/BlueHeartsWorkShop/vault-mem/main/schemas/config.schema.json
```
:::

네이티브 바이너리 `vault-mem-mcp`도 같은 순서로 전역 파일을 찾으며 볼트별 오버라이드를 지원합니다. 네이티브 바이너리는 볼트 파일에 있는 `pipeline.compileMode`, `pipeline.compileMaxSteps`를 거부합니다. 두 클라이언트가 같은 볼트를 읽는다면 이 필드들은 전역 파일에 두세요.

## 운영 환경 레시피 {#프로바이더-레시피}

첫 세 탭 중 하나를 골라 전역 `config.yaml`에 저장하세요. 마지막 탭은 기존 볼트 루트의 `vault-mem.yaml`에 저장합니다. 여러 장치를 사용하는 예제에서는 LAN 주소와 모델 ID를 각 엔드포인트에 맞게 바꾸세요. 클라우드 예제에서는 vault-mem을 실행하는 프로세스에 `OPENAI_API_KEY`를 전달하세요.

::: code-group

```yaml [단일 로컬 (Ollama)]
vault: ~/wiki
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

```yaml [다중 장치 폴백 체인]
vault: ~/wiki
llm:
  provider: ollama
  url: http://192.168.1.50:11434
  model: qwen2.5:7b
  probeTimeoutMs: 2500
  cooldownMs: 60000
  fallbacks:
    - id: workstation
      provider: openai-compatible
      url: http://10.0.0.20:8010/v1
      model: Qwen2.5-14B-Instruct
      timeoutMs: 120000
    - id: local-mlx
      provider: openai-compatible
      url: http://127.0.0.1:8010/v1
      model: mlx-community/Qwen2.5-7B-Instruct-4bit
      timeoutMs: 120000
pipeline:
  compileMode: agent
```

```yaml [로컬 우선 + 클라우드 폴백]
vault: ~/wiki
llm:
  provider: ollama
  url: http://127.0.0.1:11434
  model: qwen2.5:7b
  fallbacks:
    - id: cloud
      provider: openai-compatible
      url: https://api.openai.com/v1
      model: gpt-4o-mini
      apiKeyEnv: OPENAI_API_KEY
      timeoutMs: 30000
```

```yaml [볼트별 vault-mem.yaml]
locale: ko
pipeline:
  compileMode: agent
  compileMaxSteps: 4
  supersedeMode: review
```

:::

- **단일 로컬.** `ollama pull qwen2.5:7b`, `ollama pull nomic-embed-text`를 실행하세요. `vault-mem index`로 임베딩을 포함한 검색 인덱스를 만듭니다.
- **다중 장치.** 엣지의 Ollama, OpenAI 호환 워크스테이션, 로컬 MLX 순으로 시도합니다. 두 OpenAI 호환 서버 모두 파이프라인에서 사용하는 구조화된 응답을 지원해야 합니다.
- **클라우드 폴백.** 폴백 체인이 클라우드 엔드포인트까지 도달하면 해당 서비스로 LLM 요청을 보냅니다. 서비스에 전송할 수 있는 볼트 콘텐츠에만 이 구성을 사용하세요.
- **볼트별 설정.** 이 예제는 Node CLI의 컴파일 에이전트에 최대 네 단계를 허용하고, 대체 제안을 검토 대기열에 추가합니다.

`vault-mem config path`로 파일 경로를 확인하고 `vault-mem config show`로 적용된 설정을 확인하세요. 모델 서버 없이 전문 검색을 사용하려면 임베딩을 끈 상태로 두세요. `init`, `index`, `search`, `vault_note`는 LLM 없이 실행할 수 있습니다. `raw/`에 컴파일되지 않은 소스가 있으면 `compile`에 LLM이 필요합니다.

## 필드 레퍼런스

표의 기본값은 설정 스키마 기준입니다. **미설정**은 스키마가 값을 채우지 않는다는 뜻이며, 이때의 런타임 동작은 비고에 적었습니다. 별도 범위가 없는 정수의 최댓값은 `9007199254740991`입니다. 볼트 오버라이드 허용 여부는 Node CLI 기준입니다.

### 최상위

| 키 | 타입 / 범위 | 기본값 | 볼트 오버라이드 | 비고 / 튜닝 |
| --- | --- | --- | --- | --- |
| `vault` | 문자열 | `~/vault-mem` | 불가 | 볼트 루트 디렉터리. |
| `locale` | `en` \| `ko` | `en` | 가능 | 현지화가 지원되는 생성 파일, 프롬프트, 상태 메시지의 언어. |
| `tokenizer` | `auto` \| `en` \| `latin` \| `ko` \| `cjk` | `auto` | 가능 | `auto`는 문자 체계를 감지합니다. `en`과 `latin`은 단어 단위로, `ko`는 한국어 어간과 바이그램으로, `cjk`는 한자와 가나 바이그램으로 처리합니다. 변경 후 `vault-mem index`로 전문 검색용 토큰을 다시 만드세요. 기존 임베딩은 유지됩니다. |
| `llm` | 객체 | `{}` | 허용 필드만 | 모델 프로바이더와 폴백 체인. 생략한 필드에는 아래 기본값이 적용됩니다. |
| `embed` | 객체 | `{}` | 허용 필드만 | 임베딩 프로바이더와 벡터 검색. 생략한 필드에는 아래 기본값이 적용됩니다. |
| `ingestors` | 객체 | `{}` | 허용 필드만 | 세션 및 Markdown 소스. 생략한 필드에는 아래 기본값이 적용됩니다. |
| `pipeline` | 객체 | `{}` | 허용 필드만 | 컴파일, 승격, Git 설정. 생략한 필드에는 아래 기본값이 적용됩니다. |
| `scheduler` | 객체 | `{}` | 불가 | 스케줄러 작업 설정. 생략한 필드에는 아래 기본값이 적용됩니다. |

### `llm`

| 키 | 타입 / 범위 | 기본값 | 볼트 오버라이드 | 비고 / 튜닝 |
| --- | --- | --- | --- | --- |
| `llm.provider` | `openai-compatible` \| `ollama` | `openai-compatible` | 불가 | 채팅 및 상태 확인에 사용할 API를 선택합니다. |
| `llm.url` | 문자열 | `http://127.0.0.1:11434/v1` | 불가 | API 기본 URL. Ollama는 네이티브 서버의 루트 URL을, OpenAI 호환 서버는 일반적으로 `/v1`로 끝나는 API 기본 URL을 사용합니다. |
| `llm.model` | 문자열 | `qwen2.5:7b` | 가능 | 주 엔드포인트에서 제공하는 모델 ID. |
| `llm.maxTokens` | 정수 ≥ 1 | 미설정 | 가능 | 스키마가 허용하는 필드입니다. 현재 Node 파이프라인은 출력 토큰 한도에 프로바이더의 요청 기본값을 사용합니다. |
| `llm.temperature` | 수, 0–1 | 미설정 | 가능 | 스키마가 허용하는 필드입니다. 현재 Node 파이프라인은 샘플링 온도에 프로바이더의 요청 기본값을 사용합니다. |
| `llm.timeoutMs` | 정수 ≥ 1 | `120000` | 가능 | 주 엔드포인트의 채팅 제한 시간(ms). |
| `llm.apiKeyEnv` | 문자열 | 미설정 | 불가 | 주 API 키가 들어 있는 환경 변수 이름. |
| `llm.apiKey` | 문자열 | 미설정 | 불가 | 주 API 키 값. `apiKeyEnv` 사용을 권장합니다. |
| `llm.fallbacks` | 객체 배열 | 미설정 | 불가 | 주 엔드포인트 이후 시도할 엔드포인트 목록입니다. 배열 순서대로 시도합니다. |
| `llm.fallbackUrl` | 문자열 | 미설정 | 불가 | 기존 방식의 폴백 기본 URL. 이 값을 생략하고 폴백 모델을 지정하면 주 URL을 사용합니다. `llm.fallbacks` 사용을 권장합니다. |
| `llm.fallbackModel` | 문자열 | 미설정 | 불가 | 기존 방식의 폴백 모델. 이 값을 생략하고 폴백 URL을 지정하면 주 모델을 사용합니다. |
| `llm.maxInputChars` | 정수 ≥ 0 | 미설정 | 불가 | 주 엔드포인트에 보낼 메시지 본문의 총 문자 수 한도. 생략하거나 `0`으로 설정하면 제한이 없습니다. |
| `llm.probeTimeoutMs` | 정수 ≥ 1 | 미설정 | 불가 | 엔드포인트 상태 확인 제한 시간. 런타임 기본값은 `2000`ms입니다. |
| `llm.cooldownMs` | 정수 ≥ 0 | 미설정 | 불가 | 뒤에 시도할 수 있는 후보가 있을 때 실패한 후보를 건너뛰는 시간입니다. 런타임 기본값은 `60000`ms입니다. `0`이면 대기 시간을 적용하지 않습니다. |

### `llm.fallbacks[]`

활성화된 항목을 배열 순서대로 시도한 뒤, 설정되어 있다면 기존 방식의 폴백을 시도합니다. 프로바이더, 정규화한 URL, 모델이 모두 같은 엔드포인트는 중복 제거합니다. 체인에서 시도할 수 있는 마지막 엔드포인트에는 상태 확인이나 재시도 대기 시간이 요청을 막지 않습니다.

| 키 | 타입 / 범위 | 기본값 | 볼트 오버라이드 | 비고 / 튜닝 |
| --- | --- | --- | --- | --- |
| `id` | 비어 있지 않은 문자열 | 미설정 | 불가 | 상태 표시에 쓰는 이름. 생략했거나 중복되면 `fallback-1`과 같은 ID를 자동으로 부여합니다. |
| `key` | 비어 있지 않은 문자열 | 미설정 | 불가 | 스키마가 허용하는 필드입니다. 런타임에서 엔드포인트를 식별하려면 `id`를 사용하세요. |
| `enabled` | 불리언 | `true` | 불가 | `false`로 설정하면 체인에서 제외합니다. |
| `provider` | `openai-compatible` \| `ollama` | 미설정 | 불가 | 생략하면 주 프로바이더를 사용합니다. |
| `url` | HTTP(S) URL 문자열 | 미설정 | 불가 | 생략하면 주 URL을 사용합니다. 서버나 API 형식이 달라지면 URL을 지정하세요. |
| `model` | 비어 있지 않은 문자열 | 미설정 | 불가 | 생략하면 주 모델을 사용합니다. |
| `apiKeyEnv` | 문자열 | 미설정 | 불가 | 이 엔드포인트의 API 키가 들어 있는 환경 변수 이름. |
| `apiKey` | 문자열 | 미설정 | 불가 | API 키 값. `apiKeyEnv` 없이 `""`를 지정하면 동일 출처에서도 키를 상속하지 않습니다. |
| `maxRetries` | 정수 ≥ 0 | `0` | 불가 | 다음 엔드포인트로 넘어가기 전에 같은 fallback 엔드포인트에서 수행할 추가 채팅 재시도 횟수입니다. |
| `timeoutMs` | 정수 ≥ 1 | 미설정 | 불가 | 채팅 제한 시간(ms). 생략하면 `llm.timeoutMs`(기본 `120000`)를 상속합니다. 모델을 처음 로드하거나 추론이 느릴 때 값을 늘리세요. |
| `enableTimeout` | 불리언 | `true` | 불가 | `false`로 설정하면 이 fallback 엔드포인트의 채팅 요청 제한 시간을 비활성화합니다. 헬스 프로브는 계속 `probeTimeoutMs`를 사용합니다. |
| `maxInputChars` | 정수 ≥ 0 | 미설정 | 불가 | 메시지 본문의 총 문자 수가 한도를 넘으면 이 엔드포인트를 건너뜁니다. 생략하거나 `0`을 지정하면 제한이 없습니다. |

### `embed`

| 키 | 타입 / 범위 | 기본값 | 볼트 오버라이드 | 비고 / 튜닝 |
| --- | --- | --- | --- | --- |
| `embed.enabled` | 불리언 | `false` | 가능 | 인덱싱과 벡터 검색에 임베딩을 사용합니다. |
| `embed.provider` | `openai-compatible` \| `ollama` | `openai-compatible` | 불가 | `llm.provider`와 별도로 임베딩 API를 선택합니다. |
| `embed.url` | 문자열 | `http://127.0.0.1:11434/v1` | 불가 | 임베딩 API의 기본 URL. |
| `embed.model` | 문자열 | `nomic-embed-text` | 가능 | 모델을 변경하면 다음 `vault-mem index` 실행 시 임베딩을 다시 생성합니다. |
| `embed.dimensions` | 정수 ≥ 1 | 미설정 | 가능 | 스키마가 허용하는 필드입니다. Node 임베딩 프로바이더는 서버가 반환한 벡터 차원을 사용합니다. |
| `embed.minSimilarity` | 수, 0–1 | `0.42` | 가능 | 벡터 검색의 최소 코사인 유사도. 값을 높이면 관련성이 낮은 결과가 걸러집니다. |
| `embed.timeoutMs` | 정수 ≥ 1 | 미설정 | 가능 | 스키마가 허용하는 필드입니다. 현재 Node 프로바이더는 자체 요청 기본값인 `60000`ms를 사용합니다. |
| `embed.apiKeyEnv` | 문자열 | 미설정 | 불가 | 임베딩 API 키가 들어 있는 환경 변수 이름. |
| `embed.apiKey` | 문자열 | 미설정 | 불가 | 임베딩 API 키 값. `apiKeyEnv` 사용을 권장합니다. |

### `ingestors`

| 키 | 타입 / 범위 | 기본값 | 볼트 오버라이드 | 비고 / 튜닝 |
| --- | --- | --- | --- | --- |
| `ingestors.claudeCode` | 불리언 | `true` | 가능 | Claude Code 세션 기록을 읽습니다. |
| `ingestors.antigravity` | 불리언 | `true` | 가능 | Antigravity 세션 기록을 읽습니다. |
| `ingestors.codex` | 불리언 | 미설정 | 가능 | 스키마가 허용하는 필드입니다. 현재 Node CLI에는 Codex 세션 수집기가 없습니다. |
| `ingestors.claudeDesktop` | 불리언 | 미설정 | 가능 | 스키마가 허용하는 필드입니다. 현재 Node CLI에는 Claude Desktop 세션 수집기가 없습니다. |
| `ingestors.markdownDirs` | 문자열 배열 | `[]` | 불가 | 추가 Markdown 소스 디렉터리. 경로 앞의 `~`는 홈 디렉터리로 확장합니다. |

### `pipeline`

| 키 | 타입 / 범위 | 기본값 | 볼트 오버라이드 | 비고 / 튜닝 |
| --- | --- | --- | --- | --- |
| `pipeline.supersedeMode` | `review` \| `auto` | `review` | 가능 | `review`는 대체 제안을 검토 대기열에 추가합니다. `auto`는 유효한 대체를 컴파일 중에 적용합니다. |
| `pipeline.maxTurnsPerBatch` | 정수 ≥ 1 | `200` | 가능 | 승격 배치당 최대 턴 수. 배치가 모델의 컨텍스트 한도를 넘으면 값을 낮추세요. |
| `pipeline.maxPagesPerSource` | 정수 ≥ 1 | `4` | 가능 | 소스 하나를 컴파일할 때 작성할 최대 위키 페이지 수. |
| `pipeline.compileMode` | `single` \| `agent` | `single` | 가능 | `single`은 소스마다 구조화된 요청을 한 번 보냅니다. `agent`는 정해진 단계 안에서 볼트를 조회할 수 있습니다. 4B–8B 모델은 `single`로 시작하고, 14B–30B 모델에서 볼트 조회가 결과를 개선한다면 `agent`를 사용해 보세요. |
| `pipeline.compileMaxSteps` | 정수, 1–6 | `3` | 가능 | `agent` 모드의 최대 단계 수. 4B–8B 모델에서 `agent`를 쓴다면 2–3단계, 14B–30B 모델은 3–4단계로 시작하세요. 늘어난 응답 시간만큼 결과가 좋아질 때 6단계까지 올리세요. |
| `pipeline.nightHour` | 정수, 0–23 | `3` | 가능 | 매일 `nightly` 실행이 가능한 6시간 구간의 현지 시작 시각. 자정까지 6시간이 남지 않았다면 자정에 끝납니다. |
| `pipeline.weekHour` | 정수, 0–23 | `4` | 가능 | 일요일 `weekly` 실행이 가능한 6시간 구간의 현지 시작 시각. 자정까지 6시간이 남지 않았다면 자정에 끝납니다. |
| `pipeline.autoPromoteThreshold` | 정수 ≥ 0 | `30` | 가능 | `tick`이 자동 승격을 실행하는 데 필요한 최소 대기 턴 수. `0`이면 자동 승격을 끕니다. |
| `pipeline.autoPromoteCooldownMinutes` | 정수 ≥ 0 | `60` | 가능 | 자동 승격 실행 사이의 최소 대기 시간(분). |
| `pipeline.gitAutoCommit` | 불리언 | `false` | 불가 | `sync`와 `weekly` 중 커밋 대상 변경분을 자동으로 커밋합니다. |
| `pipeline.gitAutoPush` | 불리언 | `false` | 불가 | 자동 커밋 단계에서 push를 수행합니다. `gitAutoCommit`이 필요합니다. |

### `scheduler`

| 키 | 타입 / 범위 | 기본값 | 볼트 오버라이드 | 비고 / 튜닝 |
| --- | --- | --- | --- | --- |
| `scheduler.label` | 문자열 | `dev.vault-mem.tick` | 불가 | OS 작업 식별자. 스케줄러 어댑터는 이름이 `[A-Za-z0-9._-]+`에 맞는지 검사합니다. |
| `scheduler.intervalSeconds` | 정수 ≥ 1 | `900` | 불가 | 스케줄러의 `tick` 실행 간격. launchd는 최소 60초를 사용합니다. systemd와 Windows는 가장 가까운 분으로 반올림하며 최소 1분을 사용합니다. |

## 볼트별 보안 경계 {#볼트별-보안-경계}

::: warning 볼트 파일에서는 허용 목록의 필드만 변경할 수 있습니다
차단되었거나 알 수 없는 키가 있으면 볼트 오버라이드의 유효성 검사가 실패합니다. 엔드포인트, 자격 증명, 추가 수집 디렉터리, Git 자동화, OS 스케줄링은 신뢰할 수 있는 전역 설정에 두세요. 로더는 설정 파일의 심볼릭 링크를 거부하며 파일 크기를 1 MiB로 제한합니다.
:::

아래 표는 Node CLI 기준입니다. 허용 열에 없는 키는 모두 차단됩니다.

| 섹션 | 허용 | 차단 |
| --- | --- | --- |
| 최상위 | `locale`, `tokenizer`, 그리고 `llm`, `embed`, `ingestors`, `pipeline`에서 아래에 명시한 필드 | `vault`, `scheduler`, 알 수 없는 섹션 |
| `llm` | `model`, `maxTokens`, `temperature`, `timeoutMs` | `provider`, `url`, `fallbackUrl`, `fallbackModel`, `fallbacks`와 그 하위 항목 전체, `apiKey`, `apiKeyEnv`, `maxInputChars`, `probeTimeoutMs`, `cooldownMs` |
| `embed` | `enabled`, `model`, `dimensions`, `minSimilarity`, `timeoutMs` | `provider`, `url`, `apiKey`, `apiKeyEnv` |
| `ingestors` | `claudeCode`, `antigravity`, `codex`, `claudeDesktop` | `markdownDirs` |
| `pipeline` | `supersedeMode`, `maxTurnsPerBatch`, `maxPagesPerSource`, `compileMode`, `compileMaxSteps`, `nightHour`, `weekHour`, `autoPromoteThreshold`, `autoPromoteCooldownMinutes` | `gitAutoCommit`, `gitAutoPush` |
| `scheduler` | — | 모든 필드 |

## 비밀정보와 환경 변수 참조

전역 설정에 `apiKeyEnv: OPENAI_API_KEY`를 지정하고 vault-mem 프로세스의 환경에 키를 전달하세요. 예약 작업에도 해당 작업의 프로세스 환경에 변수를 설정해야 합니다. 현재 로더는 `apiKey: env:OPENAI_API_KEY`를 API 키 값으로 그대로 사용합니다.

- **주 LLM과 임베딩.** 일반적인 Node CLI 실행에서는 값이 비어 있지 않은 `VAULT_MEM_LLM_API_KEY` 또는 `VAULT_MEM_EMBED_API_KEY`를 먼저 사용합니다. 다음 순서는 각 설정의 `apiKey`, `apiKeyEnv`가 가리키는 환경 변수입니다.
- **폴백.** 키 필드 중 하나라도 있으면 엔드포인트별 자격 증명을 사용하며, 값이 비어 있지 않은 `apiKey`가 우선합니다. 두 필드를 모두 생략하면 스킴, 호스트, 포트가 같은 출처에서만 주 API 키를 상속합니다. 기존 방식의 폴백도 동일 출처 규칙을 따릅니다.
- **프로바이더.** OpenAI 호환 클라이언트는 키가 설정되어 있으면 Bearer 인증을 사용합니다. 네이티브 Ollama 클라이언트는 API 키 없이 요청을 보냅니다. `promote`와 `compile`은 알려진 비밀정보 패턴을 마스킹한 뒤 원문을 전송합니다. 원격 임베딩 서버에는 위키 청크와 검색 질의를 그대로 전송합니다.

`vault-mem init`은 URL과 모델 등 환경 변수로 덮어쓴 값을 저장할 수 있습니다. `VAULT_MEM_LLM_API_KEY`와 `VAULT_MEM_EMBED_API_KEY`로 전달한 키는 저장 대상에서 제외합니다. Node CLI는 설정 파일을 `0600` 모드로 기록합니다.

### 환경 변수 {#환경-변수}

| 변수 | Node CLI 동작 | 네이티브 MCP |
| --- | --- | --- |
| `VAULT_MEM_CONFIG` | 전역 설정 파일을 지정합니다. | 지원 |
| `XDG_CONFIG_HOME` | 설정 디렉터리와 systemd 사용자 유닛 디렉터리의 기준 경로를 지정합니다. | 설정 디렉터리 |
| `VAULT_MEM_VAULT` | `vault`를 덮어씁니다. | 지원 |
| `VAULT_MEM_LOCALE` | `locale`을 `en` 또는 `ko`로 덮어씁니다. | — |
| `VAULT_MEM_LLM_URL` | `llm.url`을 덮어씁니다. | — |
| `VAULT_MEM_LLM_MODEL` | `llm.model`을 덮어씁니다. | — |
| `VAULT_MEM_LLM_FALLBACK_URL` | `llm.fallbackUrl`을 덮어씁니다. | — |
| `VAULT_MEM_LLM_API_KEY` | `llm.apiKey`를 덮어씁니다. | — |
| `VAULT_MEM_EMBED_ENABLED` | `embed.enabled`를 덮어씁니다. 앞뒤 공백을 제거하고 대소문자를 구분하지 않으며 `1/true/yes/on`, `0/false/no/off`를 받습니다. 그 외의 값은 기존 설정을 유지합니다. | 지원. 인식하지 못하는 값은 임베딩을 끕니다. |
| `VAULT_MEM_EMBED_URL` | `embed.url`을 덮어씁니다. | 지원 |
| `VAULT_MEM_EMBED_MODEL` | `embed.model`을 덮어씁니다. | 지원 |
| `VAULT_MEM_EMBED_API_KEY` | `embed.apiKey`를 덮어씁니다. | 지원 |
| `VAULT_MEM_MONITOR_TOKEN` | 모니터의 `/api/*` 경로에 토큰 인증을 요구합니다. | — |
| `VAULT_MEM_MONITOR_PORT` | 단독 실행 `web-server.mjs`의 포트를 지정합니다. `vault-mem monitor`에서는 `--port`를 사용하세요. | — |
| `VAULT_MEM_MONITOR_HTML` | 사용할 대시보드 HTML 파일을 지정합니다. | — |

## 설정 CLI 명령어

| 명령어 | 동작 |
| --- | --- |
| `vault-mem config path [--json]` | 선택한 전역 및 볼트 설정 경로와 각 파일의 존재 여부를 보여 줍니다. |
| `vault-mem config show [--json]` | 적용된 설정을 기본적으로 YAML로 출력합니다. API 키 값과 URL의 사용자 인증 정보(userinfo)를 가립니다. |
| `vault-mem config migrate [--keep-json] [--dry-run] [--json]` | 기존 JSON을 YAML로 변환하고 기본적으로 원본 이름을 `config.json.bak`으로 바꿉니다. `--keep-json`은 원본을 유지하고 `--dry-run`은 작업을 미리 보여 줍니다. 대상 YAML이 있으면 변환을 건너뜁니다. |
| `vault-mem config init-vault [--vault <dir>] [--force]` | 기존 볼트의 루트에 주석이 있는 `vault-mem.yaml` 템플릿을 작성합니다. `--force`를 주면 기존 파일을 교체합니다. |
| `vault-mem config schema` | 전역 설정의 JSON Schema를 출력합니다. |

`vault-mem config migrate --dry-run`으로 변환 작업을 미리 확인하세요. `VAULT_MEM_CONFIG`가 원본 JSON을 가리키면 변환 후 새 YAML 경로로 바꾸세요.

## 모니터 토큰 {#모니터-토큰}

```bash
export VAULT_MEM_MONITOR_TOKEN="$(openssl rand -hex 24)"
vault-mem monitor
curl -H "Authorization: Bearer $VAULT_MEM_MONITOR_TOKEN" http://127.0.0.1:4173/api/status
# 또는: -H "X-Vault-Mem-Token: $VAULT_MEM_MONITOR_TOKEN"
```

토큰은 `/api/*`만 보호합니다. 서버가 `401`을 반환하면 내장 브라우저 대시보드가 토큰 입력란을 표시하고, 이후 `Authorization: Bearer <token>`으로 전송합니다. 토큰은 해당 탭의 `sessionStorage`에만 보관되며 **토큰 지우기**로 삭제합니다. Monitor MCP App은 영향을 받지 않습니다.

## `.vaultmemignore`

볼트 루트에 `.vaultmemignore`를 둡니다.

```gitignore
# 주석
private/
wiki/drafts/**
*.secret.md
/raw/attachments
```

- `*`는 경로 한 구간 안에서, `**`는 여러 구간에 걸쳐, `?`는 한 글자와 일치합니다.
- `/`가 포함된 패턴은 볼트 루트 기준이며, 없으면 모든 깊이에서 일치합니다.
- 디렉터리가 일치하면 하위 내용도 제외됩니다.
- `!` 부정 패턴은 **지원하지 않습니다**(해당 줄은 무시).
- ignore 파일이 심볼릭 링크면 읽지 않습니다.

인덱싱, `compile` 원본, `index.md` 생성, `lint`, 상태 집계, 자동 커밋 스테이징에 적용됩니다. `ingestors.markdownDirs`에는 적용되지 **않습니다**. 변경 후 `vault-mem index`를 실행해야 새로 제외한 페이지가 인덱스에서 빠집니다. 이미 Git에 커밋된 파일의 추적은 해제하지 않습니다.

## 비밀정보 마스킹 {#비밀정보-마스킹}

다음 항목은 `[REDACTED]`로 치환됩니다.

- PEM 개인 키, PuTTY 키 파일
- `Authorization: Bearer` 값, URL basic-auth 자격 증명
- JWT
- `sk-` 키
- GitHub 토큰(`ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_`, `github_pat_`), npm 토큰
- AWS access key ID, `AWS_SECRET_ACCESS_KEY` 대입문
- Google API 키, Slack 토큰

마스킹은 수집한 세션 턴과 Markdown 폴더, `recent-mem.md`, `promote`, `compile`, `vault_note`에 적용됩니다. 직접 작성한 페이지는 **수정하지 않으며** 인덱싱 시에도 마스킹하지 않습니다. CLI는 이메일 주소와 전화번호를 마스킹하지 않으며 이를 켜는 설정도 없습니다. 패턴 일치는 안전망일 뿐 보장이 아닙니다.
