import fs from "node:fs";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  createEmbedProvider,
  expandTilde,
  loadConfig,
  redact,
  search,
  slugify,
} from "@vault-mem/core";

export function createVaultMcpServer(): McpServer {
  const server = new McpServer({
    name: "vault-mem",
    version: "0.1.0",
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
      },
    },
    async ({ query, k = 5 }) => {
      const cfg = loadConfig();
      const vault = path.resolve(expandTilde(cfg.vault));
      const embedProvider = createEmbedProvider(cfg);
      const r = await search(vault, query, {
        k,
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
        r.bestSimilarity !== null ? `, best similarity ${r.bestSimilarity}` : ""
      })`;
      const body = r.results
        .map(
          (x) =>
            `### ${x.title}${x.heading ? ` > ${x.heading}` : ""} (${x.rel})\n${x.text}`,
        )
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
      const cfg = loadConfig();
      const vault = path.resolve(expandTilde(cfg.vault));
      const idxPath = path.join(vault, "index.md");
      const recPath = path.join(vault, "recent-mem.md");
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
      const cfg = loadConfig();
      const vault = path.resolve(expandTilde(cfg.vault));
      const day = new Date().toLocaleDateString("sv-SE");
      const rel = `raw/remote/${day}-${slugify(title)}.md`;
      const abs = path.join(vault, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      const cleanTitle = redact(title).trim();
      const cleanBody = redact(content).trim();
      if (fs.existsSync(abs)) {
        const prev = fs.readFileSync(abs, "utf8").replace(/\n*$/, "\n");
        fs.writeFileSync(abs, `${prev}\n${cleanBody}\n`, "utf8");
      } else {
        fs.writeFileSync(
          abs,
          `---\ntitle: ${cleanTitle}\nproject: ${project}\ndate: ${day}\nsource: vault_note\n---\n\n${cleanBody}\n`,
          "utf8",
        );
      }
      return { content: [{ type: "text", text: `Saved note to ${rel}` }] };
    },
  );

  return server;
}

export async function startVaultMcpServer(): Promise<void> {
  const server = createVaultMcpServer();
  await server.connect(new StdioServerTransport());
}

const invokedScript = process.argv[1] ? path.basename(process.argv[1]) : "";
if (invokedScript === "mcp-server.mjs" || invokedScript === "mcp-server.ts") {
  await startVaultMcpServer();
}
