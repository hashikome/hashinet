import { AuditLog } from "../../core/audit/audit-log.js";
import type { PrismaClient } from "../../core/database/client.js";
import { withdrawInvitations, withdrawOffersTo } from "../../people/invitations/pending.js";

export type TransferResult =
  | { moved: true; from: string; to: string; withdrawn: string[] }
  | { moved: false; why: "no_admin" | "not_on_team" | "not_active" | "already" };

/**
 * Moves HashiNet's admin role to someone already on its team (a manager or operator, so their sign-in is
 * set up), only from a terminal at the server: the interface never gives the admin role (owner, 18
 * December 2026). In one step the old admin becomes a manager and their sessions end, so there is never
 * a second admin or none; both changes are audited.
 */
export async function transferAdmin(
  db: PrismaClient,
  input: { email: string },
): Promise<TransferResult> {
  const email = input.email.trim().toLowerCase();
  const current = await db.membership.findFirst({
    where: { scope: "platform", role: "admin", status: "active" },
    include: { user: { select: { email: true } } },
  });
  if (current === null) return { moved: false, why: "no_admin" };
  if (current.user.email === email) return { moved: false, why: "already" };
  const next = await db.membership.findFirst({
    where: { scope: "platform", status: "active", user: { email } },
    include: { user: { select: { state: true } } },
  });
  if (next === null) return { moved: false, why: "not_on_team" };
  // Never to someone leaving or deactivated: the platform would be left with an admin who can't act.
  if (next.user.state !== "active") return { moved: false, why: "not_active" };

  const audit = new AuditLog(db);
  const withdrawn = await db.$transaction(async (tx) => {
    await tx.membership.update({ where: { id: current.id }, data: { role: "manager" } });
    await tx.membership.update({ where: { id: next.id }, data: { role: "admin" } });
    await tx.session.deleteMany({ where: { activeMembershipId: current.id } });
    const offers = await withdrawOffersTo(tx, [current.userId, next.userId], null);
    // A waiting admin's invitation would make a second admin on accepting. Every other invitation the
    // old admin sent stays valid: they were admin when they sent it.
    const admins = await withdrawInvitations(tx, { scope: "platform", role: "admin" });
    for (const [m, before, after] of [
      [current.id, "admin", "manager"],
      [next.id, next.role, "admin"],
    ] as const) {
      await audit.atServer(
        {
          action: "membership.admin_transfer",
          businessId: null,
          venueId: null,
          target: { type: "membership", id: m },
          change: { before: { role: before }, after: { role: after } },
        },
        tx,
      );
    }
    return [...new Set([...offers, ...admins])];
  });
  return { moved: true, from: current.user.email, to: email, withdrawn };
}
