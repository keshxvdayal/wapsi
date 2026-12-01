"use client";
import { Avatar, Badge, Button, Card, Field, Input, Modal, Notice, PageHeader, Select, Skeleton, Table, Tabs, Td, Textarea, Th, useToast } from "@wapsi/ui";
import { Check, Copy, Download, ExternalLink, FileSpreadsheet, MessageCircle, Plug, Printer, Plus, ShieldCheck, Store, UploadCloud, UserPlus } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { QrImage } from "@/components/QrImage";
import { openRazorpay, runEmbeddedSignup } from "@/lib/integrations";
import { api, errorMessage, ist, istDate, microRupees, rupees, timeAgo, useApi } from "@/lib/client";
import { can, useSession, type Outlet } from "@/lib/session";

type TabKey = "outlets" | "whatsapp" | "messaging" | "integrations" | "team" | "billing";

// ------------------------------------------------------------------ outlets

function Outlets() {
  const session = useSession();
  const toast = useToast();
  const [edit, setEdit] = useState<(Outlet & { address?: string; google_review_url?: string | null }) | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: "", city: "", address: "", googleReviewUrl: "" });
  const [busy, setBusy] = useState(false);
  const [links, setLinks] = useState<Record<string, { joinUrl: string; feedbackUrl: string }>>({});

  async function loadLinks(id: string) {
    if (links[id]) return;
    const l = await api.get<{ joinUrl: string; feedbackUrl: string }>(`/outlets/${id}/links`);
    setLinks((x) => ({ ...x, [id]: l }));
  }
  useEffect(() => {
    for (const o of session.outlets) void loadLinks(o.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.outlets]);

  async function save() {
    setBusy(true);
    try {
      if (adding) await api.post("/outlets", { brandId: session.brands[0]!.id, name: form.name, city: form.city });
      else if (edit) await api.put(`/outlets/${edit.id}`, { name: form.name, city: form.city, address: form.address, googleReviewUrl: form.googleReviewUrl });
      toast("good", "Outlet saved");
      setEdit(null);
      setAdding(false);
      await session.refresh();
    } catch (e) {
      toast("bad", errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Card title={session.org.name} description={`GST state ${session.org.state_code ?? "not set"}${session.org.gstin ? ` · GSTIN ${session.org.gstin}` : ""}`} />
      {session.outlets.map((o) => (
        <Card
          key={o.id}
          title={
            <span className="flex items-center gap-2">
              <Store className="size-4 text-stone-400" /> {o.name}
            </span>
          }
          description={o.city}
          action={
            can(session.role, "manage") && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setEdit(o);
                  setForm({ name: o.name, city: o.city, address: "", googleReviewUrl: "" });
                }}
              >
                Edit
              </Button>
            )
          }
        >
          {links[o.id] ? (
            <div className="grid gap-4 sm:grid-cols-2">
              {[
                { t: "Join rewards", d: "Guests scan, enter their number and agree to updates.", url: links[o.id]!.joinUrl },
                { t: "Rate your visit", d: "Feedback form. Every guest is offered your Google review link afterwards.", url: links[o.id]!.feedbackUrl },
              ].map((x) => (
                <div key={x.t} className="flex gap-4 rounded-lg bg-stone-50 p-4">
                  <QrImage url={x.url} size={104} label={`QR code for ${x.t}`} />
                  <div className="min-w-0 text-sm">
                    <div className="font-medium">{x.t}</div>
                    <p className="text-xs text-stone-500">{x.d}</p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<Copy className="size-3.5" />}
                        onClick={async () => {
                          await navigator.clipboard.writeText(x.url);
                          toast("good", "Link copied");
                        }}
                      >
                        Copy link
                      </Button>
                      <a href={x.url} target="_blank" rel="noreferrer">
                        <Button size="sm" variant="ghost" icon={<ExternalLink className="size-3.5" />}>
                          Open
                        </Button>
                      </a>
                    </div>
                  </div>
                </div>
              ))}
              <div className="sm:col-span-2">
                <a href={`/print/${o.id}`} target="_blank" rel="noreferrer">
                  <Button variant="secondary" icon={<Printer className="size-4" />}>
                    Print table cards
                  </Button>
                </a>
              </div>
            </div>
          ) : (
            <Skeleton className="h-28" />
          )}
        </Card>
      ))}
      {can(session.role, "manage") && (
        <div>
          <Button
            variant="secondary"
            icon={<Plus className="size-4" />}
            onClick={() => {
              setAdding(true);
              setForm({ name: "", city: "", address: "", googleReviewUrl: "" });
            }}
          >
            Add outlet
          </Button>
        </div>
      )}
      <Modal
        open={Boolean(edit) || adding}
        onClose={() => {
          setEdit(null);
          setAdding(false);
        }}
        title={adding ? "Add outlet" : "Edit outlet"}
        footer={
          <Button onClick={save} loading={busy} disabled={!form.name}>
            Save
          </Button>
        }
      >
        <div className="flex flex-col gap-4">
          <Field label="Name" htmlFor="on">
            <Input id="on" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label="City" htmlFor="oc">
            <Input id="oc" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
          </Field>
          {!adding && (
            <>
              <Field label="Address" htmlFor="oa">
                <Input id="oa" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
              </Field>
              <Field label="Google review link" hint="From your Google Business Profile → Ask for reviews. Shown to every guest after feedback, whatever their rating." htmlFor="og">
                <Input id="og" value={form.googleReviewUrl} onChange={(e) => setForm({ ...form, googleReviewUrl: e.target.value })} placeholder="https://g.page/r/…/review" />
              </Field>
            </>
          )}
        </div>
      </Modal>
    </div>
  );
}

