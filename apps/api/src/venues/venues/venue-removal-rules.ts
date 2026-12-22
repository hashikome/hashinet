import type { PrismaClient } from "../../core/database/client.js";
import type { Prisma } from "../../generated/prisma/client.js";

/**
 * A venue a business added waits 30 days for its router, its owners reminded on day 23, and is removed
 * then unless its setup is scheduled, which stops the clock (ADR-0014, 6). The business's first venue,
 * the one it started with, is never removed, and neither is one whose package was paid or credited.
 */
export const VENUE_WAIT_DAYS = 30;
export const VENUE_REMINDER_DAY = 23;

const DAY_MS = 86_400_000;

/** The day a venue added at `createdAt` is removed if it is still waiting. */
export const venueRemovesAt = (createdAt: Date) =>
  new Date(createdAt.getTime() + VENUE_WAIT_DAYS * DAY_MS);

/** Added `days` days or more before `now`. */
export const addedBefore = (now: Date, days: number) => new Date(now.getTime() - days * DAY_MS);

/** A venue still waiting: no router, no setup scheduled, nothing paid or credited on its package. */
export const WAITING_FOR_ROUTER = {
  business: { status: "active" },
  routers: { none: {} },
  onboarding: { is: { setupDate: null, completedAt: null } },
  invoices: {
    none: {
      kind: "onboarding",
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
  venue: { id: string; businessId: string; createdAt: Date },
): Promise<Date | null> {
  const [waiting, first] = await Promise.all([
    db.venue.count({ where: { id: venue.id, ...WAITING_FOR_ROUTER } }),
    db.venue.findFirst({
      where: { businessId: venue.businessId },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    }),
  ]);
  return waiting === 0 || first?.id === venue.id ? null : venueRemovesAt(venue.createdAt);
}
