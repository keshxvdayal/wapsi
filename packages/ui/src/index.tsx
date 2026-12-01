"use client";
/**
 * Wapsi UI kit. Original design: Tailwind utility classes, lucide icons, accessible by default
 * (44px tap targets on touch, visible focus rings, labelled controls, reduced-motion friendly).
 * Consumers must include this folder in their Tailwind sources.
 */
import { AlertTriangle, ArrowDownRight, ArrowUpRight, CheckCircle2, Info, Loader2, Minus, Star, X, XCircle } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";

export const cx = (...c: unknown[]) => c.filter((x) => typeof x === "string" && x).join(" ");

// ------------------------------------------------------------------ buttons

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "subtle";
type ButtonSize = "sm" | "md" | "lg";

const BTN: Record<ButtonVariant, string> = {
  primary:
    "bg-linear-to-b from-brand-500 to-brand-700 text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.2),0_8px_20px_-8px_rgb(13_102_81/0.7)] hover:from-brand-500 hover:to-brand-800 active:translate-y-px disabled:from-stone-300 disabled:to-stone-300 disabled:text-stone-500 disabled:shadow-none",
  secondary: "bg-white text-stone-800 ring-1 ring-inset ring-stone-200 shadow-xs hover:bg-stone-50 hover:ring-stone-300 disabled:text-stone-400",
  ghost: "text-stone-700 hover:bg-stone-100 disabled:text-stone-400",
  danger: "bg-linear-to-b from-red-500 to-red-700 text-white shadow-[0_8px_20px_-8px_rgb(185_28_28/0.6)] hover:to-red-800 disabled:from-stone-300 disabled:to-stone-300",
  subtle: "bg-brand-50 text-brand-800 ring-1 ring-inset ring-brand-100 hover:bg-brand-100 disabled:text-stone-400",
};
const SIZE: Record<ButtonSize, string> = { sm: "h-9 px-3.5 text-sm gap-1.5 rounded-lg", md: "h-10 px-4 text-sm gap-2 rounded-xl", lg: "h-12 px-6 text-base gap-2 rounded-xl" };

