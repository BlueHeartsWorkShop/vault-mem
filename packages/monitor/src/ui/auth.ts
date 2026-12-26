const KEY = "vault-mem-monitor-token";

export class UnauthorizedError extends Error {
  constructor() {
    super("Unauthorized");
    this.name = "UnauthorizedError";
  }
}

export interface TokenStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Bearer-token fetch for the loopback dashboard. The token is kept in the given (session) store only. */
export function createApiClient(
  getStore: () => TokenStore,
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>,
) {
  // Used when the store is unavailable (e.g. sandboxed frames).
  let memory: string | null = null;

  const getToken = (): string | null => {
    try {
      return getStore().getItem(KEY) ?? memory;
    } catch {
      return memory;
    }
  };

  const setToken = (token: string): void => {
    memory = token;
    try {
      getStore().setItem(KEY, token);
    } catch {
      // Keep the in-memory copy.
    }
  };

  const clearToken = (): void => {
    memory = null;
    try {
      getStore().removeItem(KEY);
    } catch {
      // Nothing stored.
    }
  };

  const apiFetch = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const token = getToken();
    const headers = new Headers(init.headers);
    if (token) {
      try {
        headers.set("authorization", `Bearer ${token}`);
      } catch {
        // Not a valid header value, so it can never match the server token.
        clearToken();
        throw new UnauthorizedError();
      }
    }
    const res = await fetchImpl(path, { ...init, headers });
    if (res.status === 401) {
      // A late 401 must not discard a token entered since this request was sent.
      if (getToken() === token) clearToken();
      throw new UnauthorizedError();
    }
    return res;
  };

  return { apiFetch, getToken, setToken, clearToken };
}
