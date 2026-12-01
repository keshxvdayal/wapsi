import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Counter",
  manifest: "/counter.webmanifest",
  appleWebApp: { capable: true, title: "Wapsi Counter", statusBarStyle: "default" },
};

export default function CounterLayout({ children }: { children: React.ReactNode }) {
  return children;
}
