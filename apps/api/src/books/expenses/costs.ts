import type { CostCategory, CostGroup, ExpenseLine, ExpenseStatus } from "@hashinet/types";
import { dateOf, monthEnd } from "../../core/time/business-day.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { INVOICE_INCLUDE } from "../../platform/billing/invoice-record.js";
import { invoiceSummary } from "../../platform/billing/invoice-state.js";
import { bookedFor, monthKey } from "../months/closed.js";

/** The group each category adds up in (business-money.md, 5): investment stays out of profit. */
export const GROUP_OF: Record<CostCategory, CostGroup> = {
  hashinet_fees: "direct",
  sms_credits: "direct",
  labour: "overheads",
  utilities: "overheads",
  internet: "overheads",
  rent: "overheads",
  transport: "overheads",
  general: "overheads",
  loan_interest: "finance",
  buildings_equipment: "investment",
};

const MONTH_NAME = new Intl.DateTimeFormat("en-GB", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

type InvoiceRow = Prisma.InvoiceGetPayload<{ include: typeof INVOICE_INCLUDE }>;

/** A HashiNet line's status: void once voided, else as its invoice stands. */
function statusOf(voided: boolean, settled: boolean, overdue: boolean): ExpenseStatus {
  if (voided) return "void";
  if (settled) return "paid";
  return overdue ? "overdue" : "due";
}

/**
 * One of HashiNet's invoices as lines of the books, derived and never copied: a month's fees are a
 * direct cost of that month, an extra site a fee, a router's setup equipment (an investment). What a
 * credit note took off is not a cost: it comes off the invoice's own line, or, issued after the month
 * that line counts in was closed, it is a line of its own in the month it was issued, recorded late. A
 * void invoice is nothing, unless it was voided after its month was closed: then the month keeps it, and
 * the void takes it back in the month it was voided, as a line of its own.
 */
export function hashinetLines(
  row: InvoiceRow,
  closed: Map<string, Date>,
  now: Date,
): ExpenseLine[] {
  const summary = invoiceSummary(row, now);
  const category: CostCategory =
    row.kind === "onboarding" ? "buildings_equipment" : "hashinet_fees";
  const venue =
    row.kind === "monthly_fees" || row.venueId === null || row.venue === null
      ? null
      : { id: row.venueId, name: row.venue.name };
  const at = venue ? `, ${venue.name}` : "";
  let what = `Extra site${at}`;
  if (row.kind === "monthly_fees" && row.period !== null)
    what = `${MONTH_NAME.format(row.period)} fees`;
  else if (row.kind === "onboarding") what = `Router setup${at}`;
  const settled = summary.state === "paid" || summary.state === "credited";
  // A month's fees belong to that month; anything else to the day it was issued.
  const on =
    row.kind === "monthly_fees" && row.period !== null
      ? monthEnd(monthKey(dateOf(row.period)))
      : dateOf(row.issuedAt);
  // Issued after its month was closed, it counts in the month it was issued; so does a credit note.
  const bookedOn = bookedFor(closed, on, row.issuedAt);
  const creditedTsh = row.creditNotes.reduce((sum, c) => sum + c.amountTsh, 0);
  const takenBack = [
    ...row.creditNotes.map((c) => ({
      id: c.id,
      status: "credited" as const,
      what: `Credit note ${c.number} on ${row.number}`,
      amountTsh: c.amountTsh,
      bookedOn: bookedFor(closed, on, c.issuedAt),
    })),
    ...(row.voidedAt === null
      ? []
      : [
          {
            id: `${row.id}-void`,
            status: "void" as const,
            what: `${row.number} voided`,
            amountTsh: row.totalTsh - creditedTsh,
            bookedOn: bookedFor(closed, on, row.voidedAt),
          },
        ]),
  ];
  const inLine = takenBack.filter((c) => monthKey(c.bookedOn) === monthKey(bookedOn));
  const late = takenBack.filter((c) => monthKey(c.bookedOn) !== monthKey(bookedOn));
  // Voided in the month it counts in, it is nothing.
  if (row.voidedAt !== null && late.length === 0) return [];
  const credited = inLine.reduce((sum, c) => sum + c.amountTsh, 0);
  const line: ExpenseLine = {
    id: row.id,
    on,
    bookedOn,
    recordedLate: monthKey(bookedOn) !== monthKey(on),
    what: `${what} · ${row.number}`,
    category,
    group: GROUP_OF[category],
    venue,
    amountTsh: row.totalTsh - credited,
    leftTsh: row.voidedAt === null ? summary.dueTsh : 0,
    status: statusOf(row.voidedAt !== null, settled, summary.state === "overdue"),
    paidFrom: settled ? { kind: "hashinet" } : null,
    owedTo: "HashiNet",
    invoiceNo: row.number,
    dueOn: summary.dueOn,
    hashinet: true,
    fixable: false,
    voidable: false,
    corrected: null,
    payments: [],
  };
  return [
    line,
    ...late.map(
      (c): ExpenseLine => ({
        ...line,
        id: c.id,
        // It belongs where the invoice does, and counts when it was issued or voided.
        bookedOn: c.bookedOn,
        recordedLate: true,
        what: c.what,
        status: c.status,
        amountTsh: -c.amountTsh,
        leftTsh: 0,
        paidFrom: null,
        dueOn: null,
      }),
    ),
  ];
}
