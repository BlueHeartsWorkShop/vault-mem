# 시작하기

[English](./getting-started.md)

`vault-mem`은 로컬 우선(local-first) Markdown 지식 vault입니다. 검색 인덱스, AI 클라이언트용 MCP 서버, 메모리 파이프라인을 제공합니다.

함께 보기: [CLI·MCP 레퍼런스](./cli-and-mcp.ko.md) · [설정](./configuration.ko.md) · [아키텍처](./architecture.ko.md)

## 1. 사전 요구사항

| 요구사항 | 필요한 경우 |
| :--- | :--- |
| Node.js >= 22.13 | `vault-mem` CLI (내장 `node:sqlite` 사용) |
| Git (선택) | vault 이력 관리, 자동 커밋 |
| Rust 툴체인 | `vault-mem-mcp`를 **소스에서 빌드할 때만** 필요. 사전 빌드 바이너리는 Rust가 필요 없습니다. |
| LLM 엔드포인트 (선택) | `promote`, `compile`, `nightly` |
| 임베딩 엔드포인트 (선택) | 벡터 검색. 키워드(FTS5) 검색은 없어도 동작합니다. |

## 2. 설치

탭에서 한 가지 방법을 선택합니다.

::: code-group

```bash [npm]
npm install -g @blueheartsworkshop/vault-mem
vault-mem help
```

```bash [npx]
npx @blueheartsworkshop/vault-mem install --dry-run   # 미리보기
npx @blueheartsworkshop/vault-mem install
```

```bash [사전 빌드 바이너리]
tar -xzf vault-mem-mcp-<target>.tar.gz
mv vault-mem-mcp ~/.local/bin/      # PATH에 포함된 아무 디렉터리
```

```bash [소스 빌드]
git clone https://github.com/BlueHeartsWorkShop/vault-mem.git
cd vault-mem
corepack enable          # 또는 다른 방법으로 pnpm 설치
pnpm install
pnpm build
node packages/cli/dist/cli.mjs help

# 선택: 네이티브 바이너리 (Rust 필요)
cargo build --release --manifest-path crates/vault-mem-cli/Cargo.toml
# -> crates/vault-mem-cli/target/release/vault-mem-mcp
```

:::

npm 패키지는 전체 기능 CLI인 `vault-mem`을 설치합니다. `npx` 탭은 원라인 `install` 명령을 실행하며, vault 초기화, MCP 클라이언트 등록, 동기화, 스케줄러 등록까지 수행합니다.

### 사전 빌드 네이티브 바이너리 (`vault-mem-mcp`)

