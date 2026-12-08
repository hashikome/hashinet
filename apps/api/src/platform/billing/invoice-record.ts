import type { InvoiceLineRecord, InvoiceRecord } from "@hashinet/types";
import { dateOf } from "../../core/time/business-day.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { invoiceSummary } from "./invoice-state.js";

export const INVOICE_INCLUDE = {
  business: { select: { name: true } },
  venue: { select: { name: true } },
  lines: { orderBy: { position: "asc" } },
  allocations: {
    include: {
      payment: { select: { receivedOn: true, method: true, reference: true, createdAt: true } },
    },
    orderBy: { payment: { receivedOn: "asc" } },
  },
  creditNotes: { orderBy: { issuedAt: "asc" } },
} as const satisfies Prisma.InvoiceInclude;
export type InvoiceRow = Prisma.InvoiceGetPayload<{ include: typeof INVOICE_INCLUDE }>;

/** What was left on an invoice once a credit note issued at `at` took its part: money and credits by then. */
function dueAfter(row: InvoiceRow, at: Date): number {
  const paid = row.allocations
    .filter((a) => a.payment.createdAt <= at)
    .reduce((sum, a) => sum + a.amountTsh, 0);
  const credited = row.creditNotes
    .filter((c) => c.issuedAt <= at)
    .reduce((sum, c) => sum + c.amountTsh, 0);
  return row.totalTsh - paid - credited;
}

export function invoiceRecord(row: InvoiceRow, now: Date): InvoiceRecord {
  const summary = invoiceSummary(row, now);
  const lines: InvoiceLineRecord[] = row.lines.map((l) => ({
    label: l.label,
    venueId: l.venueId,
    onboardingKind: l.onboardingKind,
    netSalesTsh: l.netSalesTsh,
    servedBp: l.servedBp,
    minimumTsh: l.minimumTsh,
    amountTsh: l.amountTsh,
  }));
  return {
    id: row.id,
    number: row.number,
    businessId: row.businessId,
    businessName: row.business.name,
    kind: row.kind,
    period: row.period === null ? null : dateOf(row.period).slice(0, 7),
    venueName: row.kind === "monthly_fees" ? null : (row.venue?.name ?? null),
    issuedAt: row.issuedAt.toISOString(),
    totalTsh: row.totalTsh,
    ...summary,
    correctable: {
      void:
        row.kind === "monthly_fees" &&
        row.voidedAt === null &&
        summary.paidTsh === 0 &&
        summary.creditedTsh === 0,
      credit: summary.dueTsh > 0,
    },
    voided:
      row.voidedAt === null
        ? null
        : { at: row.voidedAt.toISOString(), reason: row.voidReason ?? "" },
    lines,
    payments: row.allocations.map((a) => ({
      receivedOn: dateOf(a.payment.receivedOn),
      method: a.payment.method,
      reference: a.payment.reference,
      amountTsh: a.amountTsh,
    })),
    creditNotes: row.creditNotes.map((c) => ({
      id: c.id,
      number: c.number,
      invoiceId: row.id,
      invoiceNumber: row.number,
      issuedAt: c.issuedAt.toISOString(),
      amountTsh: c.amountTsh,
      reason: c.reason,
      dueAfterTsh: dueAfter(row, c.issuedAt),
    })),
  };
}
