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
import { IssuesService } from "../issues/issues.service.js";
import { lockBusiness } from "./business-lock.js";
import { creditNoteEmail, tsh } from "./invoice-emails.js";
import { creditedOf, leftOn, paidOf } from "./invoice-state.js";
import { INVOICE_INCLUDE, invoiceRecord } from "./invoice-record.js";
import { Invoices } from "./invoices.js";
import { OwnerMail } from "./owner-mail.js";
import { chargesSettled } from "./payments.js";

/** Why, as the owner reads it in their email and on the PDF: one line, however it was typed. */
const reason = z
  .string()
  .transform((v) => v.replace(/\s+/g, " "))
  .pipe(oneLine(240).min(1, "is needed: its owner reads it"));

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

  /** Voids a month's fees; returns its business. */
  async void(staff: Principal, id: string, input: z.infer<typeof voidInput>): Promise<string> {
    const voided = await this.db.$transaction(async (tx) => {
      const found = await tx.invoice.findUnique({ where: { id }, select: { businessId: true } });
      if (!found) throw notFound();
      await lockBusiness(tx, found.businessId);
      const invoice = await tx.invoice.findUniqueOrThrow({
        where: { id },
        include: INVOICE_INCLUDE,
      });
      if (invoice.voidedAt) throw refused("It is void already.");
      if (invoice.kind !== "monthly_fees") {
        throw refused(
          "A one-off charge isn't voided: change its package, remove its site, or credit it.",
        );
      }
      if (paidOf(invoice) > 0) throw refused("Payment has come in on it; credit it instead.");
      if (creditedOf(invoice) > 0) throw refused("It has a credit note; credit the rest instead.");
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
    await this.invoices.chargeChanged(voided.businessId, voided);
    return voided.businessId;
  }

  /** Issues a credit note on an invoice; returns its business. */
  async credit(
    staff: Principal,
    id: string,
    input: z.infer<typeof creditNoteInput>,
  ): Promise<string> {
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
      const [next] = await tx.$queryRaw<
        { n: bigint }[]
      >`SELECT nextval('credit_note_number_seq') AS n`;
      const note = await tx.creditNote.create({
        data: {
          number: `CN-${businessDayOf(now).slice(0, 7)}-${String(next?.n ?? 0).padStart(4, "0")}`,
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
    return invoice.businessId;
  }
}
