import type { SignInRefusal } from "@hashinet/types";
import { HttpException, HttpStatus } from "@nestjs/common";
import { apiError } from "../http/error-envelope.js";
import { captureFailure } from "../observability/telemetry.js";
import { SignInRefused, SignInUnavailable } from "./sign-in-service.js";

/** Each refusal, in HashiNet's words, with the status the web reads. */
const WORDS: Record<SignInRefusal, { status: HttpStatus; message: string }> = {
  "not-recognised": {
    status: HttpStatus.BAD_REQUEST,
    message: "That didn't match. Check it and try again.",
  },
  "wrong-code": { status: HttpStatus.BAD_REQUEST, message: "That code isn't right." },
  expired: {
    status: HttpStatus.GONE,
    message: "That code or link has expired. Ask for a new one.",
  },
  used: {
    status: HttpStatus.CONFLICT,
    message: "You already have an account. Sign in with the email this invitation was sent to.",
  },
  "name-required": {
    status: HttpStatus.BAD_REQUEST,
    message: "First name and last name are required.",
  },
  "too-many": { status: HttpStatus.TOO_MANY_REQUESTS, message: "Too many tries." },
  "no-access": {
    status: HttpStatus.FORBIDDEN,
    message: "This account isn't on a HashiNet team. Ask whoever invited you to invite you again.",
  },
  "weak-password": {
    status: HttpStatus.BAD_REQUEST,
    message: "Choose a stronger password: longer, and not one used elsewhere.",
  },
  "too-many-passkeys": {
    status: HttpStatus.CONFLICT,
    message: "You have 10 passkeys, the most there can be. Remove one first.",
  },
  "needs-passkey": {
    status: HttpStatus.FORBIDDEN,
    message: "Confirm it's you with a passkey to turn off the authenticator app.",
  },
  "not-allowed": {
    status: HttpStatus.FORBIDDEN,
    message: "That would leave you no way to sign in.",
  },
  "flow-expired": {
    status: HttpStatus.GONE,
    message: "This took too long, so it was stopped. Start again.",
  },
  invalid: { status: HttpStatus.BAD_REQUEST, message: "That wasn't understood. Try again." },
};

/** Minutes or seconds to wait, as people say them. */
function waitFor(seconds: number): string {
  if (seconds < 60) return `${seconds} seconds`;
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? "a minute" : `${minutes} minutes`;
}

/**
 * The web's answer to a failed step: a refusal in HashiNet's words (its code the service's, upper
 * case, so the web can word a screen of its own), or the service being unavailable. Anything else is
 * rethrown as it came.
 */
export function signInFailure(error: unknown): never {
  // HashiNet's own client ID refused (`not-yours`) means its configuration is wrong: never the
  // person's doing, so it is reported and answered as unavailable.
  if (error instanceof SignInRefused && error.reason !== "not-yours") {
    const reason: SignInRefusal = error.reason;
    const words = WORDS[reason];
    const message =
      reason === "too-many" && error.retryAfter !== null
        ? `Too many tries. Try again in ${waitFor(error.retryAfter)}.`
        : words.message;
    throw new HttpException(
      apiError(
        reason.toUpperCase().replaceAll("-", "_"),
        message,
        error.retryAfter !== null ? { retryAfter: String(error.retryAfter) } : null,
      ),
      words.status,
    );
  }
  if (error instanceof SignInUnavailable || error instanceof SignInRefused) {
    captureFailure(error);
    throw new HttpException(
      apiError(
        "SIGN_IN_UNAVAILABLE",
        "Signing in isn't available right now. Try again in a few minutes.",
      ),
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
  throw error;
}
