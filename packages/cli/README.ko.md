# @blueheartsworkshop/vault-mem

[![npm version](https://img.shields.io/npm/v/@blueheartsworkshop/vault-mem)](https://www.npmjs.com/package/@blueheartsworkshop/vault-mem)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

[English](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/packages/cli/README.md) · [GitHub에서 보기](https://github.com/BlueHeartsWorkShop/vault-mem/tree/main/packages/cli)

`vault-mem` CLI는 로컬 Markdown 저장소를 초기화하고, 인덱싱과 유지보수 파이프라인을 실행하며, SQLite FTS5와 선택적 임베딩으로 검색하고, MCP stdio 서버를 제공하며, MCP 클라이언트를 등록하고, 로컬 대시보드를 실행합니다.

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

`index`는 동기화 파이프라인을 실행하고 SQLite 인덱스를 다시 만듭니다. `sync`는 같은 파이프라인의 별칭입니다. 구조화된 출력을 위해 `search`에 `--json`을 사용할 수 있습니다.

## 명령어

```text
vault-mem install [<dir> | --vault <dir>] [--locale en|ko]
vault-mem uninstall [--keep-config] [--remove-vault] [--remove-global] [--dry-run] [--json]
vault-mem init [<dir> | --vault <dir>] [--locale en|ko]
vault-mem config <path|show|migrate|init-vault|schema>
vault-mem search <query> [--k 5] [--exclude-superseded] [--full] [--json]
vault-mem toc [--filter <keyword>] [--json]
vault-mem note <title> [--project <name>] [--content <text> | --file <path> | stdin] [--json]
vault-mem pages [--status <active|superseded|deprecated|all>] [--category <cat>] [--json]
vault-mem page <wiki/path.md> [--json]
vault-mem index | sync
vault-mem promote [--dry-run]
vault-mem compile [--dry-run] [--agent | --single] [--max-steps <1..6>]
vault-mem lint [--report]
vault-mem nightly | weekly | tick
vault-mem status [--json]
vault-mem supersede <wiki/path.md> [--by <target>] [--json]
vault-mem restore <wiki/path.md> [--json]
vault-mem mcp
vault-mem context
vault-mem setup <claude|antigravity|cursor> [--dry-run]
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

이 서버는 `vault_search`, `vault_index`, `vault_note`를 제공합니다. `vault-mem setup claude --dry-run`, `vault-mem setup antigravity --dry-run`, `vault-mem setup cursor --dry-run`으로 등록을 미리 볼 수 있으며, `--dry-run`을 빼면 MCP 항목을 기록합니다.

## 대시보드

```sh
vault-mem monitor --port 4173
```

`http://127.0.0.1:4173`을 여세요. 수신 주소는 루프백 호스트로 제한됩니다.

[시작하기](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/getting-started.ko.md) · [CLI 및 MCP 참조](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/cli-and-mcp.ko.md) · [설정](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/configuration.ko.md)
