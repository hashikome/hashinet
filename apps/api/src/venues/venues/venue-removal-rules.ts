import type { PrismaClient } from "../../core/database/client.js";
import type { Prisma } from "../../generated/prisma/client.js";

/**
 * A venue a business added waits 30 days for its router, its owners reminded on day 23, and is removed
 * then unless its setup is scheduled, which stops the clock (ADR-0014, 6). Never sooner than a week after
 * the reminder, so a venue first seen late is reminded first. The business's first venue, the one it
 * started with, is never removed, and neither is one with anything paid or credited.
 */
export const VENUE_WAIT_DAYS = 30;
export const VENUE_REMINDER_DAY = 23;

const DAY_MS = 86_400_000;

const NOTICE_DAYS = VENUE_WAIT_DAYS - VENUE_REMINDER_DAY;

/** The day a venue still waiting is removed: day 30, and a week after its reminder at the soonest. */
export function venueRemovesAt(createdAt: Date, remindedAt: Date | null): Date {
  const day30 = createdAt.getTime() + VENUE_WAIT_DAYS * DAY_MS;
  return new Date(
    remindedAt === null ? day30 : Math.max(day30, remindedAt.getTime() + NOTICE_DAYS * DAY_MS),
  );
}

/** What a venue due for removal also meets at `now`: 30 days old, reminded a week ago or more. */
export const dueForRemoval = (now: Date) =>
  ({
    createdAt: { lte: addedBefore(now, VENUE_WAIT_DAYS) },
    onboarding: { is: { remindedAt: { lte: addedBefore(now, NOTICE_DAYS) } } },
  }) satisfies Prisma.VenueWhereInput;

/** Added `days` days or more before `now`. */
export const addedBefore = (now: Date, days: number) => new Date(now.getTime() - days * DAY_MS);

/** A venue still waiting: no router, no setup scheduled, nothing paid or credited on its invoices. */
export const WAITING_FOR_ROUTER = {
  business: { status: "active" },
  routers: { none: {} },
  onboarding: { is: { setupDate: null, completedAt: null } },
  invoices: {
    none: {
      voidedAt: null,
      OR: [{ allocations: { some: {} } }, { creditNotes: { some: {} } }],
    },
  },
} as const satisfies Prisma.VenueWhereInput;

/**
 * The day this venue is removed if nothing changes; null when it isn't waiting to be: its business's
 * first venue, one with a router, a setup scheduled, or a package paid or credited.
 */
export async function venueRemovesOn(
  db: PrismaClient,
  venue: {
    id: string;
    businessId: string;
    createdAt: Date;
    onboarding: { remindedAt: Date | null } | null;
  },
): Promise<Date | null> {
  const [waiting, first] = await Promise.all([
    db.venue.count({ where: { id: venue.id, ...WAITING_FOR_ROUTER } }),
    db.venue.findFirst({
      where: { businessId: venue.businessId },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    }),
  ]);
  return waiting === 0 || first?.id === venue.id
    ? null
    : venueRemovesAt(venue.createdAt, venue.onboarding?.remindedAt ?? null);
}
