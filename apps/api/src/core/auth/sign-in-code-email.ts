import type { EmailMessage } from "../email/email-sender.js";
import { BLANK, composeEmail, type Letterhead } from "../email/layout.js";

export const SIGN_IN_CODE_MINUTES = 10;

/** The code, largest; the subject carries it too, so the inbox shows it. A security email: no unsubscribe. */
export function signInCodeEmail(to: string, code: string, letterhead: Letterhead): EmailMessage {
  return composeEmail(
    to,
    {
      ...BLANK,
      subject: `${code} is your HashiNet sign-in code`,
      preview: `It works once, for ${SIGN_IN_CODE_MINUTES} minutes.`,
      title: "Your sign-in code",
      code,
      paragraphs: [
        [`Enter it where you asked for it. It works once, for ${SIGN_IN_CODE_MINUTES} minutes.`],
      ],
      reason: "because someone asked to sign in to HashiNet with this address.",
      note: "If it wasn't you, ignore this email: nobody can sign in without the code.",
    },
    letterhead,
  );
}
