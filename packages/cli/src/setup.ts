import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeAtomically } from "@blueheartsworkshop/vault-mem-core";

export type SetupTarget = "claude" | "antigravity" | "cursor" | "codex" | "orca";

export const SETUP_TARGETS: readonly SetupTarget[] = ["claude", "antigravity", "cursor", "codex", "orca"];

export interface SetupResult {
  target: SetupTarget;
  configPath: string;
  dryRun: boolean;
  entry: Record<string, unknown>;
  written: boolean;
}

export function buildMcpEntry(): Record<string, unknown> {
  return {
    command: "vault-mem",
    args: ["mcp"],
  };
}

export function resolveAgentConfigPath(target: SetupTarget, home: string = os.homedir()): string {
  if (target === "codex") return path.join(home, ".codex", "config.toml");
  if (target === "orca") return path.join(home, ".orca", "mcp.json");
  if (target === "claude") return path.join(home, ".claude.json");
  if (target === "antigravity") {
    return path.join(home, ".gemini", "antigravity", "mcp_config.json");
  }
  return path.join(home, ".cursor", "mcp.json");
}

const TOML_KEY = `(?:vault-mem|"vault-mem"|'vault-mem')`;
const CODEX_HEADER = new RegExp(`^\\[\\s*mcp_servers\\s*\\.\\s*${TOML_KEY}\\s*(\\.[^\\]]*)?\\]\\s*(#.*)?$`);
// Other spellings of the same server; appending our table next to one would make the TOML invalid.
const CODEX_DOTTED = new RegExp(`^mcp_servers\\s*\\.\\s*${TOML_KEY}\\s*[.=]`);
const CODEX_INLINE = new RegExp(`^${TOML_KEY}\\s*[.=]`);

/** Table headers only: lines inside multi-line strings and arrays are skipped. */
function tomlHeaders(lines: string[]): { index: number; text: string }[] {
  const headers: { index: number; text: string }[] = [];
  let quote = "";
  let depth = 0;
  lines.forEach((line, index) => {
    const text = line.trim();
    if (!quote && depth === 0 && text.startsWith("[")) {
      headers.push({ index, text });
      return;
    }
    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (quote) {
        if (char === "\\" && quote.startsWith('"')) i++;
        else if (line.startsWith(quote, i)) {
          i += quote.length - 1;
          quote = "";
        }
      } else if (char === "#") {
        break;
      } else if (char === '"' || char === "'") {
        quote = line.startsWith(char.repeat(3), i) ? char.repeat(3) : char;
        i += quote.length - 1;
      } else if (char === "[" || char === "{") {
        depth++;
      } else if (char === "]" || char === "}") {
        depth--;
      }
    }
    if (quote.length === 1) quote = ""; // single-line strings cannot span lines
  });
  return headers;
}

