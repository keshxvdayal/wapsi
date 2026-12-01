import type { Tx } from "@wapsi/db";
import { getTemplate, validateRules, type ProgramRules, type TemplateId } from "@wapsi/loyalty-engine";
import { badRequest, conflict, notFound } from "../errors.js";
import { audit } from "../lib/audit.js";
import { systemAccount } from "./ledger.js";

export interface ProgramRow {
  id: string;
  brand_id: string;
  name: string;
  status: "draft" | "live" | "paused";
  draft_rules: ProgramRules;
  template_id: string | null;
  current_version: number;
  created_at: Date;
  updated_at: Date;
}

export async function listPrograms(tx: Tx) {
  return (await tx.query<ProgramRow>("select * from loyalty_programs order by created_at")).rows;
}

export async function getProgram(tx: Tx, id: string): Promise<ProgramRow> {
  const r = await tx.query<ProgramRow>("select * from loyalty_programs where id = $1", [id]);
  if (!r.rows[0]) throw notFound("Program not found");
  return r.rows[0];
}

export async function createProgram(tx: Tx, tenantId: string, input: { brandId: string; templateId: TemplateId; name?: string }, actor: string | null) {
  let t;
  try {
    t = getTemplate(input.templateId);
  } catch {
    throw badRequest("unknown_template", "Unknown template");
  }
  const r = await tx.query<ProgramRow>(
    "insert into loyalty_programs (tenant_id, brand_id, name, draft_rules, template_id) values ($1,$2,$3,$4,$5) returning *",
    [tenantId, input.brandId, input.name ?? t.name, JSON.stringify(t.rules), t.id],
  );
  await audit(tx, tenantId, { actorUserId: actor, action: "program.create", entity: "loyalty_program", entityId: r.rows[0]!.id });
  return r.rows[0]!;
}

export async function updateDraft(tx: Tx, tenantId: string, id: string, input: { name?: string; rules?: unknown }, actor: string | null) {
  const p = await getProgram(tx, id);
  let rules = p.draft_rules;
  if (input.rules !== undefined) {
    const v = validateRules(input.rules);
    if (!v.ok) throw badRequest("invalid_rules", "Some rules need fixing", v.issues);
    rules = v.rules;
  }
  const r = await tx.query<ProgramRow>("update loyalty_programs set name = $2, draft_rules = $3 where id = $1 returning *", [
    id,
    input.name ?? p.name,
    JSON.stringify(rules),
  ]);
  await audit(tx, tenantId, { actorUserId: actor, action: "program.update_draft", entity: "loyalty_program", entityId: id });
  return r.rows[0]!;
}

/**
 * Publish the draft as a new immutable version. Past ledger entries keep pointing at the
 * version they were earned under; bills are evaluated against the version in force at billed_at.
 */
export async function publishProgram(tx: Tx, tenantId: string, id: string, effectiveFrom: Date | null, actor: string | null) {
  const p = await getProgram(tx, id);
  const v = validateRules(p.draft_rules);
  if (!v.ok) throw badRequest("invalid_rules", "Fix the highlighted rules before publishing", v.issues);
  const version = p.current_version + 1;
  const ver = await tx.query<{ id: string; version: number; effective_from: Date }>(
    `insert into program_versions (tenant_id, program_id, version, rules, effective_from, published_by)
     values ($1,$2,$3,$4,coalesce($5, now()),$6) returning id, version, effective_from`,
    [tenantId, id, version, JSON.stringify(v.rules), effectiveFrom, actor],
  );
  await tx.query("update loyalty_programs set status = 'live', current_version = $2 where id = $1", [id, version]);
  for (const k of ["issued", "redeemed", "expired", "writeoff", "adjustment"] as const) await systemAccount(tx, tenantId, id, k);
  await audit(tx, tenantId, { actorUserId: actor, action: "program.publish", entity: "loyalty_program", entityId: id, data: { version } });
  return ver.rows[0]!;
}

export async function setProgramStatus(tx: Tx, tenantId: string, id: string, status: "live" | "paused", actor: string | null) {
  const p = await getProgram(tx, id);
  if (status === "live" && p.current_version === 0) throw conflict("not_published", "Publish the program first");
  await tx.query("update loyalty_programs set status = $2 where id = $1", [id, status]);
  await audit(tx, tenantId, { actorUserId: actor, action: `program.${status}`, entity: "loyalty_program", entityId: id });
}

export interface ActiveProgram {
  programId: string;
  versionId: string;
  rules: ProgramRules;
}

/** The live program for the outlet's brand and the version in force at `at`. */
export async function activeProgramForOutlet(tx: Tx, outletId: string, at: Date): Promise<ActiveProgram | null> {
  const r = await tx.query<{ program_id: string; version_id: string; rules: ProgramRules }>(
    `select p.id as program_id, v.id as version_id, v.rules
       from outlets o
       join loyalty_programs p on p.brand_id = o.brand_id and p.status = 'live'
       join lateral (
         select id, rules from program_versions pv
          where pv.program_id = p.id and pv.effective_from <= $2
          order by pv.effective_from desc, pv.version desc limit 1
       ) v on true
      where o.id = $1`,
    [outletId, at],
  );
  const row = r.rows[0];
  if (!row) return null;
  return { programId: row.program_id, versionId: row.version_id, rules: row.rules };
}

export async function liveProgramForBrand(tx: Tx, brandId: string): Promise<ActiveProgram | null> {
  const r = await tx.query<{ program_id: string; version_id: string; rules: ProgramRules }>(
    `select p.id as program_id, v.id as version_id, v.rules from loyalty_programs p
       join lateral (select id, rules from program_versions pv where pv.program_id = p.id and pv.effective_from <= now()
                     order by pv.effective_from desc, pv.version desc limit 1) v on true
      where p.brand_id = $1 and p.status = 'live'`,
    [brandId],
  );
  const row = r.rows[0];
  return row ? { programId: row.program_id, versionId: row.version_id, rules: row.rules } : null;
}
