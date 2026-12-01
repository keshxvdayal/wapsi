"use client";
/**
 * Lightweight SVG charts (no chart library): responsive, keyboard/screen-reader friendly via
 * aria labels and data tables in titles, and consistent with the brand palette.
 */
import { cx } from "@wapsi/ui";
import { useMemo, useRef, useState, type ReactNode } from "react";

export const PALETTE = {
  brand: "#0f7f63",
  brandSoft: "#72d2b4",
  saffron: "#f59e0b",
  sky: "#0ea5e9",
  rose: "#e11d48",
  violet: "#7c3aed",
  stone: "#a8a29e",
};

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(600);
  const obs = useRef<ResizeObserver | null>(null);
  const set = (el: T | null) => {
    (ref as { current: T | null }).current = el;
    obs.current?.disconnect();
    if (el && typeof ResizeObserver !== "undefined") {
      obs.current = new ResizeObserver((e) => setW(Math.max(200, e[0]!.contentRect.width)));
      obs.current.observe(el);
    }
  };
  return [set, w] as const;
}

export interface Series {
  key: string;
  label: string;
  color: string;
  values: number[];
  type?: "area" | "line" | "bar";
}

export function TimeChart({
  labels,
  series,
  height = 260,
  formatY = (v) => v.toLocaleString("en-IN"),
  formatX = (l) => l,
  ariaLabel,
}: {
  labels: string[];
  series: Series[];
  height?: number;
  formatY?: (v: number) => string;
  formatX?: (l: string) => string;
  ariaLabel: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 52, r: 12, t: 12, b: 28 };
  const iw = width - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const n = labels.length;
  const max = niceMax(Math.max(1, ...series.flatMap((s) => s.values)));
  const x = (i: number) => pad.l + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw);
  const y = (v: number) => pad.t + ih - (v / max) * ih;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const step = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 80))));
  const bw = Math.max(2, Math.min(18, (iw / Math.max(1, n)) * 0.6));
  const barSeries = series.filter((s) => s.type === "bar");

  function onMove(e: React.MouseEvent<SVGRectElement>) {
    const rect = (e.target as SVGRectElement).getBoundingClientRect();
    const rel = (e.clientX - rect.left) / rect.width;
    setHover(Math.max(0, Math.min(n - 1, Math.round(rel * (n - 1)))));
  }

  return (
    <div ref={ref} className="relative w-full min-w-0 overflow-hidden">
      <svg width={width} height={height} role="img" aria-label={ariaLabel} className="block max-w-full">
        <defs>
          {series.map((s) => (
            <linearGradient key={s.key} id={`g-${s.key}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={s.color} stopOpacity={0.22} />
              <stop offset="100%" stopColor={s.color} stopOpacity={0} />
            </linearGradient>
          ))}
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={width - pad.r} y1={y(t)} y2={y(t)} stroke="#e7e5e4" strokeDasharray={t === 0 ? undefined : "3 3"} />
            <text x={pad.l - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-stone-400 text-[11px]">
              {formatY(t)}
            </text>
          </g>
        ))}
        {labels.map((l, i) =>
          i % step === 0 || i === n - 1 ? (
            <text key={l} x={x(i)} y={height - 8} textAnchor="middle" className="fill-stone-400 text-[11px]">
              {formatX(l)}
            </text>
          ) : null,
        )}
        {barSeries.map((s, si) =>
          s.values.map((v, i) => (
            <rect key={`${s.key}-${i}`} x={x(i) - bw / 2 + si * (bw / barSeries.length)} width={bw / barSeries.length} y={y(v)} height={Math.max(0, pad.t + ih - y(v))} rx={2} fill={s.color} opacity={hover === null || hover === i ? 0.9 : 0.45} />
          )),
        )}
        {series
          .filter((s) => s.type !== "bar")
          .map((s) => {
            const pts = s.values.map((v, i) => `${x(i)},${y(v)}`).join(" ");
            return (
              <g key={s.key}>
                {s.type !== "line" && <polygon points={`${x(0)},${y(0)} ${pts} ${x(n - 1)},${y(0)}`} fill={`url(#g-${s.key})`} />}
                <polyline points={pts} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              </g>
            );
          })}
        {hover !== null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} stroke="#a8a29e" strokeDasharray="3 3" />
            {series
              .filter((s) => s.type !== "bar")
              .map((s) => (
                <circle key={s.key} cx={x(hover)} cy={y(s.values[hover] ?? 0)} r={4} fill="white" stroke={s.color} strokeWidth={2} />
              ))}
          </g>
        )}
        <rect x={pad.l} y={pad.t} width={iw} height={ih} fill="transparent" onMouseMove={onMove} onMouseLeave={() => setHover(null)} />
      </svg>
      {hover !== null && (
        <div
          className="pointer-events-none absolute top-2 z-10 min-w-36 rounded-lg bg-stone-900 px-3 py-2 text-xs text-white shadow-lg"
          style={{ left: Math.min(width - 160, Math.max(0, x(hover) + 12)) }}
        >
          <div className="mb-1 font-medium text-stone-300">{formatX(labels[hover]!)}</div>
          {series.map((s) => (
            <div key={s.key} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ background: s.color }} />
                {s.label}
              </span>
              <span className="font-medium tabular-nums">{formatY(s.values[hover] ?? 0)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div className="flex flex-wrap gap-4 text-xs text-stone-600">
      {items.map((i) => (
        <span key={i.label} className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm" style={{ background: i.color }} />
          {i.label}
        </span>
      ))}
    </div>
  );
}

export function Sparkline({ values, color = PALETTE.brand }: { values: number[]; color?: string }) {
  if (values.length < 2) return null;
  const max = Math.max(1, ...values);
  const w = 96;
  const h = 40;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - 3 - (v / max) * (h - 6)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-full w-full" aria-hidden preserveAspectRatio="none">
      <polygon points={`0,${h} ${pts} ${w},${h}`} fill={color} opacity={0.1} />
      <polyline points={pts} fill="none" stroke={color} strokeWidth={1.75} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

export function Donut({ data, size = 160, thickness = 22, center }: { data: { label: string; value: number; color: string }[]; size?: number; thickness?: number; center?: ReactNode }) {
  const total = data.reduce((a, b) => a + b.value, 0) || 1;
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  let off = 0;
  return (
    <div className="relative inline-flex" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" role="img" aria-label={data.map((d) => `${d.label}: ${d.value}`).join(", ")}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#f5f5f4" strokeWidth={thickness} />
        {data.map((d) => {
          const len = (d.value / total) * c;
          const el = <circle key={d.label} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={d.color} strokeWidth={thickness} strokeDasharray={`${Math.max(0, len - 2)} ${c}`} strokeDashoffset={-off} />;
          off += len;
          return el;
        })}
      </svg>
      {center && <div className="absolute inset-0 flex flex-col items-center justify-center text-center">{center}</div>}
    </div>
  );
}

export function BarList({ items, format = (v) => v.toLocaleString("en-IN"), color = PALETTE.brand }: { items: { label: ReactNode; value: number; sub?: ReactNode }[]; format?: (v: number) => string; color?: string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <ul className="flex flex-col gap-2.5">
      {items.map((i, idx) => (
        <li key={idx}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate text-stone-800">{i.label}</span>
            <span className="shrink-0 font-medium tabular-nums text-stone-900">
              {format(i.value)} {i.sub && <span className="font-normal text-stone-500">{i.sub}</span>}
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-stone-100">
            <div className="h-full rounded-full" style={{ width: `${(i.value / max) * 100}%`, background: color }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function Columns({ data, height = 180, color = PALETTE.brand, format = (v) => String(v) }: { data: { label: string; value: number }[]; height?: number; color?: string; format?: (v: number) => string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <div className="flex items-end gap-2" style={{ height }} role="img" aria-label={data.map((d) => `${d.label}: ${format(d.value)}`).join(", ")}>
      {data.map((d) => (
        <div key={d.label} className="flex h-full flex-1 flex-col items-center justify-end gap-1.5">
          <span className="text-xs font-medium tabular-nums text-stone-700">{format(d.value)}</span>
          <div className="w-full max-w-14 rounded-t-md transition-all" style={{ height: `${Math.max(2, (d.value / max) * (height - 44))}px`, background: color }} />
          <span className="text-xs text-stone-500">{d.label}</span>
        </div>
      ))}
    </div>
  );
}

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function HourHeatmap({ cells }: { cells: { dow: number; hour: number; n: number }[] }) {
  const max = Math.max(1, ...cells.map((c) => c.n));
  const grid = useMemo(() => {
    const m = new Map(cells.map((c) => [`${c.dow}-${c.hour}`, c.n]));
    return DOW.map((_, d) => Array.from({ length: 24 }, (_, h) => m.get(`${d}-${h}`) ?? 0));
  }, [cells]);
  const hours = Array.from({ length: 17 }, (_, i) => i + 7); // 7am–11pm
  const peak = cells.reduce((a, b) => (b.n > a.n ? b : a), { dow: 0, hour: 0, n: 0 });
  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-1 text-[11px]" aria-label="Visits by day and hour (IST)">
          <thead>
            <tr>
              <th />
              {hours.map((h) => (
                <th key={h} className="font-normal text-stone-400">
                  {h % 3 === 0 ? `${h > 12 ? h - 12 : h}${h >= 12 ? "p" : "a"}` : ""}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[1, 2, 3, 4, 5, 6, 0].map((d) => (
              <tr key={d}>
                <th className="pr-1 text-left font-normal text-stone-500">{DOW[d]}</th>
                {hours.map((h) => {
                  const v = grid[d]![h]!;
                  return <td key={h} title={`${DOW[d]} ${h}:00 – ${v} visits`} className="h-6 min-w-5 rounded" style={{ background: v ? `rgba(15,127,99,${0.08 + (v / max) * 0.88})` : "#f5f5f4" }} />;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {peak.n > 0 && (
        <p className="mt-3 text-sm text-stone-600">
          Busiest: <strong className="text-stone-900">{DOW[peak.dow]} around {peak.hour > 12 ? peak.hour - 12 : peak.hour}{peak.hour >= 12 ? " pm" : " am"}</strong>. Schedule messages a day before your quiet slots, not your busy ones.
        </p>
      )}
    </div>
  );
}

export function CohortGrid({ cohorts }: { cohorts: { cohort: string; size: number; retention: number[] }[] }) {
  const cols = Math.max(1, ...cohorts.map((c) => c.retention.length));
  const fmt = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "2-digit" });
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-xs text-stone-500">
            <th className="pb-2 text-left font-medium">First visit</th>
            <th className="pb-2 text-right font-medium">Guests</th>
            {Array.from({ length: cols }, (_, i) => (
              <th key={i} className="pb-2 text-center font-medium">
                {i === 0 ? "Month 1" : `+${i}`}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cohorts.map((c) => (
            <tr key={c.cohort}>
              <td className="py-0.5 pr-3 text-stone-700">{fmt(c.cohort)}</td>
              <td className="py-0.5 pr-3 text-right tabular-nums text-stone-500">{c.size}</td>
              {Array.from({ length: cols }, (_, i) => {
                const v = c.retention[i];
                return (
                  <td key={i} className="p-0.5">
                    {v === undefined ? (
                      <div className="h-8" />
                    ) : (
                      <div className={cx("flex h-8 items-center justify-center rounded text-xs font-medium tabular-nums", v > 55 ? "text-white" : "text-stone-800")} style={{ background: `rgba(15,127,99,${0.06 + (v / 100) * 0.94})` }}>
                        {Math.round(v)}%
                      </div>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
