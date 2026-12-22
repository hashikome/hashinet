import type { EmailMessage } from "../../core/email/email-sender.js";
import { BLANK, composeEmail, type Letterhead } from "../../core/email/layout.js";
import { businessDayOf, longDay } from "../../core/time/business-day.js";

/**
 * To someone whose last role was taken (ADR-0020, 3): from which team, by whom, and the day their account
 * is deleted unless an invitation keeps it. `from` is the business's name, or "HashiNet's team".
 */
export function removedEmail(
  to: string,
  removal: { from: string; by: string; deletesAt: Date },
  letterhead: Letterhead,
): EmailMessage {
  const { from, by } = removal;
  const deletes = longDay(businessDayOf(removal.deletesAt));
  const team = from === "HashiNet's team" ? from : `${from}'s team`;
  return composeEmail(
    to,
    {
      ...BLANK,
      subject: `You're no longer on ${team}`,
      preview: `Your HashiNet account is deleted on ${deletes}.`,
      title: `You're no longer on ${team}`,
      lead: [
        `${by} removed you from ${team} on HashiNet. It was your only team, so your account is deleted on ${deletes}.`,
      ],
      paragraphs: [
        [
          `What you recorded stays in ${from === "HashiNet's team" ? "HashiNet's" : `${from}'s`} books, with your name on it.`,
        ],
        [
          "To keep your account, ask whoever you work with on HashiNet to invite you again before then: accepting the invitation keeps it.",
        ],
      ],
      reason: `because you were on ${team} on HashiNet.`,
      note: `Think it's a mistake? Ask ${by}, or reply to reach HashiNet's support.`,
    },
    letterhead,
  );
}
