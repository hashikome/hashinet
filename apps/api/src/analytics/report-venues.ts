import { NotFoundException } from "@nestjs/common";
import type { Principal } from "../core/access/principal.js";
import { venueScope } from "../core/access/venue-scope.js";
import type { PrismaService } from "../core/database/prisma.service.js";
import { apiError } from "../core/http/error-envelope.js";

/** The reader's venues, or the one asked for, which must be one of them. */
export async function venuesInView(
  db: PrismaService,
  staff: Principal,
  venueId: string | null,
  businessId: string | null,
): Promise<{ id: string; name: string; business: string }[]> {
  const rows = await db.venue.findMany({
    // The reader's scope is its own condition, never merged with what was asked: a business reader
    // naming another business finds nothing. Only HashiNet's team narrows by business.
    where: {
      AND: [
        venueScope(staff),
        venueId === null ? {} : { id: venueId },
        businessId === null || staff.scope !== "platform" ? {} : { businessId },
      ],
    },
    select: { id: true, name: true, business: { select: { name: true } } },
    orderBy: { name: "asc" },
  });
  if (venueId !== null && rows.length === 0) {
    throw new NotFoundException(apiError("NOT_FOUND", "There is no such venue."));
  }
  return rows.map((v) => ({ id: v.id, name: v.name, business: v.business.name }));
}
