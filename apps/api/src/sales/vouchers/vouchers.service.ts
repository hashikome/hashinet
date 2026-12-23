import type { VoucherList, VoucherListItem } from "@hashinet/types";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { z } from "zod";
import type { Principal } from "../../core/access/principal.js";
import { venueScope } from "../../core/access/venue-scope.js";
import { AuditLog } from "../../core/audit/audit-log.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { apiError } from "../../core/http/error-envelope.js";
import { voucherRecord } from "../../core/records/records.js";
import type { VoucherWhereInput } from "../../generated/prisma/models.js";
import { PIN_RELEASED } from "../../guest/sign-in/switch-pin.js";
import { SessionsService } from "../sessions/sessions.service.js";
import type { listQuery, refundInput } from "./voucher-input.js";

const invalid = (fields: Record<string, string>) =>
  new BadRequestException(apiError("VALIDATION_FAILED", "Check the highlighted fields.", fields));
const voucherNotFound = () =>
  new NotFoundException(apiError("NOT_FOUND", "That voucher does not exist."));

/** Vouchers in the staff member's venues; admins also see ones whose venue is gone. */
const LIST_INCLUDE = {
  package: { select: { name: true } },
  venue: { select: { name: true } },
  payments: {
    where: { status: "paid" },
    orderBy: { paidAt: "asc" },
    take: 1,
    select: { accountId: true, paidThrough: true },
  },
} as const;

function listItem(
  row: Parameters<typeof voucherRecord>[0] & {
    package: { name: string } | null;
    venue: { name: string } | null;
    payments: { accountId: string | null; paidThrough: string | null }[];
  },
): VoucherListItem {
  const [sale] = row.payments;
  return {
    ...voucherRecord(row),
    packageName: row.package?.name ?? null,
    venueName: row.venue?.name ?? null,
    sale:
      sale === undefined ? null : { landed: sale.accountId !== null, through: sale.paidThrough },
  };
}

function inScope(staff: Principal) {
  return staff.scope === "platform" ? {} : { venue: { is: venueScope(staff) } };
}

/**
 * Vouchers as their business sees them. A voucher exists only by its sale (ADR-0017): it is made
 * by `PaymentsService` when someone sells it or a guest buys it, never here.
 */
