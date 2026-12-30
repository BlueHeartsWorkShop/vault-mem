---
description: vault-mem의 검색, 모델 연결, 잠금, 컴파일, 설정, 스케줄러, 인덱스 복구 문제를 진단합니다.
---

# 트러블슈팅 · 운영

[English](./troubleshooting.md)

vault-mem v0.6.1의 Node CLI에서 시작하세요. 문제가 발생한 명령과 같은 환경에서 두 명령을 실행하세요. 문제가 발생한 명령에 `--config`와 `--vault`를 지정했다면 같은 인수를 사용합니다. 변경하기 전에 실제로 선택된 볼트와 적용된 설정부터 비교하세요.

```sh
vault-mem status --json
vault-mem config show
```

```mermaid
flowchart TD
    A["vault-mem status --json과 vault-mem config show"] --> B{"어떤 증상이 있나요?"}
    B -->|"검색이 키워드 모드로 동작함"| K["1. vectorError, modelMismatch, 벡터 생성 현황 확인"]
    B -->|"LLM에 연결할 수 없거나 응답이 느림"| L["2. 엔드포인트 상태, 타임아웃, 쿨다운 확인"]
    B -->|"Another vault-mem job is already running."| J["3. 작업 잠금과 검토 잠금 확인"]
    B -->|"에이전트 컴파일이 느리거나 페이지를 쓰지 않음"| C["4. 대기 소스, 단계 한도, 이벤트 확인"]
    B -->|"볼트 설정이 적용되지 않거나 검증 실패"| V["5. 볼트별 설정 허용 목록 확인"]
    B -->|"예약된 tick이 실행되지 않거나 다른 볼트를 사용함"| S["6. 예약 작업 등록 상태와 실행 명령 확인"]
    B -->|"SQLite 오류 또는 인덱스 전체 초기화가 필요함"| R["7. 검색 데이터베이스 재구축"]
```

::: tip 진단 결과를 공유하기 전에
`config show`는 API 키를 가립니다. 상태, 설정, 검색 결과, 로그에는 엔드포인트 주소, 경로, 노트 일부가 남을 수 있습니다. 공개 채널에 올리기 전에 비공개 값을 제거하세요.
:::

## 1. 검색이 키워드 전용으로 전환됨

```sh
vault-mem search "deployment rollback" --json
vault-mem status --json
```

- **`mode: "keyword"`이며 임베딩이 꺼져 있음.** `embed.enabled: false`일 때는 정상 동작입니다. 하이브리드 검색이 필요할 때만 임베딩을 켜세요.
- **`vectorError`.** 쿼리의 벡터 처리 단계에서 발생한 오류를 읽으세요. 적용된 설정에서 임베딩 공급자, 엔드포인트, 인증 정보, 모델을 확인합니다. 상태 출력에서 `embed`를 확인하고, 엔드포인트를 복구한 뒤 `vault-mem index`를 실행하여 누락된 벡터를 채우세요.
- **`modelMismatch: true`.** 설정된 `embed.model`이 저장된 모델과 다릅니다. 새 엔드포인트와 모델을 사용할 수 있게 되면 임베딩을 켠 상태로 `vault-mem index`를 실행하세요. 모델 변경을 감지하면 이전 벡터를 지우고 새 모델로 청크를 임베딩합니다. Markdown과 기존 키워드 인덱스는 유지할 수 있습니다.

::: tip 벡터가 채워졌는지 확인
`searchDb.embedModel`을 확인하고 `searchDb.embeddedChunks`를 `searchDb.chunks`와 비교하세요. 임베딩에 실패해도 인덱싱은 계속될 수 있습니다. `.vault-mem/events.jsonl`의 `sync` 이벤트에서 `Embedding failed`를 찾아보세요. 인덱싱이 성공하면 비어 있지 않은 검색어로 다시 검색해 `mode: "hybrid"`를 확인하세요. 하이브리드 모드만으로는 모든 청크에 벡터가 있다고 판단할 수 없습니다.
:::

## 2. LLM 엔드포인트에 연결할 수 없거나 타임아웃·쿨다운이 발생함

