import type { ReliabilityReport, SignInFailure } from "@hashinet/types";
import { Injectable } from "@nestjs/common";
import type { Principal } from "../core/access/principal.js";
import { PrismaService } from "../core/database/prisma.service.js";
import { BUSINESS_TIME_ZONE, businessNow } from "../core/time/business-day.js";
import { Prisma } from "../generated/prisma/client.js";
import { instantsOf, type PeriodQuery, periodOf } from "./period.js";
import { venuesInView } from "./report-venues.js";
import { keySql, seriesOf } from "./series.js";

/** The reasons in the prototype's order, which breaks a tie. */
const FAILURES: SignInFailure[] = [
  "wrong_code",
  "wrong_pin",
  "expired",
  "router_no_answer",
  "other",
];

const percent = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;

/**
 * Reliability (prototype `reliability`), for HashiNet's team: whether HashiNet works, from what the
 * routers and the portal recorded. A router counts from its first setup (`set_up_at`, which later
 * setups never move), or the period's start if later, to the period's end or now; its outages (`router_outages`, offline or
 * without internet, overlaps counted once) are its down time. A drop is an outage that began in
 * the period; a failed setup is a setup run that stopped (`router_setup_runs`); a sign-in is a code
 * typed at the portal (`portal_sign_ins`, counted per hour).
 */
@Injectable()
export class ReliabilityReports {
  constructor(private readonly db: PrismaService) {}

