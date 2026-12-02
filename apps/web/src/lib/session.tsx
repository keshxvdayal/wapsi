"use client";
import { createContext, useContext, type ReactNode } from "react";

export interface Outlet {
  id: string;
  brand_id: string;
  name: string;
  city: string;
  state_code: string | null;
}

export interface SessionData {
  userId: string;
  tenantId: string;
  role: string;
  org: { id: string; name: string; gstin: string | null; state_code: string | null };
  brands: { id: string; name: string }[];
  outlets: Outlet[];
  plan: { code: string; name: string } | null;
  /** Every restaurant this user belongs to (for the switcher). */
  memberships: { tenant_id: string; role: string; org_name: string }[];
  refresh: () => Promise<void>;
}

export const SessionCtx = createContext<SessionData | null>(null);

export function useSession(): SessionData {
  const s = useContext(SessionCtx);
  if (!s) throw new Error("useSession outside app shell");
  return s;
}

export function SessionProvider({ value, children }: { value: SessionData; children: ReactNode }) {
  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>;
}

export const can = (role: string, area: "owner" | "manage" | "report") =>
  area === "owner" ? role === "owner" : area === "manage" ? ["owner", "brand_manager"].includes(role) : ["owner", "brand_manager", "outlet_manager", "analyst", "partner"].includes(role);