1. `vault-mem monitor`를 실행하고 출력된 주소를 여세요. 공급자 상태를 `vault-mem status --json`의 출력과 비교합니다. 체인이 활성화된 경우 `llm.chain[]`에서 후보별 `online`, `modelReachable`, `onCooldown`, `error`를 확인하세요. 단일 공급자에 직접 연결하는 경우 `llm`을 확인합니다.
2. 작업을 실행하는 환경에서 엔드포인트에 연결할 수 있는지, 설정한 모델 이름이 실제 제공 모델과 일치하는지, 필요한 인증 정보를 사용할 수 있는지 확인하세요. 엔드포인트가 온라인이어도 해당 모델은 사용 불가 상태일 수 있습니다. 예약 실행에서만 실패한다면 스케줄러의 실행 환경을 확인하세요.
3. 정상 동작하는 엔드포인트가 상태 검사에 계속 늦게 응답한다면 전역 `config.yaml`에서 `llm.probeTimeoutMs`(기본값 2,000ms)를 조정하세요. 생성 요청이 타임아웃된다면 기본 엔드포인트는 `llm.timeoutMs`, 폴백은 해당 항목의 `llm.fallbacks[].timeoutMs`를 조정하세요.
4. 체인에서 채팅 요청이 실패하면 해당 후보에 `llm.cooldownMs`(기본값 60,000ms)의 쿨다운이 적용됩니다. 원인을 해결한 뒤 같은 공급자 인스턴스에서 재시도할 때는 쿨다운이 끝날 때까지 기다리세요. 입력 한도를 만족하는 마지막 후보는 상태 검사 실패나 쿨다운 중에도 시도할 수 있습니다.

::: details 새 상태 조회에 쿨다운이 표시되지 않을 수 있는 이유
쿨다운과 도달 가능 여부 캐시는 공급자 인스턴스별로 메모리에 저장됩니다. CLI 상태 명령과 Monitor는 각자의 공급자 인스턴스로 현재 상태를 검사하므로 별도의 컴파일이나 스케줄러 프로세스에서 진행 중인 쿨다운이 공유되지 않습니다. 실패한 작업의 터미널 또는 스케줄러 출력과 관련 오류 이벤트도 확인하세요.
:::

## 3. 이미 다른 vault-mem 작업이 실행 중임

1. `vault-mem status --json`을 실행해 `jobLock.active`, `jobLock.stale`, `jobLock.pid`, `jobLock.command`를 확인하세요. 잠금 소유자가 실행 중이면 끝날 때까지 기다리거나 작업을 시작한 도구에서 정상 종료하세요.
2. 실제로 선택된 볼트의 `.vault-mem/job.lock/`에서 `owner-*.json`(또는 이전 형식인 `owner.json`)을 확인하세요. 검토 내용을 변경하는 작업이라면 상태 출력에 표시되지 않는 `.vault-mem/review.lock/`도 확인하세요. 기록된 PID, 명령, 시각을 실행 중인 프로세스와 대조합니다. macOS나 Linux에서는 `ps -p <PID> -o pid,lstart,args`의 `<PID>`를 기록된 번호로 바꿔 실행하세요. Windows에서는 작업 관리자의 세부 정보 탭에서 PID를 확인하세요.
3. 소유 프로세스가 종료되면 원래 명령을 다시 실행하세요. 잠금을 획득할 때 일반적으로 만료된 소유자 파일과 비어 있거나 손상된 잠금 디렉터리가 정리됩니다. 소유자가 없는 것으로 확인된 잠금이 남아 있다면 예약 작업을 일시 중지하고 볼트에 쓸 수 있는 다른 vault-mem 프로세스를 종료하세요. 잠금을 보유한 프로세스가 없음을 다시 확인한 뒤 해당 잠금 디렉터리만 `.vault-mem/` 밖으로 옮기고 재시도하세요. 재시도가 성공하면 예약 실행을 재개하세요.

::: warning 실행 중인 쓰기 작업 보호
경과 시간이 길다는 이유만으로 잠금이 만료됐다고 판단할 수 없습니다. 소유자가 종료됐는지 확인할 수 없거나 쓰기 작업이 여전히 실행 중일 가능성이 있다면 잠금을 그대로 두세요.
:::

## 4. 에이전트 컴파일이 느리거나 페이지를 쓰지 않음

```sh
vault-mem compile --agent --dry-run
vault-mem compile --agent --max-steps 2
vault-mem compile --single
```

