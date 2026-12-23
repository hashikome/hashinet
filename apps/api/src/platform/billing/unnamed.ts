import type { UnnamedPayment } from "@hashinet/types";
import { dateOf } from "../../core/time/business-day.js";

/**
 * A payment HashiNet recorded with no "I've paid" whose account the business hasn't named yet: the one
 * rule naming, the money view, Bills to pay and its issue read.
 */
export const UNNAMED = { accountId: null, claim: null } as const;

/** What a payment's facts are read with, for `unnamedPayment`. */
export const UNNAMED_SELECT = {
  id: true,
  amountTsh: true,
  receivedOn: true,
  reference: true,
  allocations: { select: { invoice: { select: { number: true } } } },
} as const;

export function unnamedPayment(p: {
  id: string;
  amountTsh: number;
  receivedOn: Date;
  reference: string | null;
  allocations: { invoice: { number: string } }[];
}): UnnamedPayment {
  return {
    paymentId: p.id,
    invoices: p.allocations.map((a) => a.invoice.number).sort(),
    amountTsh: p.amountTsh,
    receivedOn: dateOf(p.receivedOn),
    reference: p.reference,
  };
}
