import type { Tx } from "@wapsi/db";

export interface AuditInput {
  actorUserId?: string | null;
  actorApiKeyId?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  data?: Record<string, unknown>;
  ip?: string | null;
}

/** Append-only audit trail of staff and system actions. Never put raw PII in `data`. */
export async function audit(tx: Tx, tenantId: string, a: AuditInput): Promise<void> {
  await tx.query(
    "insert into audit_logs (tenant_id, actor_user_id, actor_api_key_id, action, entity, entity_id, data, ip) values ($1,$2,$3,$4,$5,$6,$7,$8)",
    [tenantId, a.actorUserId ?? null, a.actorApiKeyId ?? null, a.action, a.entity, a.entityId ?? null, JSON.stringify(a.data ?? {}), a.ip ?? null],
  );
}

/** Transactional outbox: written in the same transaction as the state change (ADR-001). */
export async function emit(tx: Tx, tenantId: string, topic: string, payload: Record<string, unknown>): Promise<void> {
  await tx.query("insert into outbox (tenant_id, topic, payload) values ($1,$2,$3)", [tenantId, topic, JSON.stringify(payload)]);
}