[GitHub Releases](https://github.com/BlueHeartsWorkShop/vault-mem/releases)에서 플랫폼에 맞는 압축 파일을 받습니다.

| 플랫폼 | 파일 |
| :--- | :--- |
| macOS, Apple Silicon | `vault-mem-mcp-aarch64-apple-darwin.tar.gz` |
| Linux, x86_64 | `vault-mem-mcp-x86_64-unknown-linux-gnu.tar.gz` |
| Windows, x86_64 | `vault-mem-mcp-x86_64-pc-windows-msvc.zip` |

릴리스 워크플로는 바이너리에 서명·공증을 하지 않으므로, 첫 실행 시 OS 경고가 나타날 수 있습니다.

`vault-mem-mcp`는 **대체재가 아닌 보조 도구**입니다. 이미 만들어진 인덱스를 검색할 뿐입니다(`search`, `context`, `vault_search` 도구를 제공하는 MCP 서버). vault 생성과 인덱스 빌드에는 Node CLI가 필요합니다. [비교표](./cli-and-mcp.ko.md#node-vs-rust)를 참고하세요.

### 소스 빌드 참고

소스 빌드를 사용한다면 아래의 `vault-mem`을 `node /path/to/vault-mem/packages/cli/dist/cli.mjs`로 바꿔 실행합니다.

## 3. 첫 실행

### 3.1 vault 생성

```bash
vault-mem init                              # 기본값: ~/vault-mem, locale en
vault-mem init --vault ~/notes --locale ko  # 위치와 언어 지정
```

`init`은 폴더와 기본 파일을 만들고, `git init`을 실행하며(`--no-git`으로 생략), 설정 파일(기본 `~/.config/vault-mem/config.yaml`)을 저장합니다. vault 위치는 `--vault`로 지정하며, 위치 인자로 넘긴 디렉터리는 무시됩니다.

### 3.2 파이프라인이 읽을 대상 결정

기본 설정에서 `index`, `sync`, `status`, `promote`, `nightly`는 로컬 AI 세션 기록을 읽습니다.

- `~/.claude/projects/**/*.jsonl`
- `~/.gemini/antigravity/brain/**/transcript.jsonl`

`index`/`sync`는 비밀정보를 마스킹한 짧은 발췌를 vault의 `recent-mem.md`에 기록합니다. 원하지 않으면 다음 단계 **전에** 설정을 수정하세요.

```yaml
ingestors:
  claudeCode: false
  antigravity: false
```

이 키를 기존 설정 파일에 병합합니다.

### 3.3 페이지 추가와 인덱스 빌드

`wiki/**/*.md`만 인덱싱됩니다.

```bash
cat > ~/vault-mem/wiki/howto/first-note.md <<'EOF'
---
title: First note
summary: A test page
---

## Setup
Run vault-mem index after editing wiki pages.
EOF

vault-mem index
```

예상 출력:

```
index: 1 pages, 1 indexed, 1 chunks (keyword)
```

### 3.4 검색

```bash
vault-mem search "index wiki pages" --k 5
vault-mem search "index wiki pages" --json
```

`search`는 다시 인덱싱하지 않으므로, 페이지를 수정했다면 `vault-mem index`를 다시 실행하세요.

### 3.5 노트 저장

**`vault-mem note` 명령은 없습니다.** 노트는 두 가지 방법으로 저장합니다.

- **AI 클라이언트에서** MCP 도구 `vault_note` 사용(Node 서버 전용). 예: "이 결정을 vault-mem에 저장해 줘". 파일은 `raw/remote/YYYY-MM-DD-<slug>.md`에 생성됩니다.
- **직접 작성**: `wiki/`(인덱싱 후 검색 가능) 또는 `raw/` 아래에 Markdown 파일을 만듭니다.

`raw/`의 파일은 `wiki/`로 컴파일하기 전까지 검색되지 않으며, 컴파일에는 LLM이 필요합니다.

```bash
vault-mem compile     # raw/ -> wiki/
vault-mem index
```

[프로바이더 레시피](./configuration.ko.md#프로바이더-레시피)를 참고하세요.

### 3.6 모니터 열기

```bash
vault-mem monitor --port 4173
```

`http://127.0.0.1:4173`을 엽니다. 서버는 loopback에서만 수신하며 `Ctrl+C`로 종료합니다. 접속 가능한 LLM이 없으면 상태 배지가 경고로 표시되지만 검색은 정상 동작합니다.

### 3.7 주기 작업 등록

```bash
vault-mem schedule install
vault-mem schedule status
vault-mem schedule remove
```

900초마다 `vault-mem tick`을 실행하도록 등록합니다(macOS는 launchd, Linux는 systemd user timer, Windows는 Task Scheduler). `tick`은 실행 시점이 된 작업만 수행합니다. nightly(promote → compile → sync)와 일요일의 weekly(lint)입니다. 대기 중인 턴이나 raw 원본이 있으면 `nightly`에는 LLM이 필요합니다.

스케줄러 프로세스는 셸의 환경 변수를 상속하지 않습니다. 설정은 `config.yaml`에 넣으세요.

## 4. AI 클라이언트 연결

### 자동 설정

::: code-group

```bash [Claude Code]
vault-mem setup claude --dry-run        # 미리보기
vault-mem setup claude                  # ~/.claude.json
```

```bash [Antigravity]
vault-mem setup antigravity --dry-run   # 미리보기
vault-mem setup antigravity             # ~/.gemini/antigravity/mcp_config.json
```

```bash [Cursor]
vault-mem setup cursor --dry-run        # 미리보기
vault-mem setup cursor                  # ~/.cursor/mcp.json
```

```bash [Codex]
vault-mem setup codex --dry-run         # 미리보기
vault-mem setup codex                   # ~/.codex/config.toml
```

```bash [Orca]
vault-mem setup orca --dry-run          # 미리보기
vault-mem setup orca                    # ~/.orca/mcp.json
```

:::

`setup`은 `mcpServers["vault-mem"]`(Codex는 `[mcp_servers.vault-mem]` TOML 테이블)을 추가하고 다른 항목은 유지합니다. 기존 파일은 `.bak`으로 백업하며, JSON이 잘못된 파일은 덮어쓰지 않습니다. 완료 후 클라이언트를 재시작하세요.

### Claude Code (수동)

```bash
claude mcp add --scope user vault-mem -- vault-mem mcp
```

### Antigravity 및 일반 stdio MCP 클라이언트

```json
{
  "mcpServers": {
    "vault-mem": { "command": "vault-mem", "args": ["mcp"] }
  }
}
```

GUI 클라이언트가 PATH에서 `vault-mem`을 찾지 못하면 `which vault-mem`(Windows는 `where vault-mem`)으로 확인한 절대 경로를 사용하세요.

도구 목록과 추가 예시: [CLI·MCP 레퍼런스](./cli-and-mcp.ko.md#mcp-레퍼런스).

## 5. 하루 작업 흐름

```mermaid
sequenceDiagram
    actor U as 사용자
    participant A as AI 세션
    participant V as vault-mem CLI
    participant F as Vault
    participant M as MCP server
    U->>A: 작업하고 결정 내리기
    U->>V: vault-mem promote
    V->>A: 세션 기록 읽기
    V->>F: raw/sessions/ 작성
    U->>V: vault-mem compile --agent
    V->>F: raw/를 wiki/로 컴파일
    U->>V: vault-mem review list
    U->>V: vault-mem review approve ID
    V->>F: 이전 페이지를 대체 처리
    U->>V: vault-mem sync
    V->>F: 검색 인덱스 갱신
    A->>M: vault_search
    M->>F: 인덱스 조회
    M-->>A: 일치하는 결정
```

스케줄러는 `promote` → `compile` → `sync`를 `nightly`로 대신 실행합니다. `pipeline.supersedeMode`가 `review`(기본값)이면 검토 승인은 직접 해야 합니다.

::: tip 에이전트 컴파일 모드 켜기
기본값은 `single`입니다. 한 번만 쓰려면 `--agent`를 붙이고, 계속 쓰려면 설정에 넣으세요(`nightly`에도 적용됩니다).

```yaml
pipeline:
  compileMode: agent
  compileMaxSteps: 3   # 1..6
```
:::

::: tip 설치 상태 확인
`vault-mem status`로 인덱스와 LLM·임베딩 엔드포인트를 점검한 뒤, `vault-mem monitor`를 실행하고 `http://127.0.0.1:4173`을 여세요.
:::

## 6. Obsidian과 함께 사용

vault는 일반 Markdown 폴더입니다. Obsidian에서 **Open folder as vault**를 선택하고 `~/vault-mem`을 지정하세요. 플러그인은 필요 없습니다.

- `[[위키링크]]`가 동작하며, `vault-mem lint`가 깨진 링크와 고아 페이지를 보고합니다.
- 생성되는 `.gitignore`는 `.obsidian/workspace*.json`을 제외합니다.
- Obsidian에서 편집한 뒤에는 `vault-mem index`를 실행하세요.
