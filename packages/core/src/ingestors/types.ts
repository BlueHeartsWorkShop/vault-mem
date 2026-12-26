export interface IngestedTurn {
  id: string;
  source: string;
  project: string;
  timestamp: string;
  userText: string;
  assistantText?: string;
  filePath: string;
}

export interface Ingestor {
  readonly name: string;
  discover(): string[];
  readTurns(sinceIso?: string, limit?: number): IngestedTurn[];
}

export function extractProjectName(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const segments = normalized.split("/").filter(Boolean);
  for (let i = segments.length - 2; i >= 0; i--) {
    const seg = segments[i];
    if (
      ["projects", "repos", "dev", "develop", "code", "workspace", "src"].includes(
        seg.toLowerCase(),
      )
    ) {
      return segments[i + 1] ?? "general";
    }
  }
  return segments.at(-2) ?? "general";
}
