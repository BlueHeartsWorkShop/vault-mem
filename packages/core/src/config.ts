import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

const LlmSchema = z.object({
  provider: z.enum(["openai-compatible", "ollama"]).default("openai-compatible"),
  url: z.string().default("http://127.0.0.1:11434/v1"),
  model: z.string().default("qwen2.5:7b"),
  fallbackModel: z.string().optional(),
  apiKeyEnv: z.string().optional(),
  apiKey: z.string().optional(),
  timeoutMs: z.number().int().positive().default(120_000),
});

const EmbedSchema = z.object({
  enabled: z.boolean().default(false),
  provider: z.enum(["openai-compatible", "ollama"]).default("openai-compatible"),
  url: z.string().default("http://127.0.0.1:11434/v1"),
  model: z.string().default("nomic-embed-text"),
  apiKeyEnv: z.string().optional(),
  apiKey: z.string().optional(),
  minSimilarity: z.number().min(0).max(1).default(0.42),
});

const IngestorsSchema = z.object({
  claudeCode: z.boolean().default(true),
  antigravity: z.boolean().default(true),
  markdownDirs: z.array(z.string()).default([]),
});

const PipelineSchema = z.object({
  supersedeMode: z.enum(["review", "auto"]).default("review"),
  maxTurnsPerBatch: z.number().int().positive().default(200),
  maxPagesPerSource: z.number().int().positive().default(4),
  nightHour: z.number().int().min(0).max(23).default(3),
  weekHour: z.number().int().min(0).max(23).default(4),
  autoPromoteThreshold: z.number().int().min(0).default(30),
  autoPromoteCooldownMinutes: z.number().int().min(0).default(60),
  gitAutoCommit: z.boolean().default(false),
  gitAutoPush: z.boolean().default(false),
});

const SchedulerSchema = z.object({
  label: z.string().default("dev.vault-mem.tick"),
  intervalSeconds: z.number().int().positive().default(900),
});

export const VaultMemConfigSchema = z.object({
  vault: z.string().default("~/vault-mem"),
  locale: z.enum(["en", "ko"]).default("en"),
  tokenizer: z.enum(["auto", "en", "latin", "ko", "cjk"]).default("auto"),
  llm: LlmSchema.prefault({}),
  embed: EmbedSchema.prefault({}),
  ingestors: IngestorsSchema.prefault({}),
  pipeline: PipelineSchema.prefault({}),
  scheduler: SchedulerSchema.prefault({}),
});

export type VaultMemConfig = z.infer<typeof VaultMemConfigSchema>;

export function expandTilde(p: string): string {
  if (p === "~") return os.homedir();
  if (p.startsWith("~/") || p.startsWith("~\\")) {
    return path.join(os.homedir(), p.slice(2));
  }
  return p;
}

