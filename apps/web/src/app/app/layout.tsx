"use client";
import { Avatar, Badge, cx, IconButton } from "@wapsi/ui";
import {
  Award,
  Bell,
  Crown,
  ChartNoAxesCombined,
  Gift,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquareHeart,
  MonitorSmartphone,
  PieChart,
  QrCode,
  Receipt,
  Search,
  Send,
  Settings,
  Sparkles,
  TicketPercent,
  Users,
  Workflow,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ComponentType } from "react";
import { api, LocaleToggle } from "@/lib/client";
import { SessionProvider, type SessionData } from "@/lib/session";

type NavItem = { href: string; label: string; icon: ComponentType<{ className?: string }>; badge?: number };

function useAlerts(enabled: boolean) {
  const [a, setA] = useState({ held: 0, negative: 0 });
  useEffect(() => {
    if (!enabled) return;
    Promise.all([api.get<{ heldCount: number }>("/bills?held=true&limit=1"), api.get<{ openNegative: number }>("/feedback/summary?days=90")]).then(
      ([b, f]) => setA({ held: b.heldCount, negative: f.openNegative }),
      () => {},
    );
  }, [enabled]);
  return a;
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const [session, setSession] = useState<SessionData | null>(null);
  const [menu, setMenu] = useState(false);
  const [q, setQ] = useState("");
  const [bellOpen, setBellOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const me = await api.get<{ userId: string; tenantId: string | null; role: string; memberships: { tenant_id: string; role: string; org_name: string }[] }>("/me");
      if (!me.tenantId) return router.replace("/onboarding");
      const [o, b] = await Promise.all([
        api.get<{ org: SessionData["org"]; brands: SessionData["brands"]; outlets: SessionData["outlets"] }>("/org"),
        api.get<{ subscription: { planCode: string; planName: string } }>("/billing").catch(() => null),
      ]);
      setSession({ userId: me.userId, tenantId: me.tenantId, role: me.role, memberships: me.memberships ?? [], ...o, plan: b ? { code: b.subscription.planCode, name: b.subscription.planName } : null, refresh: load });
    } catch {
      router.replace("/login");
    }
  }, [router]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => setMenu(false), [path]);
  const alerts = useAlerts(Boolean(session));

  const groups: { title?: string; items: NavItem[] }[] = [
    {
      items: [
        { href: "/app", label: "Overview", icon: LayoutDashboard },
        { href: "/app/assistant", label: "Assistant", icon: Sparkles },
      ],
    },
    {
      title: "Customers",
      items: [
        { href: "/app/guests", label: "Guests", icon: Users },
        { href: "/app/segments", label: "Segments", icon: PieChart },
        { href: "/app/feedback", label: "Feedback", icon: MessageSquareHeart, badge: alerts.negative },
      ],
    },
    {
      title: "Grow",
      items: [
        { href: "/app/campaigns", label: "Campaigns", icon: Send },
        { href: "/app/automations", label: "Automations", icon: Workflow },
        { href: "/app/offers", label: "Offers & rewards", icon: TicketPercent },
        { href: "/app/memberships", label: "Memberships", icon: Crown },
        { href: "/app/referrals", label: "Referrals", icon: Gift },
      ],
    },
    {
      title: "Operations",
      items: [
        { href: "/app/counter", label: "Counter", icon: MonitorSmartphone },
        { href: "/app/qr", label: "Stamp QR", icon: QrCode },
        { href: "/app/program", label: "Rewards program", icon: Award },
        { href: "/app/bills", label: "Bills", icon: Receipt, badge: alerts.held },
        { href: "/app/insights", label: "Insights", icon: ChartNoAxesCombined },
      ],
    },
  ];
  const isActive = (href: string) => (href === "/app" ? path === "/app" : path.startsWith(href));

  if (!session)
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <div className="flex items-center gap-3 text-stone-500">
          <span className="size-2 animate-ping rounded-full bg-brand-500" /> Loading your restaurant…
        </div>
      </div>
    );

  const sidebar = (
    <div className="relative flex h-full flex-col overflow-hidden bg-cocoa-950 text-white">
      <div aria-hidden className="pointer-events-none absolute -top-24 -left-24 size-72 rounded-full bg-brand-500/25 blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute -bottom-32 -right-24 size-72 rounded-full bg-saffron-500/10 blur-3xl" />
      <div className="relative flex h-18 items-center gap-3 px-5 pt-2">
        <span className="flex size-9 items-center justify-center rounded-xl bg-linear-to-br from-brand-300 to-brand-600 text-sm font-bold text-white shadow-lg ring-1 ring-white/20">W</span>
        <div className="min-w-0">
          {session.memberships.length > 1 ? (
            <select
              aria-label="Switch restaurant"
              value={session.tenantId}
              onChange={async (e) => {
                await api.post("/auth/switch", { tenantId: e.target.value });
                window.location.href = "/app";
              }}
              className="-ml-1 max-w-full truncate rounded-md bg-transparent py-0.5 pr-6 text-sm font-semibold text-white hover:bg-white/10 [&>option]:text-stone-900"
            >
              {session.memberships.map((m) => (
                <option key={m.tenant_id} value={m.tenant_id}>
                  {m.org_name}
                </option>
              ))}
            </select>
          ) : (
            <div className="truncate text-sm font-semibold text-white">{session.org.name}</div>
          )}
          <div className="truncate text-xs text-white/50">
            {session.outlets.length} outlet{session.outlets.length === 1 ? "" : "s"} · {session.plan?.name ?? "Free"}
          </div>
        </div>
      </div>
      <nav aria-label="Main" className="relative flex-1 overflow-y-auto px-3 pt-2 pb-4">
        {groups.map((g, i) => (
          <div key={i} className="mt-4 first:mt-1">
            {g.title && <div className="mb-1.5 px-3 text-[11px] font-semibold tracking-widest text-white/35 uppercase">{g.title}</div>}
            <ul className="flex flex-col gap-0.5">
              {g.items.map((n) => {
                const active = isActive(n.href);
                return (
                  <li key={n.href}>
                    <Link
                      href={n.href}
                      aria-current={active ? "page" : undefined}
                      className={cx(
                        "relative flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-all",
                        active ? "bg-white/12 text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.08)]" : "text-white/65 hover:bg-white/6 hover:text-white",
                      )}
                    >
                      {active && <span className="absolute top-2 bottom-2 -left-3 w-1 rounded-r-full bg-brand-300" />}
                      <n.icon className={cx("size-4.5", active ? "text-brand-300" : "text-white/45")} />
                      <span className="flex-1">{n.label}</span>
                      {n.badge ? <span className="rounded-full bg-rose-500 px-1.5 text-[11px] leading-5 font-semibold text-white shadow-[0_0_0_3px_rgb(5_38_32)]">{n.badge}</span> : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="relative border-t border-white/10 p-3">
        <Link href="/app/settings" className={cx("flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium", isActive("/app/settings") ? "bg-white/12 text-white" : "text-white/65 hover:bg-white/6 hover:text-white")}>
          <Settings className="size-4.5 text-white/45" /> Settings
        </Link>
        <div className="mt-2 flex items-center justify-between gap-2 px-1 [&_button]:text-white/70 [&_button:hover]:bg-white/10 [&_button:hover]:text-white">
          <div className="flex min-w-0 items-center gap-2">
            <Avatar name={session.role.replace("_", " ")} size="sm" />
            <span className="truncate text-xs text-white/60 capitalize">{session.role.replace("_", " ")}</span>
          </div>
          <div className="flex items-center">
            <LocaleToggle />
            <IconButton
              label="Sign out"
              onClick={async () => {
                await api.post("/auth/logout");
                router.replace("/login");
              }}
            >
              <LogOut className="size-4" />
            </IconButton>
          </div>
        </div>
      </div>
    </div>
  );

  const totalAlerts = alerts.held + alerts.negative;

  return (
    <SessionProvider value={session}>
      <div className="flex min-h-dvh">
        <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 lg:block">{sidebar}</aside>
        {menu && (
          <div className="fixed inset-0 z-40 lg:hidden">
            <div className="absolute inset-0 bg-stone-900/40" onClick={() => setMenu(false)} />
            <aside className="absolute inset-y-0 left-0 w-72 shadow-xl">
              <IconButton label="Close menu" className="absolute top-3 right-2 z-10 text-white hover:bg-white/10" onClick={() => setMenu(false)}>
                <X className="size-5" />
              </IconButton>
              {sidebar}
            </aside>
          </div>
        )}
        <div className="bg-mesh flex min-w-0 flex-1 flex-col lg:pl-64">
          <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-stone-900/5 bg-white/70 px-4 backdrop-blur-xl sm:px-6">
            <IconButton label="Open menu" className="lg:hidden" onClick={() => setMenu(true)}>
              <Menu className="size-5" />
            </IconButton>
            <form
              role="search"
              className="max-w-md flex-1"
              onSubmit={(e) => {
                e.preventDefault();
                router.push(`/app/guests?q=${encodeURIComponent(q.trim())}`);
              }}
            >
              <label htmlFor="global-search" className="sr-only">
                Find a guest
              </label>
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-stone-400" />
                <input
                  id="global-search"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Find a guest by name or phone…"
                  className="h-10 w-full rounded-xl border-0 bg-stone-900/[0.04] pr-3 pl-9 text-sm ring-1 ring-stone-900/5 placeholder:text-stone-500 focus:bg-white focus:ring-2 focus:ring-brand-600 focus:outline-none"
                />
              </div>
            </form>
            <div className="ml-auto flex items-center gap-1.5">
              <div className="relative">
                <IconButton label={`Alerts (${totalAlerts})`} onClick={() => setBellOpen((v) => !v)}>
                  <Bell className="size-5" />
                  {totalAlerts > 0 && <span className="absolute top-2 right-2 size-2 rounded-full bg-red-500 ring-2 ring-white" />}
                </IconButton>
                {bellOpen && (
                  <div className="absolute right-0 mt-2 w-72 rounded-xl bg-white p-2 shadow-lg ring-1 ring-stone-200" onMouseLeave={() => setBellOpen(false)}>
                    {totalAlerts === 0 && <p className="p-3 text-sm text-stone-500">All clear. Nothing needs you right now.</p>}
                    {alerts.negative > 0 && (
                      <Link href="/app/feedback" className="flex items-start gap-3 rounded-lg p-3 hover:bg-stone-50" onClick={() => setBellOpen(false)}>
                        <MessageSquareHeart className="mt-0.5 size-4 text-red-500" />
                        <span className="text-sm">
                          <strong>{alerts.negative} unhappy guest{alerts.negative === 1 ? "" : "s"}</strong> waiting for a reply
                        </span>
                      </Link>
                    )}
                    {alerts.held > 0 && (
                      <Link href="/app/bills?tab=held" className="flex items-start gap-3 rounded-lg p-3 hover:bg-stone-50" onClick={() => setBellOpen(false)}>
                        <Receipt className="mt-0.5 size-4 text-amber-500" />
                        <span className="text-sm">
                          <strong>{alerts.held} bill{alerts.held === 1 ? "" : "s"}</strong> on hold for review
                        </span>
                      </Link>
                    )}
                  </div>
                )}
              </div>
              <Link href="/app/counter" className="hidden h-10 items-center gap-2 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white shadow-[0_6px_16px_-8px_rgb(200_32_42/0.7)] hover:bg-brand-700 sm:inline-flex">
                <MonitorSmartphone className="size-4" /> Open counter
              </Link>
            </div>
          </header>
          {session.org.name.includes("(DEMO)") && (
            <div className="border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-center text-xs text-amber-900 sm:px-6">
              <Badge tone="warn">Demo data</Badge> <span className="ml-1">Everything here is synthetic sample data for exploring the product.</span>
            </div>
          )}
          <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-4 pt-8 pb-28 sm:px-6 lg:px-10 lg:pb-12">
            {children}
          </main>
        </div>
        <nav aria-label="Quick" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-stone-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
          {[
            { href: "/app", label: "Home", icon: LayoutDashboard },
            { href: "/app/guests", label: "Guests", icon: Users },
            { href: "/app/counter", label: "Counter", icon: MonitorSmartphone },
            { href: "/app/campaigns", label: "Campaigns", icon: Send },
            { href: "/app/feedback", label: "Feedback", icon: MessageSquareHeart },
          ].map((n) => (
            <Link key={n.href} href={n.href} className={cx("flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium", n.href === "/app/counter" ? "text-brand-700" : isActive(n.href) ? "text-brand-700" : "text-stone-500")}>
              {n.href === "/app/counter" ? (
                <span className="-mt-5 flex size-12 items-center justify-center rounded-full bg-brand-600 text-white shadow-lg ring-4 ring-white">
                  <n.icon className="size-5" />
                </span>
              ) : (
                <n.icon className="size-5" />
              )}
              {n.label}
            </Link>
          ))}
        </nav>
      </div>
    </SessionProvider>
  );
}
