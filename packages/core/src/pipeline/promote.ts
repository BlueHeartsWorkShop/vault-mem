import fs from "node:fs";
import path from "node:path";
import { getMetaDir, type VaultMemConfig } from "../config.js";
import { createIngestors, type IngestedTurn } from "../ingestors/index.js";
import { createLlmProvider, type LlmProvider } from "../providers/index.js";
import { redact } from "../redact.js";
import { formatFrontmatter, slugify } from "../vault.js";
import { recordEvent } from "./events.js";

export interface PipelineState {
  lastPromotedAt?: string;
  promotedIds?: string[];
  compiledSources?: Record<string, string>;
}

export function readPipelineState(vault: string): PipelineState {
  const file = path.join(getMetaDir(vault), "state.json");
  if (!fs.existsSync(file)) return {};
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as PipelineState;
  } catch {
    return {};
  }
}

export function writePipelineState(vault: string, state: PipelineState): void {
  fs.mkdirSync(getMetaDir(vault), { recursive: true });
  fs.writeFileSync(
    path.join(getMetaDir(vault), "state.json"),
    `${JSON.stringify(state, null, 2)}\n`,
    "utf8",
  );
}

export function collectPendingTurns(
  cfg: VaultMemConfig,
  customTurns?: IngestedTurn[],
): IngestedTurn[] {
  const state = readPipelineState(cfg.vault);
  const seen = new Set(state.promotedIds ?? []);
  const rawTurns =
    customTurns ??
    createIngestors(cfg).flatMap((ing) =>
      ing.readTurns(state.lastPromotedAt, cfg.pipeline.maxTurnsPerBatch),
    );
  return rawTurns
    .filter((t) => !seen.has(t.id))
    .slice(0, cfg.pipeline.maxTurnsPerBatch);
}

export interface PromoteOptions {
  llm?: LlmProvider;
  turns?: IngestedTurn[];
  dryRun?: boolean;
}

export interface PromoteResult {
  processed: number;
  written: string[];
}

export async function promote(
  cfg: VaultMemConfig,
  options: PromoteOptions = {},
): Promise<PromoteResult> {
  const turns = collectPendingTurns(cfg, options.turns);
  if (turns.length === 0) {
    return { processed: 0, written: [] };
  }

  const llm = options.llm ?? createLlmProvider(cfg);
  const state = readPipelineState(cfg.vault);
  const seen = new Set(state.promotedIds ?? []);
  const written: string[] = [];
  const sessionsDir = path.join(cfg.vault, "raw", "sessions");
  fs.mkdirSync(sessionsDir, { recursive: true });

  const grouped = new Map<string, IngestedTurn[]>();
  for (const t of turns) {
    const list = grouped.get(t.project) ?? [];
    list.push(t);
    grouped.set(t.project, list);
  }

  for (const [project, projectTurns] of grouped.entries()) {
    const digest = projectTurns
      .map(
        (t, idx) =>
          `[${idx + 1}] (${t.source} @ ${t.timestamp})\nUser: ${t.userText}${
            t.assistantText ? `\nAssistant: ${t.assistantText}` : ""
          }`,
      )
      .join("\n\n---\n\n");

    const prompt = `Extract durable technical knowledge, architectural decisions, setup steps, and root-cause fixes from these session turns for project "${project}". Skip greetings, chatter, and secrets.`;
    const schema = {
      type: "object",
      properties: {
        title: { type: "string" },
        summary: { type: "string" },
        notes: { type: "array", items: { type: "string" } },
      },
      required: ["title", "notes"],
    };

    const result = await llm.chatJson<{
      title: string;
      summary?: string;
      notes: string[];
    }>(
      [
        {
          role: "system",
          content:
            cfg.locale === "ko"
              ? "기술적 결정·설정·트러블슈팅만 간결한 JSON으로 추출하세요."
              : "Extract only durable engineering knowledge as concise JSON.",
        },
        { role: "user", content: `${prompt}\n\n${digest}` },
      ],
      schema,
    );

    const cleanNotes = (result.notes ?? [])
      .map((n) => redact(String(n).trim()))
      .filter(Boolean);
    if (cleanNotes.length === 0) continue;

    const day = new Date().toLocaleDateString("sv-SE");
    const slug = slugify(`${project}-${result.title || "session-notes"}`);
    const rel = `raw/sessions/${day}-${slug}.md`;
    const abs = path.join(cfg.vault, rel);
    const fm = formatFrontmatter({
      title: redact(result.title || `${project} notes`),
      project,
      date: day,
      summary: result.summary ? redact(result.summary) : undefined,
      source: "promote",
    });
    const body = cleanNotes.map((n) => `- ${n}`).join("\n");

    if (!options.dryRun) {
      fs.writeFileSync(abs, `${fm}\n${body}\n`, "utf8");
      written.push(rel);
    } else {
      written.push(rel);
    }
  }

  for (const t of turns) seen.add(t.id);
  if (!options.dryRun) {
    state.promotedIds = [...seen].slice(-2000);
    state.lastPromotedAt = new Date().toISOString();
    writePipelineState(cfg.vault, state);
    recordEvent(cfg.vault, {
      level: "info",
      job: "promote",
      message: `promote completed (${turns.length} turns -> ${written.length} files)`,
      data: { processed: turns.length, written: written.length },
    });
  }

  return { processed: turns.length, written };
}
