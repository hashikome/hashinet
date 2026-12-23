"use client";

import type { PlatformSalesReport, SalesReport } from "@hashinet/types";
import { Suspense } from "react";
import {
  axisOf,
  Bar,
  NothingHere,
  PeriodFilters,
  periodTitle,
  SHOW_PER,
  usePeriodFilter,
} from "@/components/analytics/analytics";
import { LineChart } from "@/components/ui/chart";
import { Figs, Head, Panel, Table } from "@/components/ui/ui";
import { api } from "@/lib/api";
import { count } from "@/lib/data-size";
import { LoadFailed, useLoad } from "@/lib/load";
import { tsh } from "@/lib/money";
import { useSession } from "@/lib/session";

export default function SalesPage() {
  return (
    <Suspense>
      <Sales />
    </Suspense>
  );
}

/** Reports › Takings: a business's takings; for HashiNet's team, Reports › Sales across businesses. */
function Sales() {
  const { me } = useSession();
  return me.active.scope === "platform" ? <PlatformSales /> : <BusinessSales />;
}

/** Sales (prototype `businessSales`): net takings, as Payments counts them. */
function BusinessSales() {
  const { me } = useSession();
  const { filter, set, query, scope } = usePeriodFilter();
  const report = useLoad("sales", () => api.get<SalesReport>(`/api/analytics/sales?${query}`), [
    query,
    me.active.id,
  ]);
  const r = report.data;
  const today = r?.period.range === "current" && r.period.period === "day";
  const top = Math.max(...(r?.venues.map((v) => Number(v.takingsTsh)) ?? [0]));
  const first = r?.packages[0];
  return (
    <>
      <Head title="Takings" sub={r ? `${periodTitle(r.period)} · ${scope}` : scope} />
      <PeriodFilters filter={filter} set={set} served={r?.period ?? null} />
      {report.error ? <LoadFailed error={report.error} retry={report.reload} /> : null}
      {r === null ? null : r.empty ? (
        <NothingHere title="Takings" />
      ) : (
        <>
          <Figs
            items={[
              [
                "Takings",
                tsh(r.takingsTsh),
                `${today ? "so far today" : `${tsh(r.takingsPerDayTsh)} a day on average`}${r.refunded ? ` · ${r.refunded} refunded, ${tsh(r.refundedTsh)} back` : ""}`,
              ],
              [
                "Vouchers sold",
                count(r.vouchers),
                today ? "at the counter and online" : `${count(r.vouchersPerDay)} a day on average`,
              ],
              [
                "Average sale",
                r.averageSaleTsh === null ? "–" : tsh(r.averageSaleTsh),
                "per voucher",
              ],
              [
                "Best seller",
                r.bestSeller?.name ?? "None",
                r.bestSeller
                  ? `${count(r.bestSeller.vouchers)} ${r.bestSeller.vouchers === 1 ? "voucher" : "vouchers"}`
                  : "nothing sold",
              ],
            ]}
          />
          <Panel
            title={`Takings per ${SHOW_PER[r.period.show]}`}
            right={<span className="note">{tsh(r.takingsTsh)}</span>}
          >
            <LineChart
              values={r.series}
              axis={axisOf(r.period)}
              unit={SHOW_PER[r.period.show]}
              name="Takings"
              format={tsh}
              label={`Takings per ${SHOW_PER[r.period.show]}, ${tsh(r.takingsTsh)} in this period`}
            />
          </Panel>
          <div className="even">
            {r.venues.length > 1 ? (
              <Panel title="Takings by venue">
                <Table
                  cols={[["Venue"], ["Vouchers", true], ["Takings", true], ["Share", true]]}
                  rows={r.venues.map((v) => ({
                    key: v.venueId,
                    href: `/venues/${v.venueId}`,
                    cells: [
                      <span className="name nowrap" key="n">
                        {v.name}
                      </span>,
                      count(v.vouchers),
                      <span key="t">
                        <Bar value={Number(v.takingsTsh)} top={top} />
                        {tsh(v.takingsTsh)}
                      </span>,
                      v.share === null ? "–" : `${v.share}%`,
                    ],
                  }))}
                  total={[
                    "Total",
                    count(r.vouchers),
                    tsh(r.takingsTsh),
                    r.venuesTotalShare === null ? "–" : `${r.venuesTotalShare}%`,
                  ]}
                />
              </Panel>
            ) : null}
            <Panel
              title="What guests buy"
              right={
                <span className="note">
                  {count(r.vouchers)} {r.vouchers === 1 ? "voucher" : "vouchers"}
                </span>
              }
            >
              <ul className="mix">
                {r.packages.map((p) => (
                  <li key={p.packageId ?? p.name}>
                    <div className="mix-top">
                      <span>{p.name}</span>
                      <span className="num">
                        {count(p.vouchers)} <span className="muted">· {tsh(p.takingsTsh)}</span>
                      </span>
                    </div>
                    <div className="track">
                      <span style={{ width: `${p.share ?? 0}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
              {first && r.packages.length > 1 ? (
                <p className="note">
                  {first.name} vouchers are {first.share ?? 0}% of sales but{" "}
                  {first.takingsShare ?? 0}% of takings.
                </p>
              ) : null}
            </Panel>
          </div>
        </>
      )}
    </>
  );
}

/** Sales across businesses (prototype `platformAnalytics`): what they sell and HashiNet's fees. */
function PlatformSales() {
  const { filter, set, query, scope } = usePeriodFilter();
  const report = useLoad(
    "platform-sales",
    () => api.get<PlatformSalesReport>(`/api/analytics/platform-sales?${query}`),
    [query],
  );
  const r = report.data;
  const top = Math.max(...(r?.businesses.map((b) => Number(b.salesTsh)) ?? [0]));
  const fresh = r?.newBusinesses ?? [];
  return (
    <>
      <Head title="Sales" sub={r ? `${periodTitle(r.period)} · ${scope}` : scope} />
      <PeriodFilters filter={filter} set={set} served={r?.period ?? null} />
      {report.error ? <LoadFailed error={report.error} retry={report.reload} /> : null}
      {r === null ? null : (
        <>
          <Figs
            items={[
              [
                "Sales across businesses",
                tsh(r.salesTsh),
                `${r.businesses.length} ${r.businesses.length === 1 ? "business" : "businesses"}`,
              ],
              ["HashiNet fees", tsh(r.feesTsh), "on these sales, by each business's terms"],
              ["Venues serving", r.venuesServing, `${r.venuesNotServing} not serving`],
              [
                "New businesses",
                fresh.length,
                fresh.length ? fresh.map((b) => b.name).join(", ") : "none in this period",
              ],
            ]}
          />
          {r.empty ? (
            <NothingHere title="Sales" />
          ) : (
            <>
              <Panel
                title={`Sales per ${SHOW_PER[r.period.show]}`}
                right={<span className="note">{tsh(r.salesTsh)}</span>}
              >
                <LineChart
                  values={r.series}
                  axis={axisOf(r.period)}
                  unit={SHOW_PER[r.period.show]}
                  name="Sales"
                  format={tsh}
                  label={`Sales per ${SHOW_PER[r.period.show]}, ${tsh(r.salesTsh)} in this period`}
                />
              </Panel>
              <Panel title="Businesses">
                <Table
                  cols={[
                    ["Business"],
                    ["Venues", true],
                    ["Sales", true],
                    ["Share", true],
                    ["HashiNet fee", true],
                  ]}
                  rows={r.businesses.map((b) => ({
                    key: b.businessId,
                    href: `/businesses/${b.businessId}`,
                    cells: [
                      <span className="name" key="n">
                        {b.name}
                      </span>,
                      b.venues,
                      <span key="s">
                        <Bar value={Number(b.salesTsh)} top={top} />
                        {tsh(b.salesTsh)}
                      </span>,
                      b.share === null ? "–" : `${b.share}%`,
                      tsh(b.feeTsh),
                    ],
                  }))}
                />
              </Panel>
            </>
          )}
        </>
      )}
    </>
  );
}
