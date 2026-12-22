import type { EmailMessage } from "../../core/email/email-sender.js";
import { BLANK, composeEmail, type Letterhead } from "../../core/email/layout.js";
import { businessDayOf, longDay } from "../../core/time/business-day.js";

/** Why an owner hears about their business. */
const ownerReason = (business: string) => `as the owner of ${business} on HashiNet.`;
const deletesOn = (deletesAt: Date) => longDay(businessDayOf(deletesAt));

/** To the member HashiNet's admin handed a suspended business to (ADR-0020, 5). */
export function handedEmail(
  to: string,
  hand: { business: string; formerOwner: string },
  letterhead: Letterhead,
): EmailMessage {
  const { business, formerOwner } = hand;
  return composeEmail(
    to,
    {
      ...BLANK,
      subject: `You own ${business} on HashiNet now`,
      preview: `${formerOwner} is a business manager now.`,
      title: `You own ${business} now`,
      lead: [
        `HashiNet's team handed ${business} to you: you're its owner, and ${formerOwner} stays on its team as a business manager.`,
      ],
      paragraphs: [
        [
          "As its owner you run its billing, its ways to be paid and its team. Its service stays suspended until HashiNet's team changes it, and you'll be emailed when it does.",
        ],
      ],
      action: { words: `Open ${business}`, link: "/" },
      reason: ownerReason(business),
    },
    letterhead,
  );
}

/** To a business's former owner, with the new owner's email. */
export function handedAwayEmail(
  to: string,
  hand: { business: string; newOwner: string },
  letterhead: Letterhead,
): EmailMessage {
  const { business, newOwner } = hand;
  return composeEmail(
    to,
    {
      ...BLANK,
      subject: `${business} has a new owner`,
      preview: "You stay on its team as a business manager.",
      title: `${business} has a new owner`,
      lead: [
        `HashiNet's team handed ${business} to ${newOwner}, who is its owner now. You stay on its team as a business manager.`,
      ],
      paragraphs: [
        [
          "Questions about it? Reply to this email and HashiNet's team will go through it with you.",
        ],
      ],
      reason: `because you were the owner of ${business} on HashiNet.`,
    },
    letterhead,
  );
}

/** To everyone on the team, the owner included, when its owner closes it. */
export function closedEmail(
  to: string,
  closed: { business: string; by: string; deletesAt: Date },
  letterhead: Letterhead,
): EmailMessage {
  const { business, by } = closed;
  const deletes = deletesOn(closed.deletesAt);
  return composeEmail(
    to,
    {
      ...BLANK,
      subject: `${business} is closed`,
      preview: `It's deleted on ${deletes} unless HashiNet's team restores it.`,
      title: `${business} is closed`,
      lead: [
        `${by} closed ${business} on HashiNet. Its hotspots are off, and its team can't open it any more.`,
      ],
      paragraphs: [
        [
          `HashiNet's team can restore it until ${deletes}; then it's deleted with its records. If it should stay open, talk to ${by}.`,
        ],
      ],
      reason: `because you're on ${business}'s team on HashiNet.`,
    },
    letterhead,
  );
}

/** To everyone on the team when HashiNet's admin archives it, with the reason they gave. */
export function archivedEmail(
  to: string,
  archived: { business: string; reason: string; deletesAt: Date },
  letterhead: Letterhead,
): EmailMessage {
  const { business, reason } = archived;
  const deletes = deletesOn(archived.deletesAt);
  return composeEmail(
    to,
    {
      ...BLANK,
      subject: `HashiNet's team closed ${business}`,
      preview: `It's deleted on ${deletes} unless it's restored.`,
      title: `HashiNet's team closed ${business}`,
      lead: [
        `HashiNet's team closed ${business}. Its hotspots are off, and its team can't open it any more.`,
      ],
      quote: { by: "HashiNet's team wrote", text: reason },
      paragraphs: [
        [
          `It can be restored until ${deletes}; then it's deleted with its records, HashiNet's invoices kept as issued. Reply to this email to talk it through.`,
        ],
      ],
      reason: `because you're on ${business}'s team on HashiNet.`,
    },
    letterhead,
  );
}
