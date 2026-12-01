"use client";
import { Button } from "@wapsi/ui";
import { Printer } from "lucide-react";
import { useParams } from "next/navigation";
import { QrImage } from "@/components/QrImage";
import { useApi } from "@/lib/client";

/** Printable table tent: join rewards + rate your visit. A4, two tents per page. */
export default function PrintTent() {
  const { outletId } = useParams<{ outletId: string }>();
  const links = useApi<{ outlet: { name: string }; joinUrl: string; feedbackUrl: string }>(`/outlets/${outletId}/links`, [outletId]);
  const org = useApi<{ org: { name: string } }>("/org");
  if (!links.data || !org.data) return <p className="p-8 text-stone-500">Preparing your QR codes…</p>;
  const name = org.data.org.name.replace(" (DEMO)", "");
  return (
    <main className="mx-auto max-w-3xl p-6 print:p-0">
      <div className="no-print mb-6 flex items-center justify-between">
        <p className="text-sm text-stone-600">Print on A4, cut along the dotted line and fold each card in half.</p>
        <Button icon={<Printer className="size-4" />} onClick={() => window.print()}>
          Print
        </Button>
      </div>
      {[
        { title: "Earn rewards on every visit", sub: "Scan, enter your number, done. No app needed.", url: links.data.joinUrl, cta: "Join in 10 seconds" },
        { title: "How was your visit?", sub: "Tell us in 20 seconds. We read every response.", url: links.data.feedbackUrl, cta: "Rate your visit" },
      ].map((t) => (
        <section key={t.title} className="mb-6 flex items-center gap-8 rounded-2xl border-2 border-dashed border-stone-300 p-8 break-inside-avoid">
          <div className="flex-1">
            <div className="text-sm font-semibold tracking-wide text-brand-700 uppercase">{name}</div>
            <h1 className="mt-2 text-3xl leading-tight font-bold text-stone-900">{t.title}</h1>
            <p className="mt-2 text-stone-600">{t.sub}</p>
            <p className="mt-6 inline-block rounded-full bg-brand-700 px-4 py-1.5 text-sm font-medium text-white">{t.cta} →</p>
            <p className="mt-4 text-xs text-stone-400">{links.data!.outlet.name}</p>
          </div>
          <QrImage url={t.url} size={190} label={`QR code: ${t.cta}`} />
        </section>
      ))}
    </main>
  );
}
