import { ConflictException } from "@nestjs/common";
import type { PrismaService } from "../../core/database/prisma.service.js";
import { apiError } from "../../core/http/error-envelope.js";
import type { Prisma } from "../../generated/prisma/client.js";

/** The lifecycle's rules that other areas share (ADR-0020): one home for each. */

type Tx = Prisma.TransactionClient;

/**
 * A person's data is deleted this many days after they leave, are deactivated or are removed, and a
 * business's records this many days after it closes (ADR-0020).
 */
const DELETE_AFTER_DAYS = 30;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const deletesAtFrom = (since: Date) =>
  new Date(since.getTime() + DELETE_AFTER_DAYS * DAY_MS);

/** Who holds a role that can't be left empty, and of what. */
export type SoleHolder = { role: "admin"; of: string } | { role: "owner"; of: string };

/**
 * The only holder of a role that can't be left empty: a business's only owner, or HashiNet's admin. The
 * admin role moves only at the server (`platform:transfer-admin`); an owner's business is handed to
 * another member by HashiNet's team, or closed (ADR-0020, 5). In two reads, however many people.
 */
export async function soleHolders(
  db: Tx | PrismaService,
  userIds: string[],
): Promise<Map<string, SoleHolder>> {
  const held = await db.membership.findMany({
    where: { userId: { in: userIds }, status: "active", role: { in: ["owner", "admin"] } },
    include: { business: { select: { name: true, status: true } } },
  });
  const open = held.filter((m) => m.role === "owner" && m.business?.status !== "closed");
  const owners = await db.membership.findMany({
    where: {
      businessId: { in: open.flatMap((m) => (m.businessId ? [m.businessId] : [])) },
      role: "owner",
      status: "active",
      user: { state: "active" },
    },
    select: { id: true, businessId: true },
  });
  const sole = new Map<string, SoleHolder>();
  for (const m of held.filter((h) => h.role === "admin"))
    sole.set(m.userId, { role: "admin", of: "HashiNet" });
  for (const m of open) {
    if (sole.has(m.userId)) continue;
    const others = owners.filter((o) => o.businessId === m.businessId && o.id !== m.id).length;
    if (others === 0) sole.set(m.userId, { role: "owner", of: m.business?.name ?? "" });
  }
  return sole;
}

export async function soleHolder(db: Tx | PrismaService, userId: string) {
  return (await soleHolders(db, [userId])).get(userId) ?? null;
}

/** Why someone can't leave: said when Leave is pressed, and if a co-owner left in the meantime. */
export const leaveRefusal = (sole: SoleHolder) =>
  sole.role === "admin"
    ? "You're HashiNet's admin. The role moves to someone on HashiNet's team at the server first; once it has, you can leave."
    : `You're the only owner of ${sole.of}. Ask HashiNet's team to hand it to another member, or close the business in Settings, first.`;

/** Why the admin can't deactivate someone: on the Accounts list, and when Deactivate is pressed. */
export const deactivateRefusal = (name: string, sole: SoleHolder) =>
  sole.role === "admin"
    ? "HashiNet's admin isn't deactivated here: the role moves only at the server."
    : `${name} is the only owner of ${sole.of}. Suspend ${sole.of} on its page, then hand it to another member or close it.`;

/**
 * Inside the transaction that ends someone's access: takes each business they own one change at a time,
 * then checks again that someone else still owns it, so two co-owners going at once leave one behind.
 */
export async function lockOwnerships(
  tx: Tx,
  userId: string,
  refusal: (sole: SoleHolder) => string,
): Promise<void> {
  const owned = await tx.membership.findMany({
    where: { userId, status: "active", role: "owner", businessId: { not: null } },
    select: { businessId: true },
    orderBy: { businessId: "asc" },
  });
  for (const { businessId } of owned) {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${`owners:${businessId}`}))`;
  }
  const sole = await soleHolder(tx, userId);
  if (sole?.role === "owner") throw new ConflictException(apiError("ONLY_OWNER", refusal(sole)));
}

export const activeAgain = {
  state: "active",
  stateSince: null,
  stateByUserId: null,
  stateReason: null,
  stateFrom: null,
  deletesAt: null,
} as const;

/**
 * After a membership is removed: someone left with no role is removed too, so their account is deleted 30
 * days on unless they accept an invitation before then (ADR-0020, 3). Runs in the removal's transaction.
 * Someone leaving is removed on the day they already have; someone deactivated stays deactivated, so only
 * the admin restores them. Returns the deletion day when it was set now, else null.
 */
export async function removedIfNoRole(
  tx: Tx,
  userId: string,
  by: string | null,
  from: string,
): Promise<Date | null> {
  const left = await tx.membership.count({ where: { userId, status: "active" } });
  if (left > 0) return null;
  const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
  // Deactivated stays deactivated (only the admin undoes it), but where the last role went is kept for
  // the day they're reactivated with none.
  if (user.state === "deactivated") {
    await tx.user.update({ where: { id: userId }, data: { stateFrom: from } });
    return null;
  }
  if (user.state === "removed") return null;
  const now = new Date();
  const since = user.state === "leaving" && user.stateSince !== null ? user.stateSince : now;
  const deletesAt =
    user.state === "leaving" && user.deletesAt !== null ? user.deletesAt : deletesAtFrom(now);
  await tx.user.update({
    where: { id: userId },
    data: {
      state: "removed",
      stateSince: since,
      stateByUserId: by,
      stateReason: null,
      stateFrom: from,
      deletesAt,
    },
  });
  return user.state === "active" ? deletesAt : null;
}

/** An invitation accepted by someone removed keeps their account: they're active again. */
export async function keptByInvitation(tx: Tx, userId: string): Promise<void> {
  await tx.user.updateMany({ where: { id: userId, state: "removed" }, data: activeAgain });
}
