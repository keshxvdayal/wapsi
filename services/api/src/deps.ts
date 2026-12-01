import type { Db, Tx } from "@wapsi/db";
import { decryptPII } from "@wapsi/db";
import { FakeProvider, MetaCloudProvider, type WhatsAppProvider } from "@wapsi/messaging";
import type { ApiConfig } from "./config.js";
import { conflict } from "./errors.js";

export interface Notifier {
  /** Staff login code by email or SMS. */
  sendLoginOtp(target: string, code: string): Promise<void>;
  /** Redemption code to the guest. */
  sendRedemptionOtp(tenantId: string, guestId: string, code: string): Promise<void>;
}

/**
 * Development notifier: logs that a code was issued (never the code in production).
 * Production delivery (email/SMS/WhatsApp authentication template) is a BACKLOG item:
 * it needs a provider decision and an authentication rate card.
 */
export class LogNotifier implements Notifier {
  constructor(private log: (msg: string) => void, private showCodes: boolean) {}
  async sendLoginOtp(target: string, code: string) {
    this.log(`login code issued for ${target.replace(/(.{2}).+(@.*)?/, "$1***$2")}${this.showCodes ? `: ${code}` : ""}`);
  }
  async sendRedemptionOtp(_tenantId: string, guestId: string, code: string) {
    this.log(`redemption code issued for guest ${guestId}${this.showCodes ? `: ${code}` : ""}`);
  }
}

export interface AppDeps {
  db: Db;
  cfg: ApiConfig;
  notifier: Notifier;
  /** Shared fake provider for tenants connected in demo mode */
  fakeProvider: FakeProvider;
  providerFor: (tx: Tx, tenantId: string) => Promise<WhatsAppProvider>;
  /** Queue a campaign for dispatch (BullMQ in prod; inline in tests) */
  enqueueCampaign: (tenantId: string, campaignId: string) => Promise<void>;
}

export function makeProviderFor(cfg: ApiConfig, fake: FakeProvider) {
  return async (tx: Tx, _tenantId: string): Promise<WhatsAppProvider> => {
    const r = await tx.query<{ provider: string; phone_number_id: string | null; access_token_enc: string | null }>(
      "select provider, phone_number_id, access_token_enc from whatsapp_accounts where status = 'connected' limit 1",
    );
    const acc = r.rows[0];
    if (!acc) throw conflict("whatsapp_not_connected", "Connect your WhatsApp number first");
    if (acc.provider === "fake") return fake;
    return new MetaCloudProvider({ phoneNumberId: acc.phone_number_id!, accessToken: decryptPII(acc.access_token_enc!), graphVersion: cfg.meta.graphVersion });
  };
}
