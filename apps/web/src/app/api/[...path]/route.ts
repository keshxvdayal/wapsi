/**
 * Embedded API (single-project hosting, e.g. Vercel). Used only when API_URL is NOT set:
 * with API_URL set, next.config rewrites /api/* to that server instead and this never runs.
 * Forwards the request untouched to the same Fastify app the standalone server runs.
 */
type EmbeddedApi = Awaited<ReturnType<(typeof import("@wapsi/api/embedded"))["createEmbeddedApi"]>>;

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

let api: Promise<EmbeddedApi> | null = null;
function getApi() {
  api ??= import("@wapsi/api/embedded").then((m) => m.createEmbeddedApi()).catch((e) => {
    api = null; // retry on the next request instead of caching a failed boot
    throw e;
  });
  return api;
}

const HOP = new Set(["connection", "keep-alive", "transfer-encoding", "content-length", "content-encoding", "upgrade"]);

/** /api/x → /v1/x; /api/v1/x (other apps using this as their API base URL) → /v1/x. */
function apiPath(pathname: string): string {
  const rest = pathname.replace(/^\/api/, "");
  return rest.startsWith("/v1/") ? rest : `/v1${rest}`;
}

async function handle(req: Request): Promise<Response> {
  const app = await getApi();
  const url = new URL(req.url);
  const headers: Record<string, string> = {};
  req.headers.forEach((v, k) => {
    if (!HOP.has(k)) headers[k] = v;
  });
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const res = await app.inject({
    method: req.method as "GET",
    url: apiPath(url.pathname) + url.search,
    headers,
    ...(hasBody ? { payload: Buffer.from(await req.arrayBuffer()) } : {}),
  });
  const out = new Headers();
  for (const [k, v] of Object.entries(res.headers)) {
    if (v === undefined || HOP.has(k)) continue;
    for (const one of Array.isArray(v) ? v : [String(v)]) out.append(k, one);
  }
  return new Response(res.statusCode === 204 || res.statusCode === 304 ? null : new Uint8Array(res.rawPayload), { status: res.statusCode, headers: out });
}

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE, handle as OPTIONS };
