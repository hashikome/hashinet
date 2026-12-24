import type { AnalyticsPeriod, Series } from "@hashinet/types";
import { addDays, BUSINESS_TIME_ZONE } from "../core/time/business-day.js";
import { Prisma } from "../generated/prisma/client.js";

/** `occurred_at`-style column as a bucket key: the business day, or day and hour. */
export const keySql = (column: Prisma.Sql, period: AnalyticsPeriod) =>
  Prisma.sql`to_char(${column} AT TIME ZONE ${BUSINESS_TIME_ZONE}, ${
    period.show === "hour" ? 'YYYY-MM-DD"T"HH24' : "YYYY-MM-DD"
  })`;

/**
 * A chart's values from keyed amounts: a figure for every past bucket, null after today. Each
 * bucket's keys (its hour, or each of its days) are mapped once.
 */
export function seriesOf(period: AnalyticsPeriod, rows: { key: string; value: number }[]): Series {
  const out: Series = period.buckets.map((b) => (b.past ? 0 : null));
  const index = new Map<string, number>();
  period.buckets.forEach((b, i) => {
    if (b.start.length > 10) index.set(b.start, i);
    else for (let d = b.start; d <= b.last; d = addDays(d, 1)) index.set(d, i);
  });
  for (const r of rows) {
    const i = index.get(r.key);
    const at = i === undefined ? null : out[i];
    if (i !== undefined && at !== null && at !== undefined) out[i] = at + r.value;
  }
  return out;
}
