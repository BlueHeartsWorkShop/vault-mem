import {
  parseJsonResponse,
  stripCodeFence,
  type ChatMessage,
  type ChatOptions,
  type EmbedProvider,
  type LlmProvider,
  type ProviderHealth,
} from "./types.js";

function normalizeBaseUrl(url: string): string {
  return url.replace(/\/+$/, "");
}

function buildHeaders(apiKey?: string): Record<string, string> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (apiKey) {
    headers.authorization = `Bearer ${apiKey}`;
  }
  return headers;
}

export class OpenAiCompatLlmProvider implements LlmProvider {
  readonly name = "openai-compatible";
  readonly url: string;
  readonly model: string;
  private readonly fallbackModel?: string;
  private readonly apiKey?: string;
  private readonly timeoutMs: number;

  constructor(options: {
    url: string;
    model: string;
    fallbackModel?: string;
    apiKey?: string;
    timeoutMs?: number;
  }) {
    this.url = normalizeBaseUrl(options.url);
    this.model = options.model;
    this.fallbackModel = options.fallbackModel;
    this.apiKey = options.apiKey;
    this.timeoutMs = options.timeoutMs ?? 120_000;
  }

  private async requestChat(
    model: string,
    messages: ChatMessage[],
    options: ChatOptions,
  ): Promise<string> {
    const body: Record<string, unknown> = {
      model,
      messages,
      temperature: options.temperature ?? 0.2,
      max_tokens: options.maxTokens ?? 4096,
    };
    if (options.jsonSchema) {
      body.response_format = {
        type: "json_schema",
        json_schema: { name: "output", schema: options.jsonSchema },
      };
    }
    const res = await fetch(`${this.url}/chat/completions`, {
      method: "POST",
      headers: buildHeaders(this.apiKey),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(options.timeoutMs ?? this.timeoutMs),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 240)}`);
    }
    const payload = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return payload.choices?.[0]?.message?.content ?? "";
  }

  async chat(messages: ChatMessage[], options: ChatOptions = {}): Promise<string> {
    try {
      const text = await this.requestChat(this.model, messages, options);
      return options.jsonSchema ? text : stripCodeFence(text);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const retryable = /HTTP (?:429|503|507)\b|memory|timeout/i.test(msg);
      if (retryable && this.fallbackModel && this.fallbackModel !== this.model) {
        const text = await this.requestChat(this.fallbackModel, messages, options);
        return options.jsonSchema ? text : stripCodeFence(text);
      }
      throw err;
    }
  }

  async chatJson<T = unknown>(
    messages: ChatMessage[],
    schema: Record<string, unknown>,
    options: Omit<ChatOptions, "jsonSchema"> = {},
  ): Promise<T> {
    const raw = await this.chat(messages, { ...options, jsonSchema: schema });
    try {
      return parseJsonResponse<T>(raw);
    } catch (err) {
      if (this.fallbackModel && this.fallbackModel !== this.model) {
        const fbRaw = await this.requestChat(this.fallbackModel, messages, {
          ...options,
          jsonSchema: schema,
        });
        return parseJsonResponse<T>(fbRaw);
      }
      throw err;
    }
  }

  async health(): Promise<ProviderHealth> {
    try {
      const res = await fetch(`${this.url}/models`, {
        headers: buildHeaders(this.apiKey),
        signal: AbortSignal.timeout(2000),
      });
      if (!res.ok) {
        return {
          online: false,
          provider: this.name,
          url: this.url,
          models: [],
          modelReachable: false,
          error: `HTTP ${res.status}`,
        };
      }
      const payload = (await res.json()) as {
        data?: Array<{ id?: string }>;
      };
      const models = (payload.data ?? [])
        .map((m) => m.id)
        .filter((id): id is string => Boolean(id));
      return {
        online: true,
        provider: this.name,
        url: this.url,
        models,
        modelReachable: models.length === 0 || models.includes(this.model),
      };
    } catch (err) {
      return {
        online: false,
        provider: this.name,
        url: this.url,
        models: [],
        modelReachable: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

export class OpenAiCompatEmbedProvider implements EmbedProvider {
  readonly name = "openai-compatible";
  readonly url: string;
  readonly model: string;
  private readonly apiKey?: string;
  private readonly timeoutMs: number;

  constructor(options: {
    url: string;
    model: string;
    apiKey?: string;
    timeoutMs?: number;
  }) {
    this.url = normalizeBaseUrl(options.url);
    this.model = options.model;
    this.apiKey = options.apiKey;
    this.timeoutMs = options.timeoutMs ?? 60_000;
  }

  private async requestEmbed(inputs: string[]): Promise<number[][]> {
    const res = await fetch(`${this.url}/embeddings`, {
      method: "POST",
      headers: buildHeaders(this.apiKey),
      body: JSON.stringify({ model: this.model, input: inputs }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`embed HTTP ${res.status}: ${text.slice(0, 200)}`);
    }
    const payload = (await res.json()) as {
      data?: Array<{ index?: number; embedding: number[] }>;
    };
    const rows = [...(payload.data ?? [])].sort(
      (a, b) => (a.index ?? 0) - (b.index ?? 0),
    );
    return rows.map((row) => row.embedding);
  }

  async embed(inputs: string[]): Promise<number[][]> {
    if (inputs.length === 0) return [];
    try {
      return await this.requestEmbed(inputs);
    } catch {
      return await this.requestEmbed(inputs);
    }
  }

  async health(): Promise<ProviderHealth> {
    try {
      const res = await fetch(`${this.url}/models`, {
        headers: buildHeaders(this.apiKey),
        signal: AbortSignal.timeout(2000),
      });
      if (!res.ok) {
        return {
          online: false,
          provider: this.name,
          url: this.url,
          models: [],
          modelReachable: false,
          error: `HTTP ${res.status}`,
        };
      }
      const payload = (await res.json()) as {
        data?: Array<{ id?: string }>;
      };
      const models = (payload.data ?? [])
        .map((m) => m.id)
        .filter((id): id is string => Boolean(id));
      return {
        online: true,
        provider: this.name,
        url: this.url,
        models,
        modelReachable: models.length === 0 || models.includes(this.model),
      };
    } catch (err) {
      return {
        online: false,
        provider: this.name,
        url: this.url,
        models: [],
        modelReachable: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
