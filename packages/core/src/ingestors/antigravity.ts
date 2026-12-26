import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { redact } from "../redact.js";
import type { IngestedTurn, Ingestor } from "./types.js";

function findTranscripts(dir: string, out: string[] = []): string[] {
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
      findTranscripts(full, out);
    } else if (entry.isFile() && entry.name === "transcript.jsonl") {
      out.push(full);
    }
  }
  return out;
}

export class AntigravityIngestor implements Ingestor {
  readonly name = "antigravity";
  private readonly rootDir: string;

  constructor(rootDir?: string) {
    this.rootDir =
      rootDir ?? path.join(os.homedir(), ".gemini", "antigravity", "brain");
  }

  discover(): string[] {
    return findTranscripts(this.rootDir).sort();
  }

  readTurns(sinceIso?: string, limit = 200): IngestedTurn[] {
    const sinceMs = sinceIso ? Date.parse(sinceIso) : 0;
    const turns: IngestedTurn[] = [];
    for (const filePath of this.discover()) {
      if (turns.length >= limit) break;
      const relPath = path.relative(this.rootDir, filePath);
      const convId = relPath.replace(/\.jsonl$/, "") || "session";
      let raw = "";
      try {
        raw = fs.readFileSync(filePath, "utf8");
      } catch {
        continue;
      }
      const lines = raw.split(/\r?\n/).filter(Boolean);
      for (let i = 0; i < lines.length; i++) {
        if (turns.length >= limit) break;
        let rec: Record<string, unknown>;
        try {
          rec = JSON.parse(lines[i]) as Record<string, unknown>;
        } catch {
          continue;
        }
        const role = String(rec.role ?? rec.type ?? "");
        if (role !== "user") continue;
        const ts =
          typeof rec.timestamp === "string"
            ? rec.timestamp
            : new Date().toISOString();
        const tsMs = Date.parse(ts);
        if (sinceMs && Number.isFinite(tsMs) && tsMs <= sinceMs) continue;
        const text = String(rec.content ?? rec.text ?? "").trim();
        if (!text) continue;
        turns.push({
          id: `${this.name}:${convId}:${i}`,
          source: this.name,
          project: "antigravity",
          timestamp: ts,
          userText: redact(text.slice(0, 1200)),
          filePath,
        });
      }
    }
    return turns;
  }
}
