"use client";
import { SEGMENT_COLORS } from "@/lib/client";

const LABELS: Record<string, string> = {
  champions: "Champions",
  loyal: "Loyal",
  new: "New",
  promising: "Promising",
  needs_attention: "Needs attention",
  at_risk: "At risk",
  cant_lose: "Can't lose",
  hibernating: "Hibernating",
  lost: "Lost",
  no_visits: "No visit yet",
};

export function SegmentBadge({ segment }: { segment: string | null }) {
  if (!segment) return null;
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md bg-stone-50 px-2 py-0.5 text-xs font-medium whitespace-nowrap text-stone-700 ring-1 ring-stone-200 ring-inset">
      <span className="size-2 rounded-full" style={{ background: SEGMENT_COLORS[segment] }} />
      {LABELS[segment] ?? segment}
    </span>
  );
}
