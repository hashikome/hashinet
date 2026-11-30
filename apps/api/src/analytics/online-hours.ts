import { BUSINESS_TIME_ZONE } from "../core/time/business-day.js";
import { Prisma } from "../generated/prisma/client.js";

/** One device, as the analytics count it: its record, or its MAC address before it has one. */
export const DEVICE = Prisma.sql`COALESCE(device_id::text, mac_address)`;

/**
 * The hours a day's charts show: all of them, 00:00 to 23:00, since guests stay online as long as
 * their voucher runs, overnight included (Peak hours and the Overview's devices online).
 */
export const PEAK_HOURS = Array.from({ length: 24 }, (_, h) => h);

/**
 * The common table expressions `s` (each session's span within `from` to `to`, in the business's
 * time) and `h` (every hour each device was online in, as `who` and `at`): one definition of
 * "devices online in an hour" for Peak hours and the Overview's devices online today.
 */
export function onlineHours(from: Date, to: Date, now: Date, inScope: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`
    s AS (
      SELECT ${DEVICE} AS who,
             (GREATEST(started_at, ${from}) AT TIME ZONE ${BUSINESS_TIME_ZONE}) AS a,
             (LEAST(COALESCE(ended_at, ${now}), ${to}) AT TIME ZONE ${BUSINESS_TIME_ZONE}) AS b
      FROM wifi_sessions
      WHERE started_at < ${to} AND COALESCE(ended_at, ${now}) > ${from} AND ${inScope}),
    h AS (
      SELECT who, gs AS at FROM s,
             generate_series(date_trunc('hour', s.a), s.b, interval '1 hour') gs
      WHERE s.b > s.a)`;
}
