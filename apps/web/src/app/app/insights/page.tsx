"use client";
import { Avatar, Badge, Card, PageHeader, Segmented, Skeleton, Stars, Table, Td, Th } from "@wapsi/ui";
import { Trophy } from "lucide-react";
import { useState } from "react";
import { BarList, CohortGrid, Columns, HourHeatmap, PALETTE } from "@/components/charts";
import { compactRupees, rupees, useApi } from "@/lib/client";

interface Insights {
  busyHours: { dow: number; hour: number; n: number }[];
  visitFrequency: { bucket: string; guests: number }[];
  cohorts: { cohort: string; size: number; retention: number[] }[];
  topItems: { name: string; category: string | null; qty: number; revenue: number; guests: number }[];
}
interface OutletRow { id: string; name: string; city: string; revenue: number; bills: number; avg_bill: number; member_share: number; enrolments: number; rating: number | null; feedback_count: number }
interface StaffRow { user_id: string; name: string; role: string | null; bills: number; enrolments: number; consented: number }

export default function InsightsPage() {
  const [days, setDays] = useState(90);
  const ins = useApi<Insights>(`/analytics/insights?days=${days}`, [days]);
  const outlets = useApi<{ outlets: OutletRow[] }>(`/analytics/outlets?days=${days}`, [days]);
  const staff = useApi<{ staff: StaffRow[] }>(`/analytics/staff?days=${days}`, [days]);
  const d = ins.data;
  const freqTotal = d?.visitFrequency.reduce((a, b) => a + b.guests, 0) ?? 0;
  const repeat = d && freqTotal ? Math.round(((freqTotal - (d.visitFrequency[0]?.guests ?? 0)) / freqTotal) * 100) : null;

  return (
    <div>
      <PageHeader
        title="Insights"
        description="When guests come, what they order, whether they come back, and which outlet and staff are doing best."
        actions={<Segmented label="Period" value={days} onChange={setDays} options={[{ value: 30, label: "30 days" }, { value: 90, label: "90 days" }, { value: 180, label: "6 months" }]} />}
      />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Busy hours" description="Visits by day and hour (IST)" className="lg:col-span-2">
          {d ? <HourHeatmap cells={d.busyHours} /> : <Skeleton className="h-56" />}
        </Card>
        <Card title="How often members visit" description={repeat !== null ? `${repeat}% of members have come back at least once` : undefined}>
          {d ? <Columns data={d.visitFrequency.map((v) => ({ label: `${v.bucket}×`, value: v.guests }))} height={200} /> : <Skeleton className="h-48" />}
        </Card>
      </div>

      <Card title="Do new guests come back?" description="Each row is guests whose first visit was in that month; cells show the share who visited again in each following month." className="mt-4">
        {d ? d.cohorts.length ? <CohortGrid cohorts={d.cohorts} /> : <p className="text-sm text-stone-500">Needs at least a month of data.</p> : <Skeleton className="h-48" />}
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Top items" description="By revenue, from bills with item details">
          {d ? (
            d.topItems.length ? (
              <BarList items={d.topItems.map((i) => ({ label: <span>{i.name} <span className="text-xs text-stone-400">{i.category}</span></span>, value: i.revenue, sub: `· ${i.qty} sold` }))} format={compactRupees} color={PALETTE.saffron} />
            ) : (
              <p className="text-sm text-stone-500">Send item details from your POS or the API to see this.</p>
            )
          ) : (
            <Skeleton className="h-64" />
          )}
        </Card>
        <Card title="Staff leaderboard" description="Who records bills and signs up guests" padded={false}>
          <Table>
            <thead>
              <tr>
                <Th>Staff</Th>
                <Th align="right">Bills</Th>
                <Th align="right">Sign-ups</Th>
                <Th align="right">Agreed to offers</Th>
              </tr>
            </thead>
            <tbody>
              {staff.data?.staff.map((s, i) => (
                <tr key={s.user_id}>
                  <Td>
                    <div className="flex items-center gap-2.5">
                      {i < 3 ? <Trophy className={`size-4 ${["text-amber-500", "text-stone-400", "text-orange-700"][i]}`} /> : <span className="w-4" />}
                      <Avatar name={s.name} size="sm" />
                      <div>
                        <div className="font-medium">{s.name}</div>
                        {s.role && <div className="text-xs text-stone-500 capitalize">{s.role.replace("_", " ")}</div>}
                      </div>
                    </div>
                  </Td>
                  <Td align="right">{s.bills}</Td>
                  <Td align="right">{s.enrolments}</Td>
                  <Td align="right">{s.enrolments ? `${Math.round((s.consented / s.enrolments) * 100)}%` : "—"}</Td>
                </tr>
              ))}
              {staff.data?.staff.length === 0 && (
                <tr>
                  <td colSpan={4} className="p-5 text-sm text-stone-500">
                    Staff appear here once they record bills from the counter.
                  </td>
                </tr>
              )}
            </tbody>
          </Table>
        </Card>
      </div>

      <Card title="Outlets" description="Side by side for the selected period" className="mt-4" padded={false}>
        <Table>
          <thead>
            <tr>
              <Th>Outlet</Th>
              <Th align="right">Revenue</Th>
              <Th align="right">Visits</Th>
              <Th align="right">Avg bill</Th>
              <Th align="right">From members</Th>
              <Th align="right">New sign-ups</Th>
              <Th align="right">Rating</Th>
            </tr>
          </thead>
          <tbody>
            {outlets.data?.outlets.map((o, i) => (
              <tr key={o.id}>
                <Td>
                  <div className="font-medium">
                    {o.name} {i === 0 && outlets.data!.outlets.length > 1 && <Badge tone="good">Top</Badge>}
                  </div>
                  <div className="text-xs text-stone-500">{o.city}</div>
                </Td>
                <Td align="right">{compactRupees(o.revenue)}</Td>
                <Td align="right">{o.bills.toLocaleString("en-IN")}</Td>
                <Td align="right">{rupees(o.avg_bill)}</Td>
                <Td align="right">{o.member_share}%</Td>
                <Td align="right">{o.enrolments}</Td>
                <Td align="right">
                  {o.rating ? (
                    <span className="inline-flex items-center gap-1.5">
                      {o.rating.toFixed(1)} <Stars value={o.rating} /> <span className="text-xs text-stone-400">({o.feedback_count})</span>
                    </span>
                  ) : (
                    "—"
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </div>
  );
}
