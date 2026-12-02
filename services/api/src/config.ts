import { envInt, isProd, requireEnv } from "@wapsi/config";

export interface ApiConfig {
  port: number;
  databaseUrl: string;
  redisUrl: string | null;
  /** Secret for guest wallet / QR join tokens */
  tokenSecret: string;
  cookieSecure: boolean;
  /** Return OTPs in API responses. Never true in production. */
  exposeDevOtp: boolean;
  /**
   * Demo mode (no SMS/email provider yet): sign-in codes for THESE emails/phones only are shown on
   * screen, and counter redemption codes are shown to signed-in staff. Empty = off. Everyone else
   * gets no code, so they cannot sign in. Remove before real customers use the system.
   */
  demoLoginTargets: string[];
  publicWebUrl: string;
  supplierStateCode: string;
  invoicePrefix: string;
  gstSac: string;
  meta: { appId: string | null; appSecret: string | null; graphVersion: string; verifyToken: string | null; configId?: string | null };
  razorpay: { keyId: string | null; keySecret: string | null; webhookSecret: string | null };
  whatsappMaxPerSecond: number;
  /** Requests per minute: anonymous callers are keyed by IP, signed-in callers by tenant. */
  rateLimit: { perIp: number; perTenant: number; publicPerMinute: number; authPerMinute: number };
}

export function loadConfig(overrides: Partial<ApiConfig> = {}): ApiConfig {
  const prod = isProd();
  const cfg: ApiConfig = {
    port: envInt("PORT", 4000),
    databaseUrl: requireEnv("DATABASE_URL", "postgres://localhost:5432/wapsi_dev"),
    redisUrl: process.env.REDIS_URL ?? (prod ? null : "redis://localhost:6379"),
    tokenSecret: requireEnv("TOKEN_SECRET", "dev-token-secret-change-me"),
    cookieSecure: prod,
    exposeDevOtp: !prod && process.env.EXPOSE_DEV_OTP !== "false",
    demoLoginTargets: (process.env.DEMO_LOGIN_EMAILS ?? "")
      .split(",")
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean),
    publicWebUrl: process.env.PUBLIC_WEB_URL ?? "http://localhost:3000",
    supplierStateCode: process.env.BILLING_SUPPLIER_STATE ?? "29",
    invoicePrefix: process.env.INVOICE_PREFIX ?? "WP",
    gstSac: process.env.GST_SAC ?? "998314",
    meta: {
      appId: process.env.META_APP_ID ?? null,
      appSecret: process.env.META_APP_SECRET ?? null,
      graphVersion: process.env.META_GRAPH_VERSION ?? "v23.0",
      verifyToken: process.env.META_WEBHOOK_VERIFY_TOKEN ?? null,
      configId: process.env.META_EMBEDDED_SIGNUP_CONFIG_ID ?? null,
    },
    razorpay: {
      keyId: process.env.RAZORPAY_KEY_ID ?? null,
      keySecret: process.env.RAZORPAY_KEY_SECRET ?? null,
      webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET ?? null,
    },
    whatsappMaxPerSecond: envInt("WHATSAPP_MAX_MPS", 20),
    rateLimit: { perIp: envInt("RATE_LIMIT_PER_IP", 600), perTenant: envInt("RATE_LIMIT_PER_TENANT", 6000), publicPerMinute: envInt("RATE_LIMIT_PUBLIC", 30), authPerMinute: envInt("RATE_LIMIT_AUTH", 10) },
    ...overrides,
  };
  if (prod && cfg.exposeDevOtp) throw new Error("exposeDevOtp must be false in production");
  return cfg;
}
