/** Read a required env var; throws at boot so misconfiguration fails fast. */
export function requireEnv(name: string, fallbackForDev?: string): string {
  const v = process.env[name];
  if (v && v.length > 0) return v;
  if (fallbackForDev !== undefined && process.env.NODE_ENV !== "production") return fallbackForDev;
  throw new Error(`Missing required environment variable ${name}`);
}

export function envInt(name: string, def: number): number {
  const v = process.env[name];
  if (!v) return def;
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n)) throw new Error(`Env ${name} must be an integer`);
  return n;
}

export const isProd = () => process.env.NODE_ENV === "production";
