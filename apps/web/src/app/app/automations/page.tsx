"use client";
import { Badge, Card, Field, PageHeader, Select, Skeleton, Switch, useToast } from "@wapsi/ui";
import { Cake, Hourglass, MoonStar, PartyPopper, Snowflake } from "lucide-react";
import Link from "next/link";
import { api, errorMessage, useApi } from "@/lib/client";
import { can, useSession } from "@/lib/session";

interface Journey { kind: string; template_id: string | null; enabled: boolean; config: Record<string, unknown> }

const META: Record<string, { title: string; body: string; icon: React.ReactNode; when: string }> = {
  welcome: { title: "Welcome new members", body: "A friendly hello right after they join, so they know their points are working.", icon: <PartyPopper className="size-5" />, when: "Within a day of joining" },
  birthday: { title: "Birthday wishes", body: "A birthday message with a treat. You can send it a few days early so they can plan a visit.", icon: <Cake className="size-5" />, when: "On or before their birthday" },
  winback_30: { title: "Bring back after 30 days", body: "A gentle nudge to guests who haven't visited in a month.", icon: <Hourglass className="size-5" />, when: "30 days after last visit" },
  winback_60: { title: "Bring back after 60 days", body: "A stronger reminder, often with their points balance.", icon: <MoonStar className="size-5" />, when: "60 days after last visit" },
  winback_90: { title: "Last try after 90 days", body: "One final reminder before they become a lost guest.", icon: <Snowflake className="size-5" />, when: "90 days after last visit" },
};

export default function Automations() {
  const session = useSession();
  const toast = useToast();
  const j = useApi<{ journeys: Journey[]; kinds: string[] }>("/journeys");
  const t = useApi<{ templates: { id: string; name: string; status: string; category: string; body: string }[] }>("/templates");
  const approved = t.data?.templates.filter((x) => x.status === "approved") ?? [];
  const editable = can(session.role, "manage");

  async function save(kind: string, patch: Partial<Journey>) {
    const cur = j.data?.journeys.find((x) => x.kind === kind);
    const body = { templateId: patch.template_id !== undefined ? patch.template_id : (cur?.template_id ?? null), enabled: patch.enabled ?? cur?.enabled ?? false, config: patch.config ?? cur?.config ?? {} };
    try {
      await api.put(`/journeys/${kind}`, body);
      toast("good", body.enabled ? "Automation on" : "Saved");
      await j.reload();
    } catch (e) {
      toast("bad", errorMessage(e));
    }
  }

  return (
    <div>
      <PageHeader title="Automations" description="Messages that go out on their own at the right moment. They follow the same rules as campaigns: consent, quiet hours, frequency limits, a 10% test group and your monthly budget." />
      {t.data && approved.length === 0 && (
        <p className="mb-4 text-sm text-stone-600">
          Automations need approved templates. <Link className="font-medium text-brand-700 hover:underline" href="/app/settings?tab=whatsapp">Add templates</Link>
        </p>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {!j.data && Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-48 rounded-xl" />)}
        {j.data?.kinds.map((k) => {
          const cur = j.data!.journeys.find((x) => x.kind === k);
          const m = META[k]!;
          const tpl = approved.find((x) => x.id === cur?.template_id);
          return (
            <Card key={k}>
              <div className="flex items-start gap-4">
                <span className={`flex size-11 shrink-0 items-center justify-center rounded-xl ${cur?.enabled ? "bg-brand-600 text-white" : "bg-stone-100 text-stone-500"}`}>{m.icon}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="font-semibold">{m.title}</h2>
                      <Badge tone={cur?.enabled ? "good" : "neutral"} dot>
                        {cur?.enabled ? "On" : "Off"}
                      </Badge>
                      <span className="ml-2 text-xs text-stone-500">{m.when}</span>
                    </div>
                    <Switch checked={cur?.enabled ?? false} disabled={!editable || !cur?.template_id} onChange={(v) => save(k, { enabled: v })} label={<span className="sr-only">Turn {m.title} on or off</span>} />
                  </div>
                  <p className="mt-2 text-sm text-stone-600">{m.body}</p>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <Field label="Message" htmlFor={`t-${k}`}>
                      <Select id={`t-${k}`} value={cur?.template_id ?? ""} disabled={!editable} onChange={(e) => save(k, { template_id: e.target.value || null, enabled: e.target.value ? (cur?.enabled ?? false) : false })}>
                        <option value="">Choose a template…</option>
                        {approved.map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.name} ({x.category})
                          </option>
                        ))}
                      </Select>
                    </Field>
                    {k === "birthday" && (
                      <Field label="Send" htmlFor="bd-early">
                        <Select id="bd-early" value={String(cur?.config?.daysEarly ?? 0)} disabled={!editable} onChange={(e) => save(k, { config: { daysEarly: Number(e.target.value) } })}>
                          <option value="0">On the day</option>
                          <option value="3">3 days early</option>
                          <option value="7">A week early</option>
                        </Select>
                      </Field>
                    )}
                  </div>
                  {tpl && <p className="mt-3 rounded-lg bg-stone-50 px-3 py-2 text-xs text-stone-600">“{tpl.body}”</p>}
                </div>
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
