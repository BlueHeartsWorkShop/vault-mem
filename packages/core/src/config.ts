import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { assertInsideVault, writeAtomically } from "./vault.js";

const SafeLlmSchema = z.object({
  model: z.string().default("qwen2.5:7b"),
  maxTokens: z.number().int().positive().optional(),
  temperature: z.number().min(0).max(1).optional(),
  timeoutMs: z.number().int().positive().default(120_000),
});

const LlmFallbackEntrySchema = z.object({
  id: z.string().min(1).optional(),
  key: z.string().min(1).optional(),
  enabled: z.boolean().default(true),
  provider: z.enum(["openai-compatible", "ollama"]).optional(),
  url: z.string().refine((value) => {
    try {
      new URL(value);
      return /^https?:\/\//.test(value);
    } catch {
      return false;
    }
  }, "Expected an HTTP or HTTPS URL").meta({ pattern: "^https?://" }).optional(),
  model: z.string().min(1).optional(),
  apiKeyEnv: z.string().optional(),
  apiKey: z.string().optional(),
  maxRetries: z.number().int().min(0).default(0),
  timeoutMs: z.number().int().positive().optional(),
  enableTimeout: z.boolean().default(true),
  maxInputChars: z.number().int().min(0).optional(),
});

const SafeEmbedSchema = z.object({
  enabled: z.boolean().default(false),
  model: z.string().default("nomic-embed-text"),
  dimensions: z.number().int().positive().optional(),
  minSimilarity: z.number().min(0).max(1).default(0.42),
  timeoutMs: z.number().int().positive().optional(),
});

const SafeIngestorsSchema = z.object({
  claudeCode: z.boolean().default(true),
  antigravity: z.boolean().default(true),
  codex: z.boolean().optional(),
  claudeDesktop: z.boolean().optional(),
  redactPii: z.boolean().optional(),
});

const SafePipelineSchema = z.object({
  supersedeMode: z.enum(["review", "auto"]).default("review"),
  maxTurnsPerBatch: z.number().int().positive().default(200),
  maxPagesPerSource: z.number().int().positive().default(4),
  compileMode: z.enum(["single", "agent"]).default("single"),
  compileMaxSteps: z.number().int().min(1).max(6).default(3),
  nightHour: z.number().int().min(0).max(23).default(3),
  weekHour: z.number().int().min(0).max(23).default(4),
  autoPromoteThreshold: z.number().int().min(0).default(30),
  autoPromoteCooldownMinutes: z.number().int().min(0).default(60),
});

const LlmSchema = SafeLlmSchema.extend({
  provider: z.enum(["openai-compatible", "ollama"]).default("openai-compatible"),
  url: z.string().default("http://127.0.0.1:11434/v1"),
  fallbackUrl: z.string().optional(),
  fallbackModel: z.string().optional(),
  apiKeyEnv: z.string().optional(),
  apiKey: z.string().optional(),
  fallbacks: z.array(LlmFallbackEntrySchema).optional(),
  maxInputChars: z.number().int().min(0).optional(),
  probeTimeoutMs: z.number().int().positive().optional(),
  cooldownMs: z.number().int().min(0).optional(),
});

const EmbedSchema = SafeEmbedSchema.extend({
  provider: z.enum(["openai-compatible", "ollama"]).default("openai-compatible"),
  url: z.string().default("http://127.0.0.1:11434/v1"),
  apiKeyEnv: z.string().optional(),
  apiKey: z.string().optional(),
});

const IngestorsSchema = SafeIngestorsSchema.extend({
  markdownDirs: z.array(z.string()).default([]),
});

const PipelineSchema = SafePipelineSchema.extend({
  gitAutoCommit: z.boolean().default(false),
  gitAutoPush: z.boolean().default(false),
});

const SchedulerSchema = z.object({
  label: z.string().default("dev.vault-mem.tick"),
  intervalSeconds: z.number().int().positive().default(900),
});

const RecencyDecaySchema = z.object({
  enabled: z.boolean().default(false),
  defaultHalfLifeDays: z.number().positive().optional(),
  categoryHalfLifeDays: z.record(z.string(), z.number().positive()).default({
    decisions: 180,
    projects: 90,
    queries: 60,
    howto: 365,
  }),
  floor: z.number().min(0.1).max(1).default(0.5),
});

