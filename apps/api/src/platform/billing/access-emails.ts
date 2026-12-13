import type { ServiceAccess, ServiceAccessReason } from "@hashinet/types";
import { sellingStopped } from "../../core/access/service-pause.js";
import type { EmailMessage } from "../../core/email/email-sender.js";
import {
  BLANK,
  composeEmail,
  datelineOf,
  type EmailBody,
  type Letterhead,
} from "../../core/email/layout.js";
import type { AccessByBills } from "./access-rule.js";
import { BILLING, longDay, ownerReason, tsh } from "./invoice-emails.js";

/** What each state means for the business, in its owner's words. */
const MEANS: Record<ServiceAccess, string> = {
  enabled: "Everything works as usual.",
  grace_period: "Everything works as usual for now.",
  read_only:
    "You can sign in and look, but nobody can sell new vouchers, at the counter or on the portal, and packages and prices stay as they are. Vouchers already sold keep working.",
  suspended:
    "The portal takes no new vouchers. Guests online keep their time until it ends. Sign in to see why and how to get it back.",
};

/**
 * What just settled a business's bill, for the owner's email: money, or a void or credit note, said
 * as a sentence ("Invoice INV-2026-12-0001 is void").
 */
export type BillSettled =
  | { by: "payment"; amountTsh: number; invoices: string[] }
  | { by: "correction"; what: string };

