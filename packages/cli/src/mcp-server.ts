import fs from "node:fs";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  assertInsideVault,
  createEmbedProvider,
  formatFrontmatter,
  loadConfig,
  redact,
  search,
  slugify,
  writeAtomically,
  type ConfigOverrides,
} from "@blueheartsworkshop/vault-mem-core";

export function createVaultMcpServer(configOverrides?: ConfigOverrides): McpServer {
  const server = new McpServer({
    name: "vault-mem",
    version: "0.5.0",
  });

  server.registerTool(
    "vault_search",
    {
      title: "Search vault-mem (hybrid vector + FTS5)",
      description:
        "Search the configured vault-mem knowledge vault using hybrid vector + multilingual FTS5 search.",
      inputSchema: {
        query: z.string().min(1).describe("Natural-language question or keywords."),
        k: z.number().int().min(1).max(15).optional().describe("Max results (default 5)."),
        includeSuperseded: z
          .boolean()
          .optional()
          .describe("Include superseded/deprecated notes (default true; active replacements are auto-followed)."),
      },
    },
    async ({ query, k = 5, includeSuperseded }) => {
      const cfg = loadConfig(configOverrides);
      const vault = cfg.vault;
      const embedProvider = createEmbedProvider(cfg);
      const r = await search(vault, query, {
        k,
        includeSuperseded,
        tokenizer: cfg.tokenizer,
        minSimilarity: cfg.embed.minSimilarity,
        embed: embedProvider
          ? {
              enabled: true,
              model: embedProvider.model,
              embedFn: (inputs) => embedProvider.embed(inputs),
            }
          : undefined,
      });
      const head = `(${r.mode} search, ${r.results.length} results${
        r.mode === "hybrid" && r.bestSimilarity !== null ? `, best similarity ${r.bestSimilarity}` : ""
      })`;
      const body = r.results
        .map((x) => {
          const st = x.status.trim().toLowerCase();
          const staleTag =
            st === "superseded" || st === "deprecated"
              ? x.supersededBy
                ? ` [${st.toUpperCase()} -> ${x.supersededBy}]`
                : ` [${st.toUpperCase()}]`
              : "";
          const replacesTag = x.followedFrom ? ` [REPLACES ${x.followedFrom}]` : "";
          return `### ${x.title}${x.heading ? ` > ${x.heading}` : ""} (${x.rel})${staleTag}${replacesTag}\n${x.text}`;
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
      const vault = cfg.vault;
      if (!fs.lstatSync(vault, { throwIfNoEntry: false })) {
        return { content: [{ type: "text", text: "(index.md missing)\n\n---" }] };
      }
      const idxPath = assertInsideVault(vault, path.join(vault, "index.md"));
      const recPath = assertInsideVault(vault, path.join(vault, "recent-mem.md"));
      const idx = fs.existsSync(idxPath)
        ? fs.readFileSync(idxPath, "utf8")
        : "(index.md missing)";
      const q = filter.trim().toLowerCase();
      const filtered = q
        ? idx
            .split("\n")
            .filter((l) => l.startsWith("## ") || l.toLowerCase().includes(q))
            .join("\n")
        : idx;
      const rec = fs.existsSync(recPath)
        ? fs.readFileSync(recPath, "utf8").split("\n").slice(0, 35).join("\n")
        : "";
      return { content: [{ type: "text", text: `${filtered.trim()}\n\n---\n\n${rec.trim()}`.trim() }] };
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
    async ({ title, project = "general", content }) => {
      const cfg = loadConfig(configOverrides);
      const vault = cfg.vault;
      const day = new Date().toLocaleDateString("sv-SE");
      const cleanTitle = redact(title).trim();
      const rel = `raw/remote/${day}-${slugify(cleanTitle)}.md`;
      fs.mkdirSync(vault, { recursive: true });
      const abs = assertInsideVault(vault, path.join(vault, rel));
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      const cleanBody = redact(content).trim();
      if (fs.existsSync(abs)) {
        const prev = fs.readFileSync(abs, "utf8").replace(/\n*$/, "\n");
        writeAtomically(abs, `${prev}\n${cleanBody}\n`, 0o644);
      } else {
        writeAtomically(
          abs,
          `${formatFrontmatter({ title: cleanTitle, project: redact(project).trim(), date: day, source: "vault_note" })}\n${cleanBody}\n`,
          0o644,
        );
      }
      return { content: [{ type: "text", text: `Saved note to ${rel}` }] };
    },
  );

  return server;
}

export async function startVaultMcpServer(configOverrides?: ConfigOverrides): Promise<void> {
  const server = createVaultMcpServer(configOverrides);
  await server.connect(new StdioServerTransport());
}

const invokedScript = process.argv[1] ? path.basename(process.argv[1]) : "";
if (invokedScript === "mcp-server.mjs" || invokedScript === "mcp-server.ts") {
  await startVaultMcpServer();
}
