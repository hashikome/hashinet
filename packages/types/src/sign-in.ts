import type { Timestamp } from "./core.ts";

/**
 * Sign-in through auth's sign-in service (ADR-0019). The web shows one screen per step; the API
 * relays each step to the service and keeps everything the service hands back that isn't the web's.
 */

/** The screen to show next (the service's closed set of steps). */
export const SIGN_IN_STEPS = [
  /** Email, then Continue. */
  "email",
  /** How to sign in: a passkey first, then the password. */
  "choose",
  /** The authenticator app's code. */
  "totp",
  /** Confirm it's you with the password: then the code auth emailed. */
  "email-code",
  /** Confirm the email address: send a code, then type it. */
  "confirm-email",
  /** A new password is required. */
  "change-password",
  /** Set up a way in: a passkey or a password. */
  "set-up",
  /** Signed in: the browser goes to `goTo`. */
  "done",
  /** Confirm it's you passed: the change may go ahead. */
  "confirmed",
] as const;
export type SignInStep = (typeof SIGN_IN_STEPS)[number];

/** A passkey ceremony's options, as `navigator.credentials` takes them (base64url strings). */
export type PasskeyOptions = Record<string, unknown>;

/** Each step's answer to the web. */
export interface SignInAnswer {
  step: SignInStep;
  /** The address the step is for, as the service shows it; null before one is given. */
  email: string | null;
  /** After `passkey/begin` or a set-up's begin: the options for the browser. */
  passkey: PasskeyOptions | null;
  /** After an email was sent: how long its code or link lasts, and when another may be asked for. */
  sent: { expiresIn: number; resendAfter: number } | null;
  /** At `done`: where the browser goes to finish signing in. */
  goTo: string | null;
  /** At Confirm it's you's start: what to offer first. */
  ways: ConfirmWay[] | null;
}

export type ConfirmWay = "passkey" | "totp" | "password";

/** Why a step was refused: the service's closed set, worded by the web. */
export const SIGN_IN_REFUSALS = [
  "not-recognised",
  "wrong-code",
  "expired",
  /** An invitation to an address that has an account with a way in: that person signs in. */
  "used",
  "name-required",
  "too-many",
  "no-access",
  "weak-password",
  "too-many-passkeys",
  "needs-passkey",
  "not-allowed",
  "flow-expired",
  "invalid",
] as const;
export type SignInRefusal = (typeof SIGN_IN_REFUSALS)[number];

/** Settings › Sign-in and security: the person's ways in, from the service. */
export interface SignInMethods {
  passkeys: MyPasskey[];
  password: { set: boolean; changedAt: Timestamp | null };
  authenticator: boolean;
  /** The account's official first and last name, as auth holds it. */
  givenName: string;
  familyName: string;
  email: string;
}

/** One of the signed-in person's passkeys. */
export interface MyPasskey {
  id: string;
  name: string;
  /** The browser's ID for it, when HashiNet saw it added or used; null otherwise. */
  credentialId: string | null;
  addedAt: Timestamp | null;
  /** When it last signed in; null if HashiNet hasn't seen it used. */
  lastUsedAt: Timestamp | null;
}

/** Setting up the authenticator app: the QR code's address and the key to type instead. */
export interface AuthenticatorSetup {
  uri: string;
  secret: string;
}