/** "A, B and C". */
function listed(items: string[]): string {
  if (items.length < 2) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** What a payment paid and the invoices it settled, oldest first. */
const paidWhat = (s: { amountTsh: number; invoices: string[] }) =>
  `HashiNet recorded your payment of ${tsh(s.amountTsh)} for ${listed(s.invoices)}`;

const REASON: Record<ServiceAccessReason, string> = {
  payment_overdue: "a payment is overdue",
  payment_received: "your payment was received",
  bill_corrected: "your bill was corrected",
  payment_arranged: "a payment was arranged",
  policy_violation: "HashiNet's terms were broken",
  customer_request: "you asked for it",
  contract_ended: "the contract ended",
  issue_resolved: "the issue was resolved",
  other: "HashiNet's team changed it",
};

const PAY = { words: "See how to pay", link: BILLING } as const;
const ON_BILLING = ["Your invoices are on ", { words: "Billing", link: BILLING }, "."] as const;

/** One owner's email about their business's service: dated today, signed for its owner. */
function serviceEmail(
  to: string,
  business: string,
  body: Omit<EmailBody, "dateline" | "reason">,
  letterhead: Letterhead,
): EmailMessage {
  return composeEmail(
    to,
    { ...body, dateline: datelineOf(new Date()), reason: ownerReason(business) },
    letterhead,
  );
}

/**
 * By its bills: overdue, selling paused, or back to normal; or its hold by HashiNet's team ended,
 * and it follows its bills again.
 */
export function accessByBillsEmail(
  to: string,
  business: string,
  step: {
    from: ServiceAccess;
    holdEnded: boolean;
    byBills: AccessByBills;
    /** What settled it, when the caller knows: a payment, or a void or credit note. */
    settled: BillSettled | null;
  },
  letterhead: Letterhead,
): EmailMessage {
  const { byBills } = step;
  const ended = `HashiNet's hold on ${business}'s service has ended, so it follows its bills again.`;
  if (byBills.access === "enabled") {
    if (step.holdEnded) {
      return serviceEmail(
        to,
        business,
        {
          ...BLANK,
          subject: `${business}'s service is back to normal`,
          preview: "It follows its bills again.",
          title: `${business}'s service is back to normal`,
          lead: [`${ended} ${MEANS.enabled}`],
        },
        letterhead,
      );
    }
    // Settled: by money it is paid; by a void or credit note it says which. Selling comes back
    // if it had paused; otherwise nothing is overdue.
    const what = step.settled?.by === "correction" ? step.settled.what : null;
    const paid =
      step.settled?.by === "payment" ? paidWhat(step.settled) : "HashiNet recorded your payment";
    const why = what ?? paid;
    if (sellingStopped(step.from)) {
      return serviceEmail(
        to,
        business,
        {
          ...BLANK,
          subject: `${business} can sell again`,
          preview: `${why}.`,
          title: `${business} can sell again`,
          lead: [
            `${why}, so ${business} is back to normal: selling, packages and prices work as usual.`,
          ],
          paragraphs: [ON_BILLING],
        },
        letterhead,
      );
    }
    return serviceEmail(
      to,
      business,
      what === null
        ? {
            ...BLANK,
            subject: "Your bill to HashiNet is paid",
            preview: `Nothing is overdue for ${business}.`,
            title: "Your bill is paid",
            lead: [`Thank you: ${paid}, and nothing is overdue for ${business}.`],
            paragraphs: [ON_BILLING],
          }
        : {
            ...BLANK,
            subject: `Nothing is overdue for ${business}`,
            preview: `${why}.`,
            title: "Nothing is overdue",
            lead: [`${why}, so nothing is overdue for ${business}.`],
            paragraphs: [ON_BILLING],
          },
      letterhead,
    );
  }
  const owed = `${business}'s bill of ${tsh(byBills.overdueTsh)} has been overdue since ${longDay(byBills.overdueSince)}`;
  const first = step.holdEnded ? [[ended]] : [];
  if (byBills.access === "read_only") {
    return serviceEmail(
      to,
      business,
      {
        ...BLANK,
        subject: `Selling is paused at ${business}`,
        preview: `Pay ${tsh(byBills.overdueTsh)} and selling comes back.`,
        title: `Selling is paused at ${business}`,
        lead: [`${owed}, so selling is paused until it is paid.`],
        paragraphs: [
          ...first,
          [MEANS.read_only],
          ["Pay it and selling comes back once HashiNet records your payment."],
        ],
        action: PAY,
      },
      letterhead,
    );
  }
  return serviceEmail(
    to,
    business,
    {
      ...BLANK,
      subject: "Your bill to HashiNet is overdue",
      preview: byBills.pausesOn
        ? `Pay by ${longDay(byBills.pausesOn)} to keep selling.`
        : "Everything works as usual for now.",
      title: "Your bill is overdue",
      lead: [`${owed}.`],
      paragraphs: [
        ...first,
        [
          byBills.pausesOn
            ? `Pay it by ${longDay(byBills.pausesOn)} to keep selling. After that, selling pauses until it is paid; vouchers already sold keep working.`
            : "Please pay it soon. Everything works as usual for now.",
        ],
      ],
      action: PAY,
    },
    letterhead,
  );
}

/** Set by hand by HashiNet's team: the state, why in plain words, and their message, never the note. */
export function accessByHandEmail(
  to: string,
  business: string,
  change: {
    access: ServiceAccess;
    heldUntil: string | null;
    reason: ServiceAccessReason;
    message: string | null;
  },
  letterhead: Letterhead,
): EmailMessage {
  const name: Record<ServiceAccess, string> = {
    enabled: "back to normal",
    grace_period: "in a grace period",
    read_only: "read-only",
    suspended: "suspended",
  };
  const until = change.heldUntil ? ` until ${longDay(change.heldUntil)}` : "";
  const title = `${business}'s service is ${name[change.access]}`;
  return serviceEmail(
    to,
    business,
    {
      ...BLANK,
      subject: title,
      preview: `HashiNet's team set it to ${name[change.access]}${until}.`,
      title,
      lead: [
        `HashiNet's team set ${business}'s service to ${name[change.access]}${until}, as ${REASON[change.reason]}.`,
      ],
      paragraphs: [[MEANS[change.access]]],
      quote: change.message ? { by: "HashiNet's team wrote", text: change.message } : null,
      action: change.access === "suspended" ? { words: "See why on HashiNet", link: "/" } : null,
    },
    letterhead,
  );
}
