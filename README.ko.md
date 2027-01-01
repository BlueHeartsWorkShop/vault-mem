# vault-mem

[![npm](https://img.shields.io/npm/v/@blueheartsworkshop/vault-mem?logo=npm)](https://www.npmjs.com/package/@blueheartsworkshop/vault-mem)
[![CI](https://github.com/BlueHeartsWorkShop/vault-mem/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/BlueHeartsWorkShop/vault-mem/actions/workflows/ci.yml)
[![Release](https://github.com/BlueHeartsWorkShop/vault-mem/actions/workflows/release.yml/badge.svg)](https://github.com/BlueHeartsWorkShop/vault-mem/actions/workflows/release.yml)
[![Docs](https://img.shields.io/badge/docs-GitHub%20Pages-0284c7?logo=githubpages)](https://blueheartsworkshop.github.io/vault-mem/ko/)
[![Glama MCP](https://glama.ai/mcp/servers/BlueHeartsWorkShop/vault-mem/badges/score.svg)](https://glama.ai/mcp/servers/BlueHeartsWorkShop/vault-mem)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/LICENSE)

[English](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/README.md) · [문서 사이트](https://blueheartsworkshop.github.io/vault-mem/ko/) · [시작하기](#시작하기) · [CLI 및 MCP](#cli-및-mcp) · [설정](#설정) · [아키텍처](#아키텍처) · [변경 이력](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/CHANGELOG.ko.md)

vault-mem을 사용하면 사람과 AI 어시스턴트가 프로젝트 지식을 검색할 수 있습니다. 의사결정, 문제 해결 기록, 운영 절차를 Obsidian 호환 Markdown 볼트에 저장하고 터미널이나 Model Context Protocol(MCP) 클라이언트에서 찾아보세요. SQLite 키워드 검색은 로컬에서 동작하며, 임베딩을 연결하면 하이브리드 검색을 사용할 수 있습니다.

## 시작하기

### 한 줄 설치

Node.js 22.13.0 이상에서 아래 명령 중 하나를 실행하면 볼트 생성, 감지된 에이전트(Claude, Antigravity, Cursor) 연결, 백그라운드 작업 예약까지 마칩니다.

```sh
npx @blueheartsworkshop/vault-mem install
# 또는
curl -fsSL https://raw.githubusercontent.com/BlueHeartsWorkShop/vault-mem/main/install.sh | sh
```

변경 내용을 먼저 확인하려면 `npx @blueheartsworkshop/vault-mem install --dry-run`을 실행하세요.

첫 설치 때 로컬 oMLX·Ollama 서버의 모델을 자동 감지하며, 모델이 없어도 FTS5 키워드 검색은 바로 동작합니다. Ollama가 설치되어 있다면 `npx @blueheartsworkshop/vault-mem install --pull-ollama`로 권장 경량 LLM·임베딩 모델(`qwen2.5:7b`, `nomic-embed-text`)을 내려받아 바로 연결할 수 있습니다.

### 한 줄 제거

```sh
vault-mem uninstall --remove-global
# 또는
curl -fsSL https://raw.githubusercontent.com/BlueHeartsWorkShop/vault-mem/main/uninstall.sh | sh
```

예약 작업, `vault-mem` MCP 항목, 설정 파일을 제거합니다. 볼트와 그 안의 Markdown 파일은 `--remove-vault`를 지정하지 않는 한 보존합니다.

### npm으로 설치

Node.js 22.13.0 이상이 필요합니다. npm CLI에는 stdio MCP 서버와 로컬 웹 Monitor가 포함됩니다.

```sh
npm install -g @blueheartsworkshop/vault-mem
vault-mem init --locale ko
```

볼트(기본 경로 `~/vault-mem`)에 `wiki/getting-started.md` 파일을 만드세요. 제목과 함께 “프로젝트 의사결정은 이 볼트에 기록합니다.”처럼 검색할 문장을 적습니다. 볼트를 인덱싱하고 작성한 노트를 검색합니다.

```sh
vault-mem index
vault-mem search "프로젝트 의사결정"
```

### 네이티브 바이너리 사용

[GitHub Releases](https://github.com/BlueHeartsWorkShop/vault-mem/releases)에서 운영체제에 맞는 압축 파일을 내려받아 푼 뒤, 실행 파일을 `PATH`에 등록된 디렉터리에 넣으세요. 미리 빌드한 바이너리는 Rust 도구 체인 없이 실행할 수 있습니다.

| 플랫폼 | 릴리스 압축 파일 |
| --- | --- |
| macOS (Apple Silicon) | `vault-mem-mcp-aarch64-apple-darwin.tar.gz` |
| Linux (x86_64) | `vault-mem-mcp-x86_64-unknown-linux-gnu.tar.gz` |
| Windows (x86_64) | `vault-mem-mcp-x86_64-pc-windows-msvc.zip` |

Rust stable을 사용한다면 저장소를 체크아웃한 뒤 `cargo build --release --manifest-path crates/vault-mem-cli/Cargo.toml`로 빌드하세요. 실행 파일은 `crates/vault-mem-cli/target/release/`에 생성되며, 이름은 `vault-mem-mcp`(Windows에서는 `vault-mem-mcp.exe`)입니다. 크레이트가 crates.io에 게시되면 `cargo install vault-mem-cli --locked`로 설치할 수 있습니다.

네이티브 바이너리는 `vault-mem index`가 만든 `.vault-mem/search.db`를 그대로 사용합니다. 인덱싱을 마쳤다면 `vault-mem-mcp search "프로젝트 의사결정"`을 실행해 보세요.

## CLI 및 MCP

- **터미널.** 명령 목록은 `vault-mem help`로 확인할 수 있습니다. `vault-mem monitor --port 4173`을 실행하면 [로컬 대시보드](http://127.0.0.1:4173)를 열 수 있습니다.
- **npm MCP 서버 (통합).** 클라이언트 실행 명령을 `vault-mem`, 인수를 `mcp`로 설정하세요. v0.8.0부터 단일 프로세스에서 지식 도구(`vault_search`, `vault_index`, `vault_note`, `vault_timeline`)와 Monitor MCP App 도구(`open_vault_monitor`, `vault_status_snapshot`, `ui://vault-mem/dashboard.html`)를 함께 제공합니다. 번들 에이전트 플러그인은 `vault-mem plugin <list|path|install|uninstall>`로 관리합니다.
- **네이티브 MCP 서버.** 클라이언트 실행 명령을 `vault-mem-mcp`, 인수를 `mcp`로 설정하면 stdio를 통해 `vault_search`, `vault_index`, `vault_note`를 사용할 수 있습니다.
- **네이티브 CLI.** `vault-mem-mcp`는 `search`, `toc`, `note`, `context` 명령도 제공합니다. 인덱싱과 지식 처리 파이프라인은 계속 npm CLI를 사용합니다.

## v0.10.0의 새 기능

- **검색 범위 지정.** `--project`, `--category`, `--tag`, `--since YYYY-MM-DD`로 결과를 필터링합니다. `search.projectBoost`로 현재 프로젝트의 검색 결과에 가중치를 줄 수 있습니다.
- **위키링크 그래프.** SQLite에 나가는 링크와 백링크를 인덱싱합니다. `vault-mem page <wiki/path.md> --links`로 두 종류의 링크를 확인할 수 있습니다. 에이전트 모드의 `compile`은 `get_backlinks`로 백링크를 따라갑니다.
- **시간 기반 유효성.** 프런트매터에 `valid_until`, `review_after`, `verified_at`을 기록합니다. `vault-mem lint`는 유효기간이 지났거나 재검토가 필요한 페이지를 검토 큐에 추가합니다. `search.recencyDecay`를 켜면 최근 지식에 더 높은 가중치를 줍니다.
- **점진적 정보 공개.** Node와 Rust CLI에서는 `search --compact`를, 각 MCP 서버의 `vault_search`에서는 `compact: true`를 사용하세요. `vault-mem timeline <wiki/path.md>` 또는 Node MCP 도구 `vault_timeline`으로 페이지 이력을 확인합니다.
- **Core ↔ Archival 연동.** `vault-mem offload <file>`로 `MEMORY.md`나 `CLAUDE.md`의 섹션을 볼트로 옮길 때의 diff를 미리 봅니다. `--apply`는 `0600` 권한으로 백업한 뒤 변경을 적용합니다. 원본 파일은 `--restore <backup-file> --apply`로 복원합니다.
- **지식 공백과 재정렬.** `vault-mem gaps`와 Monitor Overview의 Knowledge Gaps 카드에서 결과가 없거나 신뢰도가 낮은 검색어를 확인합니다. `search.rerank.enabled`를 켜고 `llm` 또는 `http` 프로바이더를 선택해 검색 결과를 재정렬할 수 있습니다.

## 주요 기능

- **다국어 검색.** SQLite FTS5와 라틴 문자, 한국어, CJK 문자용 토크나이저로 Markdown을 인덱싱합니다. OpenAI 호환 또는 Ollama 임베딩을 연결하면 키워드 검색과 벡터 검색 결과를 Reciprocal Rank Fusion으로 결합합니다.
- **지식 처리 파이프라인.** Claude Code와 Antigravity의 세션 데이터 또는 설정에 지정한 Markdown 디렉터리에서 자료를 수집합니다. 설정한 LLM을 사용해 원본 노트를 위키 페이지로 정리합니다. 선택형 의존성 없는 Bounded Tool-Loop 모드는 `vault-mem compile --agent`로 사용하며 `search_wiki`와 `read_page`를 활용합니다. `pipeline.compileMode: agent`와 `compileMaxSteps: 1..6`으로 설정할 수 있습니다. macOS의 launchd, Linux의 systemd 사용자 타이머, Windows의 작업 스케줄러로 작업을 예약할 수 있습니다.
- **볼트 모니터링.** React 19 + Astryx 기반 **Vault Mem Console**(루프백 웹 Monitor 또는 호환 MCP App 호스트)에서 볼트 상태, 처리 대기 항목, 검색 결과, 대기 중인 대체 경고(`pendingSupersede`), 최근 이벤트를 확인할 수 있습니다.
- **데이터 보호.** 생성한 노트의 일반적인 자격 증명 패턴을 마스킹하고 `.vaultmemignore`에 지정한 파일을 인덱싱에서 제외합니다. 웹 Monitor는 루프백에서만 실행됩니다. 자세한 내용은 [보안 정책](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/SECURITY.md)을 참고하세요.

## 설정

CLI는 `--config`, `VAULT_MEM_CONFIG` 순서로 설정 경로를 확인합니다. 둘 다 없으면 `$XDG_CONFIG_HOME/vault-mem`(기본 `~/.config/vault-mem`)에서 `config.yaml` → `config.yml` → 기존 `config.json` 순으로 읽습니다. 새 선언형 설정은 `config.yaml`에 저장합니다. `--vault` 또는 `VAULT_MEM_VAULT`로 볼트를 선택하고, 볼트별 `vault-mem.yaml`에서 허용된 설정만 재정의할 수 있습니다. Rust 바이너리도 같은 파일 우선순위와 볼트별 재정의를 지원하며, 경로는 환경 변수로 지정할 수 있습니다. Node CLI의 `vault-mem config`는 `show`, `path`, `migrate`, `init-vault`, `schema`를 제공합니다. 자세한 내용은 [설정 레퍼런스](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/configuration.ko.md)를 참고하세요.

여러 기기의 OpenAI 호환 및 Ollama 엔드포인트를 우선순위대로 시도하려면 `llm.fallbacks[]`를 설정하세요.

## 아키텍처

원본은 Markdown에 저장합니다. TypeScript 코어가 SQLite 검색 인덱스를 만들고, TypeScript CLI와 Monitor, 네이티브 바이너리가 이 인덱스를 사용해 볼트를 검색합니다.

| 패키지 | 소스 | 역할 |
| --- | --- | --- |
| [`@blueheartsworkshop/vault-mem`](https://www.npmjs.com/package/@blueheartsworkshop/vault-mem) | [`packages/cli`](https://github.com/BlueHeartsWorkShop/vault-mem/tree/main/packages/cli) | CLI, stdio MCP 서버, 에이전트 설정 |
| `@blueheartsworkshop/vault-mem-core` *(내부 전용 · v0.8.0부터 `@blueheartsworkshop/vault-mem/core`로 통합)* | [`packages/core`](https://github.com/BlueHeartsWorkShop/vault-mem/tree/main/packages/core) | 검색, 수집, 파이프라인을 위한 TypeScript SDK |
| `@blueheartsworkshop/vault-mem-monitor` *(내부 전용 · v0.8.0부터 `@blueheartsworkshop/vault-mem`으로 통합)* | [`packages/monitor`](https://github.com/BlueHeartsWorkShop/vault-mem/tree/main/packages/monitor) | 통합 MCP App 및 로컬 웹 대시보드 |
| `vault-mem-cli` | [`crates/vault-mem-cli`](https://github.com/BlueHeartsWorkShop/vault-mem/tree/main/crates/vault-mem-cli) | Rust 네이티브 `vault-mem-mcp`: CLI(`search`, `toc`, `note`, `context`) 및 stdio MCP 서버(`vault_search`, `vault_index`, `vault_note`) |

## 문서

- [시작하기](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/getting-started.ko.md)
- [CLI 및 MCP](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/cli-and-mcp.ko.md)
- [설정](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/configuration.ko.md)
- [아키텍처](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/architecture.ko.md)
- [모니터 · 플러그인](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/monitor.ko.md)
- [비교 가이드](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/comparison.ko.md)
- [트러블슈팅](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/troubleshooting.ko.md)
- [릴리스](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/docs/releasing.ko.md)

릴리스 내역, 개발 지침, 취약점 제보 방법은 [변경 이력](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/CHANGELOG.ko.md), [기여 안내](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/CONTRIBUTING.md), [보안 정책](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/SECURITY.md)을 참고하세요.

## 개발

저장소 루트에서 명령을 실행하세요. TypeScript 워크스페이스에는 Node.js 22.13.0 이상과 pnpm 10을, 네이티브 바이너리에는 Rust stable을 사용합니다.

```sh
pnpm install
pnpm build
pnpm typecheck
pnpm test
```

```sh
cargo test --manifest-path crates/vault-mem-cli/Cargo.toml
cargo build --release --manifest-path crates/vault-mem-cli/Cargo.toml
```

## 엔지니어링 노트

설계 배경과 핵심 아키텍처 트레이드오프는 기술 블로그에서 자세히 다룹니다:

- [AI가 어제 한 결정을 기억하게 만드는 로컬 메모장](https://blueheartsworkshop.github.io/notes/vault-mem-local-first.html)

## 라이선스

[MIT](https://github.com/BlueHeartsWorkShop/vault-mem/blob/main/LICENSE)
