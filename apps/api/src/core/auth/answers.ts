import type { SignInAnswer } from "@hashinet/types";
import type { Step } from "./sign-in-service.js";

/** Each step's answer to the web: the service's step, without what is HashiNet's to keep. */
export function answerOf(s: Step): SignInAnswer {
  return {
    step: s.next,
    email: s.email,
    passkey: s.publicKey,
    sent:
      s.sent === true && s.expiresIn !== null && s.resendAfter !== null
        ? { expiresIn: s.expiresIn, resendAfter: s.resendAfter }
        : null,
    goTo: s.next === "done" ? s.callbackUrl : null,
    ways: s.ways,
  };
}
