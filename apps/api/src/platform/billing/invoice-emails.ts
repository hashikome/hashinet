import type { CreditNoteRecord, InvoiceRecord } from "@hashinet/types";
import type { EmailMessage } from "../../core/email/email-sender.js";
import {
  BLANK,
  composeEmail,
  datelineOf,
  type EmailItem,
  type Letterhead,
} from "../../core/email/layout.js";
import { addDays } from "../../core/time/business-day.js";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "TSh 5,250". */
export const tsh = (n: number) => `TSh ${n.toLocaleString("en-US")}`;

/** "7 December 2026" from YYYY-MM-DD. */
export function longDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** "November 2026" from YYYY-MM. */
const monthName = (period: string) => longDay(`${period}-01`).replace(/^1 /, "");

/** What an invoice is for, in a sentence's words. */
export function invoiceSubject(invoice: InvoiceRecord): string {
  if (invoice.kind === "monthly_fees" && invoice.period) {
    return `HashiNet's fees for ${monthName(invoice.period)}`;
  }
  return invoice.kind === "site_slot"
    ? `${invoice.venueName ?? "Your venue"}'s extra site`
    : `${invoice.venueName ?? "Your venue"}'s onboarding`;
}

/** The billing page, where every invoice and how to pay it are. */
export const BILLING = "/billing";

/** Why an owner gets HashiNet's billing emails, which can't be stopped while they own it. */
export const ownerReason = (business: string) => `as the owner of ${business} on HashiNet.`;

/** An invoice as an item: its number, linked to Billing, over what it is for, its amount and its date. */
const invoiceItem = (invoice: InvoiceRecord, detail: string): EmailItem => ({
  name: invoice.number,
  link: BILLING,
  detail,
});

const PAY_WITH_NUMBER = "Use the invoice number as the reference when you pay.";

/** An invoice as issued, to the business's owner: what it is, how much, by when, and where to pay. */
export function invoiceEmail(
  to: string,
  invoice: InvoiceRecord,
  letterhead: Letterhead,
): EmailMessage {
  const what = invoiceSubject(invoice);
  const due = `due by ${longDay(invoice.dueOn)}`;
  return composeEmail(
    to,
    {
      ...BLANK,
      subject: `Invoice ${invoice.number}: ${what}`,
      preview: `${tsh(invoice.totalTsh)}, ${due}.`,
      dateline: datelineOf(new Date()),
      title: what,
      lead: [`${invoice.businessName}'s invoice is ready.`],
      items: [invoiceItem(invoice, `${tsh(invoice.totalTsh)} · ${due}`)],
      paragraphs: [[PAY_WITH_NUMBER]],
      action: { words: "See how to pay", link: BILLING },
      reason: ownerReason(invoice.businessName),
    },
    letterhead,
  );
}

/** An invoice voided, to the business's owner: which one, why, and that nothing is owed on it. */
export function voidEmail(
  to: string,
  invoice: InvoiceRecord,
  reason: string,
  letterhead: Letterhead,
): EmailMessage {
  return composeEmail(
    to,
    {
      ...BLANK,
      subject: `Invoice ${invoice.number} is void`,
      preview: "Nothing is owed on it.",
      dateline: datelineOf(new Date()),
      title: `Invoice ${invoice.number} is void`,
      lead: [`Nothing is owed on it. ${reason}`],
      items: [invoiceItem(invoice, `${invoiceSubject(invoice)} · ${tsh(invoice.totalTsh)} · void`)],
      paragraphs: [["It stays on ", { words: "Billing", link: BILLING }, ", marked void."]],
      reason: ownerReason(invoice.businessName),
    },
    letterhead,
  );
}

/** A credit note, to the business's owner: what it took off which invoice, why, and what is left. */
export function creditNoteEmail(
  to: string,
  invoice: InvoiceRecord,
  note: CreditNoteRecord,
  letterhead: Letterhead,
): EmailMessage {
  return composeEmail(
    to,
    {
      ...BLANK,
      subject: `Credit note ${note.number}: ${tsh(note.amountTsh)} off invoice ${invoice.number}`,
      preview: `${invoice.businessName} owes ${tsh(note.amountTsh)} less.`,
      dateline: datelineOf(new Date(note.issuedAt)),
      title: `${tsh(note.amountTsh)} off your ${invoiceSubject(invoice)}`,
      lead: [
        `HashiNet issued credit note ${note.number}, taking ${tsh(note.amountTsh)} off invoice ${invoice.number}. ${note.reason}`,
      ],
      items: [
        invoiceItem(
          invoice,
          `${invoiceSubject(invoice)} · ${tsh(invoice.totalTsh)} · ${note.dueAfterTsh > 0 ? `${tsh(note.dueAfterTsh)} still due` : "nothing due"}`,
        ),
      ],
      paragraphs: [
        [
          "The credit note is on ",
          { words: "Billing", link: BILLING },
          ", beside the invoice, as its own PDF.",
        ],
      ],
      reason: ownerReason(invoice.businessName),
    },
    letterhead,
  );
}

/** What a business owes, invoice by invoice, to its owner: on request, or on a due date left unpaid. */
export function reminderEmail(
  to: string,
  owed: InvoiceRecord[],
  letterhead: Letterhead,
): EmailMessage {
  const total = owed.reduce((sum, i) => sum + i.dueTsh, 0);
  const name = owed[0]?.businessName ?? "Your business";
  const overdue = owed.filter((i) => i.state === "overdue").length;
  const count = (n: number) => (n === 1 ? "One invoice is" : `${n} invoices are`);
  return composeEmail(
    to,
    {
      ...BLANK,
      subject: `${name} owes HashiNet ${tsh(total)}`,
      preview: owed.map((i) => i.number).join(", "),
      dateline: datelineOf(new Date()),
      title: `${name} owes HashiNet ${tsh(total)}`,
      lead: [overdue > 0 ? `${count(overdue)} overdue.` : `${count(owed.length)} due.`],
      items: owed.map((i) =>
        invoiceItem(
          i,
          `${invoiceSubject(i)} · ${tsh(i.dueTsh)} · ${i.state === "overdue" ? `overdue since ${longDay(addDays(i.dueOn, 1))}` : `due by ${longDay(i.dueOn)}`}`,
        ),
      ),
      paragraphs: [
        [
          `${PAY_WITH_NUMBER} If you've paid already, thank you: it shows once HashiNet records it.`,
        ],
      ],
      action: { words: "See how to pay", link: BILLING },
      reason: ownerReason(name),
    },
    letterhead,
  );
}
