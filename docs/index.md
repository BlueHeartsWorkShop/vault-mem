---
layout: home

hero:
  name: vault-mem
  text: "Local-First LLM Wiki & Hybrid Memory"
  tagline: "Your AI coding agents forget why you made yesterday's decisions. Give Claude Code, Cursor, Codex, Antigravity, and Orca one local Markdown memory they all share — zero cloud lock-in, MIT open source."
  actions:
    - theme: brand
      text: "Start in 30 Seconds"
      link: /getting-started
    - theme: alt
      text: "View on GitHub"
      link: https://github.com/BlueHeartsWorkShop/vault-mem
    - theme: alt
      text: "v0.7.1 Releases"
      link: https://github.com/BlueHeartsWorkShop/vault-mem/releases/tag/v0.7.1

features:
  - title: "Plain Markdown Source of Truth"
    details: "Every note is an Obsidian-compatible Markdown file with YAML frontmatter, and the search index can be rebuilt from it."
    link: /architecture
  - title: "SQLite FTS5 + Vector Hybrid Search"
    details: "BM25 keyword search works offline. Add embeddings to fuse both with Reciprocal Rank Fusion (RRF), automatically demoting outdated decisions."
    link: /architecture
  - title: "CLI and MCP for Node and Rust"
    details: "The Node CLI matches every MCP capability. The Rust binary covers the core three: vault_search, vault_index, and vault_note."
    link: /cli-and-mcp
  - title: "Agent Compile and LLM Fallback"
    details: "Optional agent mode checks existing wiki notes before compiling, using a prioritized fallback chain of Ollama and OpenAI-compatible endpoints."
    link: /configuration
  - title: "Live Monitor and IDE Plugins"
    details: "Check index health, test searches, and review proposed replacements in a loopback web UI or MCP App plugins for Antigravity, Claude, Codex, and Orca."
    link: /monitor
  - title: "Local-First Privacy"
    details: "Content stays local unless you configure a remote endpoint. See how this differs from cloud memory APIs and vector databases."
    link: /comparison
---

## Architecture at a Glance

```mermaid
flowchart LR
    A["AI Agents (Claude Code, Antigravity, Cursor, Codex, Orca)"] <-->|MCP| E["vault-mem Engine"]
    V["Live Monitor"] --> B["CLI Bridge (vault-mem CLI)"] --> E
    E <--> M["Markdown Vault (source of truth)"]
    E <--> S[("SQLite FTS5 + Vector")]
    E <--> L["LLM Chain (local and remote endpoints)"]
```

## Why Local-First Markdown?

| Aspect | vault-mem | Cloud Memory APIs | Standalone Vector DBs |
| :--- | :--- | :--- | :--- |
| Source of truth | Local Markdown (rebuildable SQLite index) | Provider-hosted store | Database records |
| Pricing & Account | $0 · No account | Paid plans · Account required | Self-host or paid cloud · Account for cloud |
| Human review & Git | Any editor, Git diff & PRs, Obsidian | Provider API or web UI | Custom tooling required |
| Offline keyword search | Built-in FTS5 (BM25) | Requires network | Depends on deployment |
| Data residency | Local disk by default | Provider servers | Depends on hosting |

Full trade-offs: [Comparison](/comparison) · Design background: [Engineering Note](https://blueheartsworkshop.github.io/notes/vault-mem-local-first.html)

## Daily Lifecycle in One Loop

Raw session notes in `raw/sessions/` are compiled into curated knowledge pages in `wiki/`.

```mermaid
flowchart LR
    P["promote"] --> C["compile --agent"] --> R["review"] --> Y["sync"] --> Q["vault_search"]
    Q -.->|"next session"| P
```

| Step | What happens |
| :--- | :--- |
| `vault-mem promote` | Turns session transcripts into `raw/sessions/` notes |
| `vault-mem compile --agent` | Compiles `raw/` into `wiki/` pages |
| `vault-mem review` | Lists proposed replacements for you to approve or dismiss |
| `vault-mem sync` | Updates the search index |
| `vault_search` | Your AI client recalls the result over MCP |

<HomeCta />
