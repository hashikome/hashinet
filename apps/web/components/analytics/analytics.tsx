"use client";

import type {
  AnalyticsPeriod,
  AnalyticsShow,
  PeriodName,
  PeriodRange,
  UsageReport,
} from "@hashinet/types";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useSession } from "@/lib/session";
import { useVenues } from "@/lib/venues";
import { Button, Panel } from "../ui/ui";

/** The filter as a Reports page's address holds it. */
export interface PeriodFilter {
  range: PeriodRange;
  /** Empty opens the range on its usual period, as the API decides it. */
  period: PeriodName | "";
  from: string;
  to: string;
  show: AnalyticsShow | "";
}

const DEFAULT: PeriodFilter = { range: "last", period: "", from: "", to: "", show: "" };
const KEY = "hashinet.analytics";

const PERIOD_WORD: Record<PeriodName, string> = {
  day: "day",
  "7d": "7 days",
  "30d": "30 days",
  "90d": "90 days",
  week: "week",
  month: "month",
  quarter: "quarter",
  year: "year",
};
const RANGE_WORD: Record<PeriodRange, string> = {
  last: "Last",
  current: "Current",
  custom: "Custom",
};
const SHOW_WORD: Record<AnalyticsShow, string> = {
  hour: "Hourly",
  day: "Daily",
  week: "Weekly",
  month: "Monthly",
};
/** "per day", for a chart's title. */
export const SHOW_PER: Record<AnalyticsShow, string> = {
  hour: "hour",
  day: "day",
  week: "week",
  month: "month",
};

/** Three letters a month, every month: en-GB writes September "Sept" beside Jul and Aug. */
const sept = (text: string) => text.replace("Sept", "Sep");

const shortDay = (day: string) =>
  sept(
    new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    }),
  );

/** A bucket's label on the chart's axis. */
function bucketLabel(start: string, show: AnalyticsShow): string {
  if (show === "hour") return `${start.slice(11)}:00`;
  if (show === "month")
    return sept(
      new Date(`${start}T12:00:00Z`).toLocaleDateString("en-GB", {
        month: "short",
        timeZone: "UTC",
      }),
    );
  return shortDay(start);
}

/** A period's chart axis: each bucket's key and label. */
export const axisOf = (p: AnalyticsPeriod) =>
  p.buckets.map((b) => ({
    key: b.start,
    label: bucketLabel(b.start, p.show),
    past: b.past,
    complete: b.complete,
    running: b.running,
  }));

/** "Last 7 days", "Current month", "1 Oct to 31 Oct". */
export function periodTitle(p: AnalyticsPeriod): string {
  if (p.period === null) {
    return p.start === p.end ? shortDay(p.start) : `${shortDay(p.start)} to ${shortDay(p.end)}`;
  }
  // A calendar year is named, so "Last year" never reads as the past twelve months.
  const year = p.period === "year" ? ` · ${p.start.slice(0, 4)}` : "";
  return `${RANGE_WORD[p.range]} ${PERIOD_WORD[p.period]}${year}`;
}

/**
 * The Reports filter (prototype `anFilters`), as the address holds it, so a period can be linked
 * to; each person's last one is remembered here so Usage and Sales share it. Applies as it changes.
 */
