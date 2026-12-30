import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  expandTilde,
  getScheduler,
  initVault,
  loadConfig,
  resolveConfigDir,
  resolveConfigPath,
  resolveVaultConfigPath,
  saveConfig,
  sync,
  type Locale,
  type SchedulerAdapter,
  type VaultMemConfig,
} from "@blueheartsworkshop/vault-mem-core";
import { removeAgent, resolveAgentConfigPath, setupAgent, SETUP_TARGETS, type SetupTarget } from "./setup.js";
import { installPlugin, resolvePluginBundlePath, uninstallPlugin, type PluginTarget } from "./plugin.js";

const PACKAGE_NAME = "@blueheartsworkshop/vault-mem";
const ALL_TARGETS = SETUP_TARGETS;

/** Side effects that tests replace so they never touch launchctl, npm or the real PATH. */
export interface InstallDeps {
  scheduler?: SchedulerAdapter;
  homeDir?: string;
  fetchImpl?: typeof fetch;
  exec?: (command: string, args: string[]) => string;
}

export interface InstallOptions {
  vault?: string;
  locale?: Locale;
  agent?: string;
  noSchedule?: boolean;
  noGlobal?: boolean;
  noSync?: boolean;
  noGit?: boolean;
  noPlugin?: boolean;
  dryRun?: boolean;
  configPath?: string;
  currentCliPath?: string;
  pullOllama?: boolean;
  ollamaModel?: string;
  ollamaEmbed?: string;
}

export interface LlmSummary {
  source: "detected" | "pulled" | "existing" | "none";
  url?: string;
  model?: string;
  embedModel?: string;
}

export interface InstallResult {
  dryRun: boolean;
  locale: Locale;
  vault: string;
  configPath: string;
  globalInstall: "installed" | "failed" | "skipped";
  agents: SetupTarget[];
  plugins: PluginTarget[];
  scheduled: boolean;
  synced: boolean;
  llm: LlmSummary;
  warnings: string[];
}

export interface UninstallOptions {
  configPath?: string;
  vault?: string;
  keepConfig?: boolean;
  removeVault?: boolean;
  removeGlobal?: boolean;
  dryRun?: boolean;
}

export interface UninstallResult {
  ok: boolean;
  dryRun: boolean;
  locale: Locale;
  vault: string;
  configPath: string;
  schedulerRemoved: boolean;
  agents: SetupTarget[];
  configRemoved: boolean;
  vaultRemoved: boolean;
  globalRemoved: boolean;
  warnings: string[];
}

function defaultExec(command: string, args: string[]): string {
  // Show download progress, which would also overflow the capture buffer.
  const pulling = command === "ollama" && args[0] === "pull";
  return execFileSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", pulling ? "inherit" : "pipe"],
    // npm and where are .cmd shims on Windows and take only constant arguments.
    // ollama is a real executable and takes user-supplied model names: no shell.
    shell: process.platform === "win32" && command !== "ollama",
  });
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function realpathOr(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
}

export function detectSystemLocale(env: NodeJS.ProcessEnv = process.env): Locale {
  const value =
    env.LC_ALL || env.LC_MESSAGES || env.LANG || Intl.DateTimeFormat().resolvedOptions().locale;
  return value.toLowerCase().startsWith("ko") ? "ko" : "en";
}

export function detectInstalledAgents(homeDir: string = os.homedir()): SetupTarget[] {
  const has = (name: string) => fs.existsSync(path.join(homeDir, name));
  const found: SetupTarget[] = [];
  if (has(".claude.json") || has(".claude")) found.push("claude");
  if (has(".gemini")) found.push("antigravity");
  if (has(".cursor")) found.push("cursor");
  if (has(".codex")) found.push("codex");
  if (has(".orca")) found.push("orca");
  return found;
}

export function isRunningFromNpx(cliPath: string): boolean {
  return /([\\/]|^)_npx([\\/]|$)/i.test(cliPath) || /npm-cache[\\/]_npx/i.test(cliPath);
}

