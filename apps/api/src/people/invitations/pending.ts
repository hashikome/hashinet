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
 * A role change withdraws the invitations waiting for the people it changes, in that workspace (HashiNet's
 * team, or the business), so an old offer can't give back a role just taken away. What they sent stays
 * valid: they held the role when they sent it (Paul, 18 December 2026).
 */
export async function withdrawOffersTo(tx: Writer, userIds: string[], businessId: string | null) {
  const people = await tx.user.findMany({
    where: { id: { in: userIds } },
    select: { email: true },
  });
  await tx.invitation.updateMany({
    where: {
      email: { in: people.map((p) => p.email) },
      acceptedAt: null,
      revokedAt: null,
      ...(businessId === null ? { scope: "platform" as const } : { businessId }),
    },
    data: { revokedAt: new Date() },
  });
}
