"use client";

import type { ReliabilityReport, SignInFailure } from "@hashinet/types";
import { Suspense } from "react";
import {
  axisOf,
  NothingHere,
  PeriodFilters,
  periodTitle,
  SHOW_PER,
  usePeriodFilter,
} from "@/components/analytics/analytics";
import { LineChart } from "@/components/ui/chart";
import { Figs, Head, Panel, Pill, Table } from "@/components/ui/ui";
import { api } from "@/lib/api";
import { count } from "@/lib/data-size";
import { calendarDay, longDate } from "@/lib/dates";
import { hoursAndMinutes } from "@/lib/duration";
import { LoadFailed, useLoad } from "@/lib/load";
import { useSession } from "@/lib/session";
import { useVenues } from "@/lib/venues";

export default function ReliabilityPage() {
  return (
    <Suspense>
      <Reliability />
    </Suspense>
  );
}

const REASON: Record<SignInFailure, string> = {
  wrong_code: "Wrong or mistyped code",
  wrong_pin: "Wrong switch PIN",
  expired: "Voucher expired or used up",
  router_no_answer: "Router did not answer",
  other: "Something else refused it",
};

const percent = (p: number | null) => (p === null ? "None tried" : `${p.toFixed(1)}%`);

/** "Kijiwe Café had the most", "Juma's home, set up again": who the figure is mostly about. */
function setupNote(r: ReliabilityReport): string {
  const most = r.mostFailedSetups;
  if (most === null) return "none in this period";
  return `${most.venue}, ${most.setUpSince ? "set up again" : "not set up since"}`;
}

/** How many tried, and from when they are counted when the period starts before that. */
function signInNote(r: ReliabilityReport): string {
  const from = r.signInsCountedFrom;
  if (from === null) return "none counted yet";
  const since = from > r.period.start ? `counted from ${longDate(calendarDay(from))}` : null;
  if (r.signIns.tried === 0) return since ?? "none in this period";
  const tried = `${count(r.signIns.tried)} tried at the portal`;
  return since === null ? tried : `${tried}, ${since}`;
}

const drops = (n: number) => `${count(n)} ${n === 1 ? "drop" : "drops"}`;

/**
 * Reports › Reliability (prototype `reliability`), for HashiNet's team: whether HashiNet works,
 * from the routers' outages and setups and the codes typed at the portal. The API decides every
 * figure.
 */
function Reliability() {
  const { me } = useSession();
  const { filter, set, query, scope } = usePeriodFilter();
  const report = useLoad(
    "reliability",
    () => api.get<ReliabilityReport>(`/api/analytics/reliability?${query}`),
    [query, me.active.id],
  );
  const r = report.data;
  // The Business column where the scope spans businesses: not once the menu's picker names one.
  const { business } = useVenues();
  const acrossBusinesses = business === "all";
  const failed = r ? r.signIns.tried - r.signIns.worked : 0;
  return (
    <>
      <Head title="Reliability" sub={r ? `${periodTitle(r.period)} · ${scope}` : scope} />
      <PeriodFilters filter={filter} set={set} served={r?.period ?? null} />
      {report.error ? <LoadFailed error={report.error} retry={report.reload} /> : null}
      {r === null ? null : r.empty ? (
        <NothingHere title="Reliability" />
      ) : (
        <>
          <Figs
            items={[
              [
                "Uptime",
                r.uptimePercent === null ? "None yet" : `${r.uptimePercent.toFixed(1)}%`,
                "average across routers",
              ],
              [
                "Router drops",
                count(r.drops),
                r.mostDrops === null ? "none in this period" : `${r.mostDrops} had the most`,
              ],
              ["Failed setups", count(r.failedSetups), setupNote(r)],
              ["Sign-ins that worked", percent(r.signIns.workedPercent), signInNote(r)],
            ]}
          />
          <Panel
            title={`Router drops per ${SHOW_PER[r.period.show]}`}
            right={<span className="note">{drops(r.drops)}</span>}
          >
            <LineChart
              values={r.series}
              axis={axisOf(r.period)}
              unit={SHOW_PER[r.period.show]}
              name="Drops"
              label={`Router drops per ${SHOW_PER[r.period.show]}, ${count(r.drops)} in this period`}
            />
          </Panel>
          <Panel title="Routers, least reliable first">
            <Table
              cols={[
                ["Venue"],
                ["Routers"],
                ["Uptime", true],
                ["Drops", true],
                ["Longest outage", true],
                ["Sign-ins worked", true],
                ...(acrossBusinesses ? ([["Business"]] as [string][]) : []),
              ]}
              rows={r.venues.map((v) => ({
                key: v.venueId,
                href: `/venues/${v.venueId}`,
                cells: [
                  <span className="name" key="n">
                    {v.name}
                  </span>,
                  v.routers === 1 ? (
                    <Pill key="s" kind={v.serving ? "ok" : "bad"}>
                      {v.serving ? "Serving" : "Not serving"}
                    </Pill>
                  ) : (
                    <Pill key="s" kind={v.serving === v.routers ? "ok" : "wait"}>
                      {`${v.serving} of ${v.routers} serving`}
                    </Pill>
                  ),
                  <span className="num" key="u">
                    {v.uptimePercent === null ? "—" : `${v.uptimePercent.toFixed(1)}%`}
                  </span>,
                  count(v.drops),
                  v.longestOutageMinutes === null
                    ? "None"
                    : hoursAndMinutes(v.longestOutageMinutes),
                  <span className="num" key="w">
                    {v.signInsWorkedPercent === null
                      ? "—"
                      : `${v.signInsWorkedPercent.toFixed(0)}%`}
                  </span>,
                  ...(acrossBusinesses ? [v.business ?? ""] : []),
                ],
              }))}
            />
          </Panel>
          <Panel
            title="Why sign-ins failed"
            right={<span className="note">{count(failed)} failed</span>}
          >
            {r.failedSignIns.length ? (
              <ul className="rows">
                {r.failedSignIns.map((f) => (
                  <li key={f.reason}>
                    <span>{REASON[f.reason]}</span>
                    <span className="num">{count(f.count)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted empty">No sign-in failed in this period.</p>
            )}
          </Panel>
        </>
      )}
    </>
  );
}