export function Button({
  variant = "primary",
  size = "md",
  loading,
  icon,
  className,
  children,
  disabled,
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize; loading?: boolean; icon?: ReactNode }) {
  return (
    <button
      className={cx(
        "inline-flex shrink-0 items-center justify-center font-medium whitespace-nowrap transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:cursor-not-allowed",
        BTN[variant],
        SIZE[size],
        className,
      )}
      disabled={disabled || loading}
      {...p}
    >
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
}

export function IconButton({ label, className, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button aria-label={label} title={label} className={cx("inline-flex size-10 items-center justify-center rounded-lg text-stone-600 hover:bg-stone-100 hover:text-stone-900 focus-visible:outline-2 focus-visible:outline-brand-600", className)} {...p}>
      {children}
    </button>
  );
}

// ------------------------------------------------------------------ layout

export function Card({ children, className, title, description, action, padded = true, id }: { children?: ReactNode; className?: string; title?: ReactNode; description?: ReactNode; action?: ReactNode; padded?: boolean; id?: string }) {
  return (
    <section id={id} className={cx("animate-rise min-w-0 rounded-2xl bg-white shadow-card ring-1 ring-stone-900/5", className)}>
      {(title || action) && (
        <header className={cx("flex items-start justify-between gap-3", padded ? (children === undefined ? "p-5" : "px-5 pt-5") : "border-b border-stone-100 px-5 py-4")}>
          <div className="min-w-0">
            {title && <h2 className="text-base font-semibold tracking-tight text-stone-900">{title}</h2>}
            {description && <p className="mt-0.5 text-sm text-stone-500">{description}</p>}
          </div>
          {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
        </header>
      )}
      {children !== undefined && <div className={cx(padded && "p-5", padded && (title || action) && "pt-4")}>{children}</div>}
    </section>
  );
}

export function PageHeader({ title, description, actions, eyebrow }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && <div className="mb-2 text-xs font-semibold tracking-widest text-brand-600 uppercase">{eyebrow}</div>}
        <h1 className="text-3xl font-semibold tracking-tight text-stone-950">{title}</h1>
        {description && <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-stone-600">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

// ------------------------------------------------------------------ form controls

export function Field({ label, hint, error, children, htmlFor, className }: { label: ReactNode; hint?: ReactNode; error?: string | null; children: ReactNode; htmlFor?: string; className?: string }) {
  return (
    <div className={cx("flex flex-col gap-1.5", className)}>
      <label htmlFor={htmlFor} className="text-sm font-medium text-stone-800">
        {label}
      </label>
      {children}
      {hint && !error && <p className="text-xs text-stone-500">{hint}</p>}
      {error && (
        <p role="alert" className="text-xs text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}

const control = "w-full rounded-lg border-0 bg-white text-sm text-stone-900 shadow-xs ring-1 ring-inset ring-stone-300 placeholder:text-stone-400 focus:ring-2 focus:ring-brand-600 focus:outline-none disabled:bg-stone-50 disabled:text-stone-500";

export function Input({ className, icon, suffix, ...p }: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement>; icon?: ReactNode; suffix?: ReactNode }) {
  if (!icon && !suffix) return <input className={cx(control, "h-10 px-3", className)} {...p} />;
  return (
    <div className="relative">
      {icon && <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-stone-400">{icon}</span>}
      <input className={cx(control, "h-10", icon ? "pl-9" : "pl-3", suffix ? "pr-12" : "pr-3", className)} {...p} />
      {suffix && <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-stone-500">{suffix}</span>}
    </div>
  );
}

export function Textarea({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cx(control, "px-3 py-2", className)} {...p} />;
}

export function Select({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className={cx("relative", className ?? "w-full")}>
      <select className={cx(control, "h-10 w-full appearance-none pr-9 pl-3")} {...p}>
        {children}
      </select>
      <svg aria-hidden viewBox="0 0 20 20" className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-stone-400" fill="currentColor"><path d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.06l3.71-3.83a.75.75 0 1 1 1.08 1.04l-4.25 4.39a.75.75 0 0 1-1.08 0L5.21 8.27a.75.75 0 0 1 .02-1.06Z" /></svg>
    </div>
  );
}

export function Switch({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; description?: ReactNode; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <label htmlFor={id} className="text-sm font-medium text-stone-900">
          {label}
        </label>
        {description && <p className="text-xs text-stone-500">{description}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx("relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:opacity-50", checked ? "bg-brand-600" : "bg-stone-300")}
      >
        <span className={cx("mt-0.5 inline-block size-5 rounded-full bg-white shadow transition-transform", checked ? "translate-x-5.5" : "translate-x-0.5")} />
      </button>
    </div>
  );
}

export function Checkbox({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; description?: ReactNode; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <input id={id} type="checkbox" className="mt-0.5 size-5 rounded border-stone-300 accent-brand-600" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <label htmlFor={id} className="text-sm text-stone-800">
        {label}
        {description && <span className="block text-xs text-stone-500">{description}</span>}
      </label>
    </div>
  );
}

// ------------------------------------------------------------------ navigation

export function Tabs<T extends string>({ tabs, value, onChange, className }: { tabs: { value: T; label: ReactNode; count?: number }[]; value: T; onChange: (v: T) => void; className?: string }) {
  return (
    <div role="tablist" className={cx("inline-flex max-w-full gap-1 overflow-x-auto rounded-xl bg-stone-900/[0.04] p-1", className)}>
      {tabs.map((t) => (
        <button
          key={t.value}
          role="tab"
          aria-selected={value === t.value}
          onClick={() => onChange(t.value)}
          className={cx(
            "flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium whitespace-nowrap transition-all",
            value === t.value ? "bg-white text-stone-900 shadow-sm ring-1 ring-stone-900/5" : "text-stone-500 hover:text-stone-800",
          )}
        >
          {t.label}
          {t.count !== undefined && <span className={cx("rounded-full px-1.5 py-0.5 text-[11px] tabular-nums", value === t.value ? "bg-brand-600 text-white" : "bg-stone-200/70 text-stone-600")}>{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string | number>({ options, value, onChange, label }: { options: { value: T; label: ReactNode }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-lg bg-stone-100 p-0.5">
      {options.map((o) => (
        <button
          key={String(o.value)}
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx("rounded-md px-3 py-1.5 text-sm font-medium transition-colors", value === o.value ? "bg-white text-stone-900 shadow-xs" : "text-stone-600 hover:text-stone-900")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ data display

export type Tone = "neutral" | "good" | "warn" | "bad" | "info" | "brand";
const TONE_BADGE: Record<Tone, string> = {
  neutral: "bg-stone-100 text-stone-700 ring-stone-200",
  good: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  warn: "bg-amber-50 text-amber-800 ring-amber-200",
  bad: "bg-red-50 text-red-800 ring-red-200",
  info: "bg-sky-50 text-sky-800 ring-sky-200",
  brand: "bg-brand-50 text-brand-800 ring-brand-200",
};
const TONE_DOT: Record<Tone, string> = { neutral: "bg-stone-400", good: "bg-emerald-500", warn: "bg-amber-500", bad: "bg-red-500", info: "bg-sky-500", brand: "bg-brand-500" };

export function Badge({ children, tone = "neutral", dot, className }: { children: ReactNode; tone?: Tone; dot?: boolean; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset", TONE_BADGE[tone], className)}>
      {dot && <span className={cx("size-1.5 rounded-full", TONE_DOT[tone])} />}
      {children}
    </span>
  );
}

export function Notice({ children, tone = "info", title, action }: { children?: ReactNode; tone?: "info" | "warn" | "bad" | "good"; title?: ReactNode; action?: ReactNode }) {
  const t = {
    info: ["bg-sky-50 ring-sky-200 text-sky-900", Info, "text-sky-600"],
    warn: ["bg-amber-50 ring-amber-200 text-amber-900", AlertTriangle, "text-amber-600"],
    bad: ["bg-red-50 ring-red-200 text-red-900", XCircle, "text-red-600"],
    good: ["bg-emerald-50 ring-emerald-200 text-emerald-900", CheckCircle2, "text-emerald-600"],
  } as const;
  const [cls, Icon, ic] = t[tone];
  return (
    <div role={tone === "bad" ? "alert" : "status"} className={cx("flex gap-3 rounded-lg px-3.5 py-3 text-sm ring-1 ring-inset", cls)}>
      <Icon className={cx("mt-0.5 size-4 shrink-0", ic)} aria-hidden />
      <div className="min-w-0 flex-1">
        {title && <div className="font-medium">{title}</div>}
        {children && <div className={cx(title && "mt-0.5 opacity-90")}>{children}</div>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function Delta({ value, unit = "%", invert = false, suffix }: { value: number | null; unit?: "%" | "pts" | ""; invert?: boolean; suffix?: string }) {
  if (value === null || Number.isNaN(value)) return <span className="text-xs text-stone-400">no prior data</span>;
  const up = value > 0;
  const flat = value === 0;
  const good = flat ? null : invert ? !up : up;
  const Icon = flat ? Minus : up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cx("inline-flex items-center gap-0.5 text-xs font-medium tabular-nums", good === null ? "text-stone-500" : good ? "text-emerald-700" : "text-red-700")}>
      <Icon className="size-3.5" aria-hidden />
      {Math.abs(value).toLocaleString("en-IN", { maximumFractionDigits: 1 })}
      {unit}
      {suffix && <span className="ml-1 hidden font-normal text-stone-500 sm:inline">{suffix}</span>}
    </span>
  );
}

export function Kpi({ label, value, delta, explain, chart, icon }: { label: ReactNode; value: ReactNode; delta?: ReactNode; explain?: string; chart?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="animate-rise group flex min-w-0 flex-col rounded-2xl bg-white p-5 shadow-card ring-1 ring-stone-900/5 transition-shadow hover:shadow-lift" title={explain}>
      <div className="flex items-center gap-2.5 text-sm font-medium text-stone-500">
        {icon && <span className="flex size-8 items-center justify-center rounded-lg bg-linear-to-br from-brand-50 to-brand-100 text-brand-700 ring-1 ring-brand-200/60 [&_svg]:size-4">{icon}</span>}
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-3 flex items-end justify-between gap-2">
        <div>
          <div className="text-[28px] leading-none font-semibold tracking-tight text-stone-950 tabular-nums">{value}</div>
          {delta && <div className="mt-2">{delta}</div>}
        </div>
        {chart && <div className="hidden h-12 w-28 shrink-0 sm:block">{chart}</div>}
      </div>
      {explain && <p className="sr-only">{explain}</p>}
    </div>
  );
}

export function Stat({ label, value, explain, className }: { label: ReactNode; value: ReactNode; explain?: ReactNode; className?: string }) {
  return (
    <div className={cx("rounded-lg bg-stone-50 p-3.5", className)}>
      <div className="text-xs text-stone-500">{label}</div>
      <div className="mt-1 text-lg font-semibold text-stone-900 tabular-nums">{value}</div>
      {explain && <p className="mt-1 text-xs leading-snug text-stone-500">{explain}</p>}
    </div>
  );
}

export function Progress({ value, label, tone = "brand", className }: { value: number; label: string; tone?: "brand" | "warn" | "bad"; className?: string }) {
  const bar = { brand: "bg-brand-500", warn: "bg-amber-500", bad: "bg-red-500" }[tone];
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100} className={cx("h-2 w-full overflow-hidden rounded-full bg-stone-200", className)}>
      <div className={cx("h-full rounded-full transition-all", bar)} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

export function ProgressRing({ value, size = 96, stroke = 9, children, label }: { value: number; size?: number; stroke?: number; children?: ReactNode; label: string }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }} role="img" aria-label={`${label}: ${Math.round(v)}%`}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-current text-white/25" />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c - (v / 100) * c} className="stroke-current transition-all" />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">{children}</div>
    </div>
  );
}

const AVATAR_COLORS = ["bg-rose-100 text-rose-800", "bg-amber-100 text-amber-800", "bg-emerald-100 text-emerald-800", "bg-sky-100 text-sky-800", "bg-violet-100 text-violet-800", "bg-teal-100 text-teal-800", "bg-orange-100 text-orange-800", "bg-indigo-100 text-indigo-800"];

export function Avatar({ name, size = "md" }: { name: string | null | undefined; size?: "sm" | "md" | "lg" }) {
  const n = (name ?? "").trim() || "?";
  const initials = n.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("");
  let h = 0;
  for (const ch of n) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const s = { sm: "size-7 text-[11px]", md: "size-9 text-xs", lg: "size-14 text-lg" }[size];
  return (
    <span aria-hidden className={cx("inline-flex shrink-0 items-center justify-center rounded-full font-semibold", s, AVATAR_COLORS[h % AVATAR_COLORS.length])}>
      {initials}
    </span>
  );
}

export function Stars({ value, size = "sm" }: { value: number; size?: "sm" | "md" }) {
  const s = size === "sm" ? "size-3.5" : "size-5";
  return (
    <span className="inline-flex items-center gap-0.5" role="img" aria-label={`${value} out of 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} className={cx(s, i <= Math.round(value) ? "fill-amber-400 text-amber-400" : "fill-stone-200 text-stone-200")} aria-hidden />
      ))}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("animate-pulse rounded-md bg-stone-200/70", className)} />;
}

export function EmptyState({ title, body, action, icon }: { title: ReactNode; body?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-dashed border-stone-300 bg-white/70 px-6 py-14 text-center">
      {icon && <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-linear-to-br from-brand-500 to-brand-700 text-white shadow-[0_10px_24px_-10px_rgb(13_102_81/0.7)]">{icon}</div>}
      <p className="font-medium text-stone-900">{title}</p>
      {body && <p className="mt-1 max-w-md text-sm text-stone-500">{body}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

// ------------------------------------------------------------------ tables

export function Table({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx("overflow-x-auto", className)}>
      <table className="w-full text-left text-sm">{children}</table>
    </div>
  );
}
export const Th = ({ children, className, align }: { children?: ReactNode; className?: string; align?: "right" }) => (
  <th scope="col" className={cx("border-b border-stone-200 bg-stone-50/60 px-4 py-2.5 text-xs font-medium text-stone-500 first:pl-5 last:pr-5", align === "right" && "text-right", className)}>
    {children}
  </th>
);
export const Td = ({ children, className, align }: { children?: ReactNode; className?: string; align?: "right" }) => (
  <td className={cx("border-b border-stone-100 px-4 py-3 align-middle first:pl-5 last:pr-5", align === "right" && "text-right tabular-nums", className)}>{children}</td>
);

// ------------------------------------------------------------------ overlays

export function Modal({ open, onClose, title, description, children, footer, size = "md" }: { open: boolean; onClose: () => void; title: ReactNode; description?: ReactNode; children?: ReactNode; footer?: ReactNode; size?: "md" | "lg" }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    ref.current?.querySelector<HTMLElement>("input,textarea,select,button")?.focus();
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined}>
      <div className="absolute inset-0 bg-stone-900/40 backdrop-blur-[1px]" onClick={onClose} />
      <div ref={ref} className={cx("relative max-h-[90dvh] w-full overflow-y-auto rounded-t-2xl bg-white shadow-xl sm:rounded-2xl", size === "lg" ? "sm:max-w-2xl" : "sm:max-w-md")}>
        <div className="flex items-start justify-between gap-3 border-b border-stone-100 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-stone-900">{title}</h2>
            {description && <p className="mt-0.5 text-sm text-stone-500">{description}</p>}
          </div>
          <IconButton label="Close" onClick={onClose} className="-mr-2 -mt-1">
            <X className="size-4" />
          </IconButton>
        </div>
        <div className="px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-stone-100 bg-stone-50/60 px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

type ToastT = { id: number; tone: "good" | "bad" | "info"; text: string };
const ToastCtx = createContext<(tone: ToastT["tone"], text: string) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastT[]>([]);
  const push = useCallback((tone: ToastT["tone"], text: string) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, tone, text }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), 4500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 sm:bottom-6 sm:items-end sm:pr-6">
        {items.map((t) => (
          <div key={t.id} className="pointer-events-auto flex max-w-sm items-start gap-2.5 rounded-xl bg-stone-900 px-4 py-3 text-sm text-white shadow-lg">
            {t.tone === "good" ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-400" /> : t.tone === "bad" ? <XCircle className="mt-0.5 size-4 shrink-0 text-red-400" /> : <Info className="mt-0.5 size-4 shrink-0 text-sky-400" />}
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export const useToast = () => useContext(ToastCtx);
