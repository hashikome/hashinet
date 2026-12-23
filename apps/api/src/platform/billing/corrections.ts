import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { z } from "zod";
import { bookedFor, closedMonths, monthKey, monthWords } from "../../books/months/closed.js";
import type { Principal } from "../../core/access/principal.js";
import { AuditLog } from "../../core/audit/audit-log.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { apiError } from "../../core/http/error-envelope.js";
import { oneLine } from "../../core/http/validation.js";
import { dateOf } from "../../core/time/business-day.js";
import { IssuesService } from "../issues/issues.service.js";
import type { BillSettled } from "./access-emails.js";
import { lockBusiness } from "./business-lock.js";
import { creditNoteEmail, tsh } from "./invoice-emails.js";
import { INVOICE_INCLUDE, invoiceRecord } from "./invoice-record.js";
import { leftOn, paidOf } from "./invoice-state.js";
import { documentNumber, Invoices } from "./invoices.js";
import { OwnerMail } from "./owner-mail.js";
import { chargesSettled } from "./payments.js";

/**
 * Why, as the owner reads it in their email and on the PDF: one line, however it was typed, ending
 * as a sentence does (room is left for the full stop it may need).
 */
const reason = z
  .string()
  .transform((v) => v.replace(/\s+/g, " "))
  .pipe(oneLine(239).min(1, "is needed: its owner reads it"))
  .transform((v) => (/[.!?]$/.test(v) ? v : `${v}.`));

export const voidInput = z.object({ reason });
export const creditNoteInput = z.object({
  amountTsh: z
    .number("must be a number")
    .int("must be whole shillings")
    .positive("must be above zero"),
  reason,
});

const notFound = () => new NotFoundException(apiError("NOT_FOUND", "There is no such invoice."));
const refused = (message: string) => new ConflictException(apiError("CONFLICT", message));

/**
 * How HashiNet's admins and managers correct an issued invoice, which is never edited or deleted
 * (ADR-0013, 6): void a month's fees issued in error, with nothing paid or credited on it, or issue
 * a credit note taking up to what is left off any invoice. Each holds the business as a payment
 * does, is audited, and tells its owners why; the caller then brings the bill issue, service access
 * and what a charge buys in step.
 */
@Injectable()
export class InvoiceCorrections {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditLog,
    private readonly issues: IssuesService,
    private readonly invoices: Invoices,
    private readonly ownerMail: OwnerMail,
  ) {}

  /** Voids a month's fees; returns its business, and what settled it for the owner's email. */
  async void(
    staff: Principal,
    id: string,
    input: z.infer<typeof voidInput>,
  ): Promise<{ businessId: string; settled: BillSettled }> {
    const voided = await this.db.$transaction(async (tx) => {
      const found = await tx.invoice.findUnique({ where: { id }, select: { businessId: true } });
      if (!found) throw notFound();
      await lockBusiness(tx, found.businessId);
      const invoice = await tx.invoice.findUniqueOrThrow({
        where: { id },
        include: INVOICE_INCLUDE,
      });
      // The rule is the record's (`correctable.void`); the refusal says which part of it failed.
      if (!invoiceRecord(invoice, new Date()).correctable.void) {
        throw refused(
          invoice.voidedAt
            ? "It is void already."
            : invoice.kind !== "monthly_fees"
              ? "A one-off charge isn't voided: change its package, remove its site, or credit it."
              : paidOf(invoice) > 0
                ? "Payment has come in on it; credit it instead."
                : "It has a credit note; credit the rest instead.",
        );
      }
      // The business closed the month it counts in: voiding it would change that month's books.
      if (invoice.period !== null) {
        const closed = await closedMonths(tx, invoice.businessId);
        const counts = monthKey(bookedFor(closed, dateOf(invoice.period), invoice.issuedAt));
        if (closed.has(counts)) {
          throw refused(`The business closed ${monthWords(counts)}: credit it instead.`);
        }
      }
      const row = await this.invoices.void(tx, id, input.reason, staff.membershipId);
      await this.audit.record(
        staff,
        {
          action: "billing.invoice.void",
          businessId: row.businessId,
          venueId: null,
          target: { type: "invoice", id },
          change: {
            before: { number: row.number, totalTsh: row.totalTsh },
            after: { state: "void", reason: input.reason },
          },
        },
        tx,
      );
      return row;
    });
    // The bill issue follows with service access, in the caller.
    await this.invoices.emailOwners(voided);
    return {
      businessId: voided.businessId,
      settled: { by: "correction", what: `Invoice ${voided.number} is void` },
    };
  }

  /** Issues a credit note on an invoice; returns its business, and what settled it. */
  async credit(
    staff: Principal,
    id: string,
    input: z.infer<typeof creditNoteInput>,
  ): Promise<{ businessId: string; settled: BillSettled }> {
    const now = new Date();
    const { invoice, note } = await this.db.$transaction(async (tx) => {
      const found = await tx.invoice.findUnique({ where: { id }, select: { businessId: true } });
      if (!found) throw notFound();
      await lockBusiness(tx, found.businessId);
      const row = await tx.invoice.findUniqueOrThrow({ where: { id }, include: INVOICE_INCLUDE });
      if (row.voidedAt) throw refused("It is void: nothing is owed on it.");
      const left = leftOn(row);
      if (left <= 0) throw refused("Nothing is left to credit on it.");
      if (input.amountTsh > left) {
        throw new BadRequestException(
          apiError("VALIDATION_FAILED", "Check the highlighted fields.", {
            amountTsh: `is more than is left on it: ${tsh(left)}`,
          }),
        );
      }
      const note = await tx.creditNote.create({
        data: {
          number: await documentNumber(tx, "credit_note_number_seq", "CN", now),
          businessId: row.businessId,
          invoiceId: id,
          amountTsh: input.amountTsh,
          reason: input.reason,
          issuedAt: now,
          issuedById: staff.membershipId,
        },
      });
      // Cleared by it, a one-off charge counts as paid: a venue's setup can be scheduled.
      if (input.amountTsh === left) await chargesSettled(this.issues, staff, [row], tx);
      await this.audit.record(
        staff,
        {
          action: "billing.credit_note.create",
          businessId: row.businessId,
          venueId: null,
          target: { type: "credit_note", id: note.id },
          change: {
            before: { invoice: row.number, dueTsh: left },
            after: {
              number: note.number,
              amountTsh: note.amountTsh,
              dueTsh: left - note.amountTsh,
              reason: input.reason,
            },
          },
        },
        tx,
      );
      const invoice = await tx.invoice.findUniqueOrThrow({
        where: { id },
        include: INVOICE_INCLUDE,
      });
      return { invoice, note };
    });
    const record = invoiceRecord(invoice, now);
    const noteRecord = record.creditNotes.find((c) => c.id === note.id);
    if (noteRecord) {
      await this.ownerMail.send(invoice.businessId, (to, letterhead) =>
        creditNoteEmail(to, record, noteRecord, letterhead),
      );
    }
    return {
      businessId: invoice.businessId,
      settled: {
        by: "correction",
        what: `Credit note ${note.number} took ${tsh(note.amountTsh)} off invoice ${invoice.number}`,
      },
    };
  }
}
