import type { InvoiceState } from "@hashinet/types";
import { businessDayOf, dateOf } from "../../core/time/business-day.js";

/** What settles an invoice, selected wherever what is left on it is read (ADR-0013, 6). */
export const SETTLED_SELECT = {
  allocations: { select: { amountTsh: true } },
  creditNotes: { select: { amountTsh: true } },
} as const;

type Amounts = { amountTsh: number }[];

/** Money paid towards an invoice: the sum of its allocations. */
export const paidOf = (invoice: { allocations: Amounts }) =>
  invoice.allocations.reduce((sum, a) => sum + a.amountTsh, 0);

/** What its credit notes took off an invoice. */
export const creditedOf = (invoice: { creditNotes: Amounts }) =>
  invoice.creditNotes.reduce((sum, c) => sum + c.amountTsh, 0);

/** What is left on an invoice: its total less money and credits; nothing once it is void. */
export const leftOn = (invoice: {
  totalTsh: number;
  voidedAt: Date | null;
  allocations: Amounts;
  creditNotes: Amounts;
}) => (invoice.voidedAt ? 0 : invoice.totalTsh - paidOf(invoice) - creditedOf(invoice));

/** Paid in full once nothing is left, whether by money, credit notes or both. */
export const settled = (invoice: {
  allocations: Amounts;
  creditNotes: Amounts;
  totalTsh: number;
}) => paidOf(invoice) + creditedOf(invoice) >= invoice.totalTsh;

/**
 * Where an invoice stands on `today`: settled by money (paid) or by credit notes alone (credited),
 * or overdue once its due date has passed with anything left, whatever came in (ADR-0013, 6).
 */
export function invoiceState(
  totalTsh: number,
  paidTsh: number,
  creditedTsh: number,
  dueOn: string,
  today: string,
): InvoiceState {
  if (paidTsh + creditedTsh >= totalTsh) return paidTsh > 0 ? "paid" : "credited";
  if (today > dueOn) return "overdue";
  return paidTsh > 0 ? "part_paid" : "due";
}

/** An invoice's money as of `now`: what was paid and credited, what is left, and where it stands. */
export function invoiceSummary(
  invoice: {
    totalTsh: number;
    dueOn: Date;
    voidedAt: Date | null;
    allocations: Amounts;
    creditNotes: Amounts;
  },
  now: Date,
) {
  const due = dateOf(invoice.dueOn);
  const paidTsh = paidOf(invoice);
  const creditedTsh = creditedOf(invoice);
  return {
    paidTsh,
    creditedTsh,
    dueTsh: leftOn(invoice),
    dueOn: due,
    state: invoice.voidedAt
      ? ("void" as const)
      : invoiceState(invoice.totalTsh, paidTsh, creditedTsh, due, businessDayOf(now)),
  };
}