// ------------------------------------------------------------------ WhatsApp

function WhatsApp() {
  const session = useSession();
  const toast = useToast();
  const wa = useApi<{ accounts: { id: string; provider: string; display_number: string | null; status: string; created_at: string }[]; embeddedSignupConfigured: boolean; appId: string | null; configId: string | null; graphVersion: string }>("/whatsapp");
  const tpl = useApi<{ templates: { id: string; name: string; language: string; category: string; status: string; body: string }[]; library: { key: string; category: string; en: string; hi: string }[] }>("/templates");
  const connected = wa.data?.accounts.find((a) => a.status === "connected");
  const [draft, setDraft] = useState({ name: "", language: "en", category: "marketing", body: "" });
  const [check, setCheck] = useState<{ suggested: string; warning: string | null } | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast("good", ok);
    } catch (e) {
      toast("bad", errorMessage(e));
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <Card title="WhatsApp number" description="Your own WhatsApp Business number. It stays yours: disconnect or move it any time. Messages are charged at Meta's rate with no markup.">
        {!wa.data ? (
          <Skeleton className="h-16" />
        ) : connected ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-stone-50 p-4">
            <div className="flex items-center gap-3">
              <span className="flex size-10 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                <MessageCircle className="size-5" />
              </span>
              <div>
                <div className="font-medium">{connected.provider === "fake" ? "Demo sandbox" : (connected.display_number ?? "Connected number")}</div>
                <div className="text-xs text-stone-500">Connected {istDate(connected.created_at)}</div>
              </div>
              {connected.provider === "fake" ? <Badge tone="warn">Messages are simulated</Badge> : <Badge tone="good" dot>Live</Badge>}
            </div>
            {can(session.role, "manage") && (
              <Button variant="secondary" size="sm" onClick={() => run(async () => { await api.post("/whatsapp/disconnect"); await wa.reload(); }, "Disconnected. Your number and templates stay in your Meta account.")}>
                Disconnect
              </Button>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={!wa.data.embeddedSignupConfigured}
                icon={<MessageCircle className="size-4" />}
                onClick={() =>
                  run(async () => {
                    const r = await runEmbeddedSignup({ appId: wa.data!.appId!, configId: wa.data!.configId!, graphVersion: wa.data!.graphVersion });
                    await api.post("/whatsapp/connect", r);
                    await wa.reload();
                  }, "WhatsApp connected. Your number and templates stay in your own Meta account.")
                }
              >
                Connect with Meta
              </Button>
              <Button variant="secondary" onClick={() => run(async () => { await api.post("/whatsapp/connect-demo"); await wa.reload(); }, "Demo sandbox connected")}>
                Use demo sandbox
              </Button>
            </div>
            {!wa.data.embeddedSignupConfigured && <p className="text-xs text-stone-500">Connecting a real number needs this server&apos;s Meta app approval (coming soon). The sandbox lets you try everything without sending real messages.</p>}
          </div>
        )}
      </Card>

      <Card title="Message templates" description="WhatsApp only allows pre-approved templates for messages you start." action={<Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => setOpen(true)}>New template</Button>} padded={false}>
        <Table>
          <thead>
            <tr>
              <Th>Template</Th>
              <Th className="hidden md:table-cell">Message</Th>
              <Th>Type</Th>
              <Th>Status</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {tpl.data?.templates.map((t) => (
              <tr key={t.id}>
                <Td>
                  <div className="font-medium">{t.name}</div>
                  <div className="text-xs text-stone-500">{t.language === "hi" ? "हिन्दी" : "English"}</div>
                </Td>
                <Td className="hidden max-w-md truncate text-stone-600 md:table-cell">{t.body}</Td>
                <Td>
                  <Badge tone={t.category === "marketing" ? "warn" : "info"}>{t.category}</Badge>
                </Td>
                <Td>
                  <Badge tone={t.status === "approved" ? "good" : t.status === "rejected" ? "bad" : "neutral"} dot>
                    {t.status}
                  </Badge>
                </Td>
                <Td align="right">
                  {t.status === "draft" && connected && (
                    <Button size="sm" variant="secondary" onClick={() => run(async () => { await api.post(`/templates/${t.id}/submit`); await tpl.reload(); }, "Submitted for approval")}>
                      Submit
                    </Button>
                  )}
                </Td>
              </tr>
            ))}
            {tpl.data?.templates.length === 0 && (
              <tr>
                <td colSpan={5} className="p-5 text-sm text-stone-500">
                  No templates yet. Start from the library.
                </td>
              </tr>
            )}
          </tbody>
        </Table>
      </Card>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        size="lg"
        title="New template"
        description="Start from the library or write your own. {{1}} is the guest's first name, {{2}} your restaurant."
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={busy}
              disabled={!draft.name || !draft.body}
              onClick={async () => {
                setBusy(true);
                try {
                  await api.post("/templates", draft);
                  toast("good", "Template saved. Submit it for approval.");
                  setOpen(false);
                  setDraft({ name: "", language: "en", category: "marketing", body: "" });
                  await tpl.reload();
                } catch (e) {
                  toast("bad", errorMessage(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              Save template
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-1.5">
            {tpl.data?.library.map((l) => (
              <Button key={l.key} size="sm" variant="secondary" onClick={() => setDraft({ name: `${l.key}_${draft.language}`, language: draft.language, category: l.category, body: draft.language === "hi" ? l.hi : l.en })}>
                {l.key.replace("_", " ")}
              </Button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Name" hint="lowercase_with_underscores" htmlFor="tn">
              <Input id="tn" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </Field>
            <Field label="Language" htmlFor="tl">
              <Select id="tl" value={draft.language} onChange={(e) => setDraft({ ...draft, language: e.target.value })}>
                <option value="en">English</option>
                <option value="hi">हिन्दी</option>
              </Select>
            </Field>
            <Field label="Type" hint="Utility is ~7× cheaper" htmlFor="tc">
              <Select id="tc" value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })}>
                <option value="marketing">Marketing</option>
                <option value="utility">Utility</option>
              </Select>
            </Field>
          </div>
          <Field label="Message" htmlFor="tb">
            <Textarea id="tb" rows={4} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} onBlur={() => draft.body && api.post<{ suggested: string; warning: string | null }>("/templates/check", { body: draft.body, category: draft.category }).then(setCheck)} />
          </Field>
          {check?.warning && <Notice tone="warn">{check.warning}</Notice>}
        </div>
      </Modal>
    </div>
  );
}

// ------------------------------------------------------------------ messaging limits

function Messaging() {
  const session = useSession();
  const toast = useToast();
  const s = useApi<{ monthly_cap_micro: number; month_spent_micro: number; quiet_start_minute: number; quiet_end_minute: number; frequency_cap: number; holdout_bps: number; attribution_days: number }>("/settings/messaging");
  const [f, setF] = useState<{ cap: string; freq: string; holdout: string; attribution: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!s.data) return <Skeleton className="h-64 rounded-xl" />;
  const d = s.data;
  const v = f ?? { cap: String(d.monthly_cap_micro / 1e6), freq: String(d.frequency_cap), holdout: String(d.holdout_bps / 100), attribution: String(d.attribution_days) };
  const pct = d.monthly_cap_micro ? Math.min(100, (d.month_spent_micro / d.monthly_cap_micro) * 100) : 100;
  const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  async function save() {
    setBusy(true);
    try {
      await api.put("/settings/messaging", { monthlyCapMicro: Math.round(Number(v.cap) * 1e6), frequencyCap: Number(v.freq), holdoutBps: Math.round(Number(v.holdout) * 100), attributionDays: Number(v.attribution) });
      toast("good", "Saved");
      setF(null);
      await s.reload();
    } catch (e) {
      toast("bad", errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card title="This month" className="lg:col-span-1">
        <div className="text-3xl font-semibold tabular-nums">{microRupees(d.month_spent_micro)}</div>
        <p className="text-sm text-stone-500">of {microRupees(d.monthly_cap_micro)} budget, before GST</p>
        <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-stone-200">
          <div className={`h-full rounded-full ${pct >= 100 ? "bg-red-500" : pct >= 80 ? "bg-amber-500" : "bg-brand-500"}`} style={{ width: `${pct}%` }} />
        </div>
        <p className="mt-3 flex items-start gap-1.5 text-xs text-stone-500">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-brand-600" /> Hard limit: sending stops at the cap. Undelivered messages are refunded.
        </p>
      </Card>
      <Card title="Limits" className="lg:col-span-2">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Monthly budget" hint="Covers campaigns and automations" htmlFor="cap">
            <Input id="cap" inputMode="numeric" value={v.cap} onChange={(e) => setF({ ...v, cap: e.target.value })} suffix="₹" />
          </Field>
          <Field label="Max offers per guest per week" hint="Keeps you from annoying guests" htmlFor="fc">
            <Input id="fc" inputMode="numeric" value={v.freq} onChange={(e) => setF({ ...v, freq: e.target.value })} />
          </Field>
          <Field label="Test group size" hint="Between 5% and 20% works well" htmlFor="ho">
            <Input id="ho" inputMode="numeric" value={v.holdout} onChange={(e) => setF({ ...v, holdout: e.target.value })} suffix="%" />
          </Field>
          <Field label="Count visits for" hint="After a message, for campaign results" htmlFor="ad">
            <Input id="ad" inputMode="numeric" value={v.attribution} onChange={(e) => setF({ ...v, attribution: e.target.value })} suffix="days" />
          </Field>
        </div>
        <p className="mt-4 text-sm text-stone-600">
          Quiet hours: no messages between <strong>{hhmm(d.quiet_start_minute)}</strong> and <strong>{hhmm(d.quiet_end_minute)}</strong> IST. Messages wait until morning.
        </p>
        {can(session.role, "manage") && (
          <div className="mt-4">
            <Button onClick={save} loading={busy} disabled={!f}>
              Save changes
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ integrations

function Integrations() {
  const session = useSession();
  const toast = useToast();
  const ints = useApi<{ adapters: { source: string; provisional: boolean }[]; integrations: { id: string; outlet_name: string; source: string; last_bill_at: string | null; bills_received: number; error_count: number; last_error: string | null; health: string }[] }>("/integrations");
  const [secret, setSecret] = useState<{ url: string; secret: string } | null>(null);
  const [outletId, setOutletId] = useState(session.outlets[0]?.id ?? "");
  const [csv, setCsv] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState<{ rows?: number; issues?: { index: number; message: string }[]; mapping?: Record<string, string>; needsMapping?: boolean; headers?: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const HEALTH: Record<string, ["good" | "bad" | "warn", string]> = { ok: ["good", "Healthy"], error: ["bad", "Errors"], quiet: ["warn", "No bills in 24h"] };

  return (
    <div className="flex flex-col gap-4">
      <Card title="Connect your POS" description="Bills flow in automatically. Each one is signed, and sending the same bill twice never credits twice.">
        <div className="flex flex-col gap-4">
          {session.outlets.length > 1 && (
            <Field label="Outlet" htmlFor="io" className="max-w-xs">
              <Select id="io" value={outletId} onChange={(e) => setOutletId(e.target.value)}>
                {session.outlets.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            {ints.data?.adapters.map((a) => (
              <button
                key={a.source}
                disabled={a.provisional}
                onClick={async () => {
                  try {
                    const r = await api.post<{ webhookUrl: string; signingSecret: string }>("/integrations", { outletId, source: a.source });
                    setSecret({ url: r.webhookUrl, secret: r.signingSecret });
                    await ints.reload();
                  } catch (e) {
                    toast("bad", errorMessage(e));
                  }
                }}
                className="flex items-start gap-3 rounded-lg p-4 text-left ring-1 ring-stone-200 hover:ring-brand-400 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:ring-stone-200"
              >
                <Plug className="mt-0.5 size-5 text-brand-600" />
                <span>
                  <span className="block font-medium">{a.source === "generic" ? "Any POS (webhook / API)" : a.source[0]!.toUpperCase() + a.source.slice(1)}</span>
                  <span className="text-xs text-stone-500">{a.provisional ? "Coming soon: waiting on official partner access" : "Works with any system that can send a web request"}</span>
                </span>
              </button>
            ))}
          </div>
          {secret && (
            <Notice tone="warn" title="Copy these now. The secret isn't shown again.">
              <div className="mt-1 font-mono text-xs break-all">URL: {secret.url}</div>
              <div className="font-mono text-xs break-all">Secret: {secret.secret}</div>
            </Notice>
          )}
          {ints.data && ints.data.integrations.length > 0 && (
            <div className="overflow-hidden rounded-lg ring-1 ring-stone-200">
              <Table>
                <thead>
                  <tr>
                    <Th>Integration</Th>
                    <Th align="right">Bills</Th>
                    <Th>Last bill</Th>
                    <Th>Health</Th>
                  </tr>
                </thead>
                <tbody>
                  {ints.data.integrations.map((i) => (
                    <tr key={i.id}>
                      <Td>
                        <div className="font-medium capitalize">{i.source}</div>
                        <div className="text-xs text-stone-500">{i.outlet_name}</div>
                        {i.last_error && <div className="text-xs text-red-700">{i.last_error}</div>}
                      </Td>
                      <Td align="right">{i.bills_received}</Td>
                      <Td>{timeAgo(i.last_bill_at)}</Td>
                      <Td>
                        <Badge tone={HEALTH[i.health]?.[0] ?? "neutral"} dot>
                          {HEALTH[i.health]?.[1] ?? i.health}
                        </Badge>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          )}
        </div>
      </Card>

      <Card title="Import past bills" description="From any POS export: CSV, or Excel saved as CSV. We need a mobile number and an amount column; date, bill number, name and birthday are optional.">
        <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-stone-300 p-8 text-center hover:border-brand-400 hover:bg-brand-50/40">
          <UploadCloud className="size-8 text-stone-400" />
          <span className="text-sm font-medium">{fileName || "Choose a CSV file"}</span>
          <span className="text-xs text-stone-500">We&apos;ll show a preview before importing anything</span>
          <input
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              setFileName(f.name);
              const text = await f.text();
              setCsv(text);
              try {
                setPreview(await api.post("/ingest/csv", { outletId, csv: text, dryRun: true }));
              } catch (err) {
                toast("bad", errorMessage(err));
              }
            }}
          />
        </label>
        {preview?.needsMapping && (
          <div className="mt-3">
            <Notice tone="warn">We couldn&apos;t find the phone and amount columns. Found: {preview.headers?.join(", ")}. Rename them to &ldquo;Mobile&rdquo; and &ldquo;Amount&rdquo; and try again.</Notice>
          </div>
        )}
        {preview?.rows !== undefined && (
          <div className="mt-4 flex flex-col gap-3 rounded-lg bg-stone-50 p-4 text-sm">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="size-5 text-brand-600" />
              <strong>{preview.rows} bills ready to import</strong>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(preview.mapping ?? {}).map(([k, v]) => (
                <Badge key={k}>
                  {k} ← {v}
                </Badge>
              ))}
            </div>
            {preview.issues && preview.issues.length > 0 && <Notice tone="warn">{preview.issues.length} row(s) will be skipped, e.g. row {preview.issues[0]!.index}: {preview.issues[0]!.message}</Notice>}
            <div>
              <Button
                loading={busy}
                icon={<Check className="size-4" />}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const r = await api.post<{ imported: number; replayed: number; earned: number }>("/ingest/csv", { outletId, csv, dryRun: false });
                    toast("good", `Imported ${r.imported} bills (${r.replayed} were already there). ${r.earned} points credited.`);
                    setPreview(null);
                    setFileName("");
                  } catch (e) {
                    toast("bad", errorMessage(e));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Import {preview.rows} bills
              </Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ team

function Team() {
  const session = useSession();
  const toast = useToast();
  const team = useApi<{ members: { user_id: string; name: string; email: string | null; role: string; outlet_id: string | null }[] }>("/team");
  const [f, setF] = useState({ email: "", role: "cashier", outletId: session.outlets[0]?.id ?? "" });
  const [busy, setBusy] = useState(false);
  const ROLES: Record<string, string> = { owner: "Owner", brand_manager: "Manager (all outlets)", outlet_manager: "Outlet manager", cashier: "Cashier", analyst: "View only", partner: "Agency" };
  if (team.error?.status === 403) return <Notice>Only the owner can manage the team.</Notice>;
  return (
    <Card title="Team" description="Everyone signs in with a one-time code. No shared passwords." padded={false}>
      <Table>
        <thead>
          <tr>
            <Th>Person</Th>
            <Th>Role</Th>
            <Th className="hidden sm:table-cell">Outlet</Th>
          </tr>
        </thead>
        <tbody>
          {team.data?.members.map((m) => (
            <tr key={m.user_id}>
              <Td>
                <div className="flex items-center gap-3">
                  <Avatar name={m.name || m.email} size="sm" />
                  <div>
                    <div className="font-medium">{m.name || m.email}</div>
                    {m.name && <div className="text-xs text-stone-500">{m.email}</div>}
                  </div>
                </div>
              </Td>
              <Td>
                <Badge tone={m.role === "owner" ? "brand" : "neutral"}>{ROLES[m.role] ?? m.role}</Badge>
              </Td>
              <Td className="hidden text-stone-600 sm:table-cell">{session.outlets.find((o) => o.id === m.outlet_id)?.name ?? "All"}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
      <div className="grid gap-2 border-t border-stone-100 p-4 sm:grid-cols-[1fr_200px_180px_auto]">
        <Input aria-label="Email or mobile" placeholder="Email or mobile number" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <Select aria-label="Role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
          <option value="cashier">Cashier</option>
          <option value="outlet_manager">Outlet manager</option>
          <option value="brand_manager">Manager (all outlets)</option>
          <option value="analyst">View only</option>
        </Select>
        <Select aria-label="Outlet" value={f.outletId} disabled={!["cashier", "outlet_manager"].includes(f.role)} onChange={(e) => setF({ ...f, outletId: e.target.value })}>
          {session.outlets.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </Select>
        <Button
          icon={<UserPlus className="size-4" />}
          loading={busy}
          disabled={!f.email}
          onClick={async () => {
            setBusy(true);
            try {
              await api.post("/team", { ...(f.email.includes("@") ? { email: f.email } : { phone: f.email }), role: f.role, outletId: ["cashier", "outlet_manager"].includes(f.role) ? f.outletId : undefined });
              toast("good", "Added. They sign in with a code sent to them.");
              setF({ ...f, email: "" });
              await team.reload();
            } catch (e) {
              toast("bad", errorMessage(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          Invite
        </Button>
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ billing

function Billing() {
  const session = useSession();
  const toast = useToast();
  const b = useApi<{ subscription: { planCode: string; planName: string; interval: string; outlets: number; periodEnd: string; cancelAtPeriodEnd: boolean }; invoices: { number: string; issued_at: string; total_paise: number; status: string }[] }>("/billing");
  const plans = useApi<{ plans: { code: string; name: string; description: string; monthly_paise: number; annual_paise: number; entitlements: Record<string, unknown> }[] }>("/public/plans");
  const [interval, setInterval] = useState<"month" | "year">("month");
  const [busy, setBusy] = useState<string | null>(null);

  async function exportAll() {
    setBusy("export");
    try {
      const res = await fetch("/api/export", { credentials: "include" });
      if (!res.ok) throw new Error((await res.json()).error?.message ?? "Export failed");
      const url = URL.createObjectURL(await res.blob());
      Object.assign(document.createElement("a"), { href: url, download: `wapsi-export-${new Date().toISOString().slice(0, 10)}.zip` }).click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {b.data && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm text-stone-500">Current plan</div>
              <div className="text-xl font-semibold">
                {b.data.subscription.planName} <span className="text-sm font-normal text-stone-500">· {b.data.subscription.interval === "year" ? "annual" : "monthly"} · {b.data.subscription.outlets} outlet{b.data.subscription.outlets === 1 ? "" : "s"}</span>
              </div>
              <div className="text-sm text-stone-500">{b.data.subscription.cancelAtPeriodEnd ? `Ends ${istDate(b.data.subscription.periodEnd)}; you'll move to Free with all data kept.` : `Renews ${istDate(b.data.subscription.periodEnd)}`}</div>
            </div>
            <div className="inline-flex rounded-lg bg-stone-100 p-0.5" role="radiogroup" aria-label="Billing period">
              {(["month", "year"] as const).map((i) => (
                <button key={i} role="radio" aria-checked={interval === i} onClick={() => setInterval(i)} className={`rounded-md px-3 py-1.5 text-sm font-medium ${interval === i ? "bg-white shadow-xs" : "text-stone-600"}`}>
                  {i === "month" ? "Monthly" : "Yearly · 2 months free"}
                </button>
              ))}
            </div>
          </div>
        </Card>
      )}
      <div className="grid gap-4 md:grid-cols-3">
        {plans.data?.plans.map((p) => {
          const current = b.data?.subscription.planCode === p.code;
          return (
            <Card key={p.code} className={current ? "ring-2 ring-brand-600" : ""}>
              <div className="flex items-center justify-between">
                <h3 className="font-semibold">{p.name}</h3>
                {current && <Badge tone="brand">Current</Badge>}
              </div>
              <div className="mt-2">
                <span className="text-3xl font-semibold">{rupees(interval === "year" ? p.annual_paise : p.monthly_paise)}</span>
                <span className="text-sm text-stone-500"> /outlet/{interval === "year" ? "yr" : "mo"} + GST</span>
              </div>
              <p className="mt-2 min-h-10 text-sm text-stone-600">{p.description}</p>
              <Button
                className="mt-4 w-full"
                variant={current ? "secondary" : "primary"}
                disabled={!can(session.role, "owner") || (current && b.data?.subscription.interval === interval)}
                loading={busy === p.code}
                onClick={async () => {
                  setBusy(p.code);
                  try {
                    const req = { planCode: p.code, interval, outlets: Math.max(1, session.outlets.length) };
                    const co = await api.post<{ mode: "test" | "free" | "razorpay"; orderId?: string; keyId?: string; amountPaise?: number }>("/billing/checkout", req);
                    if (co.mode === "razorpay") {
                      const paid = await openRazorpay({ keyId: co.keyId!, orderId: co.orderId!, amountPaise: co.amountPaise!, name: "Wapsi", description: `${p.name} plan` });
                      await api.post("/billing/checkout/verify", { orderId: paid.razorpay_order_id, paymentId: paid.razorpay_payment_id, signature: paid.razorpay_signature });
                      toast("good", `Payment received. You're on ${p.name}.`);
                    } else {
                      const r = await api.post<{ chargePaise: number; invoice: { number: string } | null }>("/billing/change", req);
                      toast("good", co.mode === "test" ? `Test mode (no payment taken). ${r.invoice ? `Invoice ${r.invoice.number} issued.` : "Plan switched."}` : "Done. Any unused amount is credited.");
                    }
                    await Promise.all([b.reload(), session.refresh()]);
                  } catch (e) {
                    toast("bad", errorMessage(e));
                  } finally {
                    setBusy(null);
                  }
                }}
              >
                {current ? (b.data?.subscription.interval === interval ? "Current plan" : `Switch to ${interval === "year" ? "yearly" : "monthly"}`) : `Switch to ${p.name}`}
              </Button>
            </Card>
          );
        })}
      </div>
      <p className="text-xs text-stone-500">No lock-in. Cancel any time and keep access until the period ends. Downgrading never deletes data. WhatsApp messages are billed separately at Meta&apos;s rate.</p>

      <Card title="Your data" description="Every guest, bill, point and message as CSV files. On every plan, any time.">
        <Button onClick={exportAll} loading={busy === "export"} icon={<Download className="size-4" />}>
          Download all data
        </Button>
      </Card>

      {b.data && b.data.invoices.length > 0 && (
        <Card title="Invoices" padded={false}>
          <Table>
            <thead>
              <tr>
                <Th>Invoice</Th>
                <Th>Date</Th>
                <Th align="right">Total incl. GST</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {b.data.invoices.map((i) => (
                <tr key={i.number}>
                  <Td className="font-mono text-xs">{i.number}</Td>
                  <Td>{ist(i.issued_at)}</Td>
                  <Td align="right">{rupees(i.total_paise)}</Td>
                  <Td>
                    <Badge tone={i.status === "paid" ? "good" : "neutral"}>{i.status}</Badge>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
      {b.data && !b.data.subscription.cancelAtPeriodEnd && b.data.subscription.planCode !== "free" && can(session.role, "owner") && (
        <div>
          <Button
            variant="ghost"
            className="text-red-700 hover:bg-red-50"
            onClick={async () => {
              const r = await api.post<{ note: string }>("/billing/cancel", { cancel: true });
              toast("good", r.note);
              await b.reload();
            }}
          >
            Cancel subscription
          </Button>
        </div>
      )}
    </div>
  );
}

function SettingsInner() {
  const params = useSearchParams();
  const router = useRouter();
  const tab = (params.get("tab") as TabKey) ?? "outlets";
  const TABS: { value: TabKey; label: string }[] = [
    { value: "outlets", label: "Restaurant & outlets" },
    { value: "whatsapp", label: "WhatsApp & templates" },
    { value: "messaging", label: "Message budget" },
    { value: "integrations", label: "POS & import" },
    { value: "team", label: "Team" },
    { value: "billing", label: "Plan & data" },
  ];
  return (
    <div>
      <PageHeader title="Settings" />
      <Tabs className="mb-6" value={tab} onChange={(v) => router.replace(`/app/settings?tab=${v}`)} tabs={TABS} />
      {tab === "outlets" && <Outlets />}
      {tab === "whatsapp" && <WhatsApp />}
      {tab === "messaging" && <Messaging />}
      {tab === "integrations" && <Integrations />}
      {tab === "team" && <Team />}
      {tab === "billing" && <Billing />}
    </div>
  );
}

export default function Settings() {
  return (
    <Suspense>
      <SettingsInner />
    </Suspense>
  );
}
