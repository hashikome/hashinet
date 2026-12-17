import type { SignInAnswer } from "@hashinet/types";
import { ApiRequestError, api } from "./api";

/** One step of signing in, through HashiNet's API to auth's sign-in service (ADR-0019). */
export const signInStep = (path: string, body: unknown = {}) =>
  api.post<SignInAnswer>(`/api/auth/${path}`, body);

/** Where a lost authenticator goes: auth's support checks it's the person, then removes the app. */
export const AUTH_SUPPORT = "https://auth.hashikome.com/support";

/** At `done`, the browser goes to HashiNet's callback, which starts the session and lands it. */
export function finish(answer: SignInAnswer): boolean {
  if (answer.step !== "done" || answer.goTo === null) return false;
  window.location.assign(answer.goTo);
  return true;
}

/** Why the callback sent the browser back to sign-in, in the person's words. */
export const CALLBACK_PROBLEMS: Record<string, string> = {
  expired: "That sign-in took too long, or was finished in another tab. Sign in again.",
  unavailable: "Signing in isn't available right now. Try again in a few minutes.",
  "no-access":
    "This account isn't on a HashiNet team any more. Ask whoever invited you to invite you again.",
  invitation: "That invitation was withdrawn or replaced while you set up. Ask for a new one.",
  deactivated:
    "HashiNet's team has deactivated your account. If you think that's a mistake, contact support.",
  removed:
    "This account isn't on a HashiNet team any more, and it's deleted 30 days after it was taken off. To keep it, ask whoever invited you to invite you again before then.",
};

/** A refused step, in the person's words (the API words each of auth's refusals). */
export function refusalOf(error: unknown): string {
  return error instanceof ApiRequestError
    ? error.message
    : "HashiNet can't be reached. Check the connection, then try again.";
}

/** The person took too long, or the attempt was lost: start again rather than retry the step. */
export const startAgain = (error: unknown) =>
  error instanceof ApiRequestError && error.code === "FLOW_EXPIRED";

/**
 * Why an invitation's link can't go on: its address has an account that signs in (`used`), or it is
 * out of time, withdrawn, replaced or not one auth sent (`ended`); null when it's neither.
 */
export function invitationClosed(error: unknown): "used" | "ended" | null {
  if (!(error instanceof ApiRequestError)) return null;
  if (error.code === "USED") return "used";
  return ["EXPIRED", "WRONG_CODE", "INVITATION_NOT_FOUND"].includes(error.code) ||
    (error.details !== null && "token" in error.details)
    ? "ended"
    : null;
}

/** The address a reset link is for; asking leaves the link usable. */
export const resetFor = async (token: string) =>
  (await api.post<{ email: string }>("/api/auth/reset/check", { token })).email;

/** The link itself was refused (wrong or used: 400; expired: 410), rather than HashiNet or auth failing. */
export const linkRefused = (error: unknown) =>
  error instanceof ApiRequestError && (error.status === 400 || error.status === 410);
