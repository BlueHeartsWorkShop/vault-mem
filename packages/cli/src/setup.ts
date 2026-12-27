import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type SetupTarget = "claude" | "antigravity" | "cursor";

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

export function resolveAgentConfigPath(target: SetupTarget): string {
  const home = os.homedir();
  if (target === "claude") return path.join(home, ".claude.json");
  if (target === "antigravity") {
    return path.join(home, ".gemini", "antigravity", "mcp_config.json");
  }
  return path.join(home, ".cursor", "mcp.json");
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

  // Read existing config without destroying it on parse failure
  let data: Record<string, unknown> = {};
  if (fs.existsSync(configPath)) {
    try {
      data = JSON.parse(fs.readFileSync(configPath, "utf8")) as Record<string, unknown>;
    } catch (err) {
      // Do NOT overwrite the user's file on JSON parse failure.
      // Throw a clear error so the user can fix their config manually.
      throw new Error(
        `Failed to parse JSON at config path "${configPath}": ${err instanceof Error ? err.message : err}. ` +
          "No user MCP config was modified. Please fix the JSON and retry.",
      );
    }
  } else {
    // Config does not exist yet; start with empty data
    data = {};
  }

  // Create a backup of the existing config before overwriting (if not dryRun)
  if (!dryRun && fs.existsSync(configPath)) {
    const bakPath = configPath + ".bak";
    try {
      fs.copyFileSync(configPath, bakPath);
    } catch {
      // Backup failed; continue but warn the user
    }
  }

  const servers =
    data.mcpServers && typeof data.mcpServers === "object"
      ? (data.mcpServers as Record<string, unknown>)
      : {};
  servers["vault-mem"] = entry;
  data.mcpServers = servers;

  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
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

  const servers = data?.mcpServers;
  if (!servers || typeof servers !== "object" || !("vault-mem" in servers)) return result;
  if (!dryRun) {
    // A failed backup aborts the edit: never rewrite a config we could not preserve.
    fs.copyFileSync(configPath, `${configPath}.bak`);
    delete (servers as Record<string, unknown>)["vault-mem"];
    fs.writeFileSync(configPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  }
  return { ...result, removed: true };
}