1. 먼저 드라이런을 실행하세요. 페이지를 쓰거나 LLM을 호출하지 않고 새로 추가되거나 변경된 소스를 보여줍니다. 대기 소스가 없다면 새 소스를 선택하거나 해당 원본 노트를 보완한 뒤 다음 드라이런에서 목록에 표시되는지 확인하세요.
2. 소스를 처리했는데 페이지를 쓰지 않았다면 `.vault-mem/events.jsonl`에서 최신 `job: "compile"` 이벤트의 `data.sources`, `data.pages`, `data.mode`, `data.toolCalls`를 확인하세요. 모델이 빈 `pages` 배열로 작업을 끝낼 수 있으며, 기존 대상 페이지가 이미 대체됐다면 건너뜁니다. 페이지를 쓰지 않아도 처리된 소스의 해시가 기록될 수 있어 내용이 같은 상태로 다시 실행하면 건너뛸 수 있습니다. 직접 실행한 CLI의 출력에서 실패 여부를 확인하고, 예약 컴파일의 경우 `nightly` 또는 `auto-promote` 오류 이벤트를 찾아보세요.
3. 실행이 느리다면 대표적인 대기 소스로 `--max-steps 2`를 시험하세요. 선택한 한도를 계속 사용하려면 `pipeline.compileMaxSteps`를 설정하세요. 최종 생성 단계를 포함해 1~6 범위이며 기본값은 3입니다. 소스마다 별도의 반복 과정이 실행됩니다.
4. 입력이 한도를 넘었다는 오류가 나오면 `llm.maxInputChars`와 `llm.fallbacks[]`의 입력 한도를 확인하세요. 이 한도를 넘으면 프롬프트를 줄이지 않고 해당 엔드포인트를 건너뜁니다. 단계 수를 낮추면 도구에서 가져와 누적되는 맥락을 줄일 수 있습니다. 모델이 프롬프트를 처리할 수 있을 때만 해당 엔드포인트의 한도를 높이거나, 처리할 수 있는 폴백을 설정하세요.
5. 도구 호출에 드는 시간을 구분하고 싶다면 대기 소스에 `compile --single`을 사용하거나 이후 실행에 `pipeline.compileMode: single`을 적용하세요. 에이전트 모드를 한 단계로 실행하면 중간 조회는 생략되고 에이전트의 최종 단계 프롬프트는 그대로 사용됩니다.

::: tip 같은 조건에서 실행 결과 비교
컴파일이 성공하면 소스 해시가 기록되며 페이지를 쓰거나 병합할 수 있습니다. 공정하게 비교하려면 테스트 볼트에서 동등한 대기 소스를 사용하고 작성된 페이지, 도구 호출 수, 소요 시간을 비교하세요.
:::

## 5. 볼트별 설정 키가 적용되지 않음

```sh
vault-mem config path
vault-mem config show
```

1. 선택된 전역 설정 파일과 볼트 설정 파일을 확인하세요. 볼트별 설정은 `vault-mem.yaml`, `vault-mem.yml`, `.vault-mem/config.yaml` 순서에서 처음 발견한 파일을 사용합니다.
2. `tokenizer`, `embed.enabled`, `pipeline.compileMaxSteps`처럼 허용된 키를 `vault-mem.yaml`에 두세요. 허용 목록은 볼트가 모델 요청의 목적지를 바꾸거나 인증 정보를 설정하지 못하도록 제한합니다. 목록 밖의 키가 있으면 Node CLI에서 검증 오류가 발생합니다. 두 명령이 모두 실패한다면 선택된 볼트 설정 파일에서 오류에 표시된 키를 확인하세요.
3. 허용되지 않는 키를 볼트 파일에서 제거하고 엔드포인트 URL, 폴백 항목, `llm.apiKeyEnv`, `embed.apiKeyEnv` 등의 인증 설정을 선택된 전역 `config.yaml`로 옮기세요. 참조하는 환경 변수는 vault-mem을 실행하는 프로세스에 설정하세요. `config show`로 적용된 설정을 확인하고, 허용된 값이 여전히 다르면 환경 변수가 덮어쓰는지 확인하세요. [설정](./configuration.ko.md)

## 6. 스케줄러가 실행되지 않거나 잘못된 Node 또는 볼트를 사용함

