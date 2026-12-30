import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { removeAgent, resolveAgentConfigPath } from "./setup.js";

export type PluginTarget = "antigravity" | "claude" | "codex" | "orca";

export const PLUGIN_TARGETS: readonly PluginTarget[] = ["antigravity", "claude", "codex", "orca"];

export interface PluginInfo {
  target: PluginTarget;
  bundlePath: string;
  bundleExists: boolean;
  installedPath: string | null;
  installed: boolean;
}

export interface PluginInstallResult {
  target: PluginTarget;
  bundlePath: string;
  installedPath: string | null;
  dryRun: boolean;
  installed: boolean;
  legacyRemoved: boolean;
  duplicateMcpRemoved: boolean;
  message: string;
}

export interface PluginUninstallResult {
  target: PluginTarget;
  installedPath: string | null;
  dryRun: boolean;
  removed: boolean;
  message: string;
}

/** Resolve the bundled `dist/plugins` directory for the CLI package or dev checkout. */
export function resolvePluginsRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "plugins"),
    path.resolve(here, "../dist/plugins"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return candidates[0];
}

export function resolvePluginBundlePath(target: PluginTarget): string {
  return path.join(resolvePluginsRoot(), target);
}

export function resolveInstalledPluginPath(
  target: PluginTarget,
  homeDir: string = os.homedir(),
): string | null {
  if (target === "antigravity") {
    return path.join(homeDir, ".gemini", "config", "plugins", "vault-mem");
  }
  if (target === "claude") {
    return path.join(homeDir, ".claude", "plugins", "vault-mem");
  }
  if (target === "codex") {
    return path.join(homeDir, ".codex", "plugins", "vault-mem");
  }
  return null;
}

export function resolveLegacyMonitorPluginPath(
  target: PluginTarget,
  homeDir: string = os.homedir(),
): string | null {
  if (target === "antigravity") {
    return path.join(homeDir, ".gemini", "config", "plugins", "vault-mem-monitor");
  }
  return null;
}

