import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { VaultMemConfig } from "../config.js";
import { getMessages } from "../i18n/index.js";
import { createLlmProvider, type LlmProvider } from "../providers/index.js";
import { loadIgnorePatterns, redact } from "../redact.js";
import {
  formatFrontmatter,
  parseFrontmatter,
  safeWikiPath,
  slugify,
  walkMarkdown,
} from "../vault.js";
import { recordEvent } from "./events.js";
import { readPipelineState, writePipelineState } from "./promote.js";

const VALID_CATEGORIES = new Set([
  "projects",
  "concepts",
  "decisions",
  "howto",
  "queries",
]);

export function rebuildIndex(cfg: VaultMemConfig): string {
  const msg = getMessages(cfg.locale);
  const ignore = loadIgnorePatterns(cfg.vault);
  const wikiFiles = walkMarkdown(path.join(cfg.vault, "wiki"), cfg.vault, ignore);
  const groups = new Map<string, string[]>();

  for (const rel of wikiFiles) {
    const abs = path.join(cfg.vault, rel);
    const raw = fs.readFileSync(abs, "utf8");
    const { data } = parseFrontmatter(raw);
    const stem = path.basename(rel, ".md");
    const title = data.title || stem;
    const summary = data.summary ? ` — ${data.summary}` : "";
    const status = (data.status || "active").toLowerCase();
    const badge =
      status === "superseded"
        ? ` [${cfg.locale === "ko" ? "대체됨" : "superseded"}${
            data.superseded_by ? ` -> ${data.superseded_by}` : ""
          }]`
        : "";
    const category = rel.split("/")[1] || "other";
    const list = groups.get(category) ?? [];
    list.push(`- [[${stem}|${title}]]${badge} (\`${rel}\`)${summary}`);
    groups.set(category, list);
  }

  const lines: string[] = [msg.vault.indexTitle, "", msg.vault.indexIntro, ""];
  for (const [cat, items] of [...groups.entries()].sort()) {
    lines.push(`## ${cat}`, "", ...items, "");
  }
  const content = `${lines.join("\n").trim()}\n`;
  fs.writeFileSync(path.join(cfg.vault, "index.md"), content, "utf8");
  return content;
}

export interface CompileOptions {
  llm?: LlmProvider;
  dryRun?: boolean;
}

export interface CompileResult {
  compiled: string[];
  pagesWritten: string[];
  skipped: number;
}

export function listUncompiledSources(cfg: VaultMemConfig): string[] {
  const state = readPipelineState(cfg.vault);
  const compiled = state.compiledSources ?? {};
  const ignore = loadIgnorePatterns(cfg.vault);
  const rawFiles = walkMarkdown(path.join(cfg.vault, "raw"), cfg.vault, ignore);
  const pending: string[] = [];
  for (const rel of rawFiles) {
    const text = fs.readFileSync(path.join(cfg.vault, rel), "utf8");
    const hash = createHash("sha1").update(text).digest("hex");
    if (compiled[rel] !== hash) pending.push(rel);
  }
  return pending;
}

export async function compile(
  cfg: VaultMemConfig,
  options: CompileOptions = {},
): Promise<CompileResult> {
  const state = readPipelineState(cfg.vault);
  const compiledMap = { ...(state.compiledSources ?? {}) };
  const pending = listUncompiledSources(cfg);
  if (pending.length === 0) {
    return { compiled: [], pagesWritten: [], skipped: 0 };
  }

  const llm = options.llm ?? createLlmProvider(cfg);
  const compiled: string[] = [];
  const pagesWritten: string[] = [];

  for (const rel of pending) {
    const abs = path.join(cfg.vault, rel);
    const raw = fs.readFileSync(abs, "utf8");
    const hash = createHash("sha1").update(raw).digest("hex");
    const { data, body } = parseFrontmatter(raw);

    const schema = {
      type: "object",
      properties: {
        pages: {
          type: "array",
          items: {
            type: "object",
            properties: {
              category: { type: "string" },
              title: { type: "string" },
              summary: { type: "string" },
              tags: { type: "array", items: { type: "string" } },
              markdown: { type: "string" },
            },
            required: ["category", "title", "markdown"],
          },
        },
      },
      required: ["pages"],
    };

    const res = await llm.chatJson<{
      pages: Array<{
        category: string;
        title: string;
        summary?: string;
        tags?: string[];
        markdown: string;
      }>;
    }>(
      [
        {
          role: "system",
          content:
            "Compile raw engineering notes into clean evergreen wiki Markdown pages. Return strict JSON matching the schema. Categories: projects, concepts, decisions, howto, queries.",
        },
        {
          role: "user",
          content: `Source: ${rel}\nTitle: ${data.title ?? ""}\n\n${body.slice(0, 7000)}`,
        },
      ],
      schema,
    );

    const pages = (res.pages ?? []).slice(0, cfg.pipeline.maxPagesPerSource);
    const today = new Date().toLocaleDateString("sv-SE");
    for (const p of pages) {
      const cat = VALID_CATEGORIES.has(p.category) ? p.category : "concepts";
      const fileSlug = slugify(p.title || path.basename(rel, ".md"));
      const targetRel = safeWikiPath(`wiki/${cat}/${fileSlug}.md`);
      if (!targetRel) continue;
      const targetAbs = path.join(cfg.vault, targetRel);
      const fm = formatFrontmatter({
        title: redact(p.title || fileSlug),
        summary: p.summary ? redact(p.summary) : undefined,
        tags: p.tags ?? [],
        status: "active",
        updated: today,
      });
      const content = `${fm}\n${redact(p.markdown).trim()}\n\n## ${
        cfg.locale === "ko" ? "출처" : "Sources"
      }\n- \`${rel}\`\n`;
      if (!options.dryRun) {
        fs.mkdirSync(path.dirname(targetAbs), { recursive: true });
        fs.writeFileSync(targetAbs, content, "utf8");
      }
      pagesWritten.push(targetRel);
    }

    compiledMap[rel] = hash;
    compiled.push(rel);
  }

  if (!options.dryRun) {
    state.compiledSources = compiledMap;
    writePipelineState(cfg.vault, state);
    rebuildIndex(cfg);
    fs.appendFileSync(
      path.join(cfg.vault, "log.md"),
      `- ${new Date().toISOString()} compile: ${compiled.length} sources -> ${pagesWritten.length} pages\n`,
      "utf8",
    );
    recordEvent(cfg.vault, {
      level: "info",
      job: "compile",
      message: `compile completed (${compiled.length} sources -> ${pagesWritten.length} pages)`,
      data: { sources: compiled.length, pages: pagesWritten.length },
    });
  }

  return { compiled, pagesWritten, skipped: 0 };
}
