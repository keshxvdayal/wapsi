"use client";
import { Button, Card, Notice, PageHeader, Skeleton, useToast } from "@wapsi/ui";
import { Copy, ExternalLink, Printer, QrCode, ScanLine, Smartphone, Stamp, Store } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { QrImage } from "@/components/QrImage";
import { api, errorMessage } from "@/lib/client";
import { useSession } from "@/lib/session";

/**
 * Stamp QR: one fixed QR per outlet that guests scan to collect a stamp/points for their visit.
 * DEMO setup: the QR is static and reusable (see STATIC_NONCE in services/api/src/routes/claims.ts).
 */
export default function StampQr() {
  const session = useSession();
  const toast = useToast();
  const [outletId, setOutletId] = useState(session.outlets[0]?.id ?? "");
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const outlet = session.outlets.find((o) => o.id === outletId);

  useEffect(() => {
    if (!outletId) return;
    setUrl(null);
    setError(null);
    api.post<{ url: string }>("/counter/claims", { outletId, static: true }).then(
      (r) => setUrl(r.url),
      (e) => setError(errorMessage(e)),
    );
  }, [outletId]);

  return (
    <>
      <PageHeader
        eyebrow="Operations"
        title="Stamp QR"
        description="Put this QR on your counter. Guests scan it with their phone camera, enter their number and the stamp lands on their card. No app, no typing for your staff."
        actions={
          session.outlets.length > 1 ? (
            <select aria-label="Outlet" value={outletId} onChange={(e) => setOutletId(e.target.value)} className="h-10 rounded-lg bg-white px-2 text-sm ring-1 ring-stone-200">
              {session.outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          ) : null
        }
      />

      <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
        <Card>
          <div className="flex flex-col items-center gap-4 text-center">
            <div className="eyebrow text-brand-600">{outlet?.name}</div>
            {error ? (
              <Notice tone="bad">{error}</Notice>
            ) : url ? (
              <QrImage url={url} size={260} label={`Stamp QR for ${outlet?.name ?? "this outlet"}`} />
            ) : (
              <Skeleton className="size-65" />
            )}
            <p className="text-sm text-stone-600">Scan to collect your stamp</p>
            <div className="grid w-full gap-2">
              <a href={outletId ? `/print/stamp/${outletId}` : "#"} target="_blank" rel="noreferrer" className="w-full">
                <Button className="w-full" icon={<Printer className="size-4" />} disabled={!url}>
                  Print poster
                </Button>
              </a>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  variant="secondary"
                  icon={<Copy className="size-4" />}
                  disabled={!url}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(url!);
                      toast("good", "Link copied");
                    } catch {
                      toast("bad", "Couldn't copy. Long-press the QR instead.");
                    }
                  }}
                >
                  Copy link
                </Button>
                <a href={url ?? "#"} target="_blank" rel="noreferrer">
                  <Button variant="secondary" className="w-full" icon={<ExternalLink className="size-4" />} disabled={!url}>
                    Try it
                  </Button>
                </a>
              </div>
            </div>
            <p className="text-xs text-stone-500">This QR never changes, so you only need to print it once.</p>
          </div>
        </Card>

        <div className="flex flex-col gap-6">
          <Card title="Set it up (2 minutes)">
            <ol className="flex flex-col gap-4">
              {[
                { icon: Printer, title: "Print the poster", body: "Tap Print poster. A4 or A5 both work. Laminate it if you can." },
                { icon: Store, title: "Put it where guests pay", body: "On the counter, the bill folder or each table. Anywhere a guest waits for a minute." },
                { icon: Smartphone, title: "Tell your staff one line", body: "“Scan this QR to get your stamp. Fill the card and your next one is on us.”" },
              ].map((s, i) => (
                <li key={s.title} className="flex gap-3">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-50 text-sm font-semibold text-brand-700 ring-1 ring-brand-100">{i + 1}</span>
                  <div>
                    <div className="flex items-center gap-2 font-medium">
                      <s.icon className="size-4 text-stone-400" /> {s.title}
                    </div>
                    <p className="text-sm text-stone-600">{s.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </Card>

          <Card title="What the guest sees">
            <ol className="grid gap-3 sm:grid-cols-3">
              {[
                { icon: ScanLine, text: "Opens the phone camera and points it at the QR, then taps the link." },
                { icon: Smartphone, text: "Types their mobile number. First time? They tick one box to join." },
                { icon: Stamp, text: "Sees “+1 stamp” and their card with all their stamps." },
              ].map((s, i) => (
                <li key={i} className="rounded-xl bg-stone-50 p-4 text-sm text-stone-700 ring-1 ring-stone-100">
                  <s.icon className="mb-2 size-5 text-brand-600" />
                  {s.text}
                </li>
              ))}
            </ol>
          </Card>

          <Card title="Test it yourself">
            <ol className="list-decimal space-y-1.5 pl-5 text-sm text-stone-600">
              <li>Scan the QR with your phone, or tap <em>Try it</em>.</li>
              <li>Use any 10-digit number you haven&apos;t used before, tick the box and tap <em>Join and collect</em>.</li>
              <li>
                You should see the new stamp. The guest then appears in{" "}
                <Link href="/app/guests" className="font-medium text-brand-700 hover:underline">
                  Guests
                </Link>
                .
              </li>
            </ol>
            <div className="mt-4">
              <Notice tone="info" title="Scanned twice in a few minutes?">
                To stop stamp farming, a second scan by the same number soon after the first is held for you to approve under{" "}
                <Link href="/app/bills?tab=held" className="font-medium underline">
                  Bills → On hold
                </Link>
                . That&apos;s expected, not an error.
              </Notice>
            </div>
          </Card>

          <Card>
            <div className="flex items-start gap-3 text-sm text-stone-600">
              <QrCode className="mt-0.5 size-5 shrink-0 text-stone-400" />
              <p>
                Prefer your staff to enter the bill? Use the{" "}
                <Link href="/app/counter" className="font-medium text-brand-700 hover:underline">
                  Counter
                </Link>
                : type the guest&apos;s number and bill amount, and the stamp is added for them.
              </p>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