function pathExists(p: string | null): boolean {
  if (!p) return false;
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

export function listPlugins(homeDir: string = os.homedir()): PluginInfo[] {
  return PLUGIN_TARGETS.map((target) => {
    const bundlePath = resolvePluginBundlePath(target);
    const installedPath = resolveInstalledPluginPath(target, homeDir);
    return {
      target,
      bundlePath,
      bundleExists: fs.existsSync(bundlePath),
      installedPath,
      installed: pathExists(installedPath),
    };
  });
}

function removeEntry(targetPath: string): void {
  const stat = fs.lstatSync(targetPath);
  if (stat.isSymbolicLink() || stat.isFile()) {
    fs.unlinkSync(targetPath);
  } else {
    fs.rmSync(targetPath, { recursive: true, force: true });
  }
}

export function installPlugin(
  target: PluginTarget,
  options: {
    homeDir?: string;
    dryRun?: boolean;
    removeLegacyMonitor?: boolean;
  } = {},
): PluginInstallResult {
  const homeDir = options.homeDir ?? os.homedir();
  const dryRun = Boolean(options.dryRun);
  const removeLegacyMonitor = options.removeLegacyMonitor !== false;
  const bundlePath = resolvePluginBundlePath(target);
  const installedPath = resolveInstalledPluginPath(target, homeDir);

  if (!fs.existsSync(bundlePath)) {
    throw new Error(`Plugin bundle for "${target}" not found at ${bundlePath}. Run build first.`);
  }

  if (target === "orca" || installedPath === null) {
    return {
      target,
      bundlePath,
      installedPath: null,
      dryRun,
      installed: false,
      legacyRemoved: false,
      duplicateMcpRemoved: false,
      message: `Orca uses manual config: merge ${path.join(bundlePath, "orca-mcp.json")} or run \`vault-mem monitor\`.`,
    };
  }

  const legacyPath = resolveLegacyMonitorPluginPath(target, homeDir);
  const hasLegacy = removeLegacyMonitor && pathExists(legacyPath);
  const antigravityConfigPath =
    target === "antigravity" ? resolveAgentConfigPath("antigravity", homeDir) : null;
  let hasDuplicateMcp = false;
  let duplicateCheckError: string | null = null;
  if (antigravityConfigPath !== null && fs.existsSync(antigravityConfigPath)) {
    try {
      hasDuplicateMcp = removeAgent("antigravity", {
        dryRun: true,
        configPath: antigravityConfigPath,
      }).removed;
    } catch (err) {
      duplicateCheckError = err instanceof Error ? err.message : String(err);
    }
  }

  if (dryRun) {
    const notes: string[] = [];
    if (hasLegacy) notes.push(`would remove legacy ${legacyPath}`);
    if (hasDuplicateMcp && antigravityConfigPath) {
      notes.push(`would remove duplicate "vault-mem" MCP entry from ${antigravityConfigPath}`);
    }
    if (duplicateCheckError && antigravityConfigPath) {
      notes.push(`warning: could not inspect ${antigravityConfigPath}: ${duplicateCheckError}`);
    }
    const suffix = notes.length ? ` (${notes.join("; ")})` : "";
    return {
      target,
      bundlePath,
      installedPath,
      dryRun: true,
      installed: false,
      legacyRemoved: false,
      duplicateMcpRemoved: false,
      message: `Would install ${target} plugin to ${installedPath}${suffix}.`,
    };
  }

  const parentDir = path.dirname(installedPath);
  fs.mkdirSync(parentDir, { recursive: true });
  const stagedPath = path.join(parentDir, `.${path.basename(installedPath)}.tmp-${process.pid}-${Date.now()}`);
  const backupPath = path.join(parentDir, `.${path.basename(installedPath)}.bak-${process.pid}-${Date.now()}`);
  let hadExisting = false;
  let swapped = false;
  try {
    fs.cpSync(bundlePath, stagedPath, { recursive: true, force: true });
    if (pathExists(installedPath)) {
      fs.renameSync(installedPath, backupPath);
      hadExisting = true;
    }
    fs.renameSync(stagedPath, installedPath);
    swapped = true;
    if (hadExisting) {
      removeEntry(backupPath);
    }
  } catch (err) {
    if (!swapped && hadExisting && pathExists(backupPath) && !pathExists(installedPath)) {
      try {
        fs.renameSync(backupPath, installedPath);
      } catch {
        // Leave backup in place for manual recovery.
      }
    }
    if (pathExists(stagedPath)) {
      try {
        removeEntry(stagedPath);
      } catch {
        // Best-effort cleanup.
      }
    }
    throw err;
  }

  let legacyRemoved = false;
  if (hasLegacy && legacyPath) {
    removeEntry(legacyPath);
    legacyRemoved = true;
  }

  let duplicateMcpRemoved = false;
  let duplicateWarning: string | null = duplicateCheckError;
  if (hasDuplicateMcp && antigravityConfigPath) {
    try {
      duplicateMcpRemoved = removeAgent("antigravity", {
        configPath: antigravityConfigPath,
      }).removed;
    } catch (err) {
      duplicateWarning = err instanceof Error ? err.message : String(err);
    }
  }

  const notes: string[] = [];
  if (target === "claude") notes.push(`or load directly via \`claude --plugin-dir "${bundlePath}"\``);
  if (legacyRemoved) notes.push("removed legacy vault-mem-monitor");
  if (duplicateMcpRemoved) notes.push("removed duplicate vault-mem MCP entry");
  if (duplicateWarning && antigravityConfigPath) {
    notes.push(`warning: check ${antigravityConfigPath} manually (${duplicateWarning})`);
  }
  const extra = notes.length ? ` (${notes.join("; ")})` : "";
  return {
    target,
    bundlePath,
    installedPath,
    dryRun: false,
    installed: true,
    legacyRemoved,
    duplicateMcpRemoved,
    message: `Installed ${target} plugin to ${installedPath}${extra}.`,
  };
}

export function uninstallPlugin(
  target: PluginTarget,
  options: { homeDir?: string; dryRun?: boolean } = {},
): PluginUninstallResult {
  const homeDir = options.homeDir ?? os.homedir();
  const dryRun = Boolean(options.dryRun);
  const installedPath = resolveInstalledPluginPath(target, homeDir);

  if (!installedPath) {
    return {
      target,
      installedPath: null,
      dryRun,
      removed: false,
      message: `${target} does not use a managed plugin directory.`,
    };
  }

  if (!pathExists(installedPath)) {
    return {
      target,
      installedPath,
      dryRun,
      removed: false,
      message: `${target} plugin is not installed at ${installedPath}.`,
    };
  }

  if (dryRun) {
    return {
      target,
      installedPath,
      dryRun: true,
      removed: false,
      message: `Would remove ${target} plugin from ${installedPath}.`,
    };
  }

  removeEntry(installedPath);
  return {
    target,
    installedPath,
    dryRun: false,
    removed: true,
    message: `Removed ${target} plugin from ${installedPath}.`,
  };
}
