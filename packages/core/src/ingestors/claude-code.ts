import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { redact } from "../redact.js";
import type { IngestedTurn, Ingestor } from "./types.js";

function findJsonlFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      findJsonlFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
      out.push(full);
    }
  }
  return out;
}

function extractTextContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && "text" in part) {
          return String((part as { text?: unknown }).text ?? "");
        }
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

export class ClaudeCodeIngestor implements Ingestor {
  readonly name = "claude-code";
  private readonly rootDir: string;

  constructor(rootDir?: string) {
    this.rootDir = rootDir ?? path.join(os.homedir(), ".claude", "projects");
  }

  discover(): string[] {
    return findJsonlFiles(this.rootDir).sort();
  }

  readTurns(sinceIso?: string, limit = 200): IngestedTurn[] {
    const sinceMs = sinceIso ? Date.parse(sinceIso) : 0;
    const turns: IngestedTurn[] = [];
    for (const filePath of this.discover()) {
      if (turns.length >= limit) break;
      const project = path.basename(path.dirname(filePath)) || "general";
      let content = "";
      try {
        content = fs.readFileSync(filePath, "utf8");
      } catch {
        continue;
      }
      const lines = content.split(/\r?\n/).filter(Boolean);
      let pendingUser: { text: string; ts: string; idx: number } | null = null;
      for (let i = 0; i < lines.length; i++) {
        if (turns.length >= limit) break;
        let record: Record<string, unknown>;
        try {
          record = JSON.parse(lines[i]) as Record<string, unknown>;
        } catch {
          continue;
        }
        const ts =
          typeof record.timestamp === "string"
            ? record.timestamp
            : new Date().toISOString();
        const tsMs = Date.parse(ts);
        if (sinceMs && Number.isFinite(tsMs) && tsMs <= sinceMs) continue;

        const type = String(record.type ?? record.role ?? "");
        const msg = (record.message ?? record) as Record<string, unknown>;
        const text = extractTextContent(msg.content).trim();
        if (!text) continue;

        if (type === "user") {
          if (pendingUser) {
            turns.push({
              id: `${this.name}:${path.basename(filePath)}:${pendingUser.idx}`,
              source: this.name,
              project,
              timestamp: pendingUser.ts,
              userText: redact(pendingUser.text.slice(0, 1200)),
              filePath,
            });
          }
          pendingUser = { text, ts, idx: i };
        } else if (type === "assistant" && pendingUser) {
          turns.push({
            id: `${this.name}:${path.basename(filePath)}:${pendingUser.idx}`,
            source: this.name,
            project,
            timestamp: pendingUser.ts,
            userText: redact(pendingUser.text.slice(0, 1200)),
            assistantText: redact(text.slice(0, 1200)),
            filePath,
          });
          pendingUser = null;
        }
      }
      if (pendingUser && turns.length < limit) {
        turns.push({
          id: `${this.name}:${path.basename(filePath)}:${pendingUser.idx}`,
          source: this.name,
          project,
          timestamp: pendingUser.ts,
          userText: redact(pendingUser.text.slice(0, 1200)),
          filePath,
        });
        pendingUser = null;
      }
    }
    return turns;
  }
}