export async function detectLocalLlm(
  fetchImpl: typeof fetch = fetch,
): Promise<{ url: string; model?: string; embedModel?: string } | null> {
  for (const url of ["http://127.0.0.1:8010/v1", "http://127.0.0.1:11434/v1"]) {
    try {
      const res = await fetchImpl(`${url}/models`, { signal: AbortSignal.timeout(1500) });
      if (!res.ok) continue;
      const body = (await res.json()) as { data?: Array<{ id?: unknown }> };
      const ids = (body.data ?? [])
        .map((m) => m?.id)
        .filter((id): id is string => typeof id === "string" && id !== "");
      if (ids.length === 0) continue;
      return {
        url,
        model: ids.find((id) => !/embed/i.test(id)),
        embedModel: ids.find((id) => /embed/i.test(id)),
      };
    } catch {
      // Not running or not OpenAI-compatible: try the next candidate.
    }
  }
  return null;
}

/** `vault-mem` on PATH, ignoring the temporary shim that npx puts there. */
function findOnPath(exec: NonNullable<InstallDeps["exec"]>): string | null {
  try {
    const out =
      process.platform === "win32"
        ? exec("where", ["vault-mem"])
        : exec("/bin/sh", ["-c", "which -a vault-mem"]);
    for (const line of out.split(/\r?\n/)) {
      const hit = line.trim();
      if (!hit) continue;
      const real = realpathOr(hit);
      if (!isRunningFromNpx(hit) && !isRunningFromNpx(real)) return real;
    }
  } catch {
    // Not found.
  }
  return null;
}

export function resolvePermanentCliPath(
  currentCliPath: string,
  exec: NonNullable<InstallDeps["exec"]> = defaultExec,
): string {
  // The scheduler runs `node <path>`, so reject shell/.cmd shims (pnpm, Windows).
  const found = findOnPath(exec);
  return found && /\.[cm]?js$/i.test(found) ? found : realpathOr(currentCliPath);
}

function resolveTargets(agent: string, homeDir: string): SetupTarget[] {
  if (agent === "auto") return detectInstalledAgents(homeDir);
  if (agent === "all") return [...ALL_TARGETS];
  if (agent === "none") return [];
  const names = agent.split(",").map((s) => s.trim()).filter(Boolean);
  const unknown = names.filter((n) => !ALL_TARGETS.includes(n as SetupTarget));
  if (unknown.length > 0 || names.length === 0) {
    throw new Error(`Unknown --agent value "${agent}" (use auto, all, none, ${ALL_TARGETS.join(", ")})`);
  }
  return [...new Set(names)] as SetupTarget[];
}

function absoluteConfigPath(configPath?: string): string {
  return path.resolve(expandTilde(configPath ?? resolveConfigPath()));
}

const OLLAMA_URL = "http://127.0.0.1:11434/v1";

/** Pull the Ollama models and wire up the ones that succeeded. Null means: fall back to detection. */
function pullOllamaModels(
  cfg: VaultMemConfig,
  options: InstallOptions,
  exec: NonNullable<InstallDeps["exec"]>,
  warnings: string[],
): LlmSummary | null {
  const model = options.ollamaModel ?? "qwen2.5:7b";
  const embedModel = options.ollamaEmbed ?? "nomic-embed-text";
  if (options.dryRun) return { source: "pulled", url: OLLAMA_URL, model, embedModel };

  try {
    exec("ollama", ["--version"]);
  } catch {
    warnings.push("Ollama not found. Install from https://ollama.com and rerun with --pull-ollama.");
    return null;
  }

  const pull = (name: string): boolean => {
    try {
      exec("ollama", ["pull", name]);
      return true;
    } catch (err) {
      warnings.push(`ollama pull ${name} failed: ${errorMessage(err)}`);
      return false;
    }
  };
  const summary: LlmSummary = { source: "pulled", url: OLLAMA_URL };
  if (pull(model)) {
    cfg.llm = { ...cfg.llm, provider: "openai-compatible", url: OLLAMA_URL, model };
    summary.model = model;
  }
  if (pull(embedModel)) {
    cfg.embed = { ...cfg.embed, enabled: true, provider: "openai-compatible", url: OLLAMA_URL, model: embedModel };
    summary.embedModel = embedModel;
  }
  return summary.model || summary.embedModel ? summary : null;
}

