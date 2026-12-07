import type { EmailMessage } from "../email/email-sender.js";
import { BLANK, composeEmail, datelineOf, type Letterhead, momentOf } from "../email/layout.js";

/** How long a reset link works (Better Auth's `resetPasswordTokenExpiresIn`). */
export const RESET_LINK_MINUTES = 60;

/**
 * The page a reset link opens. Its token and the address are in the fragment, so neither reaches a
 * server's logs; the address lets the page say whose password it is and sign them in afterwards.
 */
const resetLink = (token: string, email: string) =>
  `/reset-password#token=${encodeURIComponent(token)}&email=${encodeURIComponent(email)}`;

/** A security email: no unsubscribe. The link works once. */
export function passwordResetEmail(
  to: string,
  token: string,
  letterhead: Letterhead,
): EmailMessage {
  return composeEmail(
    to,
    {
      ...BLANK,
      subject: "Reset your HashiNet password",
      preview: "The link works once, for one hour.",
      title: "Reset your password",
      lead: ["Someone asked to reset the password for this address on HashiNet."],
      paragraphs: [["Choose a new one from the link below."]],
      action: { words: "Choose a new password", link: resetLink(token, to) },
      after: "It works once, for one hour.",
      reason: "because someone asked to reset the password for this address on HashiNet.",
      note: "If it wasn't you, ignore this email: your password stays as it is.",
    },
    letterhead,
  );
}

/** Sent for every change, reset or not, so a change the person didn't make never goes unseen. */
export function passwordChangedEmail(to: string, at: Date, letterhead: Letterhead): EmailMessage {
  return composeEmail(
    to,
    {
      ...BLANK,
      subject: "Your HashiNet password was changed",
      preview: "If it wasn't you, contact support now.",
      dateline: datelineOf(at),
      title: "Your password was changed",
      lead: [`The password for ${to} on HashiNet was changed at ${momentOf(at)}.`],
      paragraphs: [
        [
          "If it was you, there's nothing to do. If it wasn't, ",
          { words: "email support", link: `mailto:${letterhead.support}` },
          " now: they can lock your account and help you back in.",
        ],
      ],
      reason: "because the password for this address on HashiNet was changed.",
      note: "We send this for every change, so a change you didn't make never goes unseen.",
    },
    letterhead,
  );
}
