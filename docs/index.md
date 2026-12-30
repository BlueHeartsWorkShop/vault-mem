---
layout: home

hero:
  name: vault-mem
  text: "Local-First LLM Wiki & Hybrid Memory"
  tagline: "Plain Markdown vault + SQLite FTS5 & vector hybrid search + MCP server + live monitor. Your notes stay on your machine by default, and your AI can find yesterday's decisions again."
  actions:
    - theme: brand
      text: "Getting Started"
      link: /getting-started
    - theme: alt
      text: "Architecture"
      link: /architecture
    - theme: alt
      text: "Engineering Note"
      link: https://blueheartsworkshop.github.io/notes/vault-mem-local-first.html

features:
  - title: "Plain Markdown Source of Truth"
    details: "Every note is an Obsidian-compatible Markdown file with YAML frontmatter, and the search index can be rebuilt from it."
    link: /architecture
  - title: "SQLite FTS5 + Vector Hybrid Search"
    details: "BM25 keyword search and embeddings fused with RRF, with superseded decisions ranked down."
    link: /architecture
  - title: "MCP Server and CLI"
    details: "Use vault_search, vault_note, and vault_index from Claude Code, Antigravity, Cursor, Codex, and Orca."
    link: /cli-and-mcp
  - title: "Bounded Agent Compile"
    details: "Opt-in agent mode (1 to 6 steps) checks the existing wiki with read-only tools while compiling."
    link: /architecture
  - title: "Multi-Endpoint LLM Fallback"
    details: "Prioritize OpenAI-compatible and Ollama endpoints across devices, managed in declarative YAML."
    link: /configuration
  - title: "Live Monitor"
    details: "Inspect index freshness, chunk distribution, test searches, and supersede reviews in a dashboard. Ships as MCP App plugins for Antigravity, Claude, Codex, and Orca, plus a loopback web UI."
    link: /monitor
  - title: "Why Local-First"
    details: "See how it differs from cloud memory APIs and standalone vector databases."
    link: /comparison
---

## 30-Second Quickstart

::: code-group

```bash [npm]
npm install -g @blueheartsworkshop/vault-mem
vault-mem install --dry-run   # preview every change
vault-mem install             # vault, MCP clients, first sync, scheduler
```

```bash [npx]
npx @blueheartsworkshop/vault-mem install --dry-run
npx @blueheartsworkshop/vault-mem install
```

```bash [Rust Binary]
# Search-only companion: download vault-mem-mcp from GitHub Releases.
# It needs an index already built by the Node CLI.
vault-mem-mcp search "how is the index built" --k 5
```

:::

`install` also registers MCP clients and a scheduler, and its first sync reads local AI session transcripts. To opt out of any of these, see [Getting Started](/getting-started) first.

## Architecture at a Glance

```mermaid
flowchart LR
    A["AI Agents (Claude Code, Antigravity, Cursor, Codex, Orca)"] <-->|MCP| E["vault-mem Engine"]
    E <--> M["Markdown Vault (source of truth)"]
    E <--> S[("SQLite FTS5 + Vector")]
    E <--> L["LLM Chain (local and remote endpoints)"]
    V["Live Monitor"] <--> E
```

## Live Monitor & IDE Plugins

Vault Mem Console runs as both loopback web UI via vault-mem monitor and MCP App plugins for Antigravity, Claude Code / Desktop, Codex App, and Orca.

![Vault Mem Console Overview](/images/monitor-overview.png)

```bash
vault-mem monitor --port 4173
```

[Full walkthrough & IDE plugin setup: Monitor & Plugins](/monitor)

## Why Local-First Markdown?

| Aspect | vault-mem | Cloud Memory APIs | Standalone Vector DBs |
| :--- | :--- | :--- | :--- |
| Source of truth | Markdown files you own | Provider-hosted store | Database records |
| Human review and editing | Any editor, Git, Obsidian | Through the provider API or UI | Usually needs custom tooling |
| Offline keyword search | Yes | Usually no | Depends on the deployment |
| Where content goes | Stays local unless you configure a remote LLM or embedding endpoint | Sent to the provider | Depends on hosting |

Full trade-offs: [Comparison](/comparison)

## Daily Lifecycle in One Loop

```mermaid
flowchart LR
    P["promote"] --> C["compile --agent"] --> R["review"] --> Y["sync"] --> Q["vault_search"]
    Q -.->|"next session"| P
```

| Step | What happens |
| :--- | :--- |
| `vault-mem promote` | Turns session transcripts into `raw/sessions/` notes |
| `vault-mem compile --agent` | Compiles `raw/` into `wiki/` pages |
| `vault-mem review` | Lists proposed supersedes for you to approve or dismiss |
| `vault-mem sync` | Updates the search index |
| `vault_search` | Your AI client recalls the result over MCP |

Next: [Getting Started](/getting-started) · [Architecture](/architecture)
