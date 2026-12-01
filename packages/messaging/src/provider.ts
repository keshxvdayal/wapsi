import { createHmac, timingSafeEqual } from "node:crypto";

export interface SendTemplateInput {
  to: string; // E.164
  templateName: string;
  languageCode: string; // "en", "hi"
  variables: string[];
  /** Our idempotency key, recorded with the send */
  clientRef: string;
}

export interface SendResult {
  providerMessageId: string;
}

export interface WhatsAppProvider {
  readonly name: string;
  sendTemplate(input: SendTemplateInput): Promise<SendResult>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    public retryable: boolean,
    public status?: number,
  ) {
    super(message);
  }
}

/**
 * Meta WhatsApp Cloud API. The restaurant's own WABA + phone number (Embedded Signup),
 * so the number and templates stay theirs. Graph version is configuration.
 */
export class MetaCloudProvider implements WhatsAppProvider {
  readonly name = "meta_cloud";
  constructor(
    private cfg: { phoneNumberId: string; accessToken: string; graphVersion: string; fetchImpl?: typeof fetch },
  ) {}

  async sendTemplate(input: SendTemplateInput): Promise<SendResult> {
    const f = this.cfg.fetchImpl ?? fetch;
    const res = await f(`https://graph.facebook.com/${this.cfg.graphVersion}/${this.cfg.phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.cfg.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: input.to.replace("+", ""),
        type: "template",
        biz_opaque_callback_data: input.clientRef,
        template: {
          name: input.templateName,
          language: { code: input.languageCode },
          components: input.variables.length
            ? [{ type: "body", parameters: input.variables.map((text) => ({ type: "text", text })) }]
            : [],
        },
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string } };
    if (!res.ok || !body.messages?.[0]?.id) {
      throw new ProviderError(body.error?.message ?? `Meta API error ${res.status}`, res.status >= 500 || res.status === 429, res.status);
    }
    return { providerMessageId: body.messages[0].id };
  }
}

/** Deterministic provider for dev, tests and demos. Never contacts Meta. */
export class FakeProvider implements WhatsAppProvider {
  readonly name = "fake";
  readonly sent: SendTemplateInput[] = [];
  constructor(private opts: { failFor?: (to: string) => boolean } = {}) {}
  async sendTemplate(input: SendTemplateInput): Promise<SendResult> {
    if (this.opts.failFor?.(input.to)) throw new ProviderError("fake failure", false, 400);
    this.sent.push(input);
    return { providerMessageId: `fake.${input.clientRef}` };
  }
}

/** Meta signs webhook bodies: X-Hub-Signature-256: sha256=<hex HMAC of raw body with app secret>. */
export function verifyMetaSignature(rawBody: string | Buffer, header: string | undefined, appSecret: string): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody).digest();
  const given = Buffer.from(header.slice(7), "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export interface StatusEvent {
  providerMessageId: string;
  status: "sent" | "delivered" | "read" | "failed";
  at: Date;
  billable: boolean | null;
  pricingCategory: string | null;
  clientRef: string | null;
  errorTitle: string | null;
}

export interface InboundMessage {
  from: string; // E.164
  text: string;
  at: Date;
  phoneNumberId: string;
}

/** Parse the Cloud API webhook envelope into status events and inbound texts. Unknown shapes are ignored, not thrown. */
export function parseMetaWebhook(payload: unknown): { statuses: StatusEvent[]; inbound: InboundMessage[] } {
  const statuses: StatusEvent[] = [];
  const inbound: InboundMessage[] = [];
  const entries = (payload as { entry?: unknown[] })?.entry ?? [];
  for (const entry of entries as { changes?: { value?: Record<string, unknown> }[] }[]) {
    for (const ch of entry.changes ?? []) {
      const v = ch.value ?? {};
      const pnid = String((v.metadata as { phone_number_id?: string } | undefined)?.phone_number_id ?? "");
      for (const s of (v.statuses as Record<string, unknown>[] | undefined) ?? []) {
        const st = String(s.status);
        if (!["sent", "delivered", "read", "failed"].includes(st)) continue;
        const pricing = s.pricing as { billable?: boolean; category?: string } | undefined;
        const errors = s.errors as { title?: string }[] | undefined;
        statuses.push({
          providerMessageId: String(s.id),
          status: st as StatusEvent["status"],
          at: new Date(Number(s.timestamp) * 1000),
          billable: typeof pricing?.billable === "boolean" ? pricing.billable : null,
          pricingCategory: pricing?.category ?? null,
          clientRef: typeof s.biz_opaque_callback_data === "string" ? s.biz_opaque_callback_data : null,
          errorTitle: errors?.[0]?.title ?? null,
        });
      }
      for (const m of (v.messages as Record<string, unknown>[] | undefined) ?? []) {
        if (m.type !== "text" && m.type !== "button") continue;
        const text = m.type === "text" ? (m.text as { body?: string })?.body : (m.button as { text?: string })?.text;
        if (!text) continue;
        inbound.push({ from: `+${String(m.from)}`, text, at: new Date(Number(m.timestamp) * 1000), phoneNumberId: pnid });
      }
    }
  }
  return { statuses, inbound };
}