export function resolveConfigPath(): string {
  const envPath = process.env.VAULT_MEM_CONFIG?.trim();
  if (envPath) return path.resolve(expandTilde(envPath));
  const xdg = process.env.XDG_CONFIG_HOME?.trim();
  if (xdg) return path.join(path.resolve(expandTilde(xdg)), "vault-mem", "config.json");
  return path.join(os.homedir(), ".config", "vault-mem", "config.json");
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

function readConfigFile(configPath: string): unknown {
  try {
    if (!fs.existsSync(configPath)) return {};
    const raw = fs.readFileSync(configPath, "utf8").trim();
    if (!raw) return {};
    return JSON.parse(raw) as unknown;
  } catch (err) {
    throw new Error(`Failed to read config at ${configPath}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export type ConfigOverrides = Partial<VaultMemConfig> & { configPath?: string };

export function loadConfig(
  overrides: ConfigOverrides = {},
  { includeEnvApiKeys = true } = {},
): VaultMemConfig {
  const { configPath: overridePath, ...restOverrides } = overrides;
  const configPath = path.resolve(expandTilde(overridePath ?? resolveConfigPath()));

  const fileConfig = VaultMemConfigSchema.parse(readConfigFile(configPath));
  const env = process.env;

  const candidate: Record<string, unknown> = {
    ...fileConfig,
    llm: { ...fileConfig.llm },
    embed: { ...fileConfig.embed },
    ingestors: { ...fileConfig.ingestors },
    pipeline: { ...fileConfig.pipeline },
    scheduler: { ...fileConfig.scheduler },
  };

  if (env.VAULT_MEM_VAULT !== undefined && env.VAULT_MEM_VAULT.trim() !== "") {
    candidate.vault = env.VAULT_MEM_VAULT.trim();
  }
  if (env.VAULT_MEM_LOCALE !== undefined && env.VAULT_MEM_LOCALE.trim() !== "") {
    candidate.locale = env.VAULT_MEM_LOCALE.trim();
  }
  if (env.VAULT_MEM_LLM_URL !== undefined && env.VAULT_MEM_LLM_URL.trim() !== "") {
    (candidate.llm as Record<string, unknown>).url = env.VAULT_MEM_LLM_URL.trim();
  }
  if (env.VAULT_MEM_LLM_MODEL !== undefined && env.VAULT_MEM_LLM_MODEL.trim() !== "") {
    (candidate.llm as Record<string, unknown>).model = env.VAULT_MEM_LLM_MODEL.trim();
  }
  if (includeEnvApiKeys && env.VAULT_MEM_LLM_API_KEY !== undefined && env.VAULT_MEM_LLM_API_KEY.trim() !== "") {
    (candidate.llm as Record<string, unknown>).apiKey = env.VAULT_MEM_LLM_API_KEY.trim();
  }
  const embedEnabled = parseEnvBool(env.VAULT_MEM_EMBED_ENABLED);
  if (embedEnabled !== undefined) {
    (candidate.embed as Record<string, unknown>).enabled = embedEnabled;
  }
  if (env.VAULT_MEM_EMBED_URL !== undefined && env.VAULT_MEM_EMBED_URL.trim() !== "") {
    (candidate.embed as Record<string, unknown>).url = env.VAULT_MEM_EMBED_URL.trim();
  }
  if (env.VAULT_MEM_EMBED_MODEL !== undefined && env.VAULT_MEM_EMBED_MODEL.trim() !== "") {
    (candidate.embed as Record<string, unknown>).model = env.VAULT_MEM_EMBED_MODEL.trim();
  }
  if (includeEnvApiKeys && env.VAULT_MEM_EMBED_API_KEY !== undefined && env.VAULT_MEM_EMBED_API_KEY.trim() !== "") {
    (candidate.embed as Record<string, unknown>).apiKey = env.VAULT_MEM_EMBED_API_KEY.trim();
  }

  const merged: Record<string, unknown> = {
    ...candidate,
    ...restOverrides,
  };
  if (restOverrides.llm) {
    merged.llm = { ...(candidate.llm as Record<string, unknown>), ...restOverrides.llm };
  }
  if (restOverrides.embed) {
    merged.embed = { ...(candidate.embed as Record<string, unknown>), ...restOverrides.embed };
  }
  if (restOverrides.ingestors) {
    merged.ingestors = {
      ...(candidate.ingestors as Record<string, unknown>),
      ...restOverrides.ingestors,
    };
  }
  if (restOverrides.pipeline) {
    merged.pipeline = {
      ...(candidate.pipeline as Record<string, unknown>),
      ...restOverrides.pipeline,
    };
  }
  if (restOverrides.scheduler) {
    merged.scheduler = {
      ...(candidate.scheduler as Record<string, unknown>),
      ...restOverrides.scheduler,
    };
  }

  const cfg = VaultMemConfigSchema.parse(merged);
  cfg.vault = path.resolve(expandTilde(cfg.vault));
  cfg.ingestors.markdownDirs = cfg.ingestors.markdownDirs.map(expandTilde);
  return cfg;
}

export function saveConfig(cfg: VaultMemConfig, configPath?: string): string {
  const target = path.resolve(expandTilde(configPath ?? resolveConfigPath()));
  const parsed = VaultMemConfigSchema.parse(cfg);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (fs.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(`Config target is a symbolic link: ${target}`);
  }
  const { O_WRONLY, O_CREAT, O_NOFOLLOW } = fs.constants;
  const fd = fs.openSync(target, O_WRONLY | O_CREAT | (O_NOFOLLOW ?? 0), 0o600);
  try {
    try {
      fs.fchmodSync(fd, 0o600);
    } catch {}
    fs.ftruncateSync(fd, 0);
    fs.writeFileSync(fd, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
  } finally {
    fs.closeSync(fd);
  }
  return target;
}

export function getMetaDir(vault: string): string {
  return path.join(vault, ".vault-mem");
}
