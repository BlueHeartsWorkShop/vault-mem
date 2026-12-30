import { redactSensitiveText, redactUrlPassword } from "../config.js";
import {
  parseJsonResponse,
  stripCodeFence,
  type ChatMessage,
  type ChatOptions,
  type EmbedProvider,
  type LlmProvider,
  type ProviderHealth,
} from "./types.js";

function normalizeOllamaUrl(url: string): string {
  return url.replace(/\/+$/, "").replace(/\/v1$/i, "");
}

export class OllamaLlmProvider implements LlmProvider {
  readonly name = "ollama";
  readonly url: string;
  readonly model: string;
  private readonly timeoutMs: number;
  private readonly probeTimeoutMs: number;
  private readonly enableTimeout: boolean;

  constructor(options: { url: string; model: string; timeoutMs?: number; probeTimeoutMs?: number; enableTimeout?: boolean }) {
    this.url = normalizeOllamaUrl(options.url);
    this.model = options.model;
    this.timeoutMs = options.timeoutMs ?? 120_000;
    this.probeTimeoutMs = options.probeTimeoutMs ?? 2_000;
    this.enableTimeout = options.enableTimeout ?? true;
  }

  async chat(messages: ChatMessage[], options: ChatOptions = {}): Promise<string> {
    const body: Record<string, unknown> = {
      model: this.model,
      stream: false,
      think: false,
      messages,
      options: {
        temperature: options.temperature ?? 0.2,
        num_predict: options.maxTokens ?? 4096,
      },
    };
    if (options.jsonSchema) {
      body.format = options.jsonSchema;
    }
    const res = await fetch(`${this.url}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: this.enableTimeout ? AbortSignal.timeout(options.timeoutMs ?? this.timeoutMs) : undefined,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`ollama HTTP ${res.status}: ${redactSensitiveText(text).slice(0, 240)}`);
    }
    const payload = (await res.json()) as {
      message?: { content?: string };
    };
    const content = payload.message?.content ?? "";
    return options.jsonSchema ? content : stripCodeFence(content);
  }

  async chatJson<T = unknown>(
    messages: ChatMessage[],
    schema: Record<string, unknown>,
    options: Omit<ChatOptions, "jsonSchema"> = {},
  ): Promise<T> {
    const raw = await this.chat(messages, { ...options, jsonSchema: schema });
    return parseJsonResponse<T>(raw);
  }

  async health(probeTimeoutMs = this.probeTimeoutMs): Promise<ProviderHealth> {
    const url = redactUrlPassword(this.url);
    try {
      const res = await fetch(`${this.url}/api/tags`, {
        signal: AbortSignal.timeout(probeTimeoutMs),
      });
      if (!res.ok) {
        return {
          online: false,
          provider: this.name,
          url,
          models: [],
          modelReachable: false,
          error: `HTTP ${res.status}`,
        };
      }
      const payload = (await res.json()) as {
        models?: Array<{ name?: string }>;
      };
      const models = (payload.models ?? [])
        .map((m) => m.name)
        .filter((n): n is string => Boolean(n));
      return {
        online: true,
        provider: this.name,
        url,
        models,
        modelReachable: models.some(
          (m) => m === this.model || m.startsWith(`${this.model}:`),
        ),
      };
    } catch (err) {
      return {
        online: false,
        provider: this.name,
        url,
        models: [],
        modelReachable: false,
        error: redactSensitiveText(err instanceof Error ? err.message : String(err)),
      };
    }
  }
}

export class OllamaEmbedProvider implements EmbedProvider {
  readonly name = "ollama";
  readonly url: string;
  readonly model: string;
  private readonly timeoutMs: number;

  constructor(options: { url: string; model: string; timeoutMs?: number }) {
    this.url = normalizeOllamaUrl(options.url);
    this.model = options.model;
    this.timeoutMs = options.timeoutMs ?? 60_000;
  }

  async embed(inputs: string[]): Promise<number[][]> {
    if (inputs.length === 0) return [];
    const res = await fetch(`${this.url}/api/embed`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: this.model, input: inputs }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`ollama embed HTTP ${res.status}: ${text.slice(0, 200)}`);
    }
    const payload = (await res.json()) as { embeddings?: number[][] };
    return payload.embeddings ?? [];
  }

  async health(): Promise<ProviderHealth> {
    const checker = new OllamaLlmProvider({
      url: this.url,
      model: this.model,
      timeoutMs: 2000,
    });
    return checker.health();
  }
}
