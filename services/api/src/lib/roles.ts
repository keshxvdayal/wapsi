export type Role = "owner" | "brand_manager" | "outlet_manager" | "cashier" | "analyst" | "partner";

export type Permission =
  | "guests.write"
  | "guests.read"
  | "guests.erase"
  | "bills.write"
  | "bills.refund"
  | "redeem"
  | "ledger.adjust"
  | "programs.write"
  | "campaigns.write"
  | "campaigns.approve"
  | "templates.write"
  | "reports.read"
  | "export"
  | "integrations.write"
  | "billing.manage"
  | "team.manage"
  | "settings.write";

const ALL: Permission[] = [
  "guests.write", "guests.read", "guests.erase", "bills.write", "bills.refund", "redeem", "ledger.adjust",
  "programs.write", "campaigns.write", "campaigns.approve", "templates.write", "reports.read", "export",
  "integrations.write", "billing.manage", "team.manage", "settings.write",
];

const MATRIX: Record<Role, Permission[]> = {
  owner: ALL,
  brand_manager: ALL.filter((p) => p !== "billing.manage" && p !== "team.manage"),
  outlet_manager: ["guests.write", "guests.read", "bills.write", "bills.refund", "redeem", "ledger.adjust", "reports.read"],
  cashier: ["guests.write", "bills.write", "redeem"],
  analyst: ["guests.read", "reports.read"],
  partner: ["reports.read", "campaigns.write", "templates.write"],
};

export function can(role: Role, p: Permission): boolean {
  return MATRIX[role]?.includes(p) ?? false;
}
