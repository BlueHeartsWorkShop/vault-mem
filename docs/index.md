---
layout: home

hero:
  name: vault-mem
  text: Local-First LLM Wiki & Hybrid Memory
  tagline: Plain Markdown vault + SQLite FTS5 & vector hybrid search + MCP server + live monitor. Your AI remembers yesterday's decisions without sending notes to the cloud.
  actions:
    - theme: brand
      text: Getting Started
      link: /getting-started
    - theme: alt
      text: Architecture
      link: /architecture
    - theme: alt
      text: Engineering Note
      link: https://blueheartsworkshop.github.io/notes/vault-mem-local-first.html

features:
  - title: Multi-Endpoint LLM Fallback
    details: Prioritize OpenAI-compatible and Ollama endpoints across devices and see which candidates are available in the monitor.
    link: /configuration
  - title: Bounded Tool-Loop Agent Compile
    details: Opt-in zero-dependency agent mode (compile --agent, compileMaxSteps 1..6) lets the compiler call read-only search_wiki and redacted read_page tools with strict path validation and final-step JSON convergence.
    link: /architecture
  - title: Declarative YAML Configuration
    details: Use config.yaml with config.yml and config.json fallbacks, safe allowlisted per-vault vault-mem.yaml overrides, JSON Schema, and vault-mem config commands.
    link: /configuration
  - title: Plain Markdown Source of Truth
    details: Every note lives as a standard Obsidian-compatible Markdown file with YAML frontmatter — zero vendor lock-in.
  - title: SQLite FTS5 + Vector Hybrid Search
    details: Combines BM25 keyword search with local vector embeddings, Reciprocal Rank Fusion, and superseded-note downranking.
  - title: MCP Server & CLI Ready
    details: Exposes vault_search, vault_note, and vault_index over Model Context Protocol for Claude, Antigravity, Cursor, and Codex.
  - title: Live Monitor UI
    details: Inspect index freshness, chunk distribution, search latency, and superseded decisions through @blueheartsworkshop/vault-mem-monitor.
---
