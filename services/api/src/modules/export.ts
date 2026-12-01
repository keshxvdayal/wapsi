import type { Tx } from "@wapsi/db";
import { decryptPII } from "@wapsi/db";
import { strToU8, zipSync } from "fflate";
import { audit } from "../lib/audit.js";

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = v instanceof Date ? v.toISOString() : typeof v === "object" ? JSON.stringify(v) : String(v);
  // Neutralise spreadsheet formula injection, then quote.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function toCsv(rows: Record<string, unknown>[], columns: string[]): string {
  return [columns.join(","), ...rows.map((r) => columns.map((c) => csvCell(r[c])).join(","))].join("\n") + "\n";
}

const TABLES: { file: string; sql: string; columns: string[]; transform?: (r: Record<string, unknown>) => Record<string, unknown> }[] = [
  {
    file: "guests.csv",
    sql: "select * from guests order by created_at",
    columns: ["id", "phone", "name", "email", "birthday", "anniversary", "source", "first_seen_at", "last_visit_at", "visit_count", "total_spend_paise", "erased_at"],
    transform: (r) => ({ ...r, phone: r.erased_at ? "" : decryptPII(String(r.phone_enc)) }),
  },
  { file: "consents.csv", sql: "select * from guest_consents order by created_at", columns: ["id", "guest_id", "channel", "purpose", "status", "source", "notice_version", "created_at"] },
  { file: "outlets.csv", sql: "select * from outlets order by created_at", columns: ["id", "brand_id", "name", "city", "state_code", "created_at"] },
  {
    file: "bills.csv",
    sql: "select * from bills order by billed_at",
    columns: ["id", "outlet_id", "guest_id", "source", "external_id", "status", "channel", "billed_at", "total_paise", "tax_paise", "delivery_paise", "service_charge_paise", "discount_paise", "eligible_paise", "hold_reason"],
  },
  { file: "bill_items.csv", sql: "select * from bill_items", columns: ["id", "bill_id", "name", "category", "quantity", "amount_paise", "discounted"] },
  { file: "programs.csv", sql: "select v.*, p.name from program_versions v join loyalty_programs p on p.id = v.program_id order by v.published_at", columns: ["program_id", "name", "version", "effective_from", "published_at", "rules"] },
  { file: "ledger_accounts.csv", sql: "select * from ledger_accounts", columns: ["id", "program_id", "owner_type", "guest_id", "system_kind", "balance"] },
  {
    file: "ledger_transactions.csv",
    sql: "select * from ledger_transactions order by created_at",
    columns: ["id", "program_id", "kind", "idempotency_key", "guest_id", "bill_id", "redemption_id", "reverses_txn_id", "program_version_id", "units", "expires_at", "note", "created_at"],
  },
  { file: "ledger_entries.csv", sql: "select * from ledger_entries order by created_at", columns: ["id", "txn_id", "account_id", "amount", "created_at"] },
  { file: "redemptions.csv", sql: "select * from redemptions order by created_at", columns: ["id", "program_id", "guest_id", "outlet_id", "units", "value_paise", "bill_total_paise", "reward_name", "status", "created_at", "confirmed_at"] },
  { file: "templates.csv", sql: "select * from templates", columns: ["id", "name", "language", "category", "body", "status"] },
  { file: "campaigns.csv", sql: "select * from campaigns order by created_at", columns: ["id", "name", "template_id", "audience", "status", "holdout_bps", "spent_micro", "started_at", "finished_at"] },
  { file: "campaign_recipients.csv", sql: "select * from campaign_recipients", columns: ["id", "campaign_id", "guest_id", "grp", "status", "suppression_reason", "cost_micro", "sent_at"] },
  { file: "message_spend.csv", sql: "select * from message_wallet_entries order by created_at", columns: ["id", "kind", "amount_micro", "budget_month", "campaign_id", "recipient_id", "idempotency_key", "created_at"] },
  { file: "invoices.csv", sql: "select * from invoices order by issued_at", columns: ["number", "issued_at", "subtotal_paise", "cgst_paise", "sgst_paise", "igst_paise", "total_paise", "status"] },
];

const README = `This archive contains all of your restaurant's data.

Money columns ending in _paise are in paise (₹1 = 100 paise).
Message costs ending in _micro are in micro-rupees (₹1 = 1,000,000).
Ledger: each transaction's entries sum to zero; guest balances are in ledger_accounts.
Phone numbers are included because you own this data. Store this file securely.
`;

/** Full data export as a ZIP of CSVs. Available on every plan (ASSUMPTIONS A5, Section 9). */
export async function exportAll(tx: Tx, tenantId: string, actor: string | null): Promise<Uint8Array> {
  const files: Record<string, Uint8Array> = { "README.txt": strToU8(README) };
  for (const t of TABLES) {
    const r = await tx.query(t.sql);
    const rows = t.transform ? r.rows.map(t.transform) : r.rows;
    files[t.file] = strToU8(toCsv(rows, t.columns));
  }
  await audit(tx, tenantId, { actorUserId: actor, action: "export.full", entity: "organization", entityId: tenantId });
  return zipSync(files, { level: 6 });
}

/** Single-guest data export (DPDP access request). */
export async function exportGuest(tx: Tx, tenantId: string, guestId: string, actor: string | null) {
  const g = await tx.query("select * from guests where id = $1", [guestId]);
  const row = g.rows[0];
  const data = {
    guest: row ? { ...row, phone: row.erased_at ? null : decryptPII(row.phone_enc), phone_enc: undefined, phone_hash: undefined } : null,
    consents: (await tx.query("select channel, purpose, status, source, notice_version, created_at from guest_consents where guest_id = $1 order by created_at", [guestId])).rows,
    bills: (await tx.query("select billed_at, total_paise, status, outlet_id from bills where guest_id = $1 order by billed_at", [guestId])).rows,
    loyalty: (await tx.query("select kind, units, note, created_at from ledger_transactions where guest_id = $1 order by created_at", [guestId])).rows,
  };
  await audit(tx, tenantId, { actorUserId: actor, action: "export.guest", entity: "guest", entityId: guestId });
  return data;
}