export function usePeriodFilter(): {
  filter: PeriodFilter;
  set: (change: Partial<PeriodFilter> | null) => void;
  query: string;
  scope: string;
  venueId: string | null;
} {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const { me } = useSession();
  const { filter: venue, all, business, businesses } = useVenues();
  const has = params.has("range");
  const filter: PeriodFilter = has
    ? {
        range: (params.get("range") as PeriodRange) ?? "last",
        period: (params.get("period") as PeriodName | null) ?? "",
        from: params.get("from") ?? "",
        to: params.get("to") ?? "",
        show: (params.get("show") as AnalyticsShow | null) ?? "",
      }
    : DEFAULT;
  const write = (f: PeriodFilter) => {
    const q = new URLSearchParams({ range: f.range });
    if (f.range === "custom") {
      if (f.from) q.set("from", f.from);
      if (f.to) q.set("to", f.to);
    } else if (f.period) q.set("period", f.period);
    if (f.show) q.set("show", f.show);
    try {
      sessionStorage.setItem(KEY, q.toString());
    } catch {
      // A browser that refuses storage starts each page on the last 7 days.
    }
    router.replace(`${path}?${q.toString()}`);
  };
  // Opened from the menu: the period this person last looked at.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when opened without a period
  useEffect(() => {
    if (has) return;
    try {
      const last = sessionStorage.getItem(KEY);
      if (last) router.replace(`${path}?${last}`);
    } catch {
      // Nothing remembered: the last 7 days.
    }
  }, []);
  const set = (change: Partial<PeriodFilter> | null) => {
    if (change === null) return write(DEFAULT);
    const next = { ...filter, ...change };
    // A new period starts on the grouping that suits it; Show changes it from there.
    if (!("show" in change)) next.show = "";
    // A new range opens on its usual period.
    if (change.range && !("period" in change)) next.period = "";
    write(next);
  };
  const q = new URLSearchParams({ range: filter.range });
  if (filter.range === "custom") {
    q.set("from", filter.from || filter.to);
    q.set("to", filter.to || filter.from);
  } else if (filter.period) q.set("period", filter.period);
  if (filter.show) q.set("show", filter.show);
  const venueId = venue === "all" ? null : venue;
  if (venueId) q.set("venueId", venueId);
  // HashiNet's team narrowed to one business by the menu's picker (walkthrough finding 39).
  const platform = me.active.scope === "platform";
  if (platform && business !== "all") q.set("businessId", business);
  const scope = platform
    ? business === "all"
      ? "All businesses"
      : (businesses.find((b) => b.id === business)?.name ?? "One business")
    : (all.find((v) => v.id === venueId)?.name ?? me.active.business?.name ?? "");
  return { filter, set, query: q.toString(), scope, venueId };
}

