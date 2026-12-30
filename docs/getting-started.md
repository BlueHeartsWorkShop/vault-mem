# Getting Started

[한국어](./getting-started.ko.md)

`vault-mem` is a local-first Markdown knowledge vault with a search index, an MCP server for AI clients, and a memory pipeline.

See also: [CLI & MCP reference](./cli-and-mcp.md) · [Configuration](./configuration.md) · [Architecture](./architecture.md)

## 1. Prerequisites

| Requirement | Needed for |
| :--- | :--- |
| Node.js >= 22.13 | The `vault-mem` CLI (uses the built-in `node:sqlite`) |
| Git (optional) | Vault history and auto-commit |
| Rust toolchain | **Only** for building `vault-mem-mcp` from source. Prebuilt binaries need no Rust. |
| LLM endpoint (optional) | `promote`, `compile`, `nightly` |
| Embedding endpoint (optional) | Vector search. Keyword (FTS5) search works without it. |

## 2. Install

Pick one tab.

::: code-group

```bash [npm]
npm install -g @blueheartsworkshop/vault-mem
vault-mem help
```

```bash [npx]
npx @blueheartsworkshop/vault-mem install --dry-run   # preview
npx @blueheartsworkshop/vault-mem install
```

```bash [Prebuilt binary]
tar -xzf vault-mem-mcp-<target>.tar.gz
mv vault-mem-mcp ~/.local/bin/      # any directory on your PATH
```

```bash [From source]
git clone https://github.com/BlueHeartsWorkShop/vault-mem.git
cd vault-mem
corepack enable          # or install pnpm another way
pnpm install
pnpm build
node packages/cli/dist/cli.mjs help

# Optional native binary (requires Rust)
cargo build --release --manifest-path crates/vault-mem-cli/Cargo.toml
# -> crates/vault-mem-cli/target/release/vault-mem-mcp
```

:::

The npm package installs the full CLI, `vault-mem`. The `npx` tab runs the one-line `install` command, which also initializes the vault, registers MCP clients, syncs, and installs the scheduler.

### Prebuilt native binary (`vault-mem-mcp`)

