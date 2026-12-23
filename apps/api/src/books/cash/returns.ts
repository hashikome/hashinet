import type { AuditActor, AuditLog } from "../../core/audit/audit-log.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { lockBusiness } from "../../platform/billing/business-lock.js";
import type { IssuesService } from "../../platform/issues/issues.service.js";

/**
 * Cash handed to someone who goes before counting it (removed, deactivated, or deleted 30 days after
 * leaving HashiNet) goes back to its giver: counted at nothing and settled `returned`, so the giver holds
 * it again and sees why (`CashService.notices`). A manager who counted it in their place first holds it
 * instead. Called in the transaction that ends their membership or their account; `actor` is null when
 * the server does it.
 */
export async function returnHandovers(
  tx: Prisma.TransactionClient,
  membershipIds: string[],
  actor: AuditActor | null,
  audit: AuditLog,
  issues: IssuesService,
): Promise<void> {
  if (membershipIds.length === 0) return;
  // Their businesses' locks first, always in the same order, as every cash change takes its business's;
  // then what waits for them is read under the locks, so a count at the same moment can't be undone.
  const businesses = await tx.membership.findMany({
    where: { id: { in: membershipIds }, businessId: { not: null } },
    select: { businessId: true },
  });
  for (const businessId of [...new Set(businesses.flatMap((m) => m.businessId ?? []))].sort()) {
    await lockBusiness(tx, businessId);
  }
  const waiting = await tx.cashHandover.findMany({
    where: { toId: { in: membershipIds }, gotTsh: null },
    select: {
      id: true,
      businessId: true,
      amountTsh: true,
      to: { select: { user: { select: { name: true } } } },
    },
    orderBy: [{ businessId: "asc" }, { createdAt: "asc" }],
  });
  const now = new Date();
  for (const h of waiting) {
    const { count } = await tx.cashHandover.updateMany({
      where: { id: h.id, gotTsh: null },
      data: { gotTsh: 0, countedAt: now, settled: "returned", settledAt: now },
    });
    if (count === 0) continue;
    await issues.resolve(
      { scope: "business", businessId: h.businessId },
      `handover:${h.id}`,
      { reason: "returned" },
      tx,
    );
    const event = {
      action: "cash.return",
      businessId: h.businessId,
      venueId: null,
      target: { type: "cash_handover", id: h.id },
      change: { before: { to: h.to?.user.name ?? null }, after: { amountTsh: h.amountTsh } },
    } as const;
    await (actor === null ? audit.atServer(event, tx) : audit.record(actor, event, tx));
  }
}
