import type { Metadata } from "next";
import { Amatic_SC, Poppins } from "next/font/google";
import { GeistMono } from "geist/font/mono";
import Link from "next/link";
import { APP_URL } from "@/lib/data";
import "./globals.css";

const poppins = Poppins({ subsets: ["latin", "devanagari"], weight: ["400", "500", "600", "700"], variable: "--font-poppins", display: "swap" });
const amatic = Amatic_SC({ subsets: ["latin"], weight: ["400", "700"], variable: "--font-amatic", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Wapsi: more regulars for restaurants, with numbers you can trust", template: "%s · Wapsi" },
  icons: { icon: "/icon.svg" },
  description: "Loyalty, WhatsApp campaigns and feedback for restaurants on any POS. See every message's cost before you send it and what it really earned after. Keep your data and your number.",
};

const NAV = [
  ["/#features", "Product"],
  ["/pricing", "Pricing"],
  ["/tools", "Free tools"],
  ["/docs", "Developers"],
] as const;

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${poppins.variable} ${amatic.variable} ${GeistMono.variable}`}>
      <body className="flex min-h-dvh flex-col bg-white font-sans">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-white focus:p-2">
          Skip to content
        </a>
        <header className="sticky top-0 z-40 border-b border-white/10 bg-cocoa-950/85 text-white backdrop-blur-xl">
          <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
            <Link href="/" className="flex items-center gap-2">
              <span className="flex size-8 items-center justify-center rounded-lg bg-linear-to-br from-brand-300 to-brand-600 text-sm font-bold text-white ring-1 ring-white/20">W</span>
              <span className="text-lg font-semibold tracking-tight text-white">Wapsi</span>
            </Link>
            <nav aria-label="Main" className="hidden items-center gap-1 text-sm md:flex">
              {NAV.map(([href, label]) => (
                <Link key={href} href={href} className="rounded-lg px-3 py-2 text-white/70 hover:bg-white/10 hover:text-white">
                  {label}
                </Link>
              ))}
            </nav>
            <div className="flex items-center gap-2">
              <a href={`${APP_URL}/login`} className="hidden rounded-lg px-3 py-2 text-sm font-medium text-white/80 hover:bg-white/10 sm:block">
                Sign in
              </a>
              <a href={`${APP_URL}/login`} className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-brand-900 shadow-sm hover:bg-brand-50">
                Start free
              </a>
            </div>
          </div>
        </header>
        <main id="main" className="flex-1">
          {children}
        </main>
        <footer className="border-t border-stone-200 bg-stone-50">
          <div className="mx-auto grid max-w-6xl gap-8 px-4 py-12 sm:px-6 md:grid-cols-4">
            <div className="md:col-span-2">
              <div className="flex items-center gap-2">
                <span className="flex size-7 items-center justify-center rounded-lg bg-brand-600 text-xs font-bold text-white">W</span>
                <span className="font-semibold">Wapsi</span>
              </div>
              <p className="mt-3 max-w-sm text-sm text-stone-600">Loyalty and repeat visits for restaurants in India. Prices in INR; GST extra where stated. WhatsApp messages billed at Meta&apos;s rate with no markup.</p>
            </div>
            <div className="text-sm">
              <div className="font-medium text-stone-900">Product</div>
              <ul className="mt-3 space-y-2 text-stone-600">
                <li><Link href="/pricing" className="hover:text-stone-900">Pricing</Link></li>
                <li><Link href="/changelog" className="hover:text-stone-900">Changelog</Link></li>
                <li><Link href="/docs" className="hover:text-stone-900">API docs</Link></li>
              </ul>
            </div>
            <div className="text-sm">
              <div className="font-medium text-stone-900">Free tools</div>
              <ul className="mt-3 space-y-2 text-stone-600">
                <li><Link href="/tools/whatsapp-cost" className="hover:text-stone-900">WhatsApp cost calculator</Link></li>
                <li><Link href="/tools/loyalty-simulator" className="hover:text-stone-900">Loyalty simulator</Link></li>
                <li><Link href="/tools/aggregator-cost" className="hover:text-stone-900">Aggregator true cost</Link></li>
              </ul>
            </div>
          </div>
        </footer>
      </body>
    </html>
  );
}