const SafeSearchRerankSchema = z.object({
  enabled: z.boolean().default(false),
  provider: z.enum(["llm", "http"]).default("llm"),
  model: z.string().optional(),
  topN: z.number().int().min(2).max(50).default(15),
  timeoutMs: z.number().int().positive().default(15000),
});

const SearchRerankSchema = SafeSearchRerankSchema.extend({
  url: z.string().optional(),
  apiKey: z.string().optional(),
  apiKeyEnv: z.string().optional(),
});

const SafeSearchSchema = z.object({
  projectBoost: z.number().min(1).max(3).default(1.2),
  recencyDecay: RecencyDecaySchema.prefault({}),
  rerank: SafeSearchRerankSchema.prefault({}),
});

const SearchSchema = SafeSearchSchema.extend({ rerank: SearchRerankSchema.prefault({}) });

export const VaultMemConfigSchema = z.object({
  vault: z.string().default("~/vault-mem"),
  locale: z.enum(["en", "ko"]).default("en"),
  tokenizer: z.enum(["auto", "en", "latin", "ko", "cjk"]).default("auto"),
  llm: LlmSchema.prefault({}),
  embed: EmbedSchema.prefault({}),
  ingestors: IngestorsSchema.prefault({}),
  pipeline: PipelineSchema.prefault({}),
  scheduler: SchedulerSchema.prefault({}),
  search: SearchSchema.prefault({}),
});

export type VaultMemConfig = z.infer<typeof VaultMemConfigSchema>;

export type LlmFallbackEntry = z.infer<typeof LlmFallbackEntrySchema>;

export interface ResolvedLlmEndpoint {
  id: string;
  role: "primary" | "fallback";
  provider: "openai-compatible" | "ollama";
  url: string;
  model: string;
  apiKey?: string;
  timeoutMs: number;
  maxInputChars: number;
  maxRetries?: number;
  enableTimeout?: boolean;
}

export function expandTilde(p: string): string {
  if (p === "~") return os.homedir();
  if (p.startsWith("~/") || p.startsWith("~\\")) {
    return path.join(os.homedir(), p.slice(2));
  }
  return p;
}

export function normalizeUrl(url: string, provider: ResolvedLlmEndpoint["provider"]): string {
  let normalized = url;
  try {
    normalized = new URL(url).href;
  } catch {
    // Preserve legacy endpoint strings that cannot be parsed as URLs.
  }
  const base = normalized.replace(/\/+$/, "");
  return provider === "ollama" ? base.replace(/\/v1$/i, "") : base;
}

export function sameOrigin(urlA: string, urlB: string): boolean {
  try {
    const origin = new URL(urlA).origin;
    return origin !== "null" && origin === new URL(urlB).origin;
  } catch {
    return false;
  }
}

