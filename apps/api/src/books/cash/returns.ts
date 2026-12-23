import type { AuditActor, AuditLog } from "../../core/audit/audit-log.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { lockBusiness } from "../../platform/billing/business-lock.js";
import type { IssuesService } from "../../platform/issues/issues.service.js";

/**
 * Cash handed to someone who leaves before counting it (removed, deactivated or leaving HashiNet) goes back
 * to its giver: counted at nothing and settled `returned`, so the giver holds it again and sees why
 * (`CashService.notices`). A manager who counted it in their place first holds it instead. Called in the
 * transaction that ends their membership or their account.
 */
export async function returnHandovers(
  tx: Prisma.TransactionClient,
  membershipIds: string[],
  actor: AuditActor,
  audit: AuditLog,
  issues: IssuesService,
): Promise<void> {
  if (membershipIds.length === 0) return;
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
  // One business at a time, always in the same order, as every cash change locks its business.
  for (const businessId of [...new Set(waiting.map((h) => h.businessId))]) {
    await lockBusiness(tx, businessId);
  }
  const now = new Date();
  for (const h of waiting) {
    await tx.cashHandover.update({
      where: { id: h.id },
      data: { gotTsh: 0, countedAt: now, settled: "returned", settledAt: now },
    });
    await issues.resolve(
      { scope: "business", businessId: h.businessId },
      `handover:${h.id}`,
      { reason: "returned" },
      tx,
    );
    await audit.record(
      actor,
      {
        action: "cash.return",
        businessId: h.businessId,
        venueId: null,
        target: { type: "cash_handover", id: h.id },
        change: { before: { to: h.to?.user.name ?? null }, after: { amountTsh: h.amountTsh } },
      },
      tx,
    );
  }
}
