import type { FastifyRequest } from "fastify";

/**
 * Base URL for links we hand back to a browser (QR codes, wallet and join links).
 * Uses the origin of the page that made the request, so links always point at the site the
 * person is actually on (any Vercel domain, a custom domain, localhost) even if PUBLIC_WEB_URL
 * is stale. Server-to-server calls (no Origin/Referer) fall back to PUBLIC_WEB_URL.
 * Safe: the URL only goes back to the same caller, and only http(s) origins are accepted.
 */
export function webBase(req: FastifyRequest, cfg: { publicWebUrl: string }): string {
  for (const h of [req.headers.origin, req.headers.referer]) {
    if (typeof h !== "string" || !h) continue;
    try {
      const u = new URL(h);
      if (u.protocol === "https:" || u.protocol === "http:") return u.origin;
    } catch {
      /* ignore malformed header */
    }
  }
  return cfg.publicWebUrl.replace(/\/$/, "");
}
