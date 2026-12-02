"use client";
import { createClient, ApiError } from "@wapsi/sdk";
import { t as translate, type Locale, type MessageKey } from "@wapsi/i18n";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

export const api = createClient({ baseUrl: "/api" });
export { ApiError };

// ---- locale (a UI preference, so localStorage is fine; never auth data) ----
const LocaleCtx = createContext<{ locale: Locale; setLocale: (l: Locale) => void; t: (k: MessageKey) => string }>({
  locale: "en",
  setLocale: () => {},
  t: (k) => translate("en", k),
});

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>("en");
  useEffect(() => {
    const saved = typeof window !== "undefined" ? window.localStorage.getItem("wapsi.locale") : null;
    if (saved === "hi" || saved === "en") setLocaleState(saved);
  }, []);
  const setLocale = useCallback((l: Locale) => {
    setLocaleState(l);
    window.localStorage.setItem("wapsi.locale", l);
    document.documentElement.lang = l;
  }, []);
  return <LocaleCtx.Provider value={{ locale, setLocale, t: (k) => translate(locale, k) }}>{children}</LocaleCtx.Provider>;
}

export const useLocale = () => useContext(LocaleCtx);

export function LocaleToggle() {
  const { locale, setLocale } = useLocale();
  return (
    <button
      type="button"
      onClick={() => setLocale(locale === "en" ? "hi" : "en")}
      className="min-h-11 rounded-lg px-3 text-sm font-medium text-stone-700 hover:bg-stone-100"
      aria-label={locale === "en" ? "हिन्दी में देखें" : "View in English"}
    >
      {locale === "en" ? "हिन्दी" : "English"}
    </button>
  );
}

// ---- data hook ----
export function useApi<T>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const reload = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try {
      setData(await api.get<T>(path));
      setError(null);
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, loading, reload, setData };
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  return "Something went wrong. Check your connection and try again.";
}

export const rupees = (paise: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: paise % 100 === 0 ? 0 : 2 }).format(paise / 100);

export const microRupees = (micro: number) => rupees(Math.round(micro / 10000));

export const ist = (d: string | Date | null | undefined) =>
  d ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(d)) : "—";

export const istDate = (d: string | Date | null | undefined) =>
  d ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" }).format(new Date(d)) : "—";

/** ₹1.2L / ₹3.4Cr style for axes and compact KPIs. */
export function compactRupees(paise: number): string {
  const r = paise / 100;
  if (Math.abs(r) >= 1e7) return `₹${(r / 1e7).toFixed(1)}Cr`;
  if (Math.abs(r) >= 1e5) return `₹${(r / 1e5).toFixed(1)}L`;
  if (Math.abs(r) >= 1e3) return `₹${(r / 1e3).toFixed(r >= 1e4 ? 0 : 1)}k`;
  return `₹${Math.round(r)}`;
}

export function timeAgo(d: string | Date | null | undefined): string {
  if (!d) return "never";
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  const days = Math.floor(s / 86400);
  if (days < 30) return `${days}d ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

export const shortDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

export const SEGMENT_COLORS: Record<string, string> = {
  champions: "#4a2e1b",
  loyal: "#885228",
  new: "#0ea5e9",
  promising: "#7dd3fc",
  needs_attention: "#f59e0b",
  at_risk: "#f97316",
  cant_lose: "#c8202a",
  hibernating: "#a8957f",
  lost: "#d6c8b6",
  no_visits: "#c4b5fd",
};
