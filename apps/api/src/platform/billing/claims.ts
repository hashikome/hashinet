import type { BillClaimRecord, BillPaymentMethod } from "@hashinet/types";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { z } from "zod";
import type { Principal } from "../../core/access/principal.js";
import { AuditLog } from "../../core/audit/audit-log.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { apiError } from "../../core/http/error-envelope.js";
import { oneLine, parseInput, shillings } from "../../core/http/validation.js";
import { businessDayOf, dateOf } from "../../core/time/business-day.js";
import type { MoneyAccountKind } from "../../generated/prisma/enums.js";
import { IssuesService } from "../issues/issues.service.js";
import { lockBusiness } from "./business-lock.js";
import { tsh } from "./invoice-emails.js";
import { leftOn, SETTLED_SELECT } from "./invoice-state.js";
import { BillPayments } from "./payments.js";

/** A payment HashiNet recorded with no "I've paid" whose account the business hasn't named yet. */
export const UNNAMED = { accountId: null, claim: null } as const;

const claimInput = z.object({
  amountTsh: shillings(),
  accountId: z.uuid("choose an account"),
  reference: oneLine(80).min(1, "is required"),
  paidOn: z.iso.date("must be a date"),
});

const nameInput = z.object({ accountId: z.uuid("choose an account") });

const invalid = (fields: Record<string, string>) =>
  new BadRequestException(apiError("VALIDATION_FAILED", "Check the highlighted fields.", fields));

/** How money from an account reaches HashiNet, for the payment a confirmed claim records. */
const METHOD_OF: Record<MoneyAccountKind, BillPaymentMethod> = {
  bank_account: "bank_transfer",
  mobile_money_wallet: "mobile_money",
  payment_provider: "mobile_money",
  cash_box: "cash",
};

const CLAIM_INCLUDE = {
  invoice: { select: { number: true } },
  account: { select: { name: true } },
  by: { select: { user: { select: { name: true } } } },
} as const;

/**
 * "I've paid" (Bills to pay): a business tells HashiNet it paid an invoice, from one of its accounts,
 * with the reference; HashiNet's admin or a manager confirms it once the money arrives, which records the
 * payment as recording one by hand does (ADR-0013, 6). The books take it from that account on that day.
 */
