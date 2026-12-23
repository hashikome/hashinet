import { BILL_PAYMENT_METHODS } from "@hashinet/types";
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
import { oneLine } from "../../core/http/validation.js";
import { businessDayOf } from "../../core/time/business-day.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { IssuesService } from "../issues/issues.service.js";
import { packageKey } from "../onboarding/begin.js";
import { lockBusiness } from "./business-lock.js";
import { tsh } from "./invoice-emails.js";
import { leftOn, SETTLED_SELECT } from "./invoice-state.js";

export const recordPaymentInput = z.object({
  businessId: z.uuid(),
  invoiceId: z.uuid().nullable(),
  amountTsh: z
    .number("must be a number")
    .int("must be whole shillings")
    .positive("must be above zero"),
  receivedOn: z.iso.date("must be a date"),
  method: z.enum(BILL_PAYMENT_METHODS),
  reference: oneLine(80).transform((v) => (v === "" ? null : v)),
});

const invalid = (field: string, message: string) =>
  new BadRequestException(
    apiError("VALIDATION_FAILED", "Check the highlighted fields.", { [field]: message }),
  );

/**
 * One-off charges just settled in full, by a payment or a credit note: a venue's package says so on
 * its issue, and its setup can be scheduled (ADR-0013, 6).
 */
export async function chargesSettled(
  issues: IssuesService,
  staff: Principal,
  invoices: { kind: string; venueId: string | null; totalTsh: number }[],
  tx: Prisma.TransactionClient,
): Promise<void> {
  for (const invoice of invoices) {
    if (invoice.kind !== "onboarding" || invoice.venueId === null) continue;
    const open = await tx.issue.findFirst({
      where: { key: packageKey(invoice.venueId), status: "open" },
      select: { id: true },
    });
    if (!open) continue;
    await issues.step(
      staff,
      packageKey(invoice.venueId),
      { step: "paid", amountTsh: invoice.totalTsh },
      { anyone: true },
      tx,
    );
  }
}

/**
 * Money a business paid HashiNet, recorded as it arrived (ADR-0013, 6), by HashiNet's admin or a
 * manager. Recorded on an invoice it settles that invoice; recorded on the business, the oldest
 * first (owner, 26 November 2026). Never more than is owed, so nothing is left unaccounted for.
 */
@Injectable()
export class BillPayments {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditLog,
    private readonly issues: IssuesService,
  ) {}

  /** Records it, oldest bill first; returns what it settled, for the owner's email. */
  async record(
    staff: Principal,
    input: z.infer<typeof recordPaymentInput>,
  ): Promise<{ amountTsh: number; invoices: string[] }> {
    return this.db.$transaction(async (tx) => {
      // One payment at a time for a business, so two at once can't settle the same amount twice.
      const locked = await lockBusiness(tx, input.businessId);
      if (!locked) throw new NotFoundException(apiError("NOT_FOUND", "There is no such business."));
      const paid = await this.recordLocked(tx, staff, input, null);
      // With no "I've paid" to say where it left from, the business names the account, or its books
      // never show the money leaving.
      await this.issues.open(
        {
          scope: "business",
          businessId: input.businessId,
          kind: "payment_account",
          key: `payment:${paid.paymentId}`,
          venueId: null,
          routerId: null,
          holderId: null,
          cause: null,
        },
        tx,
      );
      return { amountTsh: paid.amountTsh, invoices: paid.invoices };
    });
  }

  /**
   * Records it inside a transaction that already holds the business's lock (a claim's Confirm too),
   * with the business's account it left when a claim says so (`accountId`), or none yet.
   */
  async recordLocked(
    tx: Prisma.TransactionClient,
    staff: Principal,
    input: z.infer<typeof recordPaymentInput>,
    accountId: string | null,
  ): Promise<{ amountTsh: number; invoices: string[]; paymentId: string }> {
    if (input.receivedOn > businessDayOf(new Date())) {
      throw invalid("receivedOn", "can't be in the future");
    }

    const invoices = await tx.invoice.findMany({
      where: { businessId: input.businessId, voidedAt: null },
      include: SETTLED_SELECT,
      orderBy: [{ dueOn: "asc" }, { issuedAt: "asc" }],
    });
    const owing = invoices.map((i) => ({ ...i, left: leftOn(i) })).filter((i) => i.left > 0);

    let targets = owing;
    if (input.invoiceId !== null) {
      const one = invoices.find((i) => i.id === input.invoiceId);
      if (!one) throw new NotFoundException(apiError("NOT_FOUND", "There is no such invoice."));
      targets = owing.filter((i) => i.id === input.invoiceId);
      if (targets.length === 0) throw new ConflictException(apiError("CONFLICT", "It is paid."));
    }
    const owed = targets.reduce((sum, i) => sum + i.left, 0);
    if (owed === 0) throw new ConflictException(apiError("CONFLICT", "Nothing is owed."));
    if (input.amountTsh > owed) {
      throw invalid("amountTsh", `is more than is owed: ${tsh(owed)}`);
    }

    let left = input.amountTsh;
    const parts: { invoice: (typeof targets)[number]; amountTsh: number }[] = [];
    for (const invoice of targets) {
      if (left === 0) break;
      const part = Math.min(left, invoice.left);
      parts.push({ invoice, amountTsh: part });
      left -= part;
    }
    const payment = await tx.billPayment.create({
      data: {
        businessId: input.businessId,
        amountTsh: input.amountTsh,
        receivedOn: new Date(`${input.receivedOn}T00:00:00Z`),
        method: input.method,
        reference: input.reference,
        recordedById: staff.membershipId,
        accountId,
        allocations: {
          create: parts.map((p) => ({ invoiceId: p.invoice.id, amountTsh: p.amountTsh })),
        },
      },
    });

    await chargesSettled(
      this.issues,
      staff,
      parts.filter((p) => p.amountTsh >= p.invoice.left).map((p) => p.invoice),
      tx,
    );

    await this.audit.record(
      staff,
      {
        action: "billing.payment",
        businessId: input.businessId,
        venueId: null,
        target: { type: "bill_payment", id: payment.id },
        change: {
          before: {},
          after: {
            amountTsh: input.amountTsh,
            method: input.method,
            receivedOn: input.receivedOn,
            settles: parts.map((p) => p.invoice.number).join(", "),
          },
        },
      },
      tx,
    );
    return {
      amountTsh: input.amountTsh,
      invoices: parts.map((p) => p.invoice.number),
      paymentId: payment.id,
    };
  }
}