  async reliability(
    staff: Principal,
    query: PeriodQuery,
    now = new Date(),
  ): Promise<ReliabilityReport> {
    const period = periodOf(query, businessNow(now));
    const venues = await venuesInView(this.db, staff, query.venueId, query.businessId);
    const ids = venues.map((v) => v.id);
    const { from, to } = instantsOf(period);
    const end = to < now ? to : now;
    const inView = ids.length ? Prisma.sql`r.venue_id IN (${Prisma.join(ids)})` : Prisma.sql`false`;
    const [routers, drops, setups, signIns, [first]] = await Promise.all([
      // Each set-up router's time in the period, its down time and its longest outage, in seconds.
      this.db.$queryRaw<
        {
          id: string;
          venue_id: string;
          serving: boolean;
          span: number;
          down: number;
          longest: number | null;
        }[]
      >`
        WITH w AS (
          SELECT r.id, r.venue_id, r.status = 'online' AND r.internet_ok AS serving,
                 greatest(r.set_up_at, ${from}::timestamptz) AS a, ${end}::timestamptz AS b
          FROM routers r WHERE r.set_up_at IS NOT NULL AND ${inView}
          -- A router set up after the period has no time in it, and no range is built for it.
            AND r.set_up_at < ${end}),
        o AS (
          SELECT w.id,
                 range_agg(tstzrange(greatest(x.started_at, w.a),
                                     least(COALESCE(x.ended_at, ${now}), w.b))) AS down,
                 max(least(COALESCE(x.ended_at, ${now}), w.b) - greatest(x.started_at, w.a)) AS longest
          FROM w JOIN router_outages x ON x.router_id = w.id
           AND x.started_at < w.b AND COALESCE(x.ended_at, ${now}) > w.a
          GROUP BY w.id)
        SELECT w.id, w.venue_id, w.serving,
               extract(epoch FROM w.b - w.a)::float8 AS span,
               COALESCE((SELECT sum(extract(epoch FROM upper(d) - lower(d))) FROM unnest(o.down) d), 0)::float8 AS down,
               extract(epoch FROM o.longest)::float8 AS longest
        FROM w LEFT JOIN o ON o.id = w.id`,
      this.db.$queryRaw<{ key: string; venue_id: string; n: number }[]>`
        SELECT ${keySql(Prisma.sql`x.started_at`, period)} AS key, r.venue_id, count(*)::int AS n
        FROM router_outages x JOIN routers r ON r.id = x.router_id
        WHERE x.started_at >= ${from} AND x.started_at < ${to} AND ${inView}
        GROUP BY 1, 2`,
      // Each router's failed setups in the period, and whether one has worked since the last.
      this.db.$queryRaw<{ venue_id: string; failed: number; since: boolean }[]>`
        SELECT r.venue_id, count(*)::int AS failed,
               EXISTS (SELECT 1 FROM router_setup_runs y WHERE y.router_id = s.router_id AND y.ok
                       AND y.finished_at > max(s.finished_at)) AS since
        FROM router_setup_runs s JOIN routers r ON r.id = s.router_id
        WHERE NOT s.ok AND s.finished_at >= ${from} AND s.finished_at < ${to} AND ${inView}
        GROUP BY s.router_id, r.venue_id`,
      this.db.$queryRaw<{ venue_id: string; outcome: "worked" | SignInFailure; n: number }[]>`
        SELECT r.venue_id, p.outcome::text AS outcome, sum(p.count)::int AS n
        FROM portal_sign_ins p JOIN routers r ON r.id = p.router_id
        WHERE p.hour >= ${from} AND p.hour < ${to} AND ${inView}
        GROUP BY 1, 2`,
      this.db.$queryRaw<{ day: string | null }[]>`
        SELECT to_char(min(hour) AT TIME ZONE ${BUSINESS_TIME_ZONE}, 'YYYY-MM-DD') AS day
        FROM portal_sign_ins`,
    ]);

    const timed = routers.filter((r) => r.span > 0);
    // Rounded down, so only a router never down in the period reads 100%; the tiny margin keeps an
    // exact tenth (93.0%) from reading a tenth low through floating point.
    const uptimeOf = (rs: typeof timed) =>
      rs.length
        ? Math.floor((rs.reduce((t, r) => t + 1 - r.down / r.span, 0) / rs.length) * 1000 + 1e-6) /
          10
        : null;
    const dropsAt = new Map<string, number>();
    for (const d of drops) dropsAt.set(d.venue_id, (dropsAt.get(d.venue_id) ?? 0) + d.n);
    const triedAt = new Map<string, { tried: number; worked: number }>();
    const failed = new Map<SignInFailure, number>();
    for (const s of signIns) {
      const t = triedAt.get(s.venue_id) ?? { tried: 0, worked: 0 };
      t.tried += s.n;
      if (s.outcome === "worked") t.worked += s.n;
      else failed.set(s.outcome, (failed.get(s.outcome) ?? 0) + s.n);
      triedAt.set(s.venue_id, t);
    }

    const rows = venues
      .map((v) => {
        const own = routers.filter((r) => r.venue_id === v.id);
        const time = timed.filter((r) => r.venue_id === v.id);
        const longest = Math.max(0, ...time.map((r) => r.longest ?? 0));
        const t = triedAt.get(v.id) ?? { tried: 0, worked: 0 };
        return {
          venueId: v.id,
          name: v.name,
          business: staff.scope === "platform" ? v.business : null,
          routers: own.length,
          serving: own.filter((r) => r.serving).length,
          uptimePercent: uptimeOf(time),
          drops: dropsAt.get(v.id) ?? 0,
          longestOutageMinutes: longest > 0 ? Math.max(1, Math.round(longest / 60)) : null,
          signInsTried: t.tried,
          signInsWorkedPercent: percent(t.worked, t.tried),
        };
      })
      .filter((v) => v.routers > 0)
      // Least reliable first: the lowest uptime, then the most drops; a router with no time last.
      .sort(
        (a, b) =>
          (a.uptimePercent ?? 101) - (b.uptimePercent ?? 101) ||
          b.drops - a.drops ||
          a.name.localeCompare(b.name),
      );

    const name = (id: string) => venues.find((v) => v.id === id)?.name ?? null;
    const byDrops = [...dropsAt].sort((a, b) => b[1] - a[1])[0];
    const failedAt = new Map<string, { failed: number; since: boolean }>();
    for (const s of setups) {
      const f = failedAt.get(s.venue_id) ?? { failed: 0, since: true };
      failedAt.set(s.venue_id, { failed: f.failed + s.failed, since: f.since && s.since });
    }
    const bySetups = [...failedAt].sort((a, b) => b[1].failed - a[1].failed)[0];
    const tried = signIns.reduce((t, s) => t + s.n, 0);
    const worked = signIns.reduce((t, s) => t + (s.outcome === "worked" ? s.n : 0), 0);
    const mostFailedVenue = bySetups ? name(bySetups[0]) : null;
    return {
      period,
      empty: timed.length === 0,
      uptimePercent: uptimeOf(timed),
      drops: drops.reduce((t, d) => t + d.n, 0),
      mostDrops: byDrops ? name(byDrops[0]) : null,
      failedSetups: setups.reduce((t, s) => t + s.failed, 0),
      mostFailedSetups:
        bySetups && mostFailedVenue !== null
          ? { venue: mostFailedVenue, setUpSince: bySetups[1].since }
          : null,
      signIns: { tried, worked, workedPercent: percent(worked, tried) },
      signInsCountedFrom: first?.day ?? null,
      failedSignIns: [...failed]
        .map(([reason, count]) => ({ reason, count }))
        .sort(
          (a, b) => b.count - a.count || FAILURES.indexOf(a.reason) - FAILURES.indexOf(b.reason),
        ),
      series: seriesOf(
        period,
        drops.map((d) => ({ key: d.key, value: d.n })),
      ),
      venues: rows,
    };
  }
}