@Injectable()
export class BillClaims {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditLog,
    private readonly payments: BillPayments,
    private readonly issues: IssuesService,
  ) {}

  /** A business's claims waiting for HashiNet, oldest first. */
  async waiting(businessId: string): Promise<BillClaimRecord[]> {
    const rows = await this.db.billClaim.findMany({
      where: { businessId, state: "waiting" },
      include: CLAIM_INCLUDE,
      orderBy: { createdAt: "asc" },
    });
    return rows.map((c) => ({
      id: c.id,
      invoiceNumber: c.invoice.number,
      amountTsh: c.amountTsh,
      from: c.account.name,
      reference: c.reference,
      paidOn: dateOf(c.paidOn),
      by: c.by?.user.name ?? null,
    }));
  }

  async claim(staff: Principal, invoiceId: string, body: unknown, now = new Date()): Promise<void> {
    const input = parseInput(claimInput, body);
    const businessId = staff.businessId;
    if (businessId === null) {
      throw new NotFoundException(apiError("NOT_FOUND", "There is no such invoice."));
    }
    if (input.paidOn > businessDayOf(now)) throw invalid({ paidOn: "can't be in the future" });
    await this.db.$transaction(async (tx) => {
      await lockBusiness(tx, businessId);
      const invoice = await tx.invoice.findFirst({
        where: { id: invoiceId, businessId },
        include: SETTLED_SELECT,
      });
      if (!invoice) throw new NotFoundException(apiError("NOT_FOUND", "There is no such invoice."));
      const left = leftOn(invoice);
      if (left === 0) throw new ConflictException(apiError("CONFLICT", "Nothing is owed on it."));
      if (await tx.billClaim.findFirst({ where: { invoiceId, state: "waiting" } })) {
        throw new ConflictException(
          apiError("CONFLICT", "HashiNet is already told about a payment on it."),
        );
      }
      if (input.amountTsh > left)
        throw invalid({ amountTsh: `is more than is owed: ${tsh(left)}` });
      const account = await tx.moneyAccount.findFirst({
        where: { id: input.accountId, businessId },
      });
      if (!account) throw invalid({ accountId: "isn't one of the business's accounts" });
      const claim = await tx.billClaim.create({
        data: {
          businessId,
          invoiceId,
          amountTsh: input.amountTsh,
          accountId: account.id,
          reference: input.reference,
          paidOn: new Date(`${input.paidOn}T00:00:00Z`),
          byId: staff.membershipId,
        },
      });
      await this.audit.record(
        staff,
        {
          action: "bill_claim.create",
          businessId,
          venueId: null,
          target: { type: "bill_claim", id: claim.id },
          change: {
            before: {},
            after: {
              invoice: invoice.number,
              amountTsh: input.amountTsh,
              from: account.name,
              reference: input.reference,
              paidOn: input.paidOn,
            },
          },
        },
        tx,
      );
    });
  }

  /** Confirms a claim once its money arrived: records the payment on its invoice, once. */
  async confirm(
    staff: Principal,
    claimId: string,
  ): Promise<{ businessId: string; amountTsh: number; invoices: string[] }> {
    const found = await this.db.billClaim.findUnique({ where: { id: claimId } });
    if (!found) throw new NotFoundException(apiError("NOT_FOUND", "There is no such claim."));
    return this.db.$transaction(async (tx) => {
      await lockBusiness(tx, found.businessId);
      // Read again under the lock, so two confirmations at once record it once.
      const claim = await tx.billClaim.findUniqueOrThrow({
        where: { id: claimId },
        include: { account: { select: { kind: true, name: true } } },
      });
      if (claim.state !== "waiting") {
        throw new ConflictException(apiError("CONFLICT", "It is already confirmed."));
      }
      const paid = await this.payments.recordLocked(
        tx,
        staff,
        {
          businessId: claim.businessId,
          invoiceId: claim.invoiceId,
          amountTsh: claim.amountTsh,
          receivedOn: dateOf(claim.paidOn),
          method: METHOD_OF[claim.account.kind],
          reference: claim.reference,
        },
        claim.accountId,
      );
      await tx.billClaim.update({
        where: { id: claim.id },
        data: {
          state: "confirmed",
          billPaymentId: paid.paymentId,
          confirmedById: staff.membershipId,
          confirmedAt: new Date(),
        },
      });
      await this.audit.record(
        staff,
        {
          action: "bill_claim.confirm",
          businessId: claim.businessId,
          venueId: null,
          target: { type: "bill_claim", id: claim.id },
          change: {
            before: { state: "waiting" },
            after: { state: "confirmed", amountTsh: claim.amountTsh, reference: claim.reference },
          },
        },
        tx,
      );
      return { businessId: claim.businessId, amountTsh: paid.amountTsh, invoices: paid.invoices };
    });
  }

  /**
   * A payment HashiNet recorded with no "I've paid": the business names the account it left, as the
   * claim would have, so its books take the money out of it on the day it arrived. Once.
   */
  async nameAccount(staff: Principal, paymentId: string, body: unknown): Promise<void> {
    const { accountId } = parseInput(nameInput, body);
    const businessId = staff.businessId;
    const missing = () =>
      new NotFoundException(apiError("NOT_FOUND", "There is no such payment to name."));
    if (businessId === null) throw missing();
    await this.db.$transaction(async (tx) => {
      await lockBusiness(tx, businessId);
      const payment = await tx.billPayment.findFirst({
        where: { id: paymentId, businessId, ...UNNAMED },
        select: { id: true, amountTsh: true },
      });
      if (!payment) throw missing();
      const account = await tx.moneyAccount.findFirst({ where: { id: accountId, businessId } });
      if (!account) throw invalid({ accountId: "isn't one of the business's accounts" });
      await tx.billPayment.update({ where: { id: payment.id }, data: { accountId: account.id } });
      await this.issues.resolve(
        { scope: "business", businessId },
        `payment:${payment.id}`,
        { reason: "named" },
        tx,
      );
      await this.audit.record(
        staff,
        {
          action: "bill_payment.account",
          businessId,
          venueId: null,
          target: { type: "bill_payment", id: payment.id },
          // Under `account`, which the audit log hides from whoever doesn't read the books.
          change: { before: {}, after: { amountTsh: payment.amountTsh, account: account.name } },
        },
        tx,
      );
    });
  }
}