Download the archive for your platform from [GitHub Releases](https://github.com/BlueHeartsWorkShop/vault-mem/releases):

| Platform | Asset |
| :--- | :--- |
| macOS, Apple Silicon | `vault-mem-mcp-aarch64-apple-darwin.tar.gz` |
| Linux, x86_64 | `vault-mem-mcp-x86_64-unknown-linux-gnu.tar.gz` |
| Windows, x86_64 | `vault-mem-mcp-x86_64-pc-windows-msvc.zip` |

The release workflow does not sign or notarize binaries, so your OS may warn on first launch.

`vault-mem-mcp` is a **companion, not a replacement**. It only searches an existing index (`search`, `context`, and an MCP server with `vault_search`). Creating the vault and building the index require the Node CLI. See the [comparison table](./cli-and-mcp.md#node-vs-rust).

### Source build note

With a source build, replace `vault-mem` below with `node /path/to/vault-mem/packages/cli/dist/cli.mjs`.

## 3. First run

### 3.1 Create the vault

```bash
vault-mem init                              # default: ~/vault-mem, locale en
vault-mem init --vault ~/notes --locale ko  # custom location and language
```

`init` creates the folders and starter files, runs `git init` (skip with `--no-git`), and writes the config file (default `~/.config/vault-mem/config.yaml`). The vault location is given with `--vault`; a positional directory is ignored.

### 3.2 Decide what the pipeline may read

By default, `index`, `sync`, `status`, `promote` and `nightly` read local AI session transcripts:

- `~/.claude/projects/**/*.jsonl`
- `~/.gemini/antigravity/brain/**/transcript.jsonl`

`index`/`sync` write short, secret-redacted snippets of them to `recent-mem.md` in the vault. To opt out, edit the config **before** the next step:

```yaml
ingestors:
  claudeCode: false
  antigravity: false
```

Merge these keys into the existing file.

### 3.3 Add a page and build the index

Only `wiki/**/*.md` is indexed.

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

Expected output:

```
index: 1 pages, 1 indexed, 1 chunks (keyword)
```

### 3.4 Search

```bash
vault-mem search "index wiki pages" --k 5
vault-mem search "index wiki pages" --json
```

Run `vault-mem index` again after editing pages; `search` does not re-index.

### 3.5 Save notes

There is **no `vault-mem note` command**. Notes are saved in one of two ways:

- **From an AI client** via the MCP tool `vault_note` (Node server only), e.g. "Save this decision to vault-mem". The note lands in `raw/remote/YYYY-MM-DD-<slug>.md`.
- **By hand**, as Markdown under `wiki/` (searchable after `index`) or `raw/`.

Files in `raw/` are not searchable until compiled into `wiki/`, which needs an LLM:

```bash
vault-mem compile     # raw/ -> wiki/
vault-mem index
```

See [provider recipes](./configuration.md#provider-recipes).

### 3.6 Open the monitor

```bash
vault-mem monitor --port 4173
```

Open `http://127.0.0.1:4173`. The server listens on loopback only. Stop it with `Ctrl+C`. Without a reachable LLM the health badge shows a warning; search still works.

### 3.7 Schedule maintenance

```bash
vault-mem schedule install
vault-mem schedule status
vault-mem schedule remove
```

This registers `vault-mem tick` every 900 seconds (launchd on macOS, a systemd user timer on Linux, Task Scheduler on Windows). `tick` only runs work that is due: nightly (promote → compile → sync) and weekly on Sunday (lint). `nightly` needs an LLM if there are pending turns or raw sources.

The scheduled process does not inherit your shell's environment variables. Put settings in `config.yaml`.

## 4. Connect AI clients

### Automatic setup

::: code-group

```bash [Claude Code]
vault-mem setup claude --dry-run        # preview
vault-mem setup claude                  # ~/.claude.json
```

```bash [Antigravity]
vault-mem setup antigravity --dry-run   # preview
vault-mem setup antigravity             # ~/.gemini/antigravity/mcp_config.json
```

```bash [Cursor]
vault-mem setup cursor --dry-run        # preview
vault-mem setup cursor                  # ~/.cursor/mcp.json
```

```bash [Codex]
vault-mem setup codex --dry-run         # preview
vault-mem setup codex                   # ~/.codex/config.toml
```

```bash [Orca]
vault-mem setup orca --dry-run          # preview
vault-mem setup orca                    # ~/.orca/mcp.json
```

:::

`setup` adds `mcpServers["vault-mem"]` (for Codex, the `[mcp_servers.vault-mem]` TOML table), keeps other entries, saves a `.bak` copy of an existing file, and refuses to overwrite invalid JSON. Restart the client afterwards.

### Claude Code (manual)

```bash
claude mcp add --scope user vault-mem -- vault-mem mcp
```

### Antigravity and generic stdio MCP clients

```json
{
  "mcpServers": {
    "vault-mem": { "command": "vault-mem", "args": ["mcp"] }
  }
}
```

If a GUI client cannot find `vault-mem` on its PATH, use the absolute path from `which vault-mem` (`where vault-mem` on Windows).

Tools and more snippets: [CLI & MCP reference](./cli-and-mcp.md#mcp-reference).

## 5. Daily workflow

```mermaid
sequenceDiagram
    actor U as You
    participant A as AI session
    participant V as vault-mem CLI
    participant F as Vault
    participant M as MCP server
    U->>A: Work and make decisions
    U->>V: vault-mem promote
    V->>A: Read session transcripts
    V->>F: Write raw/sessions/
    U->>V: vault-mem compile --agent
    V->>F: Compile raw/ into wiki/
    U->>V: vault-mem review list
    U->>V: vault-mem review approve ID
    V->>F: Mark old page superseded
    U->>V: vault-mem sync
    V->>F: Update search index
    A->>M: vault_search
    M->>F: Query the index
    M-->>A: Matching decisions
```

The scheduler runs `promote` → `compile` → `sync` for you as `nightly`. Approving reviews stays manual while `pipeline.supersedeMode` is `review` (the default).

::: tip Enable agent compile mode
The default is `single`. Pass `--agent` for one run, or make it permanent (this also applies to `nightly`):

```yaml
pipeline:
  compileMode: agent
  compileMaxSteps: 3   # 1..6
```
:::

::: tip Verify your setup
Run `vault-mem status` to check the index and the LLM and embedding endpoints, then run `vault-mem monitor` and open `http://127.0.0.1:4173`.
:::

## 6. Use with Obsidian

The vault is a plain Markdown folder. In Obsidian choose **Open folder as vault** and select `~/vault-mem`. No plugin is required.

- `[[wikilinks]]` work, and `vault-mem lint` reports broken links and orphan pages.
- The generated `.gitignore` excludes `.obsidian/workspace*.json`.
- Run `vault-mem index` after editing in Obsidian.
