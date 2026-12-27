# @blueheartsworkshop/vault-mem-monitor

[![npm version](https://img.shields.io/npm/v/@blueheartsworkshop/vault-mem-monitor)](https://www.npmjs.com/package/@blueheartsworkshop/vault-mem-monitor)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

[English](./README.md) · [GitHub에서 보기](https://github.com/BlueHeartsWorkShop/vault-mem/tree/main/packages/monitor)

vault-mem용 로컬 상태 대시보드입니다. 프로바이더 상태, 스케줄러와 작업 잠금 상태, 저장소 및 `search.db` 통계, Git 상태, 최근 이벤트를 보여줍니다. 대시보드와 MCP App에서 유지보수 작업과 검색 테스트도 지원합니다.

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

## MCP App 서버

패키지 디렉터리에서 번들 stdio 서버를 실행할 수 있습니다.

```sh
node --no-warnings ./node_modules/@blueheartsworkshop/vault-mem-monitor/dist/mcp-server.mjs
```

MCP 클라이언트에는 절대 패키지 경로를 설정하세요. 공개 도구는 다음과 같습니다.

- `open_vault_monitor` — 대시보드 UI를 열고 Markdown 상태 요약을 반환합니다.
- `vault_status_snapshot` — 인라인 상태 카드와 Markdown 요약을 반환합니다.

대시보드는 앱 전용 도구 `app_get_status`, `app_run_action`, `app_search`를 사용합니다. `app_run_action`에는 `sync`, `index`, `lint`, `nightly`를 사용할 수 있습니다. 대화형 UI에는 MCP Apps 지원이 필요합니다.

패키지에는 다음 위치의 플러그인 번들도 포함됩니다.

- `dist/plugins/claude`
- `dist/plugins/antigravity`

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

[CLI 및 MCP 참조](../../docs/cli-and-mcp.md) · [설정](../../docs/configuration.md) · [아키텍처](../../docs/architecture.md)
