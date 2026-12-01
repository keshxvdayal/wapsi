/**
 * Database ledger. Mirrors @wapsi/loyalty-engine's MemoryLedger rules exactly (ADR-003):
 * idempotent on (tenant, idempotency_key), accounts locked in id order, guest balances
 * guarded in code AND by a CHECK constraint, entries balanced by a deferred trigger.
 */
import type { Tx } from "@wapsi/db";
import { assertBalanced, normaliseEntries, reversalEntries, type Entry, type SystemAccount, type TxnKind } from "@wapsi/loyalty-engine";
import { conflict, notFound } from "../errors.js";

export interface PostInput {
  tenantId: string;
  programId: string;
  kind: TxnKind;
  idempotencyKey: string;
  entries: Entry[];
  units: number;
  guestId?: string | null;
  billId?: string | null;
  redemptionId?: string | null;
  reversesTxnId?: string | null;
  programVersionId?: string | null;
  expiresAt?: Date | null;
  actorUserId?: string | null;
  note?: string | null;
}

export interface PostResult {
  txnId: string;
  replayed: boolean;
}

export async function systemAccount(tx: Tx, tenantId: string, programId: string, kind: SystemAccount): Promise<string> {
  const r = await tx.query<{ id: string }>(
    `insert into ledger_accounts (tenant_id, program_id, owner_type, system_kind) values ($1,$2,'system',$3)
     on conflict (program_id, system_kind) where owner_type = 'system' do update set system_kind = excluded.system_kind
     returning id`,
    [tenantId, programId, kind],
  );
  return r.rows[0]!.id;
}

export async function guestAccount(tx: Tx, tenantId: string, programId: string, guestId: string): Promise<string> {
  const r = await tx.query<{ id: string }>(
    `insert into ledger_accounts (tenant_id, program_id, owner_type, guest_id) values ($1,$2,'guest',$3)
     on conflict (program_id, guest_id) where owner_type = 'guest' do update set guest_id = excluded.guest_id
     returning id`,
    [tenantId, programId, guestId],
  );
  return r.rows[0]!.id;
}

export async function guestBalance(tx: Tx, programId: string, guestId: string): Promise<number> {
  const r = await tx.query<{ balance: number }>("select balance from ledger_accounts where program_id = $1 and guest_id = $2 and owner_type = 'guest'", [
    programId,
    guestId,
  ]);
  return r.rows[0]?.balance ?? 0;
}

export async function postTransaction(tx: Tx, input: PostInput): Promise<PostResult> {
  const entries = normaliseEntries(input.entries);
  assertBalanced(entries);

  // 1. Claim the idempotency key. A concurrent duplicate blocks here until we commit, then replays.
  const ins = await tx.query<{ id: string }>(
    `insert into ledger_transactions
       (tenant_id, program_id, kind, idempotency_key, guest_id, bill_id, redemption_id, reverses_txn_id, program_version_id, units, expires_at, actor_user_id, note)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     on conflict (tenant_id, idempotency_key) do nothing
     returning id`,
    [
      input.tenantId,
      input.programId,
      input.kind,
      input.idempotencyKey,
      input.guestId ?? null,
      input.billId ?? null,
      input.redemptionId ?? null,
      input.reversesTxnId ?? null,
      input.programVersionId ?? null,
      input.units,
      input.expiresAt ?? null,
      input.actorUserId ?? null,
      input.note ?? null,
    ],
  );
  if (!ins.rowCount) {
    const prior = await tx.query<{ id: string }>("select id from ledger_transactions where idempotency_key = $1", [input.idempotencyKey]);
    return { txnId: prior.rows[0]!.id, replayed: true };
  }
  const txnId = ins.rows[0]!.id;

  // 2. Lock affected accounts in a stable order (no deadlocks), then check guest balances.
  const ids = entries.map((e) => e.accountId).sort();
  const locked = await tx.query<{ id: string; owner_type: string; balance: number }>(
    "select id, owner_type, balance from ledger_accounts where id = any($1::uuid[]) order by id for update",
    [ids],
  );
  if (locked.rowCount !== ids.length) throw notFound("Ledger account not found");
  const byId = new Map(locked.rows.map((r) => [r.id, r]));
  for (const e of entries) {
    const a = byId.get(e.accountId)!;
    if (a.owner_type === "guest" && a.balance + e.amount < 0)
      throw conflict("insufficient_balance", "Not enough balance", { available: a.balance, requested: -e.amount });
  }

  // 3. Apply. The CHECK constraint is the last line of defence; the deferred trigger checks balance.
  await tx.query(
    `update ledger_accounts a set balance = a.balance + v.amount
       from unnest($1::uuid[], $2::bigint[]) as v(id, amount) where a.id = v.id`,
    [entries.map((e) => e.accountId), entries.map((e) => e.amount)],
  );
  await tx.query(
    `insert into ledger_entries (tenant_id, txn_id, account_id, amount)
     select $1, $2, v.id, v.amount from unnest($3::uuid[], $4::bigint[]) as v(id, amount)`,
    [input.tenantId, txnId, entries.map((e) => e.accountId), entries.map((e) => e.amount)],
  );
  return { txnId, replayed: false };
}

/** Reverse a transaction once. Shortfall (units already spent) goes to the writeoff account. */
export async function reverseTransaction(
  tx: Tx,
  tenantId: string,
  txnId: string,
  actorUserId: string | null,
  note: string,
): Promise<PostResult & { shortfall: number }> {
  const key = `reverse:${txnId}`;
  const prior = await tx.query<{ id: string }>("select id from ledger_transactions where idempotency_key = $1", [key]);
  if (prior.rowCount) return { txnId: prior.rows[0]!.id, replayed: true, shortfall: 0 };

  const t = await tx.query<{ id: string; program_id: string; kind: string; guest_id: string | null; bill_id: string | null; units: number }>(
    "select id, program_id, kind, guest_id, bill_id, units from ledger_transactions where id = $1",
    [txnId],
  );
  const original = t.rows[0];
  if (!original) throw notFound("Transaction not found");
  if (original.kind === "reverse") throw conflict("already_reversed", "A reversal can't be reversed");

  const e = await tx.query<{ account_id: string; amount: number; owner_type: string; balance: number }>(
    `select e.account_id, e.amount, a.owner_type, a.balance from ledger_entries e join ledger_accounts a on a.id = e.account_id
      where e.txn_id = $1 order by a.id for update of a`,
    [txnId],
  );
  const writeoff = await systemAccount(tx, tenantId, original.program_id, "writeoff");
  const info = new Map(e.rows.map((r) => [r.account_id, r]));
  const { entries, shortfall } = reversalEntries(
    e.rows.map((r) => ({ accountId: r.account_id, amount: r.amount })),
    (id) => info.get(id)?.balance ?? 0,
    (id) => info.get(id)?.owner_type === "guest",
    writeoff,
  );
  const res = await postTransaction(tx, {
    tenantId,
    programId: original.program_id,
    kind: "reverse",
    idempotencyKey: key,
    entries,
    units: -original.units,
    guestId: original.guest_id,
    billId: original.bill_id,
    reversesTxnId: txnId,
    actorUserId,
    note: shortfall > 0 ? `${note}; ${shortfall} already spent, written off` : note,
  });
  return { ...res, shortfall };
}
