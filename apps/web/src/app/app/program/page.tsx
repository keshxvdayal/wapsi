"use client";
import type { ProgramRules } from "@wapsi/loyalty-engine";
import { Badge, Button, Card, EmptyState, Modal, PageHeader, Skeleton, useToast } from "@wapsi/ui";
import { Award, History, Pause, Play, Rocket } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ProgramEditor } from "@/components/ProgramEditor";
import { api, errorMessage, ist, rupees, useApi } from "@/lib/client";
import { can, useSession } from "@/lib/session";

interface Program {
  id: string;
  name: string;
  status: string;
  draft_rules: ProgramRules;
  current_version: number;
  updated_at: string;
}

export default function ProgramPage() {
  const session = useSession();
  const toast = useToast();
  const list = useApi<{ programs: Program[] }>("/programs");
  const program = list.data?.programs.find((p) => p.status === "live") ?? list.data?.programs.find((p) => p.status === "paused") ?? list.data?.programs[0];
  const detail = useApi<{ versions: { version: number; effective_from: string; published_at: string }[] }>(program ? `/programs/${program.id}` : null, [program?.id]);
  const liab = useApi<{ programs: { programId: string; outstandingValuePaise: number; redemptionRateBps: number; rewardCostBps: number; issuedUnits: number; redeemedUnits: number }[] }>("/liability");
  const [rules, setRules] = useState<ProgramRules | null>(null);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(false);
  useEffect(() => {
    if (program) setRules(structuredClone(program.draft_rules));
  }, [program]);
  const dirty = useMemo(() => Boolean(program && rules && JSON.stringify(rules) !== JSON.stringify(program.draft_rules)), [program, rules]);
  const editable = can(session.role, "manage");

  if (list.loading && !list.data) return <Skeleton className="h-96 rounded-xl" />;
  if (!program || !rules) return <EmptyState icon={<Award className="size-6" />} title="No rewards program yet" body="Pick a template and go live in a few minutes." action={<Link href="/onboarding"><Button>Create a program</Button></Link>} />;
  const l = liab.data?.programs.find((p) => p.programId === program.id);

  async function publish() {
    if (!program || !rules) return;
    setBusy(true);
    try {
      await api.put(`/programs/${program.id}`, { rules });
      const v = await api.post<{ version: number }>(`/programs/${program.id}/publish`, {});
      toast("good", `Version ${v.version} is live. Points already earned don't change.`);
      await Promise.all([list.reload(), detail.reload()]);
    } catch (e) {
      toast("bad", errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function toggle() {
    if (!program) return;
    try {
      await api.post(`/programs/${program.id}/status`, { status: program.status === "live" ? "paused" : "live" });
      toast("good", program.status === "live" ? "Earning paused. Guests keep their balances." : "Earning resumed");
      await list.reload();
    } catch (e) {
      toast("bad", errorMessage(e));
    }
  }

  return (
    <div className="pb-20">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            {program.name}
            <Badge tone={program.status === "live" ? "good" : "warn"} dot>
              {program.status === "live" ? `Live · version ${program.current_version}` : program.status === "paused" ? "Paused" : "Draft"}
            </Badge>
          </span>
        }
        description="Changes apply to bills from the moment you publish. Points guests already earned never change."
        actions={
          <>
            <Button variant="secondary" icon={<History className="size-4" />} onClick={() => setHistory(true)}>
              History
            </Button>
            {editable && program.current_version > 0 && (
              <Button variant="secondary" icon={program.status === "live" ? <Pause className="size-4" /> : <Play className="size-4" />} onClick={toggle}>
                {program.status === "live" ? "Pause" : "Resume"}
              </Button>
            )}
          </>
        }
      />
      {l && (
        <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            ["Points given out", l.issuedUnits.toLocaleString("en-IN")],
            ["Points used", l.redeemedUnits.toLocaleString("en-IN")],
            ["Outstanding value", rupees(l.outstandingValuePaise)],
            ["Cost of revenue", `${(l.rewardCostBps / 100).toFixed(1)}%`],
          ].map(([k, v]) => (
            <div key={k} className="rounded-xl bg-white p-4 ring-1 ring-stone-200/80">
              <div className="text-xs text-stone-500">{k}</div>
              <div className="mt-1 text-xl font-semibold tabular-nums">{v}</div>
            </div>
          ))}
        </div>
      )}
      <ProgramEditor rules={rules} onChange={setRules} restaurant={session.org.name.replace(" (DEMO)", "")} />

      {editable && dirty && (
        <div className="fixed inset-x-0 bottom-16 z-30 border-t border-stone-200 bg-white/95 backdrop-blur lg:bottom-0 lg:left-64">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
            <p className="text-sm text-stone-600">You have unpublished changes.</p>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setRules(structuredClone(program.draft_rules))}>
                Discard
              </Button>
              <Button onClick={publish} loading={busy} icon={<Rocket className="size-4" />}>
                Publish version {program.current_version + 1}
              </Button>
            </div>
          </div>
        </div>
      )}

      <Modal open={history} onClose={() => setHistory(false)} title="Version history" description="Each version is kept forever. Bills use the version in force when they happened.">
        <ul className="divide-y divide-stone-100">
          {detail.data?.versions.map((v) => (
            <li key={v.version} className="flex items-center justify-between py-2.5 text-sm">
              <span className="font-medium">
                Version {v.version} {v.version === program.current_version && <Badge tone="good">Current</Badge>}
              </span>
              <span className="text-stone-500">from {ist(v.effective_from)}</span>
            </li>
          ))}
        </ul>
      </Modal>
      {!editable && (
        <Card className="mt-4">
          <p className="text-sm text-stone-500">Only owners and brand managers can change the program.</p>
        </Card>
      )}
    </div>
  );
}
