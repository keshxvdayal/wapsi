import { Type } from "@sinclair/typebox";
import { decryptPII, withTenant } from "@wapsi/db";
import { getAdapter, mapCsv, suggestMapping, parseCsv, verifyWebhook } from "@wapsi/pos-adapters";
import { assertOutletAccess, tenantCtx } from "../app.js";
import type { AppDeps } from "../deps.js";
import { AppError, notFound } from "../errors.js";
import * as sys from "../db/system.js";
import { audit } from "../lib/audit.js";
import { ingestBill } from "../modules/bills.js";
import { requireFeature } from "../modules/billing.js";
import type { App } from "./types.js";
import { Uuid } from "./types.js";

export async function ingestRoutes(app: App, deps: AppDeps) {
  /**
   * POS webhook. Signed with the integration's secret (X-Wapsi-Signature: t=…,v1=…),
   * replay-protected by timestamp, idempotent per bill. Per-bill failures don't fail the batch.
   */
  app.post(
    "/ingest/:integrationId",
    { schema: { tags: ["integrations"], params: Type.Object({ integrationId: Uuid }) }, config: { rateLimit: { max: 3000, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const integ = await sys.findIntegration(deps.db, req.params.integrationId);
      if (!integ || integ.status === "paused") throw notFound("Integration not found");
      const check = verifyWebhook(decryptPII(integ.secret_enc), req.rawBody ?? "", req.headers["x-wapsi-signature"] as string | undefined);
      if (!check.ok) {
        await sys.recordIntegrationError(deps.db, integ.id, `signature ${check.reason}`);
        return reply.status(401).send({ error: { code: "bad_signature", message: `Signature ${check.reason}` } });
      }
      const adapter = getAdapter(integ.source);
      if (!adapter) throw new AppError(500, "adapter_missing", "No adapter for this integration");
      const parsed = adapter.parse(req.body);
      const results = [];
      for (const bill of parsed.bills) {
        try {
          const r = await withTenant(deps.db, integ.tenant_id, (tx) =>
            ingestBill(tx, { tenantId: integ.tenant_id, outletId: integ.outlet_id, source: integ.source, integrationId: integ.id }, bill),
          );
          results.push({ externalId: bill.externalId, ok: true, billId: r.billId, replayed: r.replayed, earned: r.earned });
        } catch (e) {
          results.push({ externalId: bill.externalId, ok: false, error: (e as Error).message });
        }
      }
      const failures = results.filter((r) => !r.ok).length + parsed.issues.length;
      if (failures) await sys.recordIntegrationError(deps.db, integ.id, `${failures} bill(s) failed: ${[...parsed.issues.map((i) => i.message), ...results.filter((r) => !r.ok).map((r) => r.error)].slice(0, 3).join("; ")}`);
      return reply.status(parsed.bills.length === 0 && parsed.issues.length ? 400 : 200).send({ results, issues: parsed.issues });
    },
  );

  /** CSV/XLSX-exported bills: preview the column mapping first, then import. */
  app.post(
    "/ingest/csv",
    {
      schema: {
        tags: ["integrations"],
        body: Type.Object({
          outletId: Uuid,
          csv: Type.String({ maxLength: 8_000_000 }),
          mapping: Type.Optional(
            Type.Object({
              phone: Type.String(),
              amount: Type.String(),
              billedAt: Type.Optional(Type.String()),
              externalId: Type.Optional(Type.String()),
              name: Type.Optional(Type.String()),
              tax: Type.Optional(Type.String()),
              birthday: Type.Optional(Type.String()),
            }),
          ),
          dryRun: Type.Boolean({ default: true }),
          creditPoints: Type.Boolean({
            default: true,
            description: "Credit points for imported bills under the current live program (bills dated before the program existed would otherwise earn nothing). Set false to import history only.",
          }),
        }),
      },
    },
    async (req) => {
      const ctx = tenantCtx(req, "bills.write");
      assertOutletAccess(ctx, req.body.outletId);
      const headers = (parseCsv(req.body.csv.split(/\r?\n/, 1)[0] ?? "")[0] ?? []).map((h) => h.trim());
      const suggested = suggestMapping(headers);
      const mapping = req.body.mapping ?? (suggested.phone && suggested.amount ? (suggested as { phone: string; amount: string }) : null);
      if (!mapping) return { headers, suggested, needsMapping: true };
      const parsed = mapCsv(req.body.csv, mapping);
      if (req.body.dryRun)
        return { headers, suggested, mapping, preview: parsed.bills.slice(0, 10).map((b) => ({ ...b, guest: { ...b.guest, phone: b.guest.phone ? `●●●●●●${b.guest.phone.slice(-4)}` : null } })), rows: parsed.bills.length, issues: parsed.issues.slice(0, 50) };

      await withTenant(deps.db, ctx.tenantId, (tx) => requireFeature(tx, "csvImport"));
      let imported = 0, replayed = 0, earned = 0;
      const errors: { row: number; message: string }[] = [];
      // One transaction per chunk keeps locks short and lets a huge file make progress.
      const CHUNK = 200;
      const importedAt = new Date();
      for (let i = 0; i < parsed.bills.length; i += CHUNK) {
        await withTenant(deps.db, ctx.tenantId, async (tx) => {
          for (let j = i; j < Math.min(i + CHUNK, parsed.bills.length); j++) {
            const bill = parsed.bills[j]!;
            await tx.query("savepoint row_sp");
            try {
              const r = await ingestBill(tx, { tenantId: ctx.tenantId, outletId: req.body.outletId, source: "csv", actorUserId: ctx.userId, birthday: parsed.extras[j]?.birthday ?? null, programAt: importedAt, skipEarn: !req.body.creditPoints }, bill);
              await tx.query("release savepoint row_sp");
              if (r.replayed) replayed++;
              else imported++;
              earned += r.earned;
            } catch (e) {
              await tx.query("rollback to savepoint row_sp");
              errors.push({ row: j + 2, message: (e as Error).message });
            }
          }
        });
      }
      await withTenant(deps.db, ctx.tenantId, (tx) =>
        audit(tx, ctx.tenantId, { actorUserId: ctx.userId, action: "import.csv", entity: "outlet", entityId: req.body.outletId, data: { imported, replayed, errors: errors.length } }),
      );
      return { imported, replayed, earned, issues: [...parsed.issues, ...errors.map((e) => ({ index: e.row, message: e.message }))].slice(0, 100) };
    },
  );
}