/** Keep an existing config as is; on a first install, wire up a running local server. */
async function resolveLlm(
  cfg: VaultMemConfig,
  hadConfig: boolean,
  fetchImpl?: typeof fetch,
): Promise<LlmSummary> {
  if (hadConfig) {
    const model = cfg.llm.model || undefined;
    const embedModel = cfg.embed.enabled ? cfg.embed.model || undefined : undefined;
    return model || embedModel
      ? { source: "existing", url: cfg.llm.url, model, embedModel }
      : { source: "none" };
  }
  const local = await detectLocalLlm(fetchImpl);
  if (!local || (!local.model && !local.embedModel)) return { source: "none" };
  if (local.model) cfg.llm = { ...cfg.llm, url: local.url, model: local.model };
  if (local.embedModel) {
    cfg.embed = { ...cfg.embed, enabled: true, url: local.url, model: local.embedModel };
  }
  return { source: "detected", url: local.url, model: local.model, embedModel: local.embedModel };
}

export async function runInstall(
  options: InstallOptions = {},
  deps: InstallDeps = {},
): Promise<InstallResult> {
  const dryRun = Boolean(options.dryRun);
  const exec = deps.exec ?? defaultExec;
  const homeDir = deps.homeDir ?? os.homedir();
  const currentCliPath = options.currentCliPath ?? process.argv[1];
  const configPath = absoluteConfigPath(options.configPath);
  const warnings: string[] = [];
  // Validate before any side effect.
  const targets = resolveTargets(options.agent ?? "auto", homeDir);

  let globalInstall: InstallResult["globalInstall"] = "skipped";
  if (isRunningFromNpx(currentCliPath) && !dryRun && !options.noGlobal && !findOnPath(exec)) {
    try {
      exec("npm", ["install", "-g", PACKAGE_NAME]);
      globalInstall = "installed";
    } catch (err) {
      globalInstall = "failed";
      warnings.push(`npm install -g ${PACKAGE_NAME} failed: ${errorMessage(err)}`);
    }
  }

  const overrides = { configPath, ...(options.vault ? { vault: options.vault } : {}) };
  const loaded = loadConfig(overrides, { includeEnvApiKeys: false, includeVaultOverride: false });
  const globalLocale = options.locale ?? (loaded.locale);
  const cfg: VaultMemConfig = { ...loaded, locale: globalLocale };
  const vaultOverrides = { ...overrides, ...(options.locale ? { locale: options.locale } : {}) };
  const hasVaultConfig = Boolean(resolveVaultConfigPath(cfg.vault));
  const effective = hasVaultConfig
    ? loadConfig(vaultOverrides, { includeEnvApiKeys: false })
    : cfg;
  const locale = effective.locale;

  const hadConfig = fs.existsSync(configPath);
  const pulled = options.pullOllama ? pullOllamaModels(effective, options, exec, warnings) : null;
  const llm = pulled ?? (await resolveLlm(effective, hadConfig, deps.fetchImpl));

  if (!dryRun) {
    // Persist the installer changes without copying vault overrides into global config.
    if (hasVaultConfig && (llm.source === "pulled" || llm.source === "detected")) {
      if (llm.model) {
        const { provider, url, model } = effective.llm;
        cfg.llm = { ...cfg.llm, provider, url, model };
      }
      if (llm.embedModel) {
        const { enabled, provider, url, model } = effective.embed;
        cfg.embed = { ...cfg.embed, enabled, provider, url, model };
      }
    }
    initVault(cfg.vault, { locale, initGit: !options.noGit });
    saveConfig(cfg, configPath);
  }

  const agents: SetupTarget[] = [];
  const plugins: PluginTarget[] = [];
  const antigravityBundlePath = resolvePluginBundlePath("antigravity");
  const useAntigravityPlugin = !options.noPlugin && fs.existsSync(antigravityBundlePath);

  for (const target of targets) {
    if (target === "antigravity" && useAntigravityPlugin) {
      try {
        const res = installPlugin("antigravity", { homeDir, dryRun });
        if (res.installed || res.dryRun) plugins.push("antigravity");
      } catch (err) {
        warnings.push(`antigravity plugin: ${errorMessage(err)}`);
      }
      continue;
    }
    try {
      setupAgent(target, { dryRun, configPath: resolveAgentConfigPath(target, homeDir) });
      agents.push(target);
    } catch (err) {
      warnings.push(`${target}: ${errorMessage(err)}`);
    }
  }

  let scheduled = false;
  if (!options.noSchedule && !dryRun) {
    const cliPath = resolvePermanentCliPath(currentCliPath, exec);
    if (isRunningFromNpx(cliPath)) {
      warnings.push("Scheduler skipped: the CLI only exists in the temporary npx cache. Install it globally and rerun.");
    } else {
      try {
        const res = await (deps.scheduler ?? getScheduler()).install({
          label: effective.scheduler.label,
          intervalSeconds: effective.scheduler.intervalSeconds,
          command: realpathOr(process.execPath),
          args: [
            "--no-warnings", cliPath, "tick",
            ...(options.configPath ? ["--config", configPath] : []),
            ...(options.vault ? ["--vault", cfg.vault] : []),
          ],
        });
        scheduled = res.ok;
        if (!res.ok) warnings.push(res.message);
      } catch (err) {
        warnings.push(`Scheduler: ${errorMessage(err)}`);
      }
    }
  }

  let synced = false;
  if (!options.noSync && !dryRun) {
    try {
      const syncConfig = hasVaultConfig ? loadConfig(vaultOverrides, { includeEnvApiKeys: false }) : cfg;
      const res = await sync(syncConfig);
      synced = !res.git.error;
      if (res.git.error) warnings.push(res.git.error);
    } catch (err) {
      warnings.push(`Initial sync failed: ${errorMessage(err)}`);
    }
  }

  return { dryRun, locale, vault: cfg.vault, configPath, globalInstall, agents, plugins, scheduled, synced, llm, warnings };
}

