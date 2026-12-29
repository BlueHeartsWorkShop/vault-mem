import { resolveApiKey, type VaultMemConfig } from "../config.js";
import { OllamaEmbedProvider, OllamaLlmProvider } from "./ollama.js";
import {
  OpenAiCompatEmbedProvider,
  OpenAiCompatLlmProvider,
} from "./openai-compat.js";
import type { EmbedProvider, LlmProvider } from "./types.js";

export * from "./types.js";
export * from "./openai-compat.js";
export * from "./ollama.js";

export function createLlmProvider(cfg: VaultMemConfig): LlmProvider {
  if (cfg.llm.provider === "ollama") {
    return new OllamaLlmProvider({
      url: cfg.llm.url,
      model: cfg.llm.model,
      timeoutMs: cfg.llm.timeoutMs,
    });
  }
  return new OpenAiCompatLlmProvider({
    url: cfg.llm.url,
    model: cfg.llm.model,
    fallbackModel: cfg.llm.fallbackModel,
    fallbackUrl: cfg.llm.fallbackUrl,
    apiKey: resolveApiKey(cfg.llm, "VAULT_MEM_LLM_API_KEY"),
    timeoutMs: cfg.llm.timeoutMs,
  });
}

export function createEmbedProvider(cfg: VaultMemConfig): EmbedProvider | null {
  if (!cfg.embed.enabled) return null;
  if (cfg.embed.provider === "ollama") {
    return new OllamaEmbedProvider({
      url: cfg.embed.url,
      model: cfg.embed.model,
    });
  }
  return new OpenAiCompatEmbedProvider({
    url: cfg.embed.url,
    model: cfg.embed.model,
    apiKey: resolveApiKey(cfg.embed, "VAULT_MEM_EMBED_API_KEY"),
  });
}
