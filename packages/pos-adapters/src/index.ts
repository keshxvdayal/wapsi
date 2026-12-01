import { genericAdapter } from "./generic.js";
import { petpoojaAdapter } from "./petpooja.js";
import type { PosAdapter } from "./types.js";

export * from "./types.js";
export * from "./signature.js";
export * from "./generic.js";
export * from "./petpooja.js";
export * from "./csv.js";

const REGISTRY: Record<string, PosAdapter> = {
  generic: genericAdapter,
  petpooja: petpoojaAdapter,
};

export function getAdapter(source: string): PosAdapter | null {
  return REGISTRY[source] ?? null;
}

export function listAdapters(): { source: string; provisional: boolean }[] {
  return Object.values(REGISTRY).map((a) => ({ source: a.source, provisional: a.provisional }));
}