/** [start, end) line ranges of the vault-mem table and its subtables, without trailing comments. */
function codexBlocks(lines: string[], configPath: string): { start: number; end: number; sub: boolean }[] {
  const headers = tomlHeaders(lines);
  const sectionEnd = (i: number) => headers[i + 1]?.index ?? lines.length;
  const root = lines.slice(0, headers[0]?.index ?? lines.length);
  const conflict =
    root.some((line) => CODEX_DOTTED.test(line.trim())) ||
    headers.some(
      (header, i) =>
        /^\[\s*mcp_servers\s*\]/.test(header.text) &&
        lines.slice(header.index + 1, sectionEnd(i)).some((line) => CODEX_INLINE.test(line.trim())),
    );
  if (conflict) {
    throw new Error(
      `"${configPath}" defines mcp_servers.vault-mem without a [mcp_servers.vault-mem] table. ` +
        "No user MCP config was modified. Please edit that entry manually.",
    );
  }
  return headers.flatMap((header, i) => {
    const match = CODEX_HEADER.exec(header.text);
    if (!match) return [];
    let end = sectionEnd(i);
    while (end > header.index + 1 && /^\s*(#.*)?$/.test(lines[end - 1])) end--;
    return [{ start: header.index, end, sub: Boolean(match[1]) }];
  });
}

function readCodexConfig(configPath: string): { lines: string[]; eol: string } {
  const raw = fs.existsSync(configPath) ? fs.readFileSync(configPath, "utf8") : "";
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);
  if (lines[lines.length - 1] === "") lines.pop();
  return { lines, eol };
}

/** Write after backing up; a failed backup aborts so an unpreserved config is never rewritten. */
function writeCodexConfig(configPath: string, lines: string[], eol: string): void {
  if (fs.existsSync(configPath)) fs.copyFileSync(configPath, `${configPath}.bak`);
  else fs.mkdirSync(path.dirname(configPath), { recursive: true });
  writeAtomically(configPath, lines.length ? `${lines.join(eol)}${eol}` : "", 0o600);
}

function setupCodex(configPath: string, entry: Record<string, unknown>): void {
  const { lines, eol } = readCodexConfig(configPath);
  const table = [
    "[mcp_servers.vault-mem]",
    ...Object.entries(entry).map(([key, value]) => `${key} = ${JSON.stringify(value)}`),
  ];
  const main = codexBlocks(lines, configPath).find((block) => !block.sub);
  if (main) lines.splice(main.start, main.end - main.start, ...table);
  else lines.push(...(lines.at(-1)?.trim() ? [""] : []), ...table);
  writeCodexConfig(configPath, lines, eol);
}

function removeCodex(configPath: string, dryRun: boolean): boolean {
  const { lines, eol } = readCodexConfig(configPath);
  const blocks = codexBlocks(lines, configPath);
  if (!blocks.length) return false;
  if (dryRun) return true;
  for (const { start, end } of blocks.reverse()) {
    lines.splice(start, end - start);
    // Do not leave a doubled blank line where the block was.
    while (start < lines.length && !lines[start].trim() && (start === 0 || !lines[start - 1].trim())) {
      lines.splice(start, 1);
    }
  }
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  writeCodexConfig(configPath, lines, eol);
  return true;
}

export function setupAgent(
  target: SetupTarget,
  options: { dryRun?: boolean; configPath?: string } = {},
): SetupResult {
  const configPath = options.configPath ?? resolveAgentConfigPath(target);
  const dryRun = Boolean(options.dryRun);
  const entry = buildMcpEntry();

  if (dryRun) {
    return { target, configPath, dryRun: true, entry, written: false };
  }

  if (target === "codex") {
    setupCodex(configPath, entry);
    return { target, configPath, dryRun: false, entry, written: true };
  }

  // Read existing config without destroying it on parse failure
  let data: Record<string, unknown> = {};
  if (fs.existsSync(configPath)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
    } catch (err) {
      // Do NOT overwrite the user's file on JSON parse failure.
      // Throw a clear error so the user can fix their config manually.
      throw new Error(
        `Failed to parse JSON at config path "${configPath}": ${err instanceof Error ? err.message : err}. ` +
          "No user MCP config was modified. Please fix the JSON and retry.",
      );
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(
        `Expected a JSON object at config path "${configPath}". No user MCP config was modified.`,
      );
    }
    data = parsed as Record<string, unknown>;
  } else {
    // Config does not exist yet; start with empty data
    data = {};
  }

  let servers: Record<string, unknown>;
  if (data.mcpServers === undefined) {
    servers = {};
  } else if (data.mcpServers && typeof data.mcpServers === "object" && !Array.isArray(data.mcpServers)) {
    servers = data.mcpServers as Record<string, unknown>;
  } else {
    throw new Error(
      `Expected "mcpServers" to be a JSON object at config path "${configPath}". No user MCP config was modified.`,
    );
  }

  // Create a backup of the existing config before overwriting (abort if backup fails)
  if (!dryRun && fs.existsSync(configPath)) {
    const bakPath = configPath + ".bak";
    fs.copyFileSync(configPath, bakPath);
  }

  servers["vault-mem"] = entry;
  data.mcpServers = servers;

  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  writeAtomically(configPath, `${JSON.stringify(data, null, 2)}\n`, 0o600);
  return { target, configPath, dryRun: false, entry, written: true };
}

export interface RemoveResult {
  target: SetupTarget;
  configPath: string;
  dryRun: boolean;
  removed: boolean;
}

export function removeAgent(
  target: SetupTarget,
  options: { dryRun?: boolean; configPath?: string } = {},
): RemoveResult {
  const configPath = options.configPath ?? resolveAgentConfigPath(target);
  const dryRun = Boolean(options.dryRun);
  const result = { target, configPath, dryRun, removed: false };
  if (!fs.existsSync(configPath)) return result;
  if (target === "codex") return { ...result, removed: removeCodex(configPath, dryRun) };

  const raw = fs.readFileSync(configPath, "utf8");
  if (!raw.trim()) return result;
  let data: Record<string, unknown> | null;
  try {
    data = JSON.parse(raw) as Record<string, unknown> | null;
  } catch (err) {
    throw new Error(
      `Failed to parse JSON at config path "${configPath}": ${err instanceof Error ? err.message : err}. ` +
        "No user MCP config was modified. Please fix the JSON and retry.",
    );
  }

  const servers = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>).mcpServers : undefined;
  if (!servers || typeof servers !== "object" || Array.isArray(servers) || !("vault-mem" in servers)) return result;
  if (!dryRun) {
    // A failed backup aborts the edit: never rewrite a config we could not preserve.
    fs.copyFileSync(configPath, `${configPath}.bak`);
    delete (servers as Record<string, unknown>)["vault-mem"];
    writeAtomically(configPath, `${JSON.stringify(data, null, 2)}\n`, 0o600);
  }
  return { ...result, removed: true };
}