export function resolveLlmEndpoints(cfg: VaultMemConfig): ResolvedLlmEndpoint[] {
  const endpoints: ResolvedLlmEndpoint[] = [];
  const dedup = new Set<string>();

  // Primary entry
  const primaryApiKey = resolveApiKey(cfg.llm, "VAULT_MEM_LLM_API_KEY");
  endpoints.push({
    id: "primary",
    role: "primary",
    provider: cfg.llm.provider,
    url: cfg.llm.url,
    model: cfg.llm.model,
    apiKey: primaryApiKey,
    timeoutMs: cfg.llm.timeoutMs,
    maxInputChars: cfg.llm.maxInputChars ?? 0,
    maxRetries: 0,
    enableTimeout: true,
  });
  dedup.add(`${cfg.llm.provider}|${normalizeUrl(cfg.llm.url, cfg.llm.provider)}|${cfg.llm.model}`);

  // Fallbacks from cfg.llm.fallbacks
  const fallbacks = (cfg.llm.fallbacks ?? []).filter((f) => f.enabled !== false);
  const assignedIds = new Set<string>(["primary"]);
  const reservedIds = new Set<string>(fallbacks.flatMap((f) => f.id === undefined ? [] : [f.id]));
  let nextFallbackId = 1;
  const allocateId = (preferredId?: string): string => {
    if (preferredId !== undefined && !assignedIds.has(preferredId)) {
      assignedIds.add(preferredId);
      return preferredId;
    }
    let id: string;
    do {
      id = `fallback-${nextFallbackId++}`;
    } while (assignedIds.has(id) || reservedIds.has(id));
    assignedIds.add(id);
    return id;
  };
  for (const f of fallbacks) {
    const provider = f.provider ?? cfg.llm.provider;
    const url = f.url ?? cfg.llm.url;
    const model = f.model ?? cfg.llm.model;
    const timeoutMs = f.timeoutMs ?? cfg.llm.timeoutMs;
    const maxInputChars = f.maxInputChars ?? 0;
    const maxRetries = f.maxRetries ?? 0;
    const enableTimeout = f.enableTimeout ?? true;

    // API key isolation: only inherit primary apiKey if neither f.apiKey nor f.apiKeyEnv is set
    // AND sameOrigin(url, cfg.llm.url) is true
    const apiKey = f.apiKey !== undefined || f.apiKeyEnv !== undefined
      ? resolveApiKey(f)
      : sameOrigin(url, cfg.llm.url) ? primaryApiKey : undefined;

    const key = `${provider}|${normalizeUrl(url, provider)}|${model}`;
    if (!dedup.has(key)) {
      dedup.add(key);
      endpoints.push({
        id: allocateId(f.id),
        role: "fallback",
        provider,
        url,
        model,
        apiKey,
        timeoutMs,
        maxInputChars,
        maxRetries,
        enableTimeout,
      });
    }
  }

  // Backwards compatibility: if cfg.llm.fallbackUrl or cfg.llm.fallbackModel is set
  if (cfg.llm.fallbackUrl || cfg.llm.fallbackModel) {
    const legacyUrl = cfg.llm.fallbackUrl ?? cfg.llm.url;
    const legacyModel = cfg.llm.fallbackModel ?? cfg.llm.model;
    const legacyKey = `${cfg.llm.provider}|${normalizeUrl(legacyUrl, cfg.llm.provider)}|${legacyModel}`;
    if (!dedup.has(legacyKey)) {
      dedup.add(legacyKey);
      // Same origin apiKey isolation rule for legacy fallback
      let apiKey: string | undefined;
      if (sameOrigin(legacyUrl, cfg.llm.url)) {
        apiKey = primaryApiKey;
      }
      // If different origin, do NOT inherit primary apiKey (security: never leak to different host)
      endpoints.push({
        id: allocateId("legacy-fallback"),
        role: "fallback",
        provider: cfg.llm.provider,
        url: legacyUrl,
        model: legacyModel,
        apiKey,
        timeoutMs: cfg.llm.timeoutMs,
        maxInputChars: 0,
        maxRetries: 0,
        enableTimeout: true,
      });
    }
  }

  return endpoints;
}

export function redactUrlPassword(urlStr: string): string {
  try {
    const url = new URL(urlStr);
    if (url.password) {
      url.password = "***";
      return url.href;
    }
    if (url.username) {
      url.username = "***";
      return url.href;
    }
    return urlStr;
  } catch {
    return urlStr.replace(/\/\/[^@/\s]+@/, "//***@");
  }
}

export function redactSensitiveText(text: string): string {
  return text.replace(/\/\/[^@/\s]+@/g, "//***@").replace(/\bBearer\s+\S+/gi, "Bearer ***");
}

function redactFallbackEntry(entry: LlmFallbackEntry): LlmFallbackEntry {
  const redacted = { ...entry };
  if (redacted.apiKey !== undefined && redacted.apiKey !== "") {
    redacted.apiKey = "***";
  }
  if (redacted.url) {
    redacted.url = redactUrlPassword(redacted.url);
  }
  return redacted;
}

