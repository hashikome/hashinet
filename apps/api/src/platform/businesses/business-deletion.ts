import { Injectable } from "@nestjs/common";
import { AuditLog } from "../../core/audit/audit-log.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { removedIfNoRole } from "../../people/lifecycle/lifecycle.service.js";

type Tx = Prisma.TransactionClient;

/**
 * Deletes a closed business with its records on its day (ADR-0020, 4; ADR-0014, 5): its venues and their
 * routers, packages, vouchers, guests' payments and sessions, portals, blocks, issues, invitations, payment
 * ways, access history, and what its own team wrote in the audit log (kept while the business exists,
 * ADR-0012). Its members lose the role; someone left with none is removed, and deleted 30 days on unless
 * an invitation keeps them. HashiNet's own books about it are not its records: its invoices, credit notes
 * and payments stay as issued, so the business's row stays too, with its name and address, and what HashiNet's
 * team and the system recorded about it. Their deletion when the tax retention period ends waits for the
 * accountant to confirm the period.
 */
@Injectable()
export class BusinessDeletion {
  private readonly audit: AuditLog;

  constructor(private readonly db: PrismaService) {
    this.audit = new AuditLog(db);
  }

  async sweep(now = new Date()): Promise<void> {
    const due = await this.db.business.findMany({
      where: { status: "closed", deletedAt: null, deletesAt: { lte: now } },
      select: { id: true },
    });
    for (const { id } of due) await this.db.$transaction((tx) => this.deleteOne(tx, id, now));
  }

  private async deleteOne(tx: Tx, businessId: string, now: Date): Promise<void> {
    // Claimed on the facts that made it due: one restored since the sweep read it matches nothing.
    const claimed = await tx.business.updateMany({
      where: { id: businessId, status: "closed", deletedAt: null, deletesAt: { lte: now } },
      data: { deletedAt: now, logoKey: null, defaultPaymentWayId: null },
    });
    if (claimed.count === 0) return;
    const { name } = await tx.business.findUniqueOrThrow({ where: { id: businessId } });

    const members = await tx.membership.findMany({
      where: { businessId, status: "active" },
      select: { id: true, userId: true },
    });
    await tx.membership.updateMany({
      where: { businessId, status: "active" },
      data: { status: "removed" },
    });
    await tx.session.deleteMany({
      where: { activeMembershipId: { in: members.map((m) => m.id) } },
    });
    for (const m of members) {
      if (await removedIfNoRole(tx, m.userId, null, name)) {
        await tx.session.deleteMany({ where: { userId: m.userId } });
      }
    }

    const venues = { venue: { businessId } };
    // A guest's records first: they outlive a venue otherwise (its link is set to null).
    await tx.refund.deleteMany({ where: venues });
    await tx.wifiSession.deleteMany({ where: venues });
    await tx.payment.deleteMany({ where: venues });
    await tx.voucher.deleteMany({ where: venues });
    // Venues take their routers, portals, onboarding, sites, packages on sale and venue issues with them.
    await tx.venue.deleteMany({ where: { businessId } });
    await tx.package.deleteMany({ where: { businessId } });
    await tx.paymentWay.deleteMany({ where: { businessId } });
    await tx.businessPortal.deleteMany({ where: { businessId } });
    await tx.deviceBlock.deleteMany({ where: { businessId } });
    await tx.issue.deleteMany({ where: { businessId } });
    await tx.invitation.deleteMany({ where: { businessId } });
    await tx.serviceAccessChange.deleteMany({ where: { businessId } });
    await tx.auditLog.deleteMany({ where: { businessId, actorMembership: { businessId } } });

    await this.audit.atServer(
      {
        action: "business.delete",
        businessId,
        venueId: null,
        target: { type: "business", id: businessId },
      },
      tx,
    );
  }
}
