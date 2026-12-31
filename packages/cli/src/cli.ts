import fs from "node:fs";
import path from "node:path";
import {
  acquireJobLock,
  approveReview,
  assertInsideVault,
  buildIndex,
  clearKnowledgeGaps,
  compile,
  createEmbedProvider,
  createRerankFn,
  detectCurrentProject,
  dismissKnowledgeGap,
  dismissReview,
  expandTilde,
  formatCompactSearchResults,
  formatConfigYaml,
  formatMarkdownSummary,
  formatOffloadResult,
  formatPageTimeline,
  formatRestoreOffloadResult,
  formatVaultOverrideTemplate,
  getConfigJsonSchema,
  getKnowledgeGaps,
  getScheduler,
  getVaultStatus,
  getPageTimeline,
  initVault,
  lint,
  listPendingReviews,
  listVaultPages,
  loadConfig,
  migrateConfigToYaml,
  OFFLOAD_CATEGORIES,
  offloadCoreFile,
  promote,
  readVaultPage,
  rebuildIndex,
  redactConfigSecrets,
  resolveConfigPath,
  resolveVaultConfigPath,
  restoreOffloadBackup,
  restorePage,
  runNightly,
  runTick,
  runWeekly,
  saveConfig,
  search,
  supersedePage,
  sync,
  writeAtomically,
  type ConfigOverrides,
  type Locale,
  type OffloadOptions,
} from "@blueheartsworkshop/vault-mem-core";
import {
  formatInstallResult,
  formatUninstallResult,
  runInstall,
  runUninstall,
} from "./install.js";
import { startVaultMcpServer } from "./mcp-server.js";
import {
  installPlugin,
  listPlugins,
  PLUGIN_TARGETS,
  resolvePluginBundlePath,
  uninstallPlugin,
  type PluginTarget,
} from "./plugin.js";
import { setupAgent, SETUP_TARGETS, type SetupTarget } from "./setup.js";
import { readVaultToc, saveVaultNote } from "./vault-ops.js";

// Flags that never take a value, so `install --dry-run <dir>` keeps <dir> positional.
const BOOLEAN_FLAGS = new Set([
  "dry-run", "json", "no-schedule", "no-global", "no-sync", "no-git", "no-plugin",
  "keep-config", "keep-json", "force", "remove-vault", "remove-global", "pull-ollama", "exclude-superseded", "all", "report",
  "agent", "single", "full", "links", "raw", "compact", "no-project-boost", "no-recency-decay", "no-queue-stale",
  "apply", "no-index", "rerank", "no-rerank", "clear",
]);

type Flags = Record<string, string | true | undefined>;

function formatPageLinks(page: { backlinks?: Array<{ rel: string; title: string; kind: string }>; outgoingLinks?: Array<{ rel: string; title: string; kind: string }> }, showEmpty: boolean): string {
  const sections: string[] = [];
  const backlinks = page.backlinks ?? [];
  const outgoingLinks = page.outgoingLinks ?? [];
  if (backlinks.length > 0 || showEmpty) {
    sections.push([`Backlinks (${backlinks.length}):`, ...(backlinks.length ? backlinks.map((l) => `  - ${l.rel} (${l.title}) [${l.kind}]`) : ["  (none)"])].join("\n"));
  }
  if (outgoingLinks.length > 0 || showEmpty) {
    sections.push([`Outgoing links (${outgoingLinks.length}):`, ...(outgoingLinks.length ? outgoingLinks.map((l) => `  - ${l.rel} (${l.title}) [${l.kind}]`) : ["  (none)"])].join("\n"));
  }
  return sections.join("\n");
}

type MultiFlags = Record<string, Array<string | true> | undefined>;

function parseFlags(argv: string[]): { positional: string[]; flags: Flags; multiFlags: MultiFlags } {
  const positional: string[] = [];
  const flags: Flags = Object.create(null);
  const multiFlags: MultiFlags = Object.create(null);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith("--")) {
      const equals = a.indexOf("=");
      const key = a.slice(2, equals < 0 ? undefined : equals);
      const next = argv[i + 1];
      let value: string | true = true;
      if (equals >= 0 && BOOLEAN_FLAGS.has(key)) {
        const raw = a.slice(equals + 1).toLowerCase();
        if (raw === "false" || raw === "0") {
          flags[key] = undefined;
          continue;
        }
        value = raw === "true" || raw === "1" ? true : a.slice(equals + 1);
      } else if (equals >= 0 && !BOOLEAN_FLAGS.has(key)) {
        value = a.slice(equals + 1);
      } else if (!BOOLEAN_FLAGS.has(key) && next !== undefined && !next.startsWith("--")) {
        value = next;
        i++;
      }
      flags[key] = value;
      (multiFlags[key] ??= []).push(value);
    } else {
      positional.push(a);
    }
  }
  return { positional, flags, multiFlags };
}

function offloadFlag(flags: Flags, key: string): string | undefined {
  const value = flags[key];
  if (value === undefined) return undefined;
  if (value === true || !value.trim()) throw new Error(`--${key} requires a value.`);
  return value;
}

function offloadListFlag(multiFlags: MultiFlags, key: string): string[] | undefined {
  return multiFlags[key]?.flatMap((value) => {
    const values = typeof value === "string" ? value.split(",").map((part) => part.trim()).filter(Boolean) : [];
    if (!values.length) throw new Error(`--${key} requires a value.`);
    return values;
  });
}

function offloadIntFlag(flags: Flags, key: string): number | undefined {
  const value = flags[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !/^\d+$/.test(value) || !Number.isInteger(Number(value))) {
    throw new Error(`--${key} must be a non-negative integer.`);
  }
  return Number(value);
}

