import type { FeeTerms } from "@hashinet/types";
import { REVENUE_EVENTS } from "../../analytics/revenue-events.js";
import type { PrismaService } from "../../core/database/prisma.service.js";
import {
  businessDayOf,
  businessDayStart,
  monthOf,
  nextMonth,
} from "../../core/time/business-day.js";
import { Prisma } from "../../generated/prisma/client.js";
import { passedSetup } from "../../network/routers/router-journey.js";
import { businessFeeTerms } from "./billing-settings.js";
import { type Span, servedShare, venueFee } from "./fee.js";

/**
 * A month's fees, venue by venue: what the monthly run invoices, and what a business's books estimate
 * for a month not invoiced yet, from the same rule and the same records.
 */

type Db = PrismaService | Prisma.TransactionClient;

/** Each venue's net sales from `from` to `to`, for one business or (null) every one. */
export async function monthNetSales(
  db: Db,
  from: Date,
  to: Date,
  businessId: string | null,
): Promise<Map<string, number>> {
  const ofBusiness =
    businessId === null
      ? Prisma.sql`TRUE`
      : Prisma.sql`venue_id IN (SELECT id FROM venues WHERE business_id = ${businessId}::uuid)`;
  const sales = await db.$queryRaw<{ venue_id: string; net: string }[]>`
    WITH ${REVENUE_EVENTS}
    SELECT venue_id, COALESCE(SUM(amount), 0)::numeric(14,2)::text AS net
    FROM revenue_events
    WHERE occurred_at >= ${from} AND occurred_at < ${to} AND venue_id IS NOT NULL AND ${ofBusiness}
    GROUP BY venue_id`;
  return new Map(sales.map((s) => [s.venue_id, Math.round(Number(s.net))]));
}

/** A business's venues as their fee needs them: setup, routers, and the month's outages. */
export const feeVenues = (from: Date, to: Date) =>
  ({
    orderBy: { name: "asc" },
    include: {
      onboarding: { select: { completedAt: true } },
      routers: {
        select: {
          lastSetup: true,
          outages: {
            where: {
              startedAt: { lt: to },
              OR: [{ endedAt: null }, { endedAt: { gt: from } }],
            },
            select: { startedAt: true, endedAt: true },
          },
        },
      },
    },
  }) satisfies Prisma.Business$venuesArgs;

/** A venue's line on a month's invoice, or none when it owes nothing that month. */
export function venueFeeLine(
  venue: {
    id: string;
    name: string;
    onboarding: { completedAt: Date | null } | null;
    routers: { lastSetup: unknown; outages: { startedAt: Date; endedAt: Date | null }[] }[];
  },
  netSalesTsh: number,
  terms: FeeTerms,
  {
    period,
    from,
    to,
    now,
    serving,
  }: { period: string; from: Date; to: Date; now: Date; serving: boolean },
) {
  const setUp = venue.routers.filter((r) => passedSetup(r.lastSetup));
  const completed = venue.onboarding?.completedAt ?? null;
  // The minimum counts from the first full month after the venue's setup, while a router serves.
  const minimumApplies =
    serving &&
    completed !== null &&
    setUp.length > 0 &&
    period >= nextMonth(monthOf(businessDayOf(completed)));
  const share = minimumApplies
    ? servedShare(
        from,
        to,
        setUp.map((r): Span[] => r.outages.map((o) => ({ start: o.startedAt, end: o.endedAt }))),
        now,
      )
    : null;
  const { feeTsh, minimumTsh } = venueFee({ netSalesTsh, servedShare: share }, terms);
  if (feeTsh <= 0) return null;
  return {
    venueId: venue.id,
    label: venue.name,
    onboardingKind: null,
    netSalesTsh,
    servedBp: share === null ? null : Math.round(share * 10_000),
    minimumTsh,
    amountTsh: feeTsh,
  };
}

/**
 * One business's fees for a month not invoiced yet (`period`, YYYY-MM-01), venue by venue, as the
 * monthly run would price them from what is recorded so far.
 */
export async function estimateFees(
  db: Db,
  businessId: string,
  period: string,
  now: Date,
): Promise<Map<string, number>> {
  const from = businessDayStart(period);
  const to = businessDayStart(nextMonth(period));
  const [netOf, business] = await Promise.all([
    monthNetSales(db, from, to, businessId),
    db.business.findUniqueOrThrow({
      where: { id: businessId },
      include: { venues: feeVenues(from, to) },
    }),
  ]);
  const terms = businessFeeTerms(business);
  return new Map(
    business.venues.map((venue) => {
      const serving = business.status === "active" && venue.status === "active";
      const line = venueFeeLine(venue, netOf.get(venue.id) ?? 0, terms, {
        period,
        from,
        to,
        now,
        serving,
      });
      return [venue.id, line?.amountTsh ?? 0];
    }),
  );
}
