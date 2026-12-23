import type { VenueWhereInput } from "../../generated/prisma/models.js";
import type { Principal } from "./principal.js";

/**
 * The venues a principal may reach (ADR-0011, 4 and 5): every venue for platform roles, the
 * business's for its owner and business managers, and only their own venues for a venue
 * manager or venue operator. Every scoped query goes through this, and a record outside it is
 * answered as not found, never as forbidden, so its existence is not revealed.
 */
/**
 * Whether the reader reaches all of these venues: every one, or a venue manager's own. A role over the whole
 * workspace (no venues) is reached only by a reader over the whole workspace too.
 */
export function reachesAll(staff: Principal, venueIds: string[]): boolean {
  if (staff.venueIds === null) return true;
  const own = staff.venueIds;
  return venueIds.length > 0 && venueIds.every((v) => own.includes(v));
}

export function venueScope(principal: Principal): VenueWhereInput {
  if (principal.scope === "platform") return {};
  if (principal.venueIds === null) return { businessId: principal.businessId ?? "" };
  // Through the membership, never as an `id` filter: callers spread this next to their own
  // `{ id }`, and an `id` key here would replace the one they asked for.
  return {
    businessId: principal.businessId ?? "",
    members: { some: { membershipId: principal.membershipId } },
  };
}

/** The business a principal acts in; null on the platform, which reaches every business. */
export function businessScope(principal: Principal): { businessId?: string } {
  return principal.scope === "platform" ? {} : { businessId: principal.businessId ?? "" };
}