function printHelp(): void {
  console.log(`vault-mem — Local-first LLM wiki & hybrid memory CLI

Get started (one line):
  vault-mem install [<dir> | --vault <dir>] [--locale en|ko]
                    [--agent auto|all|claude|antigravity|cursor|codex|orca|none]
                    [--no-schedule] [--no-global] [--no-sync] [--no-git] [--no-plugin] [--dry-run] [--json]
                    [--pull-ollama] [--ollama-model <name>] [--ollama-embed <name>]

Remove cleanly (vault Markdown files are kept by default):
  vault-mem uninstall [--keep-config] [--remove-vault] [--remove-global] [--dry-run] [--json]

Usage:
  vault-mem init [<dir> | --vault <dir>] [--locale en|ko]
  vault-mem config path [--json]
  vault-mem config show [--json]
  vault-mem config migrate [--keep-json] [--dry-run] [--json]
  vault-mem config init-vault [--vault <dir>] [--force]
  vault-mem config schema
  vault-mem search <query> [--k 5] [--project <name>] [--category <cat>] [--tag <tag>] [--since <YYYY-MM-DD>] [--no-project-boost] [--no-recency-decay] [--rerank | --no-rerank] [--exclude-superseded] [--full] [--compact] [--json]
  vault-mem gaps [--limit <1..100>] [--dismiss <query> | --clear] [--json]
  vault-mem toc [<keyword> | --filter <keyword>] [--json]
  vault-mem note <title | --title <title>> [--project <name>]
                 [--content <text> | --file <path>] [--json] (reads piped stdin by default)
  vault-mem pages [--status <active|superseded|deprecated|all>] [--category <cat>] [--json]
  vault-mem page <wiki/path.md> [--links | --raw] [--json]
  vault-mem timeline <wiki/path.md> [--limit <1..100>] [--json]
  vault-mem offload <file> [--apply | --dry-run] [--section <name>] [--all] [--force]
                           [--category <projects|concepts|decisions|howto|queries>]
                           [--target <wiki|raw>] [--project <name>] [--tag <tag>]
                           [--min-chars <n>] [--min-lines <n>] [--heading-level <2|3>]
                           [--backup-dir <dir> | --backup-file <path>] [--no-index] [--json]
  vault-mem offload <file> --restore <backup-file> [--apply | --dry-run] [--json]
  vault-mem index
  vault-mem sync
  vault-mem promote [--dry-run]
  vault-mem compile [--dry-run] [--agent | --single] [--max-steps <1..6>]
  vault-mem review [list | approve <id|--all> | dismiss <id>] [--json]
  vault-mem lint [--report]
  vault-mem nightly
  vault-mem weekly
  vault-mem tick
  vault-mem status [--json]
  vault-mem supersede <wiki/path.md> [--by <target>] [--json]
  vault-mem restore <wiki/path.md> [--json]
  vault-mem mcp
  vault-mem context
  vault-mem setup <claude|antigravity|cursor|codex|orca> [--dry-run]
  vault-mem plugin <list|install|uninstall> [antigravity|claude|codex|orca|auto|all] [--dry-run] [--json]
  vault-mem plugin path <antigravity|claude|codex|orca> [--json]
  vault-mem schedule <install|remove|status>
  vault-mem monitor [--port 4173]
`);
}

function runConfigCommand(
  subcommand: string | undefined,
  overrides: ConfigOverrides,
  flags: Flags,
): void {
  switch (subcommand) {
  case "path": {
    const configPath = path.resolve(expandTilde(overrides.configPath ?? resolveConfigPath()));
    const { vault } = loadConfig({ ...overrides, configPath }, { includeVaultOverride: false });
    const overridePath = resolveVaultConfigPath(vault);
    const global = { path: configPath, exists: fs.existsSync(configPath) };
    const local = { path: overridePath ?? path.join(vault, "vault-mem.yaml"), exists: Boolean(overridePath) };
    console.log(flags.json ? JSON.stringify({ global, vault: local }, null, 2)
      : [`Global config: ${global.path} (${global.exists ? "exists" : "missing"})`,
        `Vault override: ${local.path} (${local.exists ? "exists" : "missing"})`].join("\n"));
    break;
  }
  case "show": {
    const cfg = loadConfig(overrides);
    if (flags.json) {
      console.log(JSON.stringify(redactConfigSecrets(cfg), null, 2));
    } else {
      process.stdout.write(formatConfigYaml(cfg, { redactApiKeys: true }));
    }
    break;
  }
  case "migrate": {
    const result = migrateConfigToYaml({
      configPath: overrides.configPath,
      keepJson: flags["keep-json"] === true,
      dryRun: flags["dry-run"] === true,
    });
    if (flags.json) {
      console.log(JSON.stringify(result, null, 2));
    } else if (result.status === "skipped") {
      console.log(`YAML config already exists: ${result.targetPath}`);
    } else {
      console.log(`${result.dryRun ? "Would migrate" : "Migrated"} ${result.sourcePath} to ${result.targetPath}`);
      if (result.backupPath) console.log(`${result.dryRun ? "Would back up" : "Backed up"} JSON to ${result.backupPath}`);
    }
    const envPath = process.env.VAULT_MEM_CONFIG?.trim();
    if (result.status === "migrated" && envPath && path.resolve(expandTilde(envPath)) === result.sourcePath) {
      console.warn(`Update VAULT_MEM_CONFIG to ${result.targetPath}`);
    }
    break;
  }
  case "init-vault": {
    const vault = overrides.vault
      ? path.resolve(expandTilde(overrides.vault))
      : loadConfig(overrides, { includeVaultOverride: false }).vault;
    const vaultStat = fs.lstatSync(vault, { throwIfNoEntry: false });
    if (!vaultStat) {
      throw new Error(`Vault directory does not exist: ${vault}. Run "vault-mem init" first.`);
    }
    if (!vaultStat.isDirectory() && !vaultStat.isSymbolicLink()) {
      throw new Error(`Vault path is not a directory: ${vault}`);
    }
    const target = assertInsideVault(vault, path.join(vault, "vault-mem.yaml"));
    const exclusive = flags.force !== true;
    if (exclusive && fs.lstatSync(target, { throwIfNoEntry: false })) {
      throw new Error(`Vault override already exists: ${target}. Use --force to replace it.`);
    }
    writeAtomically(target, formatVaultOverrideTemplate(), 0o600, { exclusive });
    console.log(`Created vault override at ${target}`);
    break;
  }
  case "schema":
    console.log(JSON.stringify(getConfigJsonSchema(), null, 2));
    break;
  default:
    throw new Error("Usage: vault-mem config <path|show|migrate|init-vault|schema>");
  }
}