/** Refuse recursive deletion of the filesystem root, the home directory or its ancestors. */
function isProtectedDir(dir: string, homeDir: string): boolean {
  const rel = path.relative(realpathOr(dir), realpathOr(homeDir));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export async function runUninstall(
  options: UninstallOptions = {},
  deps: InstallDeps = {},
): Promise<UninstallResult> {
  const dryRun = Boolean(options.dryRun);
  const homeDir = deps.homeDir ?? os.homedir();
  const configPath = absoluteConfigPath(options.configPath);
  const warnings: string[] = [];
  let ok = true;
  const fail = (message: string) => {
    ok = false;
    warnings.push(message);
  };

  let cfg: VaultMemConfig | null = null;
  try {
    cfg = loadConfig(
      { configPath, ...(options.vault ? { vault: options.vault } : {}) },
      { includeEnvApiKeys: false },
    );
  } catch (err) {
    warnings.push(errorMessage(err));
  }
  const locale = cfg?.locale ?? detectSystemLocale();
  const vault = cfg?.vault ?? "";

  let schedulerRemoved = false;
  if (!dryRun) {
    try {
      const label = cfg?.scheduler.label ?? "dev.vault-mem.tick";
      const res = await (deps.scheduler ?? getScheduler()).uninstall(label);
      schedulerRemoved = res.ok;
      if (!res.ok) fail(res.message);
    } catch (err) {
      fail(`Scheduler: ${errorMessage(err)}`);
    }
  }

  const agents: SetupTarget[] = [];
  for (const target of ALL_TARGETS) {
    try {
      const res = removeAgent(target, { dryRun, configPath: resolveAgentConfigPath(target, homeDir) });
      if (res.removed) agents.push(target);
    } catch (err) {
      fail(`${target}: ${errorMessage(err)}`);
    }
  }

  for (const target of ["antigravity", "claude", "codex"] as const) {
    try {
      uninstallPlugin(target, { homeDir, dryRun });
    } catch (err) {
      fail(`${target} plugin: ${errorMessage(err)}`);
    }
  }

  let configRemoved = false;
  if (!options.keepConfig && !dryRun) {
    const configDir = resolveConfigDir(homeDir);
    const candidates = new Set([configPath]);
    if (!options.configPath && !process.env.VAULT_MEM_CONFIG?.trim()) {
      try {
        const stat = fs.lstatSync(configDir, { throwIfNoEntry: false });
        if (stat?.isSymbolicLink() && path.dirname(configPath) === configDir) {
          candidates.delete(configPath);
        }
        if (stat?.isDirectory()) {
          for (const name of ["config.yaml", "config.yml", "config.json"]) {
            candidates.add(path.join(configDir, name));
          }
        }
      } catch (err) {
        fail(`Config: ${errorMessage(err)}`);
      }
    }
    for (const candidate of candidates) {
      try {
        const stat = fs.lstatSync(candidate, { throwIfNoEntry: false });
        if (!stat?.isFile() && !stat?.isSymbolicLink()) continue;
        fs.unlinkSync(candidate);
        configRemoved = true;
      } catch (err) {
        fail(`Config: ${errorMessage(err)}`);
      }
    }
  }

  let vaultRemoved = false;
  if (options.removeVault === true && !dryRun) {
    if (!cfg) {
      fail("Vault kept: the config could not be read, so the vault location is unknown.");
    } else if (fs.existsSync(vault)) {
      // Only delete something that is recognisably a vault.
      if (isProtectedDir(vault, homeDir) || !fs.existsSync(path.join(vault, "VAULT.md"))) {
        fail(`Vault kept: ${vault} is not safe to delete (protected directory or no VAULT.md).`);
      } else {
        try {
          fs.rmSync(vault, { recursive: true, force: true });
          vaultRemoved = true;
        } catch (err) {
          fail(`Vault: ${errorMessage(err)}`);
        }
      }
    }
  }

  let globalRemoved = false;
  if (options.removeGlobal === true && !dryRun) {
    try {
      (deps.exec ?? defaultExec)("npm", ["uninstall", "-g", PACKAGE_NAME]);
      globalRemoved = true;
    } catch (err) {
      fail(`npm uninstall -g ${PACKAGE_NAME} failed: ${errorMessage(err)}`);
    }
  }

  return {
    ok, dryRun, locale, vault, configPath,
    schedulerRemoved, agents, configRemoved, vaultRemoved, globalRemoved, warnings,
  };
}

function formatLlmStatus(llm: LlmSummary, ko: boolean, dryRun: boolean): string {
  const { source, url, model, embedModel } = llm;
  if (source === "none") {
    return ko
      ? "LLM: 미감지 (FTS5 키워드 검색은 바로 동작)"
      : "LLM: not detected (FTS5 keyword search works immediately)";
  }
  const models = [model, embedModel && `embed: ${embedModel}`].filter(Boolean).join(", ");
  if (source === "detected") {
    const detail = [url, models].filter(Boolean).join(" · ");
    return ko ? `LLM: 로컬 자동 감지 (${detail})` : `LLM: auto-detected (${detail})`;
  }
  if (source === "existing") {
    return ko ? `LLM: 기존 설정 유지 (${models})` : `LLM: existing config (${models})`;
  }
  const label = ko
    ? dryRun ? "Ollama 설치 예정" : "Ollama 자동 설치"
    : dryRun ? "Ollama will pull" : "Ollama pulled";
  return `LLM: ${label} (${models})`;
}

export function formatInstallResult(r: InstallResult): string {
  const ko = r.locale === "ko";
  const agents = r.agents.join(", ") || (ko ? "없음" : "none");
  const plugins = r.plugins.join(", ") || (ko ? "없음" : "none");
  const yes = (v: boolean) => (v ? (ko ? "완료" : "done") : ko ? "건너뜀" : "skipped");
  const lines = [
    r.dryRun
      ? ko ? "vault-mem 설치 미리보기 (변경 없음)" : "vault-mem install preview (nothing changed)"
      : ko ? "vault-mem 설치 완료" : "vault-mem installed",
    `  ${ko ? "볼트" : "Vault"}: ${r.vault}`,
    `  ${ko ? "설정" : "Config"}: ${r.configPath}`,
    `  ${ko ? "에이전트" : "Agents"}: ${agents}`,
    `  ${ko ? "플러그인" : "Plugins"}: ${plugins}`,
    `  ${formatLlmStatus(r.llm, ko, r.dryRun)}`,
  ];
  if (!r.dryRun) {
    lines.push(`  ${ko ? "예약 작업" : "Scheduler"}: ${yes(r.scheduled)}`);
    lines.push(`  ${ko ? "인덱싱" : "Index"}: ${yes(r.synced)}`);
  }
  for (const w of r.warnings) lines.push(`  ${ko ? "경고" : "Warning"}: ${w}`);
  if (r.llm.source === "none") {
    lines.push(
      ko
        ? "  안내: 자동 위키 컴파일·벡터 검색을 켜려면 `vault-mem install --pull-ollama`를 실행하거나 config.yaml에 LLM/API를 설정하세요."
        : "  Tip: For auto wiki compilation & vector search, run `vault-mem install --pull-ollama` or configure an LLM/API in config.yaml.",
    );
  }
  lines.push(ko ? '다음: vault-mem search "<질문>"' : 'Next: vault-mem search "<question>"');
  return lines.join("\n");
}

export function formatUninstallResult(r: UninstallResult): string {
  const ko = r.locale === "ko";
  const agents = r.agents.join(", ") || (ko ? "없음" : "none");
  const yes = (v: boolean) => (v ? (ko ? "제거" : "removed") : ko ? "변경 없음" : "unchanged");
  const lines = [
    r.dryRun
      ? ko ? "vault-mem 제거 미리보기 (변경 없음)" : "vault-mem uninstall preview (nothing changed)"
      : r.ok
        ? ko ? "vault-mem 제거 완료" : "vault-mem uninstalled"
        : ko ? "vault-mem 일부만 제거됨" : "vault-mem partially uninstalled",
    `  ${ko ? "MCP 항목" : "MCP entries"}: ${agents}`,
  ];
  if (!r.dryRun) {
    lines.push(`  ${ko ? "예약 작업" : "Scheduler"}: ${yes(r.schedulerRemoved)}`);
    lines.push(`  ${ko ? "설정" : "Config"}: ${yes(r.configRemoved)}`);
    if (r.globalRemoved) lines.push(`  ${ko ? "전역 패키지" : "Global package"}: ${yes(true)}`);
  }
  lines.push(
    r.vaultRemoved
      ? ko ? `  볼트를 삭제했습니다: ${r.vault}` : `  Vault deleted: ${r.vault}`
      : ko
        ? `  볼트의 Markdown 파일은 보존했습니다: ${r.vault || "(알 수 없음)"}`
        : `  Your vault Markdown files were preserved: ${r.vault || "(unknown)"}`,
  );
  for (const w of r.warnings) lines.push(`  ${ko ? "경고" : "Warning"}: ${w}`);
  return lines.join("\n");
}
