import { ConflictException } from "@nestjs/common";
import type { PrismaService } from "../../core/database/prisma.service.js";
import { apiError } from "../../core/http/error-envelope.js";
import { businessDayOf, dateOf } from "../../core/time/business-day.js";
import type { Prisma } from "../../generated/prisma/client.js";

type Db = PrismaService | Prisma.TransactionClient;

/** "2026-10" from "2026-10-31". */
export const monthKey = (day: string) => day.slice(0, 7);

/** "October 2026" from "2026-10". */
export const monthWords = (month: string) =>
  new Date(`${month}-15T12:00:00Z`).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

/** The business's closed months, YYYY-MM, each with when it was closed. */
export async function closedMonths(db: Db, businessId: string): Promise<Map<string, Date>> {
  const rows = await db.monthClose.findMany({
    where: { businessId },
    select: { month: true, closedAt: true },
  });
  return new Map(rows.map((r) => [monthKey(dateOf(r.month)), r.closedAt]));
}

/**
 * The day a record dated `day` is booked: its own day while its month is open; today, recorded late,
 * once its month is closed, so a closed month's figures stay as they were.
 */
export function bookOn(closed: Map<string, Date>, day: string, today: string): string {
  return closed.has(monthKey(day)) ? today : day;
}

/**
 * The day a record someone else made counts, as HashiNet's invoices and payments: its own day, or the
 * day it was recorded when its month was already closed by then.
 */
export function bookedFor(closed: Map<string, Date>, day: string, recordedAt: Date): string {
  const closedAt = closed.get(monthKey(day));
  return closedAt !== undefined && closedAt <= recordedAt ? businessDayOf(recordedAt) : day;
}

/** Correcting or voiding a record booked in a closed month would change it: the owner reopens it first. */
export function refuseClosed(closed: Map<string, Date>, bookedOn: string): void {
  if (closed.has(monthKey(bookedOn))) {
    throw new ConflictException(
      apiError(
        "CONFLICT",
        `${monthWords(monthKey(bookedOn))} is closed: only the owner reopens it to change what is booked in it.`,
      ),
    );
  }
}
