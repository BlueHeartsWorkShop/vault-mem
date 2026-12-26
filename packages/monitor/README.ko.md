# @blueheartsworkshop/vault-mem-monitor

[![npm 버전](https://img.shields.io/npm/v/@blueheartsworkshop/vault-mem-monitor)](https://www.npmjs.com/package/@blueheartsworkshop/vault-mem-monitor)
[![MIT 라이선스](https://img.shields.io/badge/License-MIT-blue.svg)](../../LICENSE)

[English](./README.md) · [GitHub에서 보기](https://github.com/BlueHeartsWorkShop/vault-mem/tree/main/packages/monitor)

vault-mem 모니터입니다. 하나의 대시보드를 MCP App 또는 로컬 웹 페이지로 사용합니다. 프로바이더 상태, 스케줄러와 작업 잠금, 저장소 및 `search.db` 통계, Git 상태, 최근 이벤트를 보여 줍니다. 유지보수 작업 실행과 검색 테스트도 할 수 있습니다.

## 웹 대시보드

Node.js 22.13.0 이상이 필요합니다. [`vault-mem` CLI](../cli/README.ko.md)로 실행하는 방법이 가장 간단합니다.

```sh
npm install -g @blueheartsworkshop/vault-mem
vault-mem monitor --port 4173
```

`http://127.0.0.1:4173`을 엽니다. 서버는 루프백 주소만 허용하며, `Host`나 `Origin` 헤더가 루프백이 아닌 요청은 거부합니다.

## MCP App

```sh
npm install @blueheartsworkshop/vault-mem-monitor
```

MCP 클라이언트에 번들된 stdio 서버를 절대 경로로 지정합니다.

```json
{
  "mcpServers": {
    "vault-mem-monitor": {
      "command": "node",
      "args": ["--no-warnings", "/path/to/project/node_modules/@blueheartsworkshop/vault-mem-monitor/dist/mcp-server.mjs"]
    }
  }
}
```

| 도구 | 기능 |
| --- | --- |
| `open_vault_monitor` | 대시보드를 열고 Markdown 상태 요약을 반환합니다. |
| `vault_status_snapshot` | 인라인 상태 카드를 표시하고 Markdown 요약을 반환합니다. |

대시보드가 내부에서 사용하는 앱 전용 도구(`app_get_status`, `app_run_action`, `app_search`)도 있습니다. 대시보드를 표시하려면 MCP Apps를 지원하는 클라이언트가 필요합니다. 서버는 vault-mem 설정 파일과 환경 변수를 읽습니다.

## 플러그인 번들

패키지에는 자체 완결형 플러그인 폴더가 들어 있습니다.

| 클라이언트 | 패키지 안의 폴더 |
| --- | --- |
| Claude Code | `dist/plugins/claude` |
| Antigravity | `dist/plugins/antigravity` |

예를 들어 Claude Code 플러그인을 한 세션에만 불러오려면 다음과 같이 실행합니다.

```sh
claude --plugin-dir ./node_modules/@blueheartsworkshop/vault-mem-monitor/dist/plugins/claude
```

## API 토큰

`VAULT_MEM_MONITOR_TOKEN`을 설정하면 `/api/*` 요청에 토큰이 필요합니다.

```sh
export VAULT_MEM_MONITOR_TOKEN="$(openssl rand -hex 24)"
vault-mem monitor
```

같은 값을 설정한 다른 셸에서 다음과 같이 호출합니다.

```sh
curl -H "Authorization: Bearer $VAULT_MEM_MONITOR_TOKEN" http://127.0.0.1:4173/api/status
```

`X-Vault-Mem-Token` 헤더도 사용할 수 있습니다. 내장 웹 페이지는 API가 `401`을 반환하면 토큰 입력란을 표시합니다. 토큰은 해당 탭의 `sessionStorage`에만 보관되며 **토큰 지우기**로 삭제합니다. MCP App에는 영향이 없습니다.

## 라이브러리

```js
import { startMonitorWebServer } from "@blueheartsworkshop/vault-mem-monitor";

const { url } = await startMonitorWebServer({ port: 4173 });
console.log(url);
```

`createMonitorWebServer`, `createMonitorMcpServer`, `getVaultStatus`, `runMonitorAction`, `searchMonitorVault`도 내보냅니다.

[CLI 및 MCP 레퍼런스](../../docs/cli-and-mcp.ko.md) · [설정](../../docs/configuration.ko.md) · [아키텍처](../../docs/architecture.ko.md)
