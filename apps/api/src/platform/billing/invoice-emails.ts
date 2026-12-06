import type { InvoiceRecord } from "@hashinet/types";
import type { EmailMessage } from "../../core/email/email-sender.js";
import { BLANK, composeEmail, type EmailItem, type Letterhead } from "../../core/email/layout.js";
import { BUSINESS_TIME_ZONE } from "../../core/time/business-day.js";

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

/** "Tuesday 1 December 2026": the business day an email is about, over its headline. */
export function datelineOf(instant: Date): string {
  const part = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: BUSINESS_TIME_ZONE,
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    })
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
  return `${part.weekday} ${part.day} ${part.month} ${part.year}`;
}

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

/** An unpaid invoice withdrawn, to the business's owner: which one, why, and that nothing is owed on it. */
export function cancelledEmail(
  to: string,
  invoice: InvoiceRecord,
  reason: string,
  letterhead: Letterhead,
): EmailMessage {
  return composeEmail(
    to,
    {
      ...BLANK,
      subject: `Invoice ${invoice.number} is cancelled`,
      preview: "Nothing is owed on it.",
      dateline: datelineOf(new Date()),
      title: `Invoice ${invoice.number} is cancelled`,
      lead: [`Nothing is owed on it. ${reason}`],
      items: [
        invoiceItem(invoice, `${invoiceSubject(invoice)} · ${tsh(invoice.totalTsh)} · cancelled`),
      ],
      paragraphs: [["It stays on ", { words: "Billing", link: BILLING }, ", marked cancelled."]],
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
          `${invoiceSubject(i)} · ${tsh(i.dueTsh)} · ${i.state === "overdue" ? "overdue since" : "due by"} ${longDay(i.dueOn)}`,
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