async function main(): Promise<void> {
  const { positional, flags, multiFlags } = parseFlags(process.argv.slice(2));
  const cmd = positional[0] ?? "help";

  // Handle help and setup BEFORE loading config (allows a malformed config file)
  if (cmd === "help" || cmd === "--help" || cmd === "-h") {
    printHelp();
    return;
  }

  if (cmd === "setup") {
    const target = typeof flags.setup === "string" ? flags.setup : positional[1] as SetupTarget | undefined;
    if (!target || !SETUP_TARGETS.includes(target as SetupTarget)) {
      console.error(`Usage: vault-mem setup <${SETUP_TARGETS.join("|")}> [--dry-run]`);
      process.exit(1);
    }
    const res = setupAgent(target as SetupTarget, { dryRun: flags["dry-run"] === true });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  const configPath = typeof flags.config === "string" ? flags.config : undefined;
  const vaultFlag = typeof flags.vault === "string" ? flags.vault : undefined;

  if (cmd === "config") {
    try {
      runConfigCommand(positional[1], { configPath, vault: vaultFlag }, flags);
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    }
    return;
  }

  // install/uninstall load config themselves (uninstall must survive a malformed one).
  if (cmd === "install") {
    if (flags.locale !== undefined && flags.locale !== "en" && flags.locale !== "ko") {
      console.error("--locale must be en or ko");
      process.exit(1);
    }
    const res = await runInstall({
      vault: vaultFlag ?? positional[1],
      locale: flags.locale as Locale | undefined,
      agent: typeof flags.agent === "string" ? flags.agent : "auto",
      noSchedule: flags["no-schedule"] === true,
      noGlobal: flags["no-global"] === true,
      noSync: flags["no-sync"] === true,
      noGit: flags["no-git"] === true,
      noPlugin: flags["no-plugin"] === true,
      dryRun: flags["dry-run"] === true,
      configPath,
      currentCliPath: process.argv[1],
      pullOllama: flags["pull-ollama"] === true,
      ollamaModel: typeof flags["ollama-model"] === "string" ? flags["ollama-model"] : undefined,
      ollamaEmbed: typeof flags["ollama-embed"] === "string" ? flags["ollama-embed"] : undefined,
    });
    console.log(flags.json ? JSON.stringify(res, null, 2) : formatInstallResult(res));
    return;
  }

  if (cmd === "uninstall") {
    const res = await runUninstall({
      configPath,
      vault: vaultFlag,
      keepConfig: flags["keep-config"] === true,
      removeVault: flags["remove-vault"] === true,
      removeGlobal: flags["remove-global"] === true,
      dryRun: flags["dry-run"] === true,
    });
    console.log(flags.json ? JSON.stringify(res, null, 2) : formatUninstallResult(res));
    if (!res.ok) process.exitCode = 1;
    return;
  }

  if (cmd === "plugin") {
    const sub = positional[1] ?? "list";
    const targetArg = positional[2];
    const dryRun = flags["dry-run"] === true;
    const isPluginTarget = (value: string): value is PluginTarget =>
      PLUGIN_TARGETS.includes(value as PluginTarget);
    const resolvePluginTargets = (value: string | undefined): PluginTarget[] => {
      if (!value || value === "auto") return ["antigravity"];
      if (value === "all") return [...PLUGIN_TARGETS];
      if (isPluginTarget(value)) return [value];
      throw new Error(`Unknown plugin target "${value}" (use ${PLUGIN_TARGETS.join(", ")}, auto, or all)`);
    };

    if (sub === "list") {
      const items = listPlugins();
      if (flags.json) {
        console.log(JSON.stringify(items, null, 2));
      } else {
        for (const item of items) {
          const state = item.installed ? `installed (${item.installedPath})` : "not installed";
          const bundle = item.bundleExists ? item.bundlePath : "missing bundle";
          console.log(`${item.target}: ${state}\n  bundle: ${bundle}`);
        }
      }
      return;
    }

    if (sub === "path") {
      if (!targetArg || !isPluginTarget(targetArg)) {
        console.error(`Usage: vault-mem plugin path <${PLUGIN_TARGETS.join("|")}> [--json]`);
        process.exit(1);
      }
      const bundlePath = resolvePluginBundlePath(targetArg);
      const exists = fs.existsSync(bundlePath);
      if (flags.json) {
        console.log(JSON.stringify({ target: targetArg, bundlePath, exists }, null, 2));
      } else {
        console.log(bundlePath);
      }
      if (!exists) process.exitCode = 1;
      return;
    }

    if (sub === "install") {
      let targets: PluginTarget[];
      try {
        targets = resolvePluginTargets(targetArg);
      } catch (err) {
        console.error(err instanceof Error ? err.message : String(err));
        process.exit(1);
      }
      const results = targets.map((target) => installPlugin(target, { dryRun }));
      if (flags.json) {
        console.log(JSON.stringify(results, null, 2));
      } else {
        for (const r of results) console.log(r.message);
      }
      return;
    }

    if (sub === "uninstall") {
      let targets: PluginTarget[];
      try {
        targets = resolvePluginTargets(targetArg);
      } catch (err) {
        console.error(err instanceof Error ? err.message : String(err));
        process.exit(1);
      }
      const results = targets.map((target) => uninstallPlugin(target, { dryRun }));
      if (flags.json) {
        console.log(JSON.stringify(results, null, 2));
      } else {
        for (const r of results) console.log(r.message);
      }
      return;
    }

    console.error(`Unknown plugin subcommand: ${sub}`);
    console.error("Usage: vault-mem plugin <list|path|install|uninstall> [target] [--dry-run] [--json]");
    process.exit(1);
  }

  // `init <dir>` is accepted when --vault is omitted.
  const vaultArg = vaultFlag ?? (cmd === "init" ? positional[1] : undefined);

  const configOverrides = {
    ...(configPath ? { configPath } : {}),
    ...(vaultArg ? { vault: vaultArg } : {}),
  };
  const resolvedCfg = loadConfig(configOverrides, { includeEnvApiKeys: cmd !== "init" });
  const vaultPath = resolvedCfg.vault;

  switch (cmd) {
  case "init": {
    const locale = (flags.locale === "ko" ? "ko" : flags.locale === "en" ? "en" : resolvedCfg.locale) as Locale;
    const res = initVault(vaultPath, { locale, initGit: flags["no-git"] !== true });
    const globalCfg = loadConfig(configOverrides, { includeEnvApiKeys: false, includeVaultOverride: false });
    const globalLocale = flags.locale === "ko" || flags.locale === "en" ? flags.locale : globalCfg.locale;
    saveConfig({ ...globalCfg, locale: globalLocale }, configPath);
    console.log(`Initialized vault at ${res.vault} (locale: ${locale}, git: ${res.gitInitialized})`);
    console.log("Tip: `vault-mem install` sets up agents and scheduling; `vault-mem index` builds the search index.");
    break;
  }

  case "search": {
    const query = positional.slice(1).join(" ").trim();
    if (!query) {
      console.error("Usage: vault-mem search <query> [--k 5] [--project <name>] [--category <cat>] [--tag <tag>] [--since <YYYY-MM-DD>] [--no-project-boost] [--no-recency-decay] [--rerank | --no-rerank] [--exclude-superseded] [--full] [--compact] [--json]");
      process.exit(1);
    }
    if (flags.compact && flags.full) {
      console.error("--compact and --full cannot be used together.");
      process.exit(1);
    }
    if (flags.rerank === true && flags["no-rerank"] === true) {
      console.error("--rerank and --no-rerank cannot be used together.");
      process.exitCode = 1;
      break;
    }
    const k = Number(flags.k ?? 5);
    const filters = {
      project: typeof flags.project === "string" && flags.project.trim() ? flags.project.trim() : undefined,
      category: typeof flags.category === "string" && flags.category.trim() ? flags.category.trim() : undefined,
      tag: typeof flags.tag === "string" && flags.tag.trim() ? flags.tag.trim() : undefined,
      since: typeof flags.since === "string" && flags.since.trim() ? flags.since.trim() : undefined,
    };
    let boostProject: string | undefined = undefined;
    let projectBoost: number | undefined = undefined;
    if (!filters.project && flags["no-project-boost"] !== true) {
      boostProject = detectCurrentProject();
      projectBoost = resolvedCfg.search?.projectBoost;
    }
    const embedProvider = createEmbedProvider(resolvedCfg);
    try {
      const rerankFn = flags["no-rerank"] === true ? undefined
        : createRerankFn(resolvedCfg, { forceEnable: flags.rerank === true });
      const res = await search(vaultPath, query, {
        k: Number.isFinite(k) ? k : 5,
        includeSuperseded: flags["exclude-superseded"] !== true,
        tokenizer: resolvedCfg.tokenizer,
        minSimilarity: resolvedCfg.embed.minSimilarity,
        project: filters.project,
        category: filters.category,
        tag: filters.tag,
        since: filters.since,
        boostProject,
        projectBoost,
        recencyDecay: flags["no-recency-decay"] === true ? undefined : resolvedCfg.search?.recencyDecay,
        compact: flags.compact === true,
        rerank: rerankFn ? { enabled: true, topN: resolvedCfg.search.rerank.topN, rerankFn } : undefined,
        embed: embedProvider
          ? {
              enabled: true,
              model: embedProvider.model,
              embedFn: (inputs) => embedProvider.embed(inputs),
            }
          : undefined,
      });
      if (flags.json) {
        console.log(JSON.stringify(res, null, 2));
      } else if (flags.compact === true) {
        console.log(formatCompactSearchResults(res));
      } else {
        let header = `(${res.mode} search, ${res.results.length} results`;
        if (res.boostedProject) header += `, project boost: ${res.boostedProject}`;
        if (res.reranked) header += ", reranked";
        header += ")";
        console.log(header);
        for (const r of res.results) {
          const st = r.status.trim().toLowerCase();
          const staleTag =
            st === "superseded" || st === "deprecated"
              ? r.supersededBy
                ? ` [${st.toUpperCase()} -> ${r.supersededBy}]`
                : ` [${st.toUpperCase()}]`
              : "";
          const pendingTag =
            !staleTag && r.pendingSupersede && r.pendingSupersede.length > 0
              ? ` [POSSIBLY SUPERSEDED, PENDING REVIEW -> ${r.pendingSupersede.map((p) => p.newRel).join(", ")}]`
              : "";
          const replacesTag = r.followedFrom ? ` [REPLACES ${r.followedFrom}]` : "";
          const expiredTag = r.expired && r.validUntil ? ` [EXPIRED ${r.validUntil}]` : "";
          console.log(`\n### ${r.title}${r.heading ? ` > ${r.heading}` : ""} (${r.rel})${staleTag}${expiredTag}${pendingTag}${replacesTag} [score ${r.score}]`);
          console.log(flags.full ? r.text : r.text.slice(0, 320));
        }
      }
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    }
    break;
  }

  case "gaps": {
    const { dismiss, clear, limit: rawLimit } = flags;
    if (dismiss !== undefined && clear === true) {
      console.error("--dismiss and --clear cannot be used together.");
      process.exitCode = 1;
      break;
    }
    if (dismiss === true || dismiss?.trim() === "") {
      console.error("--dismiss requires a value.");
      process.exitCode = 1;
      break;
    }
    let limit: number | undefined;
    if (rawLimit !== undefined) {
      limit = Number(rawLimit);
      if (typeof rawLimit !== "string" || !/^\d+$/.test(rawLimit) || limit < 1 || limit > 100) {
        console.error("--limit must be an integer from 1 to 100.");
        process.exitCode = 1;
        break;
      }
    }
    if (dismiss !== undefined || clear === true) {
      const lock = acquireJobLock(vaultPath, "gaps");
      if (!lock) {
        console.error("Another vault-mem job is already running.");
        process.exitCode = 1;
        break;
      }
      try {
        if (dismiss !== undefined) {
          const dismissed = dismissKnowledgeGap(vaultPath, dismiss);
          console.log(flags.json ? JSON.stringify({ dismissed }) : dismissed ? "Knowledge gap dismissed." : "Knowledge gap not found.");
        } else {
          const cleared = clearKnowledgeGaps(vaultPath);
          console.log(flags.json ? JSON.stringify({ cleared }) : `Cleared ${cleared} knowledge gaps.`);
        }
      } finally {
        lock.release();
      }
      break;
    }
    const summary = getKnowledgeGaps(vaultPath, { limit });
    if (flags.json) {
      console.log(JSON.stringify(summary, null, 2));
    } else if (summary.totalQueries === 0) {
      console.log("No knowledge gaps recorded.");
    } else {
      console.log(`Knowledge gaps (${summary.totalQueries} queries, ${summary.totalEvents} searches)`);
      for (const gap of summary.topGaps) {
        console.log(`- ${gap.query} (${gap.count} searches, ${gap.zeroHits} zero hits, ${gap.weakHits} weak, last seen ${gap.lastSeen})`);
      }
    }
    break;
  }

  case "toc": {
    if (flags.filter === true) {
      console.error("--filter requires a keyword");
      process.exitCode = 1;
      break;
    }
    const toc = readVaultToc(vaultPath, flags.filter ?? positional.slice(1).join(" "));
    console.log(flags.json ? JSON.stringify(toc, null, 2) : toc.text);
    break;
  }

  case "note": {
    const title = flags.title ?? positional.slice(1).join(" ");
    const { project, file } = flags;
    let content = flags.content;
    if (title === true || !title?.trim()) {
      console.error("Note title is required.");
      process.exitCode = 1;
      break;
    }
    if (project === true || file === true || content === true ||
        (content !== undefined && file !== undefined)) {
      console.error("Usage: vault-mem note <title | --title <title>> [--project <name>] [--content <text> | --file <path>] [--json]");
      process.exitCode = 1;
      break;
    }
    if (file !== undefined) {
      content = fs.readFileSync(file, "utf8");
    } else if (content === undefined && !process.stdin.isTTY) {
      content = "";
      process.stdin.setEncoding("utf8");
      for await (const chunk of process.stdin) content += chunk;
    }
    if (!content?.trim()) {
      console.error("Note content is required. Use --content, --file, or piped stdin.");
      process.exitCode = 1;
      break;
    }
    const note = saveVaultNote(vaultPath, { title, project, content });
    console.log(flags.json ? JSON.stringify(note, null, 2) : `Saved note to ${note.rel}`);
    break;
  }

  case "pages": {
    const { status = "all", category } = flags;
    if (typeof status !== "string" || !["active", "superseded", "deprecated", "all"].includes(status)) {
      console.error("--status must be active, superseded, deprecated, or all");
      process.exitCode = 1;
      break;
    }
    if (category === true) {
      console.error("--category requires a name");
      process.exitCode = 1;
      break;
    }
    const pages = listVaultPages(resolvedCfg).filter((page) =>
      (status === "all" || page.status.toLowerCase() === status) &&
      (category === undefined || page.category === category),
    );
    if (flags.json) console.log(JSON.stringify(pages, null, 2));
    else for (const page of pages) console.log(`${page.rel}\t[${page.status}] ${page.title}`);
    break;
  }

  case "page": {
    const target = positional[1];
    if (!target) {
      console.error("Usage: vault-mem page <wiki/path.md> [--links | --raw] [--json]");
      process.exitCode = 1;
      break;
    }
    if (flags.links && flags.raw) {
      console.error("--links and --raw cannot be used together.");
      process.exitCode = 1;
      break;
    }
    const page = readVaultPage(resolvedCfg, target);
    if (!page) {
      console.error(`Page not found: ${target}`);
      process.exitCode = 1;
      break;
    }
    if (flags.json) console.log(JSON.stringify(page, null, 2));
    else if (flags.links) console.log(formatPageLinks(page, true));
    else if (flags.raw) process.stdout.write(page.raw);
    else {
      process.stdout.write(page.raw);
      if ((page.backlinks?.length ?? 0) > 0 || (page.outgoingLinks?.length ?? 0) > 0) {
        process.stdout.write((page.raw.endsWith("\n") ? "\n" : "\n\n") + "---\n" + formatPageLinks(page, false) + "\n");
      }
    }
    break;
  }

  case "timeline": {
    const target = positional[1];
    if (!target) {
      console.error("Usage: vault-mem timeline <wiki/path.md> [--limit <1..100>] [--json]");
      process.exitCode = 1;
      break;
    }
    let limit: number | undefined;
    if (flags.limit !== undefined) {
      if (typeof flags.limit !== "string" || !/^\d+$/.test(flags.limit) || Number(flags.limit) < 1 || Number(flags.limit) > 100) {
        console.error("--limit must be an integer from 1 to 100.");
        process.exitCode = 1;
        break;
      }
      limit = Number(flags.limit);
    }
    try {
      const timeline = getPageTimeline(vaultPath, target, { limit });
      if (!timeline) {
        console.error(`Page not found: ${target}`);
        process.exitCode = 1;
        break;
      }
      if (flags.json) {
        console.log(JSON.stringify(timeline, null, 2));
      } else {
        console.log(formatPageTimeline(timeline));
      }
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    }
    break;
  }

  case "offload": {
    let lock: ReturnType<typeof acquireJobLock> = null;
    try {
      const file = positional[1];
      if (!file) throw new Error("Usage: vault-mem offload <file> [--apply | --dry-run]");
      const apply = flags.apply === true;
      if (apply && flags["dry-run"] === true) throw new Error("--apply and --dry-run are mutually exclusive.");
      const backup = offloadFlag(flags, "restore");
      if (backup !== undefined) {
        const result = restoreOffloadBackup(file, backup, { apply });
        console.log(flags.json ? JSON.stringify(result, null, 2) : formatRestoreOffloadResult(result));
        break;
      }

      const categoryFlag = offloadFlag(flags, "category");
      const category = OFFLOAD_CATEGORIES.find((value) => value === categoryFlag);
      if (categoryFlag !== undefined && category === undefined) {
        throw new Error(`--category must be one of ${OFFLOAD_CATEGORIES.join(", ")}.`);
      }
      const target = offloadFlag(flags, "target");
      if (target !== undefined && target !== "wiki" && target !== "raw") throw new Error("--target must be wiki or raw.");
      const level = flags["heading-level"];
      if (level !== undefined && level !== "2" && level !== "3") throw new Error("--heading-level must be 2 or 3.");
      const backupDir = offloadFlag(flags, "backup-dir");
      const backupFile = offloadFlag(flags, "backup-file");
      if (backupDir && backupFile) throw new Error("--backup-dir and --backup-file are mutually exclusive.");

      const options: OffloadOptions = {
        apply, category, target, backupDir, backupFile,
        all: flags.all === true,
        force: flags.force === true,
        sections: offloadListFlag(multiFlags, "section"),
        tags: offloadListFlag(multiFlags, "tag"),
        project: offloadFlag(flags, "project"),
        minChars: offloadIntFlag(flags, "min-chars"),
        minLines: offloadIntFlag(flags, "min-lines"),
        headingLevel: level === undefined ? undefined : level === "2" ? 2 : 3,
        skipIndex: flags["no-index"] === true,
      };
      if (apply) {
        lock = acquireJobLock(vaultPath, "offload");
        if (!lock) throw new Error("Another vault-mem job is already running.");
      }
      const result = await offloadCoreFile(resolvedCfg, file, options);
      console.log(flags.json ? JSON.stringify(result, null, 2) : formatOffloadResult(result));
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    } finally {
      lock?.release();
    }
    break;
  }

  case "index":
  case "sync": {
    const lock = acquireJobLock(vaultPath, cmd);
    if (!lock) {
      console.error("Another vault-mem job is already running.");
      process.exitCode = 1;
      break;
    }
    try {
      const res = await sync(resolvedCfg);
      console.log(
        `${cmd}: ${res.index.total} pages, ${res.index.indexed} indexed, ${res.index.totalChunks} chunks (${res.index.mode})`,
      );
      if (res.git.error) {
        console.error(res.git.error);
        process.exitCode = 1;
      }
    } finally {
      lock.release();
    }
    break;
  }

  case "promote": {
    const lock = acquireJobLock(vaultPath, "promote");
    if (!lock) {
      console.error("Another vault-mem job is already running.");
      process.exitCode = 1;
      break;
    }
    try {
      const res = await promote(resolvedCfg, { dryRun: flags["dry-run"] === true });
      console.log(`promote: ${res.processed} turns -> ${res.written.length} files`);
    } finally {
      lock.release();
    }
    break;
  }

  case "compile": {
    if (flags.agent && flags.single) {
      console.error("--agent and --single cannot be used together.");
      process.exitCode = 1;
      break;
    }
    const mode = flags.agent ? "agent" : flags.single ? "single" : undefined;
    const steps = flags["max-steps"];
    if (steps !== undefined && (typeof steps !== "string" || !/^[1-6]$/.test(steps))) {
      console.error("--max-steps must be an integer from 1 to 6.");
      process.exitCode = 1;
      break;
    }
    const maxSteps = steps === undefined ? undefined : Number(steps);
    if (flags["dry-run"] === true) {
      // Read-only, so no job lock (which would write a lock file).
      const res = await compile(resolvedCfg, { dryRun: true, mode, maxSteps });
      console.log(`compile (dry run): ${res.compiled.length} sources would be compiled`);
      for (const rel of res.compiled) console.log(`- ${rel}`);
      break;
    }
    const lock = acquireJobLock(vaultPath, "compile");
    if (!lock) {
      console.error("Another vault-mem job is already running.");
      process.exitCode = 1;
      break;
    }
    try {
      const res = await compile(resolvedCfg, { mode, maxSteps });
      const reviews = res.reviewsQueued > 0 ? `, ${res.reviewsQueued} reviews queued (vault-mem review)` : "";
      const toolCalls = res.toolCalls ?? 0;
      const tools = toolCalls > 0 ? `, ${toolCalls} tool calls` : "";
      console.log(`compile: ${res.compiled.length} sources -> ${res.pagesWritten.length} pages${reviews}${tools}`);
    } finally {
      lock.release();
    }
    break;
  }

  case "review": {
    const action = positional[1] ?? "list";
    const id = positional[2];
    const all = flags.all === true;
    const valid = positional.length <= 3 && (
      (action === "list" && !id && !all) ||
      (action === "approve" && Boolean(id) !== all) ||
      (action === "dismiss" && id && !all)
    );
    if (!valid) {
      console.error("Usage: vault-mem review [list | approve <id|--all> | dismiss <id>] [--json]");
      process.exitCode = 1;
      break;
    }

    if (action === "list") {
      const pending = listPendingReviews(resolvedCfg);
      if (flags.json) {
        console.log(JSON.stringify(pending, null, 2));
      } else {
        console.log(`${pending.length} pending supersede review(s)`);
        for (const review of pending) {
          if (review.kind === "stale") {
            console.log(`\n${review.id} [STALE:${review.staleReason ?? "expired"}] ${review.oldRel} (+${review.overdueDays ?? 0}d)`);
            console.log(review.reasons.map(({ kind, detail }) => `${kind}: ${detail}`).join(", "));
            if (review.oldTitle || review.oldSummary) {
              console.log([review.oldTitle, review.oldSummary].filter(Boolean).join("\n"));
            }
            process.stdout.write(review.diff);
            continue;
          }
          console.log(`\n${review.id} ${review.oldRel} -> ${review.newRel} (${Math.round(review.confidence * 100)}%)`);
          console.log(review.reasons.map(({ kind, detail }) => `${kind}: ${detail}`).join(", "));
          for (const page of [
            { title: review.oldTitle, summary: review.oldSummary, excerpt: review.oldExcerpt },
            { title: review.newTitle, summary: review.newSummary, excerpt: review.newExcerpt },
          ]) {
            console.log([page.title, page.summary, page.excerpt].filter(Boolean).join("\n"));
          }
          process.stdout.write(review.diff);
        }
      }
      break;
    }

    const lock = acquireJobLock(vaultPath, "review");
    if (!lock) {
      console.error("Another vault-mem job is already running.");
      process.exitCode = 1;
      break;
    }
    try {
      if (action === "dismiss") {
        const dismissed = dismissReview(resolvedCfg, id);
        console.log(flags.json ? JSON.stringify(dismissed, null, 2) : (dismissed.ok ? `Dismissed ${id}` : (dismissed.error ?? `Failed to dismiss ${id}`)));
        if (!dismissed.ok) process.exitCode = 1;
      } else if (!all) {
        const approved = await approveReview(resolvedCfg, id);
        console.log(flags.json ? JSON.stringify(approved, null, 2) : (approved.ok ? `Approved ${id}` : (approved.error ?? `Failed to approve ${id}`)));
        if (!approved.ok) process.exitCode = 1;
      } else {
        const approved: string[] = [];
        const failed: Array<{ id: string; error: string }> = [];
        for (const review of listPendingReviews(resolvedCfg)) {
          try {
            const result = await approveReview(resolvedCfg, review.id);
            if (result.ok) approved.push(review.id);
            else failed.push({ id: review.id, error: result.error ?? "Review approval failed." });
          } catch (err) {
            failed.push({ id: review.id, error: err instanceof Error ? err.message : String(err) });
          }
        }
        if (flags.json) {
          console.log(JSON.stringify({ approved, failed }, null, 2));
        } else {
          console.log(`Approved ${approved.length} review(s)`);
          for (const failure of failed) console.error(`${failure.id}: ${failure.error}`);
        }
        if (failed.length > 0) process.exitCode = 1;
      }
    } finally {
      lock.release();
    }
    break;
  }

  case "lint": {
    const writeReport = flags.report === true;
    const lock = writeReport ? acquireJobLock(vaultPath, "lint") : undefined;
    if (lock === null) {
      console.error("Another vault-mem job is already running.");
      process.exitCode = 1;
      break;
    }
    try {
      const rep = lint(resolvedCfg, {
        writeReport,
        queueStale: flags["no-queue-stale"] !== true,
      });
      console.log(JSON.stringify(rep, null, 2));
    } finally {
      lock?.release();
    }
    break;
  }

  case "nightly": {
    const res = await runNightly(resolvedCfg);
    console.log(res.message);
    if (!res.ok) process.exitCode = 1;
    break;
  }

  case "weekly": {
    const res = await runWeekly(resolvedCfg);
    console.log(res.message);
    if (!res.ok) process.exit(1);
    break;
  }

  case "tick": {
    const { ok, ran, errors } = await runTick(resolvedCfg);
    if (ran.length || ok) console.log(ran.length ? `tick ran: ${ran.join(", ")}` : "tick: nothing due");
    if (!ok) {
      console.error(errors.join("\n"));
      process.exitCode = 1;
    }
    break;
  }

  case "status": {
    const st = await getVaultStatus({
      ...(configPath ? { configPath } : {}),
      vault: vaultPath,
    });
    if (flags.json) console.log(JSON.stringify(st, null, 2));
    else console.log(formatMarkdownSummary(st));
    break;
  }

  case "supersede": {
    const target = positional[1];
    if (!target) {
      console.error("Usage: vault-mem supersede <wiki/path.md> [--by <target>] [--json]");
      process.exitCode = 1;
      break;
    }
    let reviewLock: ReturnType<typeof acquireJobLock> = null;
    let jobLock: ReturnType<typeof acquireJobLock> = null;
    try {
      reviewLock = acquireJobLock(vaultPath, "supersede", "review");
      if (!reviewLock) throw new Error("Another vault-mem review operation is already running.");
      jobLock = acquireJobLock(vaultPath, "supersede");
      if (!jobLock) throw new Error("Another vault-mem job is already running.");
      const by = typeof flags.by === "string" ? flags.by : undefined;
      const res = supersedePage(resolvedCfg, target, by);
      if (res.ok) {
        rebuildIndex(resolvedCfg);
        const provider = createEmbedProvider(resolvedCfg);
        await buildIndex(vaultPath, {
          tokenizer: resolvedCfg.tokenizer,
          embed: provider
            ? { enabled: true, model: provider.model, embedFn: (inputs) => provider.embed(inputs) }
            : undefined,
        });
      }
      if (flags.json) console.log(JSON.stringify(res, null, 2));
      else if (res.ok) console.log(`Superseded: ${res.path}`);
      else console.error(res.error);
      if (!res.ok) process.exitCode = 1;
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      if (flags.json) console.log(JSON.stringify({ ok: false, error }, null, 2));
      else console.error(error);
      process.exitCode = 1;
    } finally {
      jobLock?.release();
      reviewLock?.release();
    }
    break;
  }

  case "restore": {
    const target = positional[1];
    if (!target) {
      console.error("Usage: vault-mem restore <wiki/path.md> [--json]");
      process.exitCode = 1;
      break;
    }
    const lock = acquireJobLock(vaultPath, "restore");
    if (!lock) {
      console.error("Another vault-mem job is already running.");
      process.exitCode = 1;
      break;
    }
    try {
      const res = await restorePage(resolvedCfg, target);
      if (flags.json) console.log(JSON.stringify(res, null, 2));
      else if (res.ok) console.log(`Restored: ${res.rel}`);
      else console.error(res.error);
      if (!res.ok) process.exitCode = 1;
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      if (flags.json) console.log(JSON.stringify({ ok: false, rel: target, error }, null, 2));
      else console.error(error);
      process.exitCode = 1;
    } finally {
      lock.release();
    }
    break;
  }

  case "mcp":
    await startVaultMcpServer(configOverrides);
    break;

  case "context": {
    const idx = fs.existsSync(vaultPath) ? assertInsideVault(vaultPath, path.join(vaultPath, "index.md")) : "";
    const rec = fs.existsSync(vaultPath) ? assertInsideVault(vaultPath, path.join(vaultPath, "recent-mem.md")) : "";
    const snippet = [
      fs.existsSync(idx) ? fs.readFileSync(idx, "utf8").split(/\r?\n/).slice(0, 40).join("\n") : "",
      fs.existsSync(rec) ? fs.readFileSync(rec, "utf8").split(/\r?\n/).slice(0, 20).join("\n") : "",
    ]
      .filter(Boolean)
      .join("\n\n---\n\n");
    console.log(JSON.stringify({ additionalContext: snippet }));
    break;
  }

  case "schedule": {
    const sub = positional[1] ?? "status";
    const scheduler = getScheduler();
    if (sub === "install") {
      const resolvedExecPath = fs.existsSync(process.execPath) ? fs.realpathSync(process.execPath) : process.execPath;
      const resolvedCliPath = fs.existsSync(process.argv[1]) ? fs.realpathSync(process.argv[1]) : process.argv[1];
      const r = await scheduler.install({
        label: resolvedCfg.scheduler.label,
        intervalSeconds: resolvedCfg.scheduler.intervalSeconds,
        command: resolvedExecPath,
        args: [
          "--no-warnings", resolvedCliPath, "tick",
          ...(configPath ? ["--config", path.resolve(expandTilde(configPath))] : []),
          ...(vaultFlag ? ["--vault", vaultPath] : []),
        ],
      });
      console.log(r.message);
      if (!r.ok) process.exit(1);
    } else if (sub === "remove") {
      const r = await scheduler.uninstall(resolvedCfg.scheduler.label);
      console.log(r.message);
    } else {
      const st = await scheduler.status(resolvedCfg.scheduler.label);
      console.log(JSON.stringify(st, null, 2));
    }
    break;
  }

  case "monitor": {
    const { startMonitorWebServer } = await import("@blueheartsworkshop/vault-mem-monitor");
    const port = Number(flags.port ?? 4173);
    const { url } = await startMonitorWebServer({
      port: Number.isFinite(port) ? port : 4173,
      configOverrides: { vault: vaultPath, ...(configPath ? { configPath } : {}) },
    });
    console.log(`vault-mem monitor running at ${url} (loopback only)`);
    break;
  }

  default:
    console.error(`Unknown command: ${cmd}`);
    printHelp();
    process.exit(1);
  }
}

await main();