export function redactConfigSecrets(cfg: VaultMemConfig): VaultMemConfig {
  function redact<T extends { apiKey?: string; url?: string; fallbackUrl?: string }>(section: T): T {
    const redacted = { ...section };
    if (redacted.apiKey !== undefined && redacted.apiKey !== "") {
      redacted.apiKey = "***";
    }
    if (redacted.url) {
      redacted.url = redactUrlPassword(redacted.url);
    }
    if (redacted.fallbackUrl) {
      redacted.fallbackUrl = redactUrlPassword(redacted.fallbackUrl);
    }
    return redacted;
  }

  const { fallbacks, ...llmConfig } = cfg.llm;
  const llm: VaultMemConfig["llm"] = redact(llmConfig);
  if (fallbacks !== undefined) {
    llm.fallbacks = fallbacks.map(redactFallbackEntry);
  }
  return { ...cfg, llm, embed: redact(cfg.embed), search: { ...cfg.search, rerank: redact(cfg.search.rerank) } };
}

const GLOBAL_CONFIG_NAMES = ["config.yaml", "config.yml", "config.json"];
export const MAX_CONFIG_SIZE = 1_048_576;
const VAULT_CONFIG_NAMES = ["vault-mem.yaml", "vault-mem.yml", ".vault-mem/config.yaml"];
const CONFIG_SCHEMA_URL = "https://raw.githubusercontent.com/BlueHeartsWorkShop/vault-mem/main/schemas/config.schema.json";
const YAML_SCHEMA_HEADER = `# yaml-language-server: $schema=${CONFIG_SCHEMA_URL}`;

export function resolveConfigDir(homeDir = os.homedir()): string {
  const xdg = process.env.XDG_CONFIG_HOME?.trim();
  const base = xdg ? path.resolve(expandTilde(xdg)) : path.join(homeDir, ".config");
  return path.join(base, "vault-mem");
}

export function resolveDefaultYamlConfigPath(): string {
  return path.join(resolveConfigDir(), "config.yaml");
}

export function resolveConfigPath(): string {
  const envPath = process.env.VAULT_MEM_CONFIG?.trim();
  if (envPath) return path.resolve(expandTilde(envPath));
  const dir = resolveConfigDir();
  for (const name of GLOBAL_CONFIG_NAMES) {
    const candidate = path.join(dir, name);
    try {
      const stat = fs.lstatSync(candidate, { throwIfNoEntry: false });
      if (stat?.isFile() || stat?.isSymbolicLink()) return candidate;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw err;
    }
  }
  return resolveDefaultYamlConfigPath();
}

export function resolveVaultConfigPath(vaultDir: string): string | undefined {
  const root = path.resolve(expandTilde(vaultDir));
  const rootStat = fs.lstatSync(root, { throwIfNoEntry: false });
  if (rootStat?.isSymbolicLink()) throw new Error(`Vault is a symbolic link: ${root}`);
  if (!rootStat?.isDirectory()) return undefined;
  for (const name of VAULT_CONFIG_NAMES) {
    const candidate = path.join(root, name);
    const parent = path.dirname(candidate);
    if (parent !== root) {
      const safeParent = assertInsideVault(root, parent);
      if (!fs.lstatSync(safeParent, { throwIfNoEntry: false })?.isDirectory()) continue;
    }
    const safePath = assertInsideVault(root, candidate);
    if (fs.lstatSync(safePath, { throwIfNoEntry: false })?.isFile()) return candidate;
  }
  return undefined;
}

export function resolveApiKey(
  cfg?: { apiKey?: string; apiKeyEnv?: string },
  directEnv?: string,
): string | undefined {
  if (cfg?.apiKey && cfg.apiKey.trim()) return cfg.apiKey;
  const envName = cfg?.apiKeyEnv?.trim();
  if (envName) {
    const value = process.env[envName];
    if (value && value.trim()) return value;
  }
  if (directEnv) {
    const value = process.env[directEnv];
    if (value && value.trim()) return value;
  }
  return undefined;
}

function parseEnvBool(value: string | undefined): boolean | undefined {
  if (value === undefined) return undefined;
  const v = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(v)) return true;
  if (["0", "false", "no", "off"].includes(v)) return false;
  return undefined;
}

