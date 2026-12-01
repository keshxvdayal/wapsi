import type { Tx } from "@wapsi/db";
import { checkTemplateCategory, templateVariables } from "@wapsi/messaging";
import { badRequest, conflict, notFound } from "../errors.js";
import { audit } from "../lib/audit.js";

export interface TemplateRow {
  id: string;
  name: string;
  language: string;
  category: "marketing" | "utility" | "authentication";
  body: string;
  variable_count: number;
  status: "draft" | "submitted" | "approved" | "rejected";
  provider_template_id: string | null;
  rejection_reason: string | null;
}

/**
 * Starter library (original copy). {{1}} is always the guest's first name and {{2}} the
 * restaurant name, so campaigns can fill them automatically.
 */
export const TEMPLATE_LIBRARY = [
  { key: "welcome", category: "utility", en: "Hi {{1}}, welcome to {{2}}'s rewards. You'll earn on every visit. Reply STOP to opt out.", hi: "नमस्ते {{1}}, {{2}} रिवॉर्ड्स में आपका स्वागत है। हर विज़िट पर आपको पॉइंट मिलेंगे। बंद करने के लिए STOP लिखें।" },
  { key: "points_earned", category: "utility", en: "Hi {{1}}, thanks for visiting {{2}}. Your rewards balance has been updated. Reply STOP to opt out.", hi: "नमस्ते {{1}}, {{2}} आने के लिए धन्यवाद। आपका रिवॉर्ड बैलेंस अपडेट हो गया है। बंद करने के लिए STOP लिखें।" },
  { key: "winback", category: "marketing", en: "Hi {{1}}, it's been a while! Your rewards at {{2}} are waiting for you. Reply STOP to opt out.", hi: "नमस्ते {{1}}, काफ़ी समय हो गया! {{2}} पर आपके रिवॉर्ड्स आपका इंतज़ार कर रहे हैं। बंद करने के लिए STOP लिखें।" },
  { key: "birthday", category: "marketing", en: "Happy birthday {{1}}! Celebrate with us at {{2}} this week, a treat is on us. Reply STOP to opt out.", hi: "जन्मदिन मुबारक {{1}}! इस हफ़्ते {{2}} पर हमारे साथ जश्न मनाइए, एक तोहफ़ा हमारी तरफ़ से। बंद करने के लिए STOP लिखें।" },
  { key: "festival", category: "marketing", en: "Hi {{1}}, festive greetings from {{2}}! Drop by this week and celebrate with us. Reply STOP to opt out.", hi: "नमस्ते {{1}}, {{2}} की ओर से त्योहार की शुभकामनाएँ! इस हफ़्ते आइए और हमारे साथ जश्न मनाइए। बंद करने के लिए STOP लिखें।" },
] as const;

export async function listTemplates(tx: Tx) {
  return (await tx.query<TemplateRow>("select * from templates order by created_at desc")).rows;
}

export async function getTemplateRow(tx: Tx, id: string): Promise<TemplateRow> {
  const r = await tx.query<TemplateRow>("select * from templates where id = $1", [id]);
  if (!r.rows[0]) throw notFound("Template not found");
  return r.rows[0];
}

export async function createTemplate(
  tx: Tx,
  tenantId: string,
  input: { name: string; language: string; category: "marketing" | "utility"; body: string },
  actor: string | null,
) {
  if (!/^[a-z0-9_]{1,64}$/.test(input.name)) throw badRequest("invalid_name", "Use lowercase letters, numbers and underscores");
  const vars = templateVariables(input.body);
  if (!vars.valid) throw badRequest("invalid_variables", "Placeholders must be {{1}}, {{2}}, … in order");
  if (!/stop/i.test(input.body) && input.category === "marketing")
    throw badRequest("missing_opt_out", "Marketing messages must tell guests how to opt out (e.g. 'Reply STOP to opt out')");
  const check = checkTemplateCategory(input.body, input.category);
  const r = await tx.query<TemplateRow>(
    "insert into templates (tenant_id, name, language, category, body, variable_count) values ($1,$2,$3,$4,$5,$6) on conflict (tenant_id, name, language) do nothing returning *",
    [tenantId, input.name, input.language, input.category, input.body, vars.count],
  );
  if (!r.rows[0]) throw conflict("template_exists", "A template with this name and language exists");
  await audit(tx, tenantId, { actorUserId: actor, action: "template.create", entity: "template", entityId: r.rows[0].id });
  return { template: r.rows[0], categoryCheck: check };
}

export async function markTemplateStatus(tx: Tx, id: string, status: TemplateRow["status"], providerTemplateId: string | null, reason: string | null) {
  await tx.query("update templates set status = $2, provider_template_id = coalesce($3, provider_template_id), rejection_reason = $4 where id = $1", [
    id,
    status,
    providerTemplateId,
    reason,
  ]);
}
