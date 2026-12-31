import { execFile } from "node:child_process";
import fs from "node:fs";
import * as nodeModule from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  ConfigOverrides,
  LintReport,
  MonitorAction,
  PendingReview,
  SearchResponse,
  VaultPageDetail,
  VaultPageSummary,
  VaultStatusSnapshot,
} from "@blueheartsworkshop/vault-mem-core";

const READ_TIMEOUT_MS = 60_000;
const WRITE_TIMEOUT_MS = 30 * 60_000;

function isExecutable(file: string): boolean {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

export function resolveVaultMemCli(): [command: string, ...args: string[]] {
  if (process.env.VAULT_MEM_BIN) return [process.env.VAULT_MEM_BIN];

  const modulePath = fileURLToPath(import.meta.url);
  const dir = path.dirname(modulePath);
  const scripts = [
    path.resolve(dir, "../../cli/dist/cli.mjs"),
    path.resolve(dir, "../../../../../cli/dist/cli.mjs"), // Staged plugin inside the workspace.
  ];
  if (path.basename(modulePath) === "cli.mjs") scripts.unshift(modulePath);
  for (const script of scripts) {
    if (fs.existsSync(script)) return [process.execPath, "--no-warnings", script];
  }
  try {
    const script = nodeModule.createRequire(import.meta.url).resolve("@blueheartsworkshop/vault-mem/dist/cli.mjs");
    return [process.execPath, "--no-warnings", script];
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException;
    if (code !== "MODULE_NOT_FOUND" && code !== "ERR_PACKAGE_PATH_NOT_EXPORTED") throw err;
  }

  const home = os.homedir();
  const binDirs = [
    ...(process.env.PATH ?? "").split(path.delimiter),
    path.dirname(process.execPath),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    path.join(home, ".local", "bin"),
    path.join(home, ".npm-global", "bin"),
    path.join(home, ".volta", "bin"),
  ];
  const names = process.platform === "win32" ? ["vault-mem.exe", "vault-mem.cmd", "vault-mem"] : ["vault-mem"];
  for (const binDir of binDirs) {
    for (const name of names) {
      const binary = path.resolve(binDir, name);
      if (isExecutable(binary)) return [binary];
    }
  }
  return ["vault-mem"];
}

export function canUseCliBridge(overrides?: ConfigOverrides): boolean {
  return process.env.VAULT_MEM_MONITOR_TRANSPORT !== "in-process"
    && Object.keys(overrides ?? {}).every((key) => key === "vault" || key === "configPath");
}

function flagValue(flag: string, value: string): string[] {
  return value.startsWith("--") ? [`--${flag}=${value}`] : [`--${flag}`, value];
}

function cliError(err: Error, command: string, stdout: string, stderr: string): Error {
  if ((err as NodeJS.ErrnoException).code === "ENOENT" && !stdout && !stderr) {
    return Object.assign(
      new Error(`vault-mem CLI not found (${command}). Install @blueheartsworkshop/vault-mem, set VAULT_MEM_BIN, or set VAULT_MEM_MONITOR_TRANSPORT=in-process.`),
      { code: "VAULT_MEM_CLI_NOT_FOUND" },
    );
  }
  let message: string | undefined;
  try {
    const result = JSON.parse(stdout) as { error?: string };
    if (typeof result?.error === "string") message = result.error;
  } catch {
    // Text commands report failures through stderr or stdout.
  }
  message ??= stderr.match(/^(?:\w*Error): (.+)$/m)?.[1] || stderr.trim() || stdout.trim();
  const error = new Error(message || err.message);
  const fsCode = /^(E[A-Z]+):/.exec(error.message)?.[1];
  return fsCode ? Object.assign(error, { code: fsCode }) : error;
}

function quoteBatchArgument(value: string): string {
  // cmd.exe expands variables even inside quotes.
  if (/["%!\r\n\0]/.test(value)) {
    throw new Error("Cannot pass this argument through a Windows batch file. Set VAULT_MEM_BIN to vault-mem.exe or use in-process transport.");
  }
  return '"' + value.replace(/\\+$/, "$&$&") + '"';
}

export function execVaultCli(
  args: string[],
  overrides?: ConfigOverrides,
  timeoutMs = READ_TIMEOUT_MS,
): Promise<string> {
  const [command, ...prefix] = resolveVaultMemCli();
  const configArgs = [
    ...(overrides?.configPath ? flagValue("config", overrides.configPath) : []),
    ...(overrides?.vault ? flagValue("vault", overrides.vault) : []),
  ];
  const separator = args.indexOf("--");
  const argv = separator < 0
    ? [...args, ...configArgs]
    : [...args.slice(0, separator), ...configArgs, ...args.slice(separator)];

  return new Promise((resolve, reject) => {
    const shell = process.platform === "win32" && /\.(?:cmd|bat)$/i.test(command);
    const commandArgs = [...prefix, ...argv];
    const executable = shell ? [command, ...commandArgs].map(quoteBatchArgument).join(" ") : command;
    execFile(executable, shell ? [] : commandArgs, {
      encoding: "utf8",
      shell,
      maxBuffer: 10 * 1024 * 1024,
      timeout: timeoutMs,
      env: { ...process.env, NODE_NO_WARNINGS: "1" },
    }, (err, stdout, stderr) => {
      if (err) reject(cliError(err, command, stdout, stderr));
      else resolve(stdout);
    });
  });
}

async function cliJson<T>(args: string[], overrides?: ConfigOverrides, timeoutMs?: number): Promise<T> {
  return JSON.parse(await execVaultCli(args, overrides, timeoutMs)) as T;
}

function jsonArgs(command: string[], value: string, flags: string[] = []): string[] {
  // Keep flag-like input positional so it cannot change the CLI options.
  return value.startsWith("--")
    ? [...command, ...flags, "--json", "--", value]
    : [...command, value, ...flags, "--json"];
}

export function cliGetStatus(overrides?: ConfigOverrides): Promise<VaultStatusSnapshot> {
  return cliJson(["status", "--json"], overrides);
}

export async function cliRunAction(action: MonitorAction, overrides?: ConfigOverrides) {
  try {
    if (action === "lint") {
      const rep = await cliJson<LintReport>(["lint", "--report"], overrides, WRITE_TIMEOUT_MS);
      return {
        ok: true,
        action,
        message: `lint done (${rep.totalPages} pages, ${rep.brokenLinks.length} broken, ${rep.orphanPages.length} orphans)`,
      };
    }
    const output = (await execVaultCli([action], overrides, WRITE_TIMEOUT_MS)).trim();
    const counts = /^(?:sync|index): (\d+ pages, \d+ indexed, \d+ chunks) \([^\r\n]+\)$/.exec(output);
    return { ok: true, action, message: counts ? `${action} done (${counts[1]})` : output };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const busy = /^Another (?:vault-mem job|job \([^\r\n]+\)) is already running\.$/.test(message);
    return { ok: false, ...(busy ? { busy: true } : {}), action, message };
  }
}

export interface SearchFilterOptions {
  project?: string;
  category?: string;
  tag?: string;
  since?: string;
}

export async function cliSearch(
  query: string,
  k: number,
  overrides?: ConfigOverrides,
  includeSuperseded = true,
  filters?: SearchFilterOptions,
) {
  const flags = ["--k", String(Math.max(1, Math.min(20, Math.round(k)))), "--no-project-boost"];
  if (!includeSuperseded) flags.push("--exclude-superseded");
  if (filters?.project?.trim()) flags.push("--project", filters.project.trim());
  if (filters?.category?.trim()) flags.push("--category", filters.category.trim());
  if (filters?.tag?.trim()) flags.push("--tag", filters.tag.trim());
  if (filters?.since?.trim()) flags.push("--since", filters.since.trim());
  try {
    const response = await cliJson<SearchResponse>(jsonArgs(["search"], query, flags), overrides);
    return { ok: true, query, response, ...response };
  } catch (err) {
    return { ok: false, query, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function cliListReviews(overrides?: ConfigOverrides) {
  return { reviews: await cliJson<PendingReview[]>(["review", "list", "--json"], overrides) };
}

export async function cliDecideReview(action: "approve" | "dismiss", id: string, overrides?: ConfigOverrides) {
  const result = await cliJson<{ ok: boolean; review?: PendingReview }>(
    jsonArgs(["review", action], id), overrides, WRITE_TIMEOUT_MS,
  );
  return action === "approve" ? { ok: true, review: result.review } : { ok: true, dismissed: result };
}

export async function cliListPages(overrides?: ConfigOverrides) {
  return { pages: await cliJson<VaultPageSummary[]>(["pages", "--json"], overrides) };
}

export async function cliReadPage(rel: string, overrides?: ConfigOverrides): Promise<VaultPageDetail | null> {
  try {
    return await cliJson<VaultPageDetail>(jsonArgs(["page"], rel), overrides);
  } catch (err) {
    if (err instanceof Error && /^(?:Page not found(?::|\.?$)|404\b)/.test(err.message)) return null;
    throw err;
  }
}

export function cliSupersedePage(rel: string, by?: string, overrides?: ConfigOverrides) {
  return cliJson<{ ok: boolean; path?: string }>(
    jsonArgs(["supersede"], rel, by === undefined ? [] : flagValue("by", by)), overrides, WRITE_TIMEOUT_MS,
  );
}

export async function cliRestorePage(rel: string, overrides?: ConfigOverrides) {
  const page = await cliJson<{ ok: boolean; rel: string }>(jsonArgs(["restore"], rel), overrides, WRITE_TIMEOUT_MS);
  return { ok: true, page };
}
