import { resolveApiKey, resolveLlmEndpoints, type VaultMemConfig } from "../config.js";
import { OllamaEmbedProvider, OllamaLlmProvider } from "./ollama.js";
import {
  OpenAiCompatEmbedProvider,
  OpenAiCompatLlmProvider,
} from "./openai-compat.js";
import { ChainedLlmProvider } from "./chain.js";
import type { EmbedProvider, LlmProvider } from "./types.js";

export * from "./types.js";
export * from "./openai-compat.js";
export * from "./ollama.js";
export { ChainedLlmProvider } from "./chain.js";

export function createLlmProvider(cfg: VaultMemConfig): LlmProvider {
  const endpoints = resolveLlmEndpoints(cfg);

  // Build single-endpoint provider per endpoint
  const singleEndpoints = endpoints.map(ep => {
    if (ep.provider === "ollama") {
      return {
        ...ep,
        client: new OllamaLlmProvider({
          url: ep.url,
          model: ep.model,
          timeoutMs: ep.timeoutMs,
          probeTimeoutMs: cfg.llm.probeTimeoutMs,
          enableTimeout: ep.enableTimeout,
        }),
      };
    }
    return {
      ...ep,
      client: new OpenAiCompatLlmProvider({
        url: ep.url,
        model: ep.model,
        apiKey: ep.apiKey,
        timeoutMs: ep.timeoutMs,
        probeTimeoutMs: cfg.llm.probeTimeoutMs,
        enableTimeout: ep.enableTimeout,
      }),
    };
  });

  // If resolved endpoints.length === 1 && no maxInputChars overhead, return the single client directly
  if (endpoints.length === 1 && !(cfg.llm.maxInputChars && cfg.llm.maxInputChars > 0)) {
    return singleEndpoints[0].client;
  }

  return new ChainedLlmProvider({
    endpoints: singleEndpoints,
    probeTimeoutMs: cfg.llm.probeTimeoutMs,
    cooldownMs: cfg.llm.cooldownMs,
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
