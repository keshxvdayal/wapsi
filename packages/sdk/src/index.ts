/**
 * Minimal typed client for the Wapsi API. Session auth uses an httpOnly cookie set by the API
 * (same-origin via the web app's /api rewrite), so no token ever touches JS or localStorage.
 */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export interface ClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export function createClient(opts: ClientOptions = {}) {
  const base = opts.baseUrl ?? "/api";
  const f = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  async function request<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    const res = await f(`${base}${path}`, {
      method,
      credentials: "include",
      headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (res.headers.get("content-type")?.includes("application/zip")) return (await res.blob()) as unknown as T;
    const data = (await res.json().catch(() => ({}))) as { error?: { code: string; message: string; details?: unknown } };
    if (!res.ok) throw new ApiError(res.status, data.error?.code ?? "error", data.error?.message ?? `Request failed (${res.status})`, data.error?.details);
    return data as T;
  }
  return {
    get: <T>(p: string) => request<T>("GET", p),
    post: <T>(p: string, b?: unknown, h?: Record<string, string>) => request<T>("POST", p, b ?? {}, h),
    put: <T>(p: string, b?: unknown) => request<T>("PUT", p, b ?? {}),
    del: <T>(p: string) => request<T>("DELETE", p),
  };
}

export type Client = ReturnType<typeof createClient>;

/** Idempotency key for counter/offline flows. */
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}
