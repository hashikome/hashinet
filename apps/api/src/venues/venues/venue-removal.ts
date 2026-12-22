import { Injectable } from "@nestjs/common";
import { AuditLog } from "../../core/audit/audit-log.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { captureFailure } from "../../core/observability/telemetry.js";
import { BrandService } from "../../guest/brand/brand.service.js";
import { Invoices } from "../../platform/billing/invoices.js";
import { OwnerMail } from "../../platform/billing/owner-mail.js";
import { venueReminderEmail, venueRemovedEmail } from "./venue-emails.js";
import {
  addedBefore,
  VENUE_REMINDER_DAY,
  VENUE_WAIT_DAYS,
  venueRemovesAt,
  WAITING_FOR_ROUTER,
} from "./venue-removal-rules.js";

/** Reminds owners of a venue still without a router on day 23, and removes it on day 30 (ADR-0014, 6). */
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
      const venue = { name: v.name, business: v.business.name };
      if (v.createdAt <= addedBefore(now, VENUE_WAIT_DAYS)) {
        // One venue that fails is reported, and the rest are still swept.
        const removed = await this.remove(v.id, v.businessId, now).catch((error: unknown) => {
          captureFailure(error);
          return false;
        });
        if (removed) {
          await this.owners.send(v.businessId, (to, lh) => venueRemovedEmail(to, venue, lh));
        }
      } else if (v.onboarding?.remindedAt === null) {
        // Claimed first, so two instances sweeping at once remind once.
        const claimed = await this.db.venueOnboarding.updateMany({
          where: { venueId: v.id, remindedAt: null },
          data: { remindedAt: now },
        });
        if (claimed.count === 0) continue;
        const removesAt = venueRemovesAt(v.createdAt);
        await this.owners.send(v.businessId, (to, lh) =>
          venueReminderEmail(to, { ...venue, removesAt }, lh),
        );
      }
    }
  }

  /** Removes it if it is still waiting; its unpaid package invoice is void. False when it no longer waits. */
  private async remove(venueId: string, businessId: string, now: Date): Promise<boolean> {
    const voided = await this.db.$transaction(async (tx) => {
      const unpaid = await tx.invoice.findMany({
        where: { venueId, kind: "onboarding", voidedAt: null },
        select: { id: true },
      });
      const gone = await tx.venue.deleteMany({
        where: {
          id: venueId,
          ...WAITING_FOR_ROUTER,
          createdAt: { lte: addedBefore(now, VENUE_WAIT_DAYS) },
        },
      });
      if (gone.count === 0) return null;
      const invoices = [];
      for (const i of unpaid) {
        invoices.push(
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
      return invoices;
    });
    if (voided === null) return false;
    await this.brand.forget(venueId).catch(captureFailure);
    await this.invoices.chargeChanged(businessId, ...voided);
    return true;
  }
}
