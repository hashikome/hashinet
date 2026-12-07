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

/** The line every support-made change ends with, so a change the person didn't ask for is seen. */
const notAsked = (letterhead: Letterhead) => [
  "If you didn't ask HashiNet's support for this, ",
  { words: "email support", link: `mailto:${letterhead.support}` },
  " now.",
];

/** Support removed the authenticator app (ADR-0018, 10): the person signs in and sets up a new one. */
export function appRemovedEmail(to: string, at: Date, letterhead: Letterhead): EmailMessage {
  return composeEmail(
    to,
    {
      ...BLANK,
      subject: "Your HashiNet authenticator app was removed",
      preview: "Sign in with your password, then set up a new one.",
      dateline: datelineOf(at),
      title: "Your authenticator app was removed",
      lead: [
        `HashiNet's support removed the authenticator app from the sign-in for ${to} at ${momentOf(at)}, as you asked.`,
      ],
      paragraphs: [
        ["Sign in with your password, and HashiNet asks you to set up a new one."],
        notAsked(letterhead),
      ],
      action: { words: "Sign in", link: "/sign-in" },
      reason: "because the sign-in for this address on HashiNet was changed.",
    },
    letterhead,
  );
}

/**
 * Support reset every way in (ADR-0018, 10): the passkeys, the app and the password are gone, and the
 * person chooses a new password from the link. The platform never sets one for them.
 */
export function signInResetEmail(
  to: string,
  token: string,
  at: Date,
  letterhead: Letterhead,
): EmailMessage {
  return composeEmail(
    to,
    {
      ...BLANK,
      subject: "Your HashiNet sign-in was reset",
      preview: "Choose a new password from the link. It works once, for one hour.",
      dateline: datelineOf(at),
      title: "Your sign-in was reset",
      lead: [
        `HashiNet's support reset the sign-in for ${to} at ${momentOf(at)}, as you asked: your passkeys, authenticator app and password are removed.`,
      ],
      paragraphs: [
        [
          "Choose a new password from the link below to get back in. Then add a passkey or an authenticator app again in Account and security.",
        ],
        notAsked(letterhead),
      ],
      action: { words: "Choose a new password", link: resetLink(token, to) },
      after: "It works once, for one hour.",
      reason: "because the sign-in for this address on HashiNet was changed.",
    },
    letterhead,
  );
}
