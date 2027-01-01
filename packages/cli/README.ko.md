# @blueheartsworkshop/vault-mem

[![npm version](https://img.shields.io/npm/v/@blueheartsworkshop/vault-mem)](https://www.npmjs.com/package/@blueheartsworkshop/vault-mem)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

[English](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/packages/cli/README.md) · [GitHub에서 보기](https://github.com/BlueHeartsWorkShop/vault-mem/tree/main/packages/cli)

`vault-mem` 패키지는 vault-mem의 올인원 배포본입니다. CLI, 통합 MCP stdio 서버(지식 도구 + 인터랙티브 대시보드 UI), 코어 라이브러리(`@blueheartsworkshop/vault-mem/core`), 로컬 웹 모니터, 범용 `vault-mem` 스킬이 포함된 에이전트 플러그인 번들(`antigravity`, `claude`, `codex`, `orca`)을 하나로 제공합니다.

## 설치

Node.js 22.13.0 이상이 필요합니다.

```sh
npm install --global @blueheartsworkshop/vault-mem
vault-mem help
```

## 생성, 인덱싱 및 검색

```sh
vault-mem init ./demo-vault --locale ko --no-git
mkdir -p demo-vault/wiki/howto
printf '# 첫 번째 노트\n\n검색 인덱스는 SQLite FTS5를 사용합니다.\n' > demo-vault/wiki/howto/first-note.md
VAULT_MEM_VAULT="$PWD/demo-vault" vault-mem index
VAULT_MEM_VAULT="$PWD/demo-vault" vault-mem search "SQLite" --k 5
```

`index`는 동기화 파이프라인을 실행하고 SQLite 인덱스를 다시 만듭니다. `sync`는 같은 파이프라인의 별칭입니다. 구조화된 출력을 위해 `search`에 `--json`을 사용할 수 있습니다(대기 중인 대체 제안이 있는 활성 결과에는 `pendingSupersede` 알림이 포함됩니다).

## v0.10.0의 새 기능

- **검색 범위 지정.** `--project`, `--category`, `--tag`, `--since YYYY-MM-DD`로 결과를 필터링합니다. `search.projectBoost`로 현재 프로젝트의 검색 결과에 가중치를 줄 수 있습니다.
- **위키링크 그래프.** SQLite에 나가는 링크와 백링크를 인덱싱합니다. `vault-mem page <wiki/path.md> --links`로 두 종류의 링크를 확인할 수 있습니다. 에이전트 모드의 `compile`은 `get_backlinks`로 백링크를 따라갑니다.
- **시간 기반 유효성.** 프런트매터에 `valid_until`, `review_after`, `verified_at`을 기록합니다. `vault-mem lint`는 유효기간이 지났거나 재검토가 필요한 페이지를 검토 큐에 추가합니다. `search.recencyDecay`를 켜면 최근 지식에 더 높은 가중치를 줍니다.
- **점진적 정보 공개.** Node와 Rust CLI에서는 `search --compact`를, 각 MCP 서버의 `vault_search`에서는 `compact: true`를 사용하세요. `vault-mem timeline <wiki/path.md>` 또는 Node MCP 도구 `vault_timeline`으로 페이지 이력을 확인합니다.
- **Core ↔ Archival 연동.** `vault-mem offload <file>`로 `MEMORY.md`나 `CLAUDE.md`의 섹션을 볼트로 옮길 때의 diff를 미리 봅니다. `--apply`는 `0600` 권한으로 백업한 뒤 변경을 적용합니다. 원본 파일은 `--restore <backup-file> --apply`로 복원합니다.
- **지식 공백과 재정렬.** `vault-mem gaps`와 Monitor Overview의 Knowledge Gaps 카드에서 결과가 없거나 신뢰도가 낮은 검색어를 확인합니다. `search.rerank.enabled`를 켜고 `llm` 또는 `http` 프로바이더를 선택해 검색 결과를 재정렬할 수 있습니다.

## 명령어

```text
vault-mem install [<dir> | --vault <dir>] [--locale en|ko] [--no-plugin]
vault-mem uninstall [--keep-config] [--remove-vault] [--remove-global] [--dry-run] [--json]
vault-mem init [<dir> | --vault <dir>] [--locale en|ko]
vault-mem config <path|show|migrate|init-vault|schema>
vault-mem search <query> [--k 5] [--project <name>] [--category <cat>] [--tag <tag>]
                 [--since <YYYY-MM-DD>] [--compact] [--exclude-superseded] [--full] [--json]
vault-mem toc [--filter <keyword>] [--json]
vault-mem note <title> [--project <name>] [--content <text> | --file <path> | stdin] [--json]
vault-mem pages [--status <active|superseded|deprecated|all>] [--category <cat>] [--json]
vault-mem page <wiki/path.md> [--links | --raw] [--json]
vault-mem timeline <wiki/path.md> [--limit <1..100>] [--json]
vault-mem offload <file> [--apply | --dry-run]
vault-mem offload <file> --restore <backup-file> [--apply | --dry-run]
vault-mem gaps [--limit <1..100>] [--dismiss <query> | --clear] [--json]
vault-mem index | sync
vault-mem promote [--dry-run]
vault-mem compile [--dry-run] [--agent | --single] [--max-steps <1..6>]
vault-mem review [list | approve <id|--all> | dismiss <id>] [--json]
vault-mem lint [--report]
vault-mem nightly | weekly | tick
vault-mem status [--json]
vault-mem supersede <wiki/path.md> [--by <target>] [--json]
vault-mem restore <wiki/path.md> [--json]
vault-mem mcp
vault-mem context
vault-mem setup <claude|antigravity|cursor|codex|orca> [--dry-run]
vault-mem plugin <list|path|install|uninstall> [antigravity|claude|codex|orca|auto|all] [--dry-run] [--json]
vault-mem schedule <install|remove|status>
vault-mem monitor [--port 4173]
```

설정을 읽는 명령에는 `--config <path>`를 사용할 수 있습니다. `init`은 `--vault <dir>` 또는 위치 인자 디렉터리를 지원합니다.

## 설정

새 전역 설정 파일의 기본 이름은 `config.yaml`입니다. 기본 검색 순서는 `config.yaml` → `config.yml` → 기존 `config.json`입니다. 볼트 루트의 `vault-mem.yaml`에서는 허용 목록에 있는 설정만 재정의할 수 있습니다. 기존 JSON 설정을 YAML로 변환하려면 `vault-mem config migrate`를 실행하세요.

## MCP

stdio 서버는 다음 명령으로 실행합니다.

```sh
vault-mem mcp
```

이 단일 서버 프로세스는 지식 도구(`vault_search`, `vault_index`, `vault_note`, `vault_timeline`)와 Monitor UI 도구(`open_vault_monitor`, `vault_status_snapshot`, `ui://vault-mem/dashboard.html` MCP App 리소스)를 함께 제공합니다. `vault-mem setup claude --dry-run`, `vault-mem setup antigravity --dry-run`, `vault-mem setup cursor --dry-run`으로 등록을 미리 볼 수 있으며, `--dry-run`을 빼면 MCP 항목을 기록합니다.

## 에이전트 플러그인

번들된 `vault-mem` 플러그인(통합 MCP 서버 + 대시보드 UI + 범용 `vault-mem` 스킬)을 CLI로 직접 관리할 수 있습니다.

```sh
vault-mem plugin list
vault-mem plugin path antigravity
vault-mem plugin install antigravity
vault-mem plugin uninstall antigravity
```

Claude Code는 `claude --plugin-dir "$(vault-mem plugin path claude)"`로 실행하거나 `~/.claude/plugins/vault-mem`에 설치할 수 있습니다.

## 대시보드

```sh
vault-mem monitor --port 4173
```

`http://127.0.0.1:4173`을 열어 React 19 + Astryx 기반 **Vault Mem Console**(라이트/다크 테마, 반응형 사이드패널 레이아웃, `pendingSupersede` 검토 직행 링크 지원)을 사용하세요. 수신 주소는 루프백 호스트로 제한됩니다.

[시작하기](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/getting-started.ko.md) · [CLI 및 MCP 참조](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/cli-and-mcp.ko.md) · [설정](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/configuration.ko.md)
