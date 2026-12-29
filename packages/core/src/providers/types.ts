import type { VaultMemConfig } from "../config.js";

export type LlmConfig = VaultMemConfig["llm"];
export type EmbedConfig = VaultMemConfig["embed"];

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatOptions {
  jsonSchema?: Record<string, unknown>;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
}

export interface ChainNodeHealth {
  id: string;
  role: "primary" | "fallback";
  provider: "openai-compatible" | "ollama";
  url: string;
  model: string;
  online: boolean;
  modelReachable: boolean;
  onCooldown?: boolean;
  cooldownRemainingMs?: number;
  error?: string;
}

export interface ProviderHealth {
  online: boolean;
  provider: string;
  url: string;
  models: string[];
  modelReachable: boolean;
  error?: string;
  chain?: ChainNodeHealth[];
}

export interface LlmProvider {
  readonly name: string;
  readonly model: string;
  readonly url: string;
  chat(messages: ChatMessage[], options?: ChatOptions): Promise<string>;
  chatJson<T = unknown>(
    messages: ChatMessage[],
    schema: Record<string, unknown>,
    options?: Omit<ChatOptions, "jsonSchema">,
  ): Promise<T>;
  health(probeTimeoutMs?: number): Promise<ProviderHealth>;
}

export interface EmbedProvider {
  readonly name: string;
  readonly model: string;
  readonly url: string;
  embed(inputs: string[]): Promise<number[][]>;
  health(): Promise<ProviderHealth>;
}

export type { };

export function stripCodeFence(input: string): string {
  const trimmed = String(input).trim();
  const match = /^```[a-zA-Z0-9_-]*\s*\n([\s\S]*?)\n?```\s*$/.exec(trimmed);
  return match ? match[1].trim() : trimmed;
}

export function parseJsonResponse<T = unknown>(raw: string): T {
  const cleaned = stripCodeFence(raw);
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1)) as T;
    }
    throw new Error(`Model did not return valid JSON: ${cleaned.slice(0, 120)}`);
  }
}
