---
description: Compare vault-mem with managed memory, vector databases, and plain Markdown, then choose search, compile, and MCP modes for your vault.
---

# Why Local-First & Comparison

[한국어](./comparison.ko.md)

vault-mem v0.7.0 is designed for developer knowledge that people and agents need to read, edit, and verify over time. Plain Markdown is the source of truth. Review a decision in a Git diff, fix it in your editor, or open the vault in Obsidian. The embedded SQLite index is derived from the wiki and can be rebuilt with `vault-mem index`.

FTS5 retrieves literal terms such as API names and error strings. Optional embeddings add semantic matches for questions phrased differently from the notes. Both live in one SQLite database. Vector lookup scans stored vectors by cosine similarity, and hybrid search combines the rankings with reciprocal rank fusion. This gives a developer vault keyword and semantic search without a separate database service. For workloads that need distributed indexing, high concurrent query throughput, or a separately managed database, evaluate a dedicated vector database.

Keyword search works offline once the vault is indexed. Hybrid search and LLM compilation work without internet access when their configured endpoints are reachable locally or over a LAN. Remote endpoints receive the inputs needed for the selected operation, including wiki chunks and search queries for embeddings. Choose endpoint locations accordingly. [Architecture](./architecture.md) · [Configuration](./configuration.md)

## Comparison matrix

The columns describe typical deployment models. The SaaS column covers managed memory APIs. Vector database deployments range from embedded clients to self-hosted servers and managed cloud indexes. [Mem0 Platform](https://docs.mem0.ai/platform/quickstart) · [Zep](https://help.getzep.com/memory-mcp-server/connect) · [Qdrant](https://qdrant.tech/documentation/quickstart/) · [Chroma](https://docs.trychroma.com/docs/run-chroma/clients) · [Pinecone](https://docs.pinecone.io/guides/get-started/architecture)

| Criterion | vault-mem v0.7.0 | Cloud memory services (Mem0/Zep-style SaaS) | Standalone vector databases (Qdrant, Chroma, Pinecone) | Raw Obsidian / Markdown only |
| --- | --- | --- | --- | --- |
| Data sovereignty | You control the Markdown and local SQLite index. You choose where inference runs. | The managed service processes or stores submitted data under its deployment and retention terms. | Depends on deployment. Local and self-hosted instances put storage under your control. | You control the files and choose any backup or sync service. |
| Offline and LAN support | Keyword search is offline. Hybrid search and compilation can use local or LAN endpoints. | Managed retrieval depends on connectivity to the service. | Local deployments can serve offline or over a LAN. Managed deployments require connectivity. | Reading, editing, and local text search work offline. LAN access depends on file sharing or sync. |
| Superseded decision handling | Keeps history in Markdown, down-ranks superseded or deprecated pages, and follows indexed active replacements. Supersession can go through review. | Memory updates and history depend on the service. A Markdown decision review workflow needs integration. | Your app defines replacement metadata, filters, and ranking policy. | Authors maintain status, links, and review conventions manually. |
| Multi-device LLM fallback | Ordered LLM endpoints span devices, with reachability checks, per-candidate cooldowns, and input limits. | Inference routing depends on the service or the calling app. | LLM routing belongs to the application or a separate gateway. | Requires a separate model workflow. |
| Bounded agent compilation | Optional `compile --agent` uses read-only wiki tools with a per-source step limit and a final page-generation step if needed. | Memory extraction is typically service-managed. Bounded compilation into a Markdown wiki needs integration. | Your app supplies compilation, tools, and step limits. | People curate pages manually unless they add automation. |
| Zero separate memory infrastructure | Embedded index and no required memory daemon. Model endpoints are optional for keyword search. | No memory server for you to operate. Access still depends on a provider account and API. | Embedded modes can avoid a server. Other deployments add a service or managed index to configure. | No separate memory service for files or built-in search. |
| Human editability | Edit authoritative Markdown in Obsidian or any editor, then reindex. | Edit via supported APIs or interfaces. A file-based workflow needs integration. | Manage indexed records through database interfaces. Editing source files requires an indexing workflow. | Edit authoritative Markdown directly in any editor. |

## Which mode should I use?

Make these three choices independently. You can start with keyword search, add an embedder later, and keep using the same Markdown.

```mermaid
flowchart TD
    A["Which mode should I use?"] --> S{"Need search across paraphrases?"}
    S -->|"No, exact terms are enough"| K["Keyword-only (SQLite FTS5)"]
    S -->|"Yes, and an embedder is available"| H["Hybrid (FTS5 + vector)"]
    A --> C{"Should compilation look up existing wiki context?"}
    C -->|"No, a single pass is enough"| O["Single-shot (compile --single)"]
    C -->|"Yes, allow bounded wiki lookups"| G["Agent mode (compile --agent)"]
    A --> M{"Do you need to build the index, run jobs, or write via MCP?"}
    M -->|"Yes"| N["Node CLI (vault-mem)"]
    M -->|"No, only query an existing index"| R["Rust companion (vault-mem-mcp)"]
```

- **Search.** Leave `embed.enabled: false` for keyword-only search. For hybrid, enable embeddings, configure a reachable embedding model, and run `vault-mem index`. The embedding model and the compile LLM are configured separately.
- **Compile.** Start with the default `single` for routine drafts. Try `compile --agent` when the model should search or read existing wiki pages before drafting. The agent's search tool uses FTS5 even when hybrid search is enabled for normal queries.
- **Runtime.** Use the Node CLI to build and refresh the index, run the pipeline, or manage reviews and pages. Once Node has built the index, you can use the native Rust binary (`vault-mem-mcp`) for fast local `search`/`toc`/`note` CLI commands and the core MCP tools (`vault_search`, `vault_index`, `vault_note`). With both runtimes, use `tokenizer: auto` because Rust always tokenizes in auto mode. [CLI & MCP reference](./cli-and-mcp.md)

## Hardware & model sizing guide

Use these as starting points for the **compile LLM**. Model size alone cannot predict fit or speed. Test with representative sources and account for quantization, context length, available memory, and inference runtime.

| Hardware and model tier | Recommended `pipeline.compileMaxSteps` | Starting `maxInputChars` per endpoint | When to use it |
| --- | --- | --- | --- |
| Edge device or laptop with a 4B–8B model | `2` for one possible lookup before the final draft | `12000`–`16000` | Start with single-shot for routine notes. Try agent mode on short sources that benefit from a targeted wiki lookup. |
| Workstation with a 14B–30B model | `3`–`4` for up to two or three lookups before the final draft | `24000`–`32000` | Try agent mode for decisions that need context from multiple pages. Compare output and elapsed time before raising the limit. |

`pipeline.compileMaxSteps` accepts 1–6 (default 3), including the final generation step. `llm.maxInputChars` caps the primary endpoint and `llm.fallbacks[].maxInputChars` caps each fallback. These are character limits across the request's message content, including instructions and any accumulated wiki context. An over-limit candidate is skipped. The limit does not truncate the prompt. A value of `0` removes the cap, and the model's own context window still applies.

If you run a small model on a laptop and a larger one on a workstation, set limits for each endpoint and place the larger model later in `llm.fallbacks`. Check that it is reachable and fits the input before relying on it for longer requests. [Configuration](./configuration.md) · [Troubleshooting](./troubleshooting.md)
