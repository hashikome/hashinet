import type { Prisma } from "../../generated/prisma/client.js";

/** An invitation that can still be accepted: not used, withdrawn or lapsed, nor to a closed business. */
export function pending(now = new Date()) {
  return {
    acceptedAt: null,
    revokedAt: null,
    expiresAt: { gt: now },
    NOT: { business: { is: { status: "closed" as const } } },
  };
}

type Writer = Pick<Prisma.TransactionClient, "user" | "invitation">;

/**
 * Withdraws every invitation still open among `where`, and gives the addresses they went to, so that once
 * the transaction commits each one's link at auth can end too (`InvitationSender.withdrawAll`).
 */
export async function withdrawInvitations(
  tx: Writer,
  where: Prisma.InvitationWhereInput,
): Promise<string[]> {
  const open = { ...where, acceptedAt: null, revokedAt: null };
  const rows = await tx.invitation.findMany({ where: open, select: { email: true } });
  if (rows.length === 0) return [];
  await tx.invitation.updateMany({ where: open, data: { revokedAt: new Date() } });
  return [...new Set(rows.map((r) => r.email))];
}

/**
 * A role change withdraws the invitations waiting for the people it changes, in that workspace (HashiNet's
 * team, or the business), so an old offer can't give back a role just taken away. What they sent stays
 * valid: they held the role when they sent it.
 */
export async function withdrawOffersTo(
  tx: Writer,
  userIds: string[],
  businessId: string | null,
): Promise<string[]> {
  const people = await tx.user.findMany({
    where: { id: { in: userIds } },
    select: { email: true },
  });
  return withdrawInvitations(tx, {
    email: { in: people.map((p) => p.email) },
    ...(businessId === null ? { scope: "platform" as const } : { businessId }),
  });
}
