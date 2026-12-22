import { Injectable } from "@nestjs/common";
import { AuditLog } from "../../core/audit/audit-log.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { captureFailure } from "../../core/observability/telemetry.js";
import { BrandService } from "../../guest/brand/brand.service.js";
import { lockBusiness } from "../../platform/billing/business-lock.js";
import { Invoices } from "../../platform/billing/invoices.js";
import { OwnerMail } from "../../platform/billing/owner-mail.js";
import { venueReminderEmail, venueRemovedEmail } from "./venue-emails.js";
import {
  addedBefore,
  dueForRemoval,
  VENUE_REMINDER_DAY,
  VENUE_WAIT_DAYS,
  venueRemovesAt,
  WAITING_FOR_ROUTER,
} from "./venue-removal-rules.js";

type Removed = Awaited<ReturnType<Invoices["void"]>>[];

/**
 * Reminds owners of a venue still without a router on day 23, and removes it on day 30, a week after the
 * reminder at the soonest (ADR-0014, 6).
 */
@Injectable()
export class VenueRemoval {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditLog,
    private readonly brand: BrandService,
    private readonly invoices: Invoices,
    private readonly owners: OwnerMail,
  ) {}

  async sweep(now = new Date()): Promise<void> {
    const waiting = await this.db.venue.findMany({
      where: { ...WAITING_FOR_ROUTER, createdAt: { lte: addedBefore(now, VENUE_REMINDER_DAY) } },
      select: {
        id: true,
        name: true,
        businessId: true,
        createdAt: true,
        business: { select: { name: true } },
        onboarding: { select: { remindedAt: true } },
      },
      orderBy: { createdAt: "asc" },
    });
    for (const v of waiting) {
      // The business's first venue is what it started with: it waits as long as it takes.
      const first = await this.db.venue.findFirst({
        where: { businessId: v.businessId },
        orderBy: { createdAt: "asc" },
        select: { id: true },
      });
      if (first?.id === v.id) continue;
      // One venue that fails is reported, and the rest are still swept.
      await this.step(v, now).catch(captureFailure);
    }
  }

  private async step(
    v: {
      id: string;
      name: string;
      businessId: string;
      createdAt: Date;
      business: { name: string };
      onboarding: { remindedAt: Date | null } | null;
    },
    now: Date,
  ): Promise<void> {
    const venue = { name: v.name, business: v.business.name };
    if (v.onboarding?.remindedAt === null) {
      // Claimed first, so two instances sweeping at once remind once.
      const claimed = await this.db.venueOnboarding.updateMany({
        where: { venueId: v.id, remindedAt: null },
        data: { remindedAt: now },
      });
      if (claimed.count === 0) return;
      const removesAt = venueRemovesAt(v.createdAt, now);
      await this.owners.send(v.businessId, (to, lh) =>
        venueReminderEmail(to, { ...venue, removesAt }, lh),
      );
      return;
    }
    const voided = await this.remove(v.id, v.businessId, now);
    if (voided === null) return;
    // Removed: what follows is told whatever else fails.
    await this.owners.send(v.businessId, (to, lh) => venueRemovedEmail(to, venue, lh));
    await this.brand.forget(v.id).catch(captureFailure);
    await this.invoices.chargeChanged(v.businessId, ...voided).catch(captureFailure);
  }

  /**
   * Removes it if it is still due, under the business's lock, as payments, credits and scheduling take it,
   * so none lands between the check and the delete. Its unpaid invoices are void. Null when not removed.
   */
  private async remove(venueId: string, businessId: string, now: Date): Promise<Removed | null> {
    return this.db.$transaction(async (tx) => {
      await lockBusiness(tx, businessId);
      const unpaid = await tx.invoice.findMany({
        where: { venueId, voidedAt: null },
        select: { id: true },
      });
      const gone = await tx.venue.deleteMany({
        where: { id: venueId, AND: [WAITING_FOR_ROUTER, dueForRemoval(now)] },
      });
      if (gone.count === 0) return null;
      const voided: Removed = [];
      for (const i of unpaid) {
        voided.push(
          await this.invoices.void(tx, i.id, "Its venue was removed without a router", null, now),
        );
      }
      await this.audit.atServer(
        {
          action: "venue.delete",
          businessId,
          venueId,
          target: { type: "venue", id: venueId },
          change: {
            before: { state: "waiting for its router" },
            after: { state: "removed", days: VENUE_WAIT_DAYS },
          },
        },
        tx,
      );
      return voided;
    });
  }
}