1. 등록된 작업의 설정을 사용해 `vault-mem schedule status`를 실행하고 `backend`, `label`, `loaded`, `state`를 확인하세요. 작업이 등록돼 있어도 실행할 일이 없으면 `tick`이 `nothing due`를 출력하고 정상 종료할 수 있습니다. `runtime.schedule`에서 작업 결과를 확인하고 현재 시각이 설정된 일간·주간 실행 구간에 해당하는지 확인하세요. [설정](./configuration.ko.md)
2. 등록된 명령과 운영체제 스케줄러의 실행 출력을 확인하세요. Node와 CLI가 여전히 해당 위치에 있는지, 인수가 의도한 설정 파일과 볼트를 가리키는지, 실행 환경에서 필요한 환경 변수를 사용할 수 있는지 확인합니다.
3. 사용할 Node 설치로 전환한 뒤 `node -p "process.execPath"`로 확인하세요. 의도한 `vault-mem` 설치를 사용해 예약 작업을 다시 등록합니다. 설치 시 실행 중인 Node 실행 파일, 해석된 CLI 진입점, 명시한 `--config`와 `--vault` 인수가 기록됩니다. 예시의 값을 실제 설정 파일과 볼트 디렉터리로 바꾸세요. 레이블이 변경됐다면 신규 등록 전에 기존 설정으로 원래 레이블의 작업을 제거하세요.

```sh
vault-mem schedule remove --config "<CONFIG_FILE>" --vault "<VAULT_DIR>"
vault-mem schedule install --config "<CONFIG_FILE>" --vault "<VAULT_DIR>"
vault-mem schedule status --config "<CONFIG_FILE>" --vault "<VAULT_DIR>"
```

::: details 운영체제별 스케줄러 확인 방법
- **macOS(launchd).** 작업을 설치한 로그인 세션에서 LaunchAgent의 래퍼를 확인하고, `StandardOutPath`와 `StandardErrorPath`에 지정된 `tick.log`를 살펴보세요.
- **Linux(systemd).** `systemctl --user list-timers`로 타이머를 확인하고, `systemctl --user cat <LABEL>.service`에서 `ExecStart`를, `journalctl --user -u <LABEL>.service`에서 출력을 확인하세요. `<LABEL>`은 설정된 레이블로 바꿉니다.
- **Windows(Task Scheduler).** 해당 작업의 동작, 마지막 실행 결과, 기록을 확인하세요. 동작에 지정된 실행 프로그램과 인수, 실행 계정을 확인합니다.
:::

## 7. 검색 데이터베이스를 처음부터 다시 만들기

::: warning SQLite 파일만 초기화
Markdown, 설정, 파이프라인 상태, 검토 대기열은 보존하세요. 검색 데이터베이스는 Markdown에서 파생됩니다. 삭제하면 쿼리 임베딩 캐시도 초기화됩니다.
:::

1. `vault-mem config show`로 볼트를 확인하세요. 예약 실행을 일시 중지하고 진행 중인 작업이 끝날 때까지 기다린 뒤, Monitor, 인덱스를 사용하는 MCP 클라이언트, 볼트의 SQLite에 읽거나 쓰는 기타 프로세스를 종료하세요.
2. 확인한 볼트에서 `.vault-mem/search.db`를 제거하세요. 모든 연결을 닫은 뒤에도 `.vault-mem/search.db-wal`이나 `.vault-mem/search.db-shm`이 남아 있다면 데이터베이스와 함께 제거하세요. 원래 상태로 되돌릴 수 있도록 백업하려면 데이터베이스와 남아 있는 보조 파일을 볼트 밖의 백업 폴더로 함께 옮기세요.
3. 같은 볼트와 설정으로 `vault-mem index`를 실행하세요. `wiki/` 아래의 인덱싱 대상 Markdown으로 인덱스를 다시 만들고, 임베딩이 켜져 있으면 청크를 임베딩합니다. v0.6.1에서 `index`는 `sync`와 같은 작업을 실행합니다. `recent-mem.md`가 갱신되며 Git 자동화가 켜져 있으면 커밋이나 푸시가 발생할 수 있으므로 실행 전에 설정을 확인하세요.
4. `vault-mem status --json`에서 `searchDb.pages`, `searchDb.chunks`를 확인하고, 임베딩이 켜져 있다면 `searchDb.embeddedChunks`도 확인하세요. 내용이 알려진 위키 페이지의 용어를 검색한 뒤 클라이언트를 다시 열고 예약 실행을 재개하세요. [아키텍처](./architecture.ko.md)
