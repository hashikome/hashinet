import type { EmailMessage } from "../../core/email/email-sender.js";
import { BLANK, composeEmail, type Letterhead } from "../../core/email/layout.js";
import { INVITATION_HOURS } from "./invitation-token.js";

const WORKS = `It works once, for ${INVITATION_HOURS} hours.`;

/** The invitation to start a business on HashiNet. The link's fragment carries the token. */
export function businessInvitationEmail(
  to: string,
  link: string,
  letterhead: Letterhead,
): EmailMessage {
  return composeEmail(
    to,
    {
      ...BLANK,
      subject: "Start your business on HashiNet",
      preview: "Name your business and its first venue to start selling WiFi.",
      title: "Start your business on HashiNet",
      lead: [
        "HashiNet's team has invited you to set up your business on HashiNet, to sell WiFi to your guests.",
      ],
      paragraphs: [["Open the invitation to name your business and its first venue."]],
      action: { words: "Open the invitation", link },
      after: WORKS,
      reason: "because HashiNet's team invited you to start a business.",
      note: "Not expecting it? Ignore this email: nothing is set up until you open the invitation.",
    },
    letterhead,
  );
}

const ROLE_WORDS: Record<string, string> = {
  manager: "a manager",
  operator: "an operator",
  business_manager: "a business manager",
  venue_manager: "a venue manager",
  venue_operator: "an operator",
};

/**
 * The invitation to join a team in `role`: a business's, or HashiNet's own when `business` is null.
 * The link's fragment carries the token.
 */
export function memberInvitationEmail(
  to: string,
  role: string,
  business: string | null,
  link: string,
  letterhead: Letterhead,
): EmailMessage {
  const team = business === null ? "HashiNet's team" : `${business}'s team`;
  return composeEmail(
    to,
    {
      ...BLANK,
      subject: business === null ? "Join HashiNet's team" : `Join ${business} on HashiNet`,
      preview: `You've been invited as ${ROLE_WORDS[role] ?? role}.`,
      title: business === null ? "Join HashiNet's team" : `Join ${business} on HashiNet`,
      lead: [`You've been invited to join ${team} as ${ROLE_WORDS[role] ?? role}.`],
      paragraphs: [
        ["Open the invitation to give your name, then sign in with a code sent to this address."],
      ],
      action: { words: "Open the invitation", link },
      after: WORKS,
      reason: `because you were invited to ${team} on HashiNet.`,
      note: "Not expecting it? Ignore this email: nothing changes until you open the invitation.",
    },
    letterhead,
  );
}
