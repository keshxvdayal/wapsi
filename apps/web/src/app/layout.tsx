import type { Metadata, Viewport } from "next";
import { Amatic_SC, Poppins } from "next/font/google";
import { GeistMono } from "geist/font/mono";
import { ToastProvider } from "@wapsi/ui";
import { LocaleProvider } from "@/lib/client";
import "./globals.css";

const poppins = Poppins({ subsets: ["latin", "devanagari"], weight: ["400", "500", "600", "700"], variable: "--font-poppins", display: "swap" });
const amatic = Amatic_SC({ subsets: ["latin"], weight: ["400", "700"], variable: "--font-amatic", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Wapsi", template: "%s · Wapsi" },
  description: "Loyalty and repeat visits for restaurants, on any POS.",
  icons: { icon: "/icon.svg" },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#c8202a" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${poppins.variable} ${amatic.variable} ${GeistMono.variable}`}>
      <body className="min-h-dvh font-sans">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-white focus:p-2">
          Skip to content
        </a>
        <LocaleProvider>
          <ToastProvider>{children}</ToastProvider>
        </LocaleProvider>
      </body>
    </html>
  );
}
