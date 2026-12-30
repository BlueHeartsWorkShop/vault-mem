# @blueheartsworkshop/vault-mem-monitor

[![npm version](https://img.shields.io/npm/v/@blueheartsworkshop/vault-mem-monitor)](https://www.npmjs.com/package/@blueheartsworkshop/vault-mem-monitor)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

[English](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/packages/monitor/README.md) · [GitHub에서 보기](https://github.com/BlueHeartsWorkShop/vault-mem/tree/main/packages/monitor)

vault-mem용 로컬 상태 대시보드(**Vault Mem Console**, React 19 + Meta Astryx 기반)입니다. 프로바이더 상태, 스케줄러와 작업 잠금 상태, 저장소 및 `search.db` 통계, Git 상태, 최근 이벤트를 보여줍니다. 대시보드와 MCP App에서 유지보수 작업, 검색 테스트, `pendingSupersede` 검토 직행 링크도 지원합니다.

Monitor는 동일한 선언형 설정을 사용합니다. 검색 순서는 `config.yaml` → `config.yml` → `config.json`이며, 볼트별 `vault-mem.yaml`에서 허용된 항목을 재정의할 수 있습니다.

## 설치

Node.js 22.13.0 이상이 필요합니다.

```sh
npm install @blueheartsworkshop/vault-mem-monitor
```

웹 대시보드를 시작하려면 CLI 패키지를 사용하세요.

```sh
npm install --global @blueheartsworkshop/vault-mem
vault-mem monitor --port 4173
```

`http://127.0.0.1:4173`을 여세요. 웹 서버는 루프백 호스트만 허용하며 루프백 `Host`와 `Origin` 헤더를 검증합니다.

## CLI 브리지 전송 방식

v0.7.0부터 웹 UI와 MCP App은 기본적으로 `vault-mem` CLI 서브프로세스로 볼트 작업을 실행합니다. 이 패키지에는 CLI가 포함되지 않으므로 함께 설치하세요.

```sh
npm install --global @blueheartsworkshop/vault-mem
```

| 변수 | 효과 |
| :--- | :--- |
| `VAULT_MEM_BIN` | 실행할 Node `vault-mem` CLI 실행 파일 경로입니다. Rust `vault-mem-mcp` 바이너리를 지정하지 마세요. |
| `VAULT_MEM_MONITOR_TRANSPORT=in-process` | 서브프로세스 없이 `@blueheartsworkshop/vault-mem-core`를 직접 호출합니다. |

`VAULT_MEM_BIN`이 없으면 Monitor는 워크스페이스 또는 설치된 CLI 패키지를 찾고, 이어서 `PATH`와 일반적인 bin 디렉터리의 `vault-mem`을 찾습니다. 찾지 못하면 전송 방식을 바꾸지 않고 요청이 오류로 끝납니다. MCP 클라이언트는 셸 환경 변수를 물려받지 않을 수 있으므로 클라이언트의 서버 항목에 설정하세요.

## MCP App 서버

패키지 디렉터리에서 번들 stdio 서버를 실행할 수 있습니다.

```sh
node --no-warnings ./node_modules/@blueheartsworkshop/vault-mem-monitor/dist/mcp-server.mjs
```

MCP 클라이언트에는 절대 패키지 경로를 설정하세요. 공개 도구는 다음과 같습니다.

- `open_vault_monitor` — 대시보드 UI를 열고 Markdown 상태 요약을 반환합니다.
- `vault_status_snapshot` — 인라인 상태 카드와 Markdown 요약을 반환합니다.

대시보드는 앱 전용 도구 `app_get_status`, `app_run_action`, `app_search`, `vault_reviews`, `vault_review_decide`, `vault_pages`, `vault_page_status`를 사용합니다. `app_run_action`에는 `sync`, `index`, `lint`, `nightly`를 사용할 수 있습니다. 대화형 UI에는 MCP Apps 지원이 필요합니다.

패키지에는 다음 위치의 플러그인 번들도 포함됩니다.

- `dist/plugins/claude`
- `dist/plugins/antigravity`
- `dist/plugins/codex`
- `dist/plugins/orca`

## 앱별 설정

`vault-mem setup <claude|antigravity|codex|orca>`는 코어 `vault-mem` MCP 서버(검색·노트)를 등록합니다. Vault Mem Console 대시보드는 위의 플러그인 번들로 추가합니다.

### Antigravity

`dist/plugins/antigravity` 디렉터리를 플러그인으로 설치한 뒤, 사이드 패널에서 Vault Mem Console을 열어 달라고 요청하세요.

### Claude Code / Claude Desktop

Claude Code는 `claude --plugin-dir <절대 경로>/dist/plugins/claude`로 번들을 불러옵니다. Claude Desktop은 설정 파일의 `mcpServers`에 `node --no-warnings <절대 경로>/dist/mcp-server.mjs`를 실행하는 `vault-mem-monitor` 항목을 추가하세요. 그런 다음 vault monitor를 열어 달라고 요청합니다.

### Codex App

`dist/plugins/codex`를 로컬 플러그인으로 추가하세요. 사용 중인 Codex 버전에서 불러오지 못하면 `~/.codex/config.toml`에 다음을 추가합니다.

```toml
[mcp_servers.vault-mem-monitor]
command = "node"
args = ["--no-warnings", "<절대 경로>/dist/mcp-server.mjs"]
```

### Orca

`vault-mem monitor`를 실행하고 Orca 내장 브라우저 패널에서 `http://127.0.0.1:4173`을 여세요. MCP로 연결하려면 `dist/plugins/orca/orca-mcp.json`의 서버 경로를 절대 경로로 바꿔 사용합니다.

## 라이브러리 API

```js
import {
  createMonitorMcpServer,
  createMonitorWebServer,
  getVaultStatus,
  runMonitorAction,
  searchMonitorVault,
  startMonitorWebServer,
} from "@blueheartsworkshop/vault-mem-monitor";

const status = await getVaultStatus();
console.log(status.health);

const { server, url } = await startMonitorWebServer({ port: 4173 });
console.log(url);
```

`createMonitorWebServer()`는 시작하지 않고 HTTP 서버를 만들고, `startMonitorWebServer()`는 서버를 시작한 뒤 서버·URL·선택된 포트를 반환합니다. `createMonitorMcpServer()`는 MCP App 서버를 만듭니다.

## API 토큰

웹 `/api/*` 경로에 bearer 토큰을 요구하려면 `VAULT_MEM_MONITOR_TOKEN`을 설정합니다.

```sh
export VAULT_MEM_MONITOR_TOKEN="$(openssl rand -hex 24)"
vault-mem monitor

curl -H "Authorization: Bearer $VAULT_MEM_MONITOR_TOKEN" \
  http://127.0.0.1:4173/api/status
```

`X-Vault-Mem-Token` 헤더도 사용할 수 있습니다.

[CLI 및 MCP 참조](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/cli-and-mcp.ko.md) · [설정](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/configuration.ko.md) · [아키텍처](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/architecture.ko.md)
