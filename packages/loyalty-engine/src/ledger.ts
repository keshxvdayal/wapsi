/**
 * Pure double-entry ledger model. The database implementation in services/api mirrors
 * these exact rules (see ADR-003); property tests here pin the invariants.
 */

export type OwnerType = "guest" | "system";
export type SystemAccount = "issued" | "redeemed" | "expired" | "writeoff" | "adjustment";

export interface Account {
  id: string;
  ownerType: OwnerType;
  balance: number;
}

export interface Entry {
  accountId: string;
  amount: number;
}

export type TxnKind = "earn" | "bonus" | "redeem" | "expire" | "reverse" | "adjust";

export interface Txn {
  id: string;
  idempotencyKey: string;
  kind: TxnKind;
  entries: Entry[];
  reversesTxnId?: string;
}

export class LedgerError extends Error {
  constructor(
    public code: "unbalanced" | "empty" | "non_integer" | "negative_balance" | "unknown_account" | "idempotency_conflict" | "already_reversed" | "unknown_txn",
    message?: string,
  ) {
    super(message ?? code);
  }
}

export function assertBalanced(entries: Entry[]): void {
  if (entries.length < 2) throw new LedgerError("empty", "a transaction needs at least two entries");
  let sum = 0;
  for (const e of entries) {
    if (!Number.isSafeInteger(e.amount)) throw new LedgerError("non_integer");
    sum += e.amount;
  }
  if (sum !== 0) throw new LedgerError("unbalanced", `entries sum to ${sum}`);
}

/** Merge entries for the same account so a txn has one line per account. Drops zero lines. */
export function normaliseEntries(entries: Entry[]): Entry[] {
  const m = new Map<string, number>();
  for (const e of entries) m.set(e.accountId, (m.get(e.accountId) ?? 0) + e.amount);
  return [...m.entries()].filter(([, a]) => a !== 0).map(([accountId, amount]) => ({ accountId, amount }));
}

// ---- posting builders (shared with the DB layer) ----

export const earnEntries = (guest: string, issued: string, units: number): Entry[] => [
  { accountId: guest, amount: units },
  { accountId: issued, amount: -units },
];

export const redeemEntries = (guest: string, redeemed: string, units: number): Entry[] => [
  { accountId: guest, amount: -units },
  { accountId: redeemed, amount: units },
];

export const expireEntries = (guest: string, expired: string, units: number): Entry[] => [
  { accountId: guest, amount: -units },
  { accountId: expired, amount: units },
];

/**
 * Reverse a transaction. Guest debits are limited to what the guest still holds; any
 * shortfall (points already spent before a refund) goes to the writeoff account so the
 * guest never goes negative and the reversal still balances.
 */
export function reversalEntries(
  original: Entry[],
  balanceOf: (accountId: string) => number,
  isGuest: (accountId: string) => boolean,
  writeoffAccountId: string,
): { entries: Entry[]; shortfall: number } {
  const out: Entry[] = [];
  let shortfall = 0;
  for (const e of original) {
    const neg = -e.amount;
    if (neg < 0 && isGuest(e.accountId)) {
      const available = Math.max(0, balanceOf(e.accountId));
      const take = Math.min(available, -neg);
      if (take > 0) out.push({ accountId: e.accountId, amount: -take });
      const miss = -neg - take;
      if (miss > 0) {
        shortfall += miss;
        out.push({ accountId: writeoffAccountId, amount: -miss });
      }
    } else {
      out.push({ accountId: e.accountId, amount: neg });
    }
  }
  return { entries: normaliseEntries(out), shortfall };
}

// ---- in-memory ledger (reference implementation) ----

export class MemoryLedger {
  readonly accounts = new Map<string, Account>();
  readonly txns: Txn[] = [];
  private byKey = new Map<string, Txn>();
  private reversed = new Set<string>();
  private seq = 0;

  open(id: string, ownerType: OwnerType): Account {
    const existing = this.accounts.get(id);
    if (existing) return existing;
    const a = { id, ownerType, balance: 0 };
    this.accounts.set(id, a);
    return a;
  }

  balance(id: string): number {
    return this.accounts.get(id)?.balance ?? 0;
  }

  post(input: { idempotencyKey: string; kind: TxnKind; entries: Entry[]; reversesTxnId?: string }): { txn: Txn; replayed: boolean } {
    const prior = this.byKey.get(input.idempotencyKey);
    const entries = normaliseEntries(input.entries);
    if (prior) {
      if (JSON.stringify(sortEntries(prior.entries)) !== JSON.stringify(sortEntries(entries)))
        throw new LedgerError("idempotency_conflict");
      return { txn: prior, replayed: true };
    }
    assertBalanced(entries);
    for (const e of entries) {
      const a = this.accounts.get(e.accountId);
      if (!a) throw new LedgerError("unknown_account", e.accountId);
      if (a.ownerType === "guest" && a.balance + e.amount < 0) throw new LedgerError("negative_balance", e.accountId);
    }
    for (const e of entries) this.accounts.get(e.accountId)!.balance += e.amount;
    const txn: Txn = { id: `t${++this.seq}`, ...input, entries };
    this.txns.push(txn);
    this.byKey.set(input.idempotencyKey, txn);
    return { txn, replayed: false };
  }

  reverse(txnId: string, writeoffAccountId: string): { txn: Txn; shortfall: number; replayed: boolean } {
    const key = `reverse:${txnId}`;
    const prior = this.byKey.get(key);
    if (prior) return { txn: prior, shortfall: 0, replayed: true };
    const original = this.txns.find((t) => t.id === txnId);
    if (!original) throw new LedgerError("unknown_txn");
    if (original.kind === "reverse") throw new LedgerError("already_reversed", "cannot reverse a reversal");
    if (this.reversed.has(txnId)) throw new LedgerError("already_reversed");
    this.open(writeoffAccountId, "system");
    const { entries, shortfall } = reversalEntries(
      original.entries,
      (id) => this.balance(id),
      (id) => this.accounts.get(id)?.ownerType === "guest",
      writeoffAccountId,
    );
    const r = this.post({ idempotencyKey: key, kind: "reverse", entries, reversesTxnId: txnId });
    this.reversed.add(txnId);
    return { txn: r.txn, shortfall, replayed: r.replayed };
  }

  totalBalance(): number {
    let s = 0;
    for (const a of this.accounts.values()) s += a.balance;
    return s;
  }
}

function sortEntries(e: Entry[]): Entry[] {
  return [...e].sort((a, b) => a.accountId.localeCompare(b.accountId));
}
