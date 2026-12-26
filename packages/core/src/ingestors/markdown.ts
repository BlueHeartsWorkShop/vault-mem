import fs from "node:fs";
import path from "node:path";
import { redact } from "../redact.js";
import { parseFrontmatter, walkMarkdown } from "../vault.js";
import type { IngestedTurn, Ingestor } from "./types.js";

export class MarkdownDirIngestor implements Ingestor {
  readonly name = "markdown";
  private readonly dirs: string[];

  constructor(dirs: string[]) {
    this.dirs = dirs;
  }

  discover(): string[] {
    const files: string[] = [];
    for (const dir of this.dirs) {
      if (!fs.existsSync(dir)) continue;
      for (const rel of walkMarkdown(dir)) {
        files.push(path.join(dir, rel));
      }
    }
    return files.sort();
  }

  readTurns(sinceIso?: string, limit = 200): IngestedTurn[] {
    const sinceMs = sinceIso ? Date.parse(sinceIso) : 0;
    const turns: IngestedTurn[] = [];
    for (const filePath of this.discover()) {
      if (turns.length >= limit) break;
      let stat: fs.Stats;
      try {
        stat = fs.statSync(filePath);
      } catch {
        continue;
      }
      if (sinceMs && stat.mtimeMs <= sinceMs) continue;
      let raw = "";
      try {
        raw = fs.readFileSync(filePath, "utf8");
      } catch {
        continue;
      }
      const { data, body } = parseFrontmatter(raw);
      const title = data.title || path.basename(filePath, ".md");
      const project = data.project || path.basename(path.dirname(filePath)) || "notes";
      turns.push({
        id: `${this.name}:${filePath}:${Math.floor(stat.mtimeMs)}`,
        source: this.name,
        project,
        timestamp: stat.mtime.toISOString(),
        userText: redact(`# ${title}\n\n${body.trim().slice(0, 1200)}`),
        filePath,
      });
    }
    return turns;
  }
}