/** Range, Period (or From and To) and Show; Clear filters once it differs from the last 7 days. */
export function PeriodFilters({
  filter,
  set,
  served,
}: {
  filter: PeriodFilter;
  set: (change: Partial<PeriodFilter> | null) => void;
  /** The period the API answered with: its choices, and what it chose. */
  served: AnalyticsPeriod | null;
}) {
  const shows = served?.shows ?? [];
  const changed =
    filter.range !== "last" ||
    (filter.period !== "" && filter.period !== "7d") ||
    filter.show !== "";
  return (
    <section className="panel">
      <form className="audit-filters" onSubmit={(e) => e.preventDefault()}>
        <div className="field">
          <label htmlFor="ar">Range</label>
          <select
            id="ar"
            className="input"
            value={filter.range}
            onChange={(e) => set({ range: e.target.value as PeriodRange })}
          >
            {(["last", "current", "custom"] as const).map((r) => (
              <option key={r} value={r}>
                {RANGE_WORD[r]}
              </option>
            ))}
          </select>
        </div>
        {filter.range === "custom" ? (
          <>
            <div className="field date-pair">
              <label htmlFor="af">From</label>
              <input
                id="af"
                className="input"
                type="date"
                value={filter.from}
                onChange={(e) => set({ from: e.target.value })}
              />
            </div>
            <div className="field date-pair">
              <label htmlFor="at">To</label>
              <input
                id="at"
                className="input"
                type="date"
                value={filter.to}
                onChange={(e) => set({ to: e.target.value })}
              />
            </div>
          </>
        ) : (
          <div className="field">
            <label htmlFor="ap">Period</label>
            <select
              id="ap"
              className="input"
              value={served?.period ?? filter.period}
              onChange={(e) => set({ period: e.target.value as PeriodName })}
            >
              {(served?.periods[filter.range] ?? []).map((p) => (
                <option key={p} value={p}>
                  {RANGE_WORD[filter.range]} {PERIOD_WORD[p]}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="field">
          <label htmlFor="as">Show</label>
          <select
            id="as"
            className="input"
            value={served?.show ?? filter.show}
            onChange={(e) => set({ show: e.target.value as AnalyticsShow })}
          >
            {shows.map((s) => (
              <option key={s} value={s}>
                {SHOW_WORD[s]}
              </option>
            ))}
          </select>
        </div>
        {changed ? (
          <div className="audit-buttons">
            <Button className="ghost" onClick={() => set(null)}>
              Clear filters
            </Button>
          </div>
        ) : null}
      </form>
    </section>
  );
}

/** Nothing recorded in the period. */
export function NothingHere({ title }: { title: string }) {
  return (
    <Panel title={title}>
      <p className="muted empty">Nothing in this period.</p>
    </Panel>
  );
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const WEEKDAY_NAMES = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
const WEEKDAYS_LONG = [
  "Mondays",
  "Tuesdays",
  "Wednesdays",
  "Thursdays",
  "Fridays",
  "Saturdays",
  "Sundays",
];

/** "Up to 14 devices at once · Saturdays around 19:00". */
export function peakNote(peak: UsageReport["peak"]): string {
  if (!peak.at) return "No devices online in this period";
  return `Up to ${peak.max} ${peak.max === 1 ? "device" : "devices"} at once · ${WEEKDAYS_LONG[peak.at.weekday]} around ${String(peak.at.hour).padStart(2, "0")}:00`;
}

/**
 * Peak hours (prototype `heatmap`): weekdays down, hours across, darker for more devices. Read the
 * house chart's way: the readout above names the hour pointed at (or tapped) and its devices, and
 * the busiest hour at rest, the one the panel's note names.
 */
export function Heatmap({ peak }: { peak: UsageReport["peak"] }) {
  const top = Math.max(peak.max, 1);
  const [at, setAt] = useState<[number, number] | null>(null);
  const [d, i] =
    at ?? (peak.at ? [peak.at.weekday, peak.hours.indexOf(peak.at.hour)] : [null, null]);
  const n = d === null || i === null ? null : (peak.days[d]?.[i] ?? null);
  return (
    <div className="heatframe">
      <div className="readout">
        {d !== null && i !== null && n !== null ? (
          <>
            <span className="when">
              {WEEKDAY_NAMES[d]}, {String(peak.hours[i]).padStart(2, "0")}:00
            </span>
            <span className="ki">
              <i />
              Devices <b className="num">{n}</b>
            </span>
          </>
        ) : (
          <span className="when">{peakNote(peak)}</span>
        )}
      </div>
      <div
        className="heat"
        role="img"
        aria-label={`Busiest hours by weekday. ${peakNote(peak)}`}
        onPointerLeave={() => setAt(null)}
      >
        <div />
        {/* Every third hour labelled, every sixth on a phone, where the columns are narrow. */}
        {peak.hours.map((h) => (
          <div key={h} className={h % 6 ? "wide-only" : ""}>
            {h % 3 === 0 ? String(h).padStart(2, "0") : ""}
          </div>
        ))}
        {peak.days.map((row, day) => (
          <HeatRow
            key={WEEKDAYS[day]}
            day={WEEKDAYS[day] ?? ""}
            row={row}
            hours={peak.hours}
            top={top}
            on={at?.[0] === day ? at[1] : null}
            point={(hour) => setAt([day, hour])}
          />
        ))}
      </div>
    </div>
  );
}

function HeatRow({
  day,
  row,
  hours,
  top,
  on,
  point,
}: {
  day: string;
  row: number[];
  hours: number[];
  top: number;
  /** The hour pointed at in this row, if any. */
  on: number | null;
  point: (hour: number) => void;
}) {
  return (
    <>
      <div>{day}</div>
      {row.map((n, i) => (
        <i
          key={hours[i]}
          className={on === i ? "on" : ""}
          style={{ "--a": (0.06 + (n / top) * 0.94).toFixed(2) } as React.CSSProperties}
          onPointerEnter={() => point(i)}
          onPointerDown={() => point(i)}
        />
      ))}
    </>
  );
}

/** A bar beside a figure, as long as its share of the largest (prototype `bar-in`). */
export function Bar({ value, top }: { value: number; top: number }) {
  return <span className="bar-in" style={{ width: (value / Math.max(top, 1)) * 48 }} />;
}