@Injectable()
export class VouchersService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditLog,
    private readonly sessions: SessionsService,
  ) {}

  async list(staff: Principal, query: z.infer<typeof listQuery>): Promise<VoucherList> {
    const where: VoucherWhereInput = {
      ...inScope(staff),
      ...(query.venueId === null ? {} : { venueId: query.venueId }),
      ...(query.status === null ? {} : { status: query.status }),
      ...(query.code ? { code: { contains: query.code } } : {}),
      ...(query.before === null ? {} : { id: { lt: query.before } }),
    };
    const rows = await this.db.voucher.findMany({
      where,
      include: LIST_INCLUDE,
      orderBy: { id: "desc" },
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    await this.recordRead(staff, page.length, query.venueId);
    return {
      vouchers: page.map(listItem),
      nextBefore: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
    };
  }

  /**
   * Gives a voucher's price back while it is not used yet (ADR-0017, 7): the full amount of its
   * sale, recorded with how it went back, and the voucher stops working, at the router too. A
   * voucher is refunded once: the conditional update makes two refunds at once one.
   */
  async refund(
    staff: Principal,
    id: string,
    input: z.infer<typeof refundInput>,
  ): Promise<VoucherListItem> {
    const voucher = await this.db.voucher.findFirst({
      where: { id, ...inScope(staff) },
      include: { payments: { where: { status: "paid" }, orderBy: { paidAt: "asc" }, take: 1 } },
    });
    if (voucher === null) throw voucherNotFound();
    const [sale] = voucher.payments;
    if (sale === undefined) {
      throw new ConflictException(apiError("CONFLICT", "This voucher has no sale to give back."));
    }
    const accountId = await this.refundedFrom(staff, input, sale.accountId);
    await this.db.$transaction(async (tx) => {
      const claimed = await tx.voucher.updateMany({
        where: { id, status: "unused" },
        data: { status: "refunded", refundedAt: new Date() },
      });
      if (claimed.count === 0) {
        throw new ConflictException(
          apiError("CONFLICT", "Only a voucher that is not used yet can be refunded."),
        );
      }
      const refund = await tx.refund.create({
        data: {
          voucherId: id,
          paymentId: sale.id,
          venueId: voucher.venueId,
          packageId: voucher.packageId,
          amountTsh: sale.amountTsh,
          method: input.method,
          phone: input.method === "cash" ? null : input.phone,
          reference: input.method === "cash" ? null : input.reference,
          reason: input.reason || null,
          refundedById: staff.membershipId,
          accountId,
        },
      });
      await this.audit.record(
        staff,
        {
          ...(await this.audit.atVenue(voucher.venueId)),
          action: "voucher.refund",
          target: { type: "voucher", id },
          change: {
            before: { status: "unused" },
            after: { status: "refunded", method: input.method, refund: refund.id },
          },
        },
        tx,
      );
    });
    return listItem(
      await this.db.voucher.findUniqueOrThrow({ where: { id }, include: LIST_INCLUDE }),
    );
  }

  /**
   * The business's account a refund leaves (decision 5, business-books.md): none for cash; by mobile
   * money, where its sale landed, or for a cash sale the account behind the way to be paid it went
   * back through, which whoever refunds names (they may not read the accounts themselves).
   */
  private async refundedFrom(
    staff: Principal,
    input: z.infer<typeof refundInput>,
    landed: string | null,
  ): Promise<string | null> {
    if (input.method === "cash") return null;
    if (landed !== null) {
      if (input.wayId !== null) {
        throw invalid({ wayId: "isn't asked: it goes back from where the sale landed" });
      }
      return landed;
    }
    if (input.wayId === null) throw invalid({ wayId: "choose where it was paid back from" });
    const way =
      staff.businessId === null
        ? null
        : await this.db.paymentWay.findFirst({
            where: { id: input.wayId, businessId: staff.businessId },
            select: { accountId: true },
          });
    if (way === null) throw invalid({ wayId: "isn't one of the business's ways to be paid" });
    return way.accountId;
  }

  /**
   * Frees a voucher in use for the guest who shows it at the counter, when their phone changed or
   * its PIN was lost or locked (ADR-0015, 6): its devices, their sessions, its switch PIN and the
   * wrong tries against it are cleared, so the next device signs in with the code alone and gets a new PIN; its time keeps
   * running.
   */
  async release(staff: Principal, id: string): Promise<VoucherListItem> {
    const voucher = await this.db.voucher.findFirst({ where: { id, ...inScope(staff) } });
    if (voucher === null) throw voucherNotFound();
    if (voucher.status !== "active" && voucher.status !== "pending_activation") {
      throw new ConflictException(apiError("CONFLICT", "Only a voucher in use can be released."));
    }
    const connected = await this.db.wifiSession.findMany({
      where: { voucherId: id, status: "connected" },
      select: { id: true },
    });
    const ended = await this.sessions.end(
      connected.map((s) => s.id),
      "voucher_released",
    );
    const freed = await this.db.voucherDevice.deleteMany({ where: { voucherId: id } });
    // Its PIN goes, and with it every device's wrong tries and the voucher's own count of them.
    await this.db.$transaction([
      this.db.voucher.update({ where: { id }, data: PIN_RELEASED }),
      this.db.pinAttempt.deleteMany({ where: { voucherId: id } }),
    ]);
    await this.audit.record(staff, {
      ...(await this.audit.atVenue(voucher.venueId)),
      action: "voucher.release",
      target: { type: "voucher", id },
      change: { before: { devices: freed.count }, after: { devices: 0, sessionsEnded: ended } },
    });
    return listItem(
      await this.db.voucher.findUniqueOrThrow({ where: { id }, include: LIST_INCLUDE }),
    );
  }

  /** Showing codes is a read that reveals something (ADR-0012): recorded, with how many. */
  private async recordRead(staff: Principal, count: number, venueId: string | null) {
    if (count === 0) return;
    await this.audit.record(staff, {
      action: "voucher.read",
      category: "read",
      ...(venueId === null
        ? { businessId: staff.businessId, venueId: null }
        : await this.audit.atVenue(venueId)),
      target: { type: "voucher", id: null },
      change: { before: {}, after: { count } },
    });
  }
}
