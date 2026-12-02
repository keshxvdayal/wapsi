"use client";
import { Button, Notice } from "@wapsi/ui";
import { ArrowLeft, Printer } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { QrImage } from "@/components/QrImage";
import { api, errorMessage, useApi } from "@/lib/client";

/** Printable A4 poster with the outlet's stamp QR. */
export default function StampPoster() {
  const { outletId } = useParams<{ outletId: string }>();
  const org = useApi<{ org: { name: string }; outlets: { id: string; name: string }[] }>("/org");
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.post<{ url: string }>("/counter/claims", { outletId, static: true }).then(
      (r) => setUrl(r.url),
      (e) => setError(errorMessage(e)),
    );
  }, [outletId]);

  if (error)
    return (
      <main className="mx-auto max-w-md p-8">
        <Notice tone="bad">{error}</Notice>
      </main>
    );
  if (!url || !org.data) return <p className="p-8 text-stone-500">Preparing your poster…</p>;
  const name = org.data.org.name.replace(" (DEMO)", "");
  const outlet = org.data.outlets.find((o) => o.id === outletId)?.name;

  return (
    <main className="mx-auto max-w-2xl p-6 print:p-0">
      <div className="no-print mb-6 flex items-center justify-between gap-3">
        <Link href="/app/qr" className="inline-flex items-center gap-1.5 text-sm font-medium text-stone-600 hover:text-stone-900">
          <ArrowLeft className="size-4" /> Back
        </Link>
        <Button icon={<Printer className="size-4" />} onClick={() => window.print()}>
          Print
        </Button>
      </div>
      <section className="flex flex-col items-center rounded-3xl border-2 border-stone-200 px-10 py-14 text-center print:border-0">
        <div className="text-sm font-semibold tracking-[0.2em] text-brand-700 uppercase">{outlet}</div>
        <h1 className="font-display mt-2 text-7xl text-stone-950">{name}</h1>
        <p className="mt-4 text-2xl font-semibold text-stone-800">Scan to collect your stamp</p>
        <div className="mt-8 rounded-3xl bg-white p-4 ring-1 ring-stone-200">
          <QrImage url={url} size={300} label="Stamp QR" />
        </div>
        <ol className="mt-10 grid w-full grid-cols-3 gap-4 text-sm text-stone-700">
          {["Open your phone camera", "Point it at the code and tap the link", "Enter your number. Done!"].map((s, i) => (
            <li key={s} className="flex flex-col items-center gap-2">
              <span className="flex size-9 items-center justify-center rounded-full bg-brand-600 font-semibold text-white">{i + 1}</span>
              {s}
            </li>
          ))}
        </ol>
        <p className="mt-10 text-xs text-stone-500">No app needed. Reply STOP on WhatsApp anytime to stop messages.</p>
      </section>
    </main>
  );
}
