# @blueheartsworkshop/vault-mem

[![npm 버전](https://img.shields.io/npm/v/@blueheartsworkshop/vault-mem)](https://www.npmjs.com/package/@blueheartsworkshop/vault-mem)
[![MIT 라이선스](https://img.shields.io/badge/License-MIT-blue.svg)](../../LICENSE)

[English](./README.md) · [GitHub에서 보기](https://github.com/BlueHeartsWorkShop/vault-mem/tree/main/packages/cli)

`vault-mem` CLI는 로컬 Markdown 저장소를 만들고 인덱싱합니다. SQLite FTS5 키워드 검색과 선택적 벡터 검색을 지원하며, stdio MCP로 메모리 도구를 제공합니다.

## 설치 및 검색

Node.js 22.13.0 이상이 필요합니다. 빈 디렉터리에서 예제를 실행합니다. 예제 저장소 경로와 인덱싱 설정은 별도 설정 파일에 저장됩니다.

```sh
npm install -g @blueheartsworkshop/vault-mem
vault-mem help

printf '%s\n' '{"ingestors":{"claudeCode":false,"antigravity":false}}' > demo-config.json
vault-mem init --config ./demo-config.json --vault ./demo-vault --no-git
printf '# 첫 노트\n\n검색 인덱스는 SQLite FTS5를 사용합니다.\n' > demo-vault/wiki/howto/first-note.md
vault-mem index --config ./demo-config.json
vault-mem search "SQLite" --config ./demo-config.json --k 5
```

`index`와 `sync`는 같은 파이프라인을 실행합니다. 기본 설정에서는 지원되는 로컬 AI 세션 기록을 읽어 비밀값을 가린 발췌문을 `recent-mem.md`에 씁니다. 예제에서는 두 수집기를 모두 끕니다. `wiki/` 아래의 문서를 수정했다면 `index`를 다시 실행합니다.

## MCP 클라이언트 연결

클라이언트 명령으로 `vault-mem`, 인자로 `mcp`를 지정합니다. 예제 저장소를 사용하려면 클라이언트 인자 목록에 `--config`와 `demo-config.json`의 절대 경로를 차례로 추가합니다.

| 도구 | 기능 |
| --- | --- |
| `vault_search` | 인덱싱된 문서를 검색합니다. |
| `vault_index` | 저장소 개요와 최근 메모리를 읽습니다. |
| `vault_note` | 비밀값을 가린 노트를 `raw/remote/`에 저장합니다. |

기본 설정을 사용할 때는 `vault-mem setup claude --dry-run`으로 등록 내용을 확인한 뒤 `--dry-run` 없이 실행해 등록합니다. 설정 명령은 `antigravity`와 `cursor`도 지원합니다.

`vault-mem monitor --port 4173`을 실행하면 `http://127.0.0.1:4173`에서 로컬 웹 대시보드를 열 수 있습니다. 예제 저장소를 보려면 `--config ./demo-config.json`을 추가합니다.

[시작하기](../../docs/getting-started.ko.md) · [CLI 및 MCP 레퍼런스](../../docs/cli-and-mcp.ko.md) · [설정](../../docs/configuration.ko.md)