function readConfigFile(configPath: string, { required = false } = {}): Record<string, unknown> {
  try {
    const entry = fs.lstatSync(configPath, { throwIfNoEntry: false });
    if (!entry && !required) return {};
    if (entry?.isSymbolicLink()) throw new Error("Config path is a symbolic link");
    if (!entry?.isFile()) throw new Error("Config path must be a regular file");
    const fd = fs.openSync(configPath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) |
      (fs.constants.O_NONBLOCK ?? 0));
    let raw: string;
    try {
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || stat.dev !== entry.dev || stat.ino !== entry.ino) {
        throw new Error("Config path changed while opening the file");
      }
      const sizeError = `Config file too large (maximum ${MAX_CONFIG_SIZE} bytes)`;
      if (stat.size > MAX_CONFIG_SIZE) throw new Error(sizeError);
      // Bound the read even if the open file grows after fstat.
      const chunks: Buffer[] = [];
      let total = 0;
      while (total <= MAX_CONFIG_SIZE) {
        const chunk = Buffer.allocUnsafe(Math.min(64 * 1024, MAX_CONFIG_SIZE + 1 - total));
        const count = fs.readSync(fd, chunk);
        if (count === 0) break;
        total += count;
        chunks.push(chunk.subarray(0, count));
      }
      if (total > MAX_CONFIG_SIZE) throw new Error(sizeError);
      raw = Buffer.concat(chunks, total).toString("utf8");
    } finally {
      fs.closeSync(fd);
    }
    // Legacy JSON allowed an empty config file.
    if (!raw.trim()) return {};
    const isJson = configPath.toLowerCase().endsWith(".json");
    const value: unknown = isJson ? JSON.parse(raw.trim()) : parseYaml(raw, { maxAliasCount: 50 });
    if (value == null) return {};
    if (typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) {
      throw new Error("Expected a configuration object at the top level");
    }
    return value as Record<string, unknown>;
  } catch (err) {
    throw new Error(`Failed to read config at ${configPath}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

const VaultOverrideSchema = VaultMemConfigSchema
  .pick({ locale: true, tokenizer: true })
  .partial()
  .extend({
    llm: SafeLlmSchema.partial().strict().optional(),
    embed: SafeEmbedSchema.partial().strict().optional(),
    ingestors: SafeIngestorsSchema.partial().strict().optional(),
    pipeline: SafePipelineSchema.partial().strict().optional(),
    search: SafeSearchSchema.partial().extend({
      rerank: SafeSearchRerankSchema.partial().strict().optional(),
    }).strict().optional(),
  }).strict();

const OVERRIDE_SECTIONS = ["llm", "embed", "ingestors", "pipeline", "search"] as const;
type NestedSection = typeof OVERRIDE_SECTIONS[number] | "scheduler";
type ConfigValues = Partial<Omit<VaultMemConfig, NestedSection>> & {
  [K in Exclude<NestedSection, "search">]?: Partial<VaultMemConfig[K]>;
} & {
  search?: Partial<Omit<VaultMemConfig["search"], "rerank">> & {
    rerank?: Partial<VaultMemConfig["search"]["rerank"]>;
  };
};
export type ConfigOverrides = ConfigValues & { configPath?: string };

function readVaultOverride(overridePath: string): ConfigValues {
  const raw = readConfigFile(overridePath, { required: true });
  const parsed = VaultOverrideSchema.parse(raw);
  // Zod's partial schemas still apply defaults on omitted fields.
  const supplied = (input: unknown, values: object) =>
    Object.fromEntries(Object.entries(values).filter(([key]) => Object.hasOwn(input as object, key)));
  const result = supplied(raw, parsed);
  for (const section of OVERRIDE_SECTIONS) {
    if (Object.hasOwn(raw, section) && parsed[section]) {
      result[section] = supplied(raw[section], parsed[section]);
    }
  }
  if (parsed.search?.rerank) {
    const rawSearch = raw.search as Record<string, unknown>;
    (result.search as Record<string, unknown>).rerank = supplied(rawSearch.rerank, parsed.search.rerank);
  }
  return result;
}

function mergeConfig(base: VaultMemConfig, values: ConfigValues) {
  return {
    ...base,
    ...values,
    llm: { ...base.llm, ...values.llm },
    embed: { ...base.embed, ...values.embed },
    ingestors: { ...base.ingestors, ...values.ingestors },
    pipeline: { ...base.pipeline, ...values.pipeline },
    scheduler: { ...base.scheduler, ...values.scheduler },
    search: {
      ...base.search,
      ...values.search,
      rerank: { ...base.search.rerank, ...values.search?.rerank },
    },
  };
}

export function loadConfig(
  overrides: ConfigOverrides = {},
  { includeEnvApiKeys = true, includeVaultOverride = true } = {},
): VaultMemConfig {
  const { configPath: overridePath, ...restOverrides } = overrides;
  const configPath = path.resolve(expandTilde(overridePath ?? resolveConfigPath()));
  const fileConfig = VaultMemConfigSchema.parse(readConfigFile(configPath));
  const env = process.env;
  const vault = path.resolve(expandTilde(restOverrides.vault ?? (env.VAULT_MEM_VAULT?.trim() || fileConfig.vault)));
  const vaultOverride = includeVaultOverride ? resolveVaultConfigPath(vault) : undefined;
  const candidate = mergeConfig(fileConfig, vaultOverride ? readVaultOverride(vaultOverride) : {});

  if (restOverrides.locale === undefined && env.VAULT_MEM_LOCALE?.trim()) {
    candidate.locale = VaultMemConfigSchema.shape.locale.parse(env.VAULT_MEM_LOCALE.trim());
  }
  if (env.VAULT_MEM_LLM_URL !== undefined && env.VAULT_MEM_LLM_URL.trim() !== "") {
    candidate.llm.url = env.VAULT_MEM_LLM_URL.trim();
  }
  if (env.VAULT_MEM_LLM_MODEL !== undefined && env.VAULT_MEM_LLM_MODEL.trim() !== "") {
    candidate.llm.model = env.VAULT_MEM_LLM_MODEL.trim();
  }
  if (includeEnvApiKeys && env.VAULT_MEM_LLM_API_KEY !== undefined && env.VAULT_MEM_LLM_API_KEY.trim() !== "") {
    candidate.llm.apiKey = env.VAULT_MEM_LLM_API_KEY.trim();
  }
  if (env.VAULT_MEM_LLM_FALLBACK_URL !== undefined && env.VAULT_MEM_LLM_FALLBACK_URL.trim() !== "") {
    candidate.llm.fallbackUrl = env.VAULT_MEM_LLM_FALLBACK_URL.trim();
  }
  const embedEnabled = parseEnvBool(env.VAULT_MEM_EMBED_ENABLED);
  if (embedEnabled !== undefined) {
    candidate.embed.enabled = embedEnabled;
  }
  if (env.VAULT_MEM_EMBED_URL !== undefined && env.VAULT_MEM_EMBED_URL.trim() !== "") {
    candidate.embed.url = env.VAULT_MEM_EMBED_URL.trim();
  }
  if (env.VAULT_MEM_EMBED_MODEL !== undefined && env.VAULT_MEM_EMBED_MODEL.trim() !== "") {
    candidate.embed.model = env.VAULT_MEM_EMBED_MODEL.trim();
  }
  if (includeEnvApiKeys && env.VAULT_MEM_EMBED_API_KEY !== undefined && env.VAULT_MEM_EMBED_API_KEY.trim() !== "") {
    candidate.embed.apiKey = env.VAULT_MEM_EMBED_API_KEY.trim();
  }

  const cfg = VaultMemConfigSchema.parse(mergeConfig(candidate, { ...restOverrides, vault }));
  cfg.ingestors.markdownDirs = cfg.ingestors.markdownDirs.map(expandTilde);
  return cfg;
}

const CONFIG_SECTION_HEADINGS = {
  llm: "LLM Provider",
  embed: "Embeddings",
  ingestors: "Ingestors",
  pipeline: "Pipeline",
  scheduler: "Scheduler",
  search: "Search",
};

export function formatConfigYaml(cfg: VaultMemConfig, { redactApiKeys = false } = {}): string {
  const { llm, embed, ingestors, pipeline, scheduler, search, ...vaultSettings } = redactApiKeys ? redactConfigSecrets(cfg) : cfg;
  const sections = { llm, embed, ingestors, pipeline, scheduler, search };
  return [
    YAML_SCHEMA_HEADER,
    `# Vault & Language
${stringifyYaml(vaultSettings).trimEnd()}`,
    ...Object.entries(CONFIG_SECTION_HEADINGS).map(([key, heading]) =>
      `# ${heading}
${stringifyYaml({ [key]: sections[key as NestedSection] }).trimEnd()}`,
    ),
  ].join("\n\n") + "\n";
}

export function formatVaultOverrideTemplate(): string {
  const defaults = VaultOverrideSchema.parse({
    llm: { maxTokens: 4096, temperature: 0.2 },
    embed: { dimensions: 768, timeoutMs: 60_000 },
    ingestors: { codex: true, claudeDesktop: true },
    pipeline: {},
  });
  const sections = [
    ["Vault & Language", { locale: defaults.locale, tokenizer: defaults.tokenizer }],
    ...OVERRIDE_SECTIONS.map((key) =>
      [CONFIG_SECTION_HEADINGS[key], { [key]: defaults[key] }] as const,
    ),
  ] as const;
  return [
    YAML_SCHEMA_HEADER,
    "# Vault overrides. Uncomment only the settings you want to override.",
    ...sections.map(([heading, values]) =>
      `# ${heading}
${stringifyYaml(values).trimEnd().split("\n").map((line) => `# ${line}`).join("\n")}`,
    ),
  ].join("\n\n") + "\n";
}

export function getConfigJsonSchema() {
  return {
    ...z.toJSONSchema(VaultMemConfigSchema, { io: "input" }),
    $id: CONFIG_SCHEMA_URL,
    title: "vault-mem Configuration",
    description: "Global configuration and per-vault overrides for vault-mem.",
  };
}

export function saveConfig(
  cfg: VaultMemConfig,
  configPath?: string,
  { exclusive = false } = {},
): string {
  const target = path.resolve(expandTilde(configPath ?? resolveConfigPath()));
  const parsed = VaultMemConfigSchema.parse(cfg);
  if (fs.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(`Config target is a symbolic link: ${target}`);
  }
  const content = target.toLowerCase().endsWith(".json") ? `${JSON.stringify(parsed, null, 2)}\n` : formatConfigYaml(parsed);
  writeAtomically(target, content, 0o600, { exclusive });
  return target;
}

export function migrateConfigToYaml({
  configPath,
  targetPath,
  keepJson = false,
  dryRun = false,
}: { configPath?: string; targetPath?: string; keepJson?: boolean; dryRun?: boolean } = {}) {
  const envPath = process.env.VAULT_MEM_CONFIG?.trim();
  if (configPath === undefined && envPath && /\.ya?ml$/i.test(envPath)) {
    throw new Error(`VAULT_MEM_CONFIG already points to a YAML config: ${envPath}`);
  }
  const source = path.resolve(expandTilde(configPath ?? (envPath && /\.json$/i.test(envPath)
    ? envPath : path.join(resolveConfigDir(), "config.json"))));
  const target = path.resolve(expandTilde(targetPath ?? source.replace(/\.json$/i, ".yaml")));
  if (!/\.json$/i.test(source) || !/\.yaml$/i.test(target)) {
    throw new Error("Migration requires a .json source and a .yaml target");
  }

  const backupPath = keepJson ? undefined : `${source}.bak`;
  const result = { sourcePath: source, targetPath: target, backupPath, dryRun };
  if (fs.lstatSync(target, { throwIfNoEntry: false })) {
    return { ...result, status: "skipped" as const };
  }
  if (!fs.lstatSync(source, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`Migration source must be a regular JSON file: ${source}`);
  }
  const cfg = VaultMemConfigSchema.parse(readConfigFile(source, { required: true }));
  if (backupPath && fs.lstatSync(backupPath, { throwIfNoEntry: false })) {
    throw new Error(`Migration backup already exists: ${backupPath}`);
  }
  if (dryRun) return { ...result, status: "planned" as const };

  let createdTarget = false;
  try {
    saveConfig(cfg, target, { exclusive: true });
    createdTarget = true;
    if (backupPath) {
      fs.renameSync(source, backupPath);
      try {
        fs.chmodSync(backupPath, 0o600);
      } catch {
        // The migration has already completed.
      }
    }
  } catch (err) {
    if (createdTarget) {
      try {
        fs.unlinkSync(target);
      } catch {
        // Preserve the original migration error if rollback fails.
      }
    }
    throw err;
  }
  return { ...result, status: "migrated" as const };
}

export function getMetaDir(vault: string): string {
  return path.join(vault, ".vault-mem");
}
