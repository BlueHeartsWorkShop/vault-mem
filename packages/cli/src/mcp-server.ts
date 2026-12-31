import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  createEmbedProvider,
  createRerankFn,
  detectCurrentProject,
  formatCompactSearchResults,
  formatPageTimeline,
  getPageTimeline,
  loadConfig,
  search,
  type ConfigOverrides,
} from "@blueheartsworkshop/vault-mem-core";
import { registerMonitorTools } from "@blueheartsworkshop/vault-mem-monitor";
import { readVaultToc, saveVaultNote } from "./vault-ops.js";

export function createVaultMcpServer(configOverrides?: ConfigOverrides): McpServer {
  const server = new McpServer({
    name: "vault-mem",
    version: "0.10.0",
  });

  server.registerTool(
    "vault_search",
    {
      title: "Search vault-mem (hybrid vector + FTS5)",
      description:
        "Search the configured vault-mem knowledge vault using hybrid vector + multilingual FTS5 search.",
      inputSchema: {
        query: z.string().min(1).describe("Natural-language question or keywords."),
        k: z.number().int().min(1).max(20).optional().describe("Max results (default 5)."),
        includeSuperseded: z
          .boolean()
          .optional()
          .describe("Include superseded/deprecated notes (default true; active replacements are auto-followed)."),
        project: z.string().optional().describe("Filter results by project name."),
        category: z.string().optional().describe("Filter results by category."),
        tag: z.string().optional().describe("Filter results by tag."),
        since: z.string().optional().describe("Filter results by date (YYYY-MM-DD)."),
        compact: z
          .boolean()
          .optional()
          .describe("Return compact index-only entries (~50 tokens/result, omitting full body text) for progressive disclosure."),
      },
    },
    async ({ query, k = 5, includeSuperseded, project, category, tag, since, compact }: {
        query: string;
        k?: number;
        includeSuperseded?: boolean;
        project?: string;
        category?: string;
        tag?: string;
        since?: string;
        compact?: boolean;
      }) => {
      const cfg = loadConfig(configOverrides);
      const vault = cfg.vault;
      const embedProvider = createEmbedProvider(cfg);
      const rerankFn = createRerankFn(cfg);
      const boostProject = project?.trim() ? undefined : detectCurrentProject();
      const r = await search(vault, query, {
        k: Math.min(Math.max(1, k ?? 5), 20),
        includeSuperseded,
        tokenizer: cfg.tokenizer,
        minSimilarity: cfg.embed.minSimilarity,
        project: project?.trim() || undefined,
        category: category?.trim() || undefined,
        tag: tag?.trim() || undefined,
        since: since?.trim() || undefined,
        boostProject,
        projectBoost: cfg.search?.projectBoost,
        recencyDecay: cfg.search?.recencyDecay,
        compact: compact === true,
        rerank: rerankFn ? { enabled: true, topN: cfg.search.rerank.topN, rerankFn } : undefined,
        embed: embedProvider
          ? {
              enabled: true,
              model: embedProvider.model,
              embedFn: (inputs) => embedProvider.embed(inputs),
            }
          : undefined,
      });
      if (compact) {
        return { content: [{ type: "text", text: formatCompactSearchResults(r, { includeBestSimilarity: true }) }] };
      }
      const head = `(${r.mode} search, ${r.results.length} results${
        r.mode === "hybrid" && r.bestSimilarity !== null ? `, best similarity ${r.bestSimilarity}` : ""
      }${r.reranked ? ", reranked" : ""})`;
      const body = r.results
        .map((x) => {
          const st = x.status.trim().toLowerCase();
          const staleTag =
            st === "superseded" || st === "deprecated"
              ? x.supersededBy
                ? ` [${st.toUpperCase()} -> ${x.supersededBy}]`
                : ` [${st.toUpperCase()}]`
              : "";
          const pendingTag =
            !staleTag && x.pendingSupersede && x.pendingSupersede.length > 0
              ? ` [POSSIBLY SUPERSEDED, PENDING REVIEW -> ${x.pendingSupersede.map((p) => p.newRel).join(", ")}]`
              : "";
          const replacesTag = x.followedFrom ? ` [REPLACES ${x.followedFrom}]` : "";
          const expiredTag = x.expired && x.validUntil ? ` [EXPIRED ${x.validUntil}]` : "";
          return `### ${x.title}${x.heading ? ` > ${x.heading}` : ""} (${x.rel})${staleTag}${expiredTag}${pendingTag}${replacesTag}\n${x.text}`;
        })
        .join("\n\n");
      return { content: [{ type: "text", text: `${head}\n\n${body}`.trim() }] };
    },
  );

  server.registerTool(
    "vault_index",
    {
      title: "Read vault-mem index",
      description: "Read index.md (optionally filtered by keyword) and recent-mem.md.",
      inputSchema: {
        filter: z.string().optional(),
      },
    },
    async ({ filter = "" }) => {
      const cfg = loadConfig(configOverrides);
      const { text } = readVaultToc(cfg.vault, filter);
      return { content: [{ type: "text", text }] };
    },
  );

  server.registerTool(
    "vault_note",
    {
      title: "Save durable note to vault-mem inbox",
      description:
        "Save an architectural decision, root-cause fix, or setup note into raw/remote/ (secrets automatically redacted).",
      inputSchema: {
        title: z.string().min(1),
        project: z.string().optional(),
        content: z.string().min(1),
      },
    },
    async ({ title, project, content }) => {
      const cfg = loadConfig(configOverrides);
      const { rel } = saveVaultNote(cfg.vault, { title, project, content });
      return { content: [{ type: "text", text: `Saved note to ${rel}` }] };
    },
  );

  server.registerTool(
    "vault_timeline",
    {
      title: "Inspect page timeline & lineage",
      description:
        "Inspect git history, replaces/superseded_by lineage, temporal date metadata, and connected links timeline for a wiki page.",
      inputSchema: {
        rel: z.string().min(1).describe("Wiki page path (e.g. wiki/decisions/my-decision.md)."),
        limit: z.number().int().min(1).max(100).optional().describe("Max git commits to include (default 20)."),
      },
    },
    async ({ rel, limit }) => {
      try {
        const cfg = loadConfig(configOverrides);
        const timeline = getPageTimeline(cfg.vault, rel, { limit });
        if (!timeline) {
          return { isError: true, content: [{ type: "text", text: `Page not found: ${rel}` }] };
        }
        return { content: [{ type: "text", text: formatPageTimeline(timeline) }] };
      } catch (err) {
        return { isError: true, content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }] };
      }
    },
  );

  registerMonitorTools(server, configOverrides);

  return server;
}

export async function startVaultMcpServer(configOverrides?: ConfigOverrides): Promise<void> {
  const server = createVaultMcpServer(configOverrides);
  await server.connect(new StdioServerTransport());
}
