import type { PasskeyOptions } from "@hashinet/types";
import {
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  startAuthentication,
  startRegistration,
  WebAuthnError,
} from "@simplewebauthn/browser";
import { ApiRequestError } from "./api";

export const passkeysSupported = () =>
  typeof window !== "undefined" && typeof window.PublicKeyCredential === "function";

/**
 * The device's answer to a sign-in's passkey options from auth's sign-in service; the device asks
 * for its unlock (user verification is required). The answer goes back to the API as it came.
 */
export async function passkeyAssertion(options: PasskeyOptions): Promise<Record<string, unknown>> {
  const answer = await startAuthentication({
    optionsJSON: options as unknown as PublicKeyCredentialRequestOptionsJSON,
  });
  return { ...answer };
}

/** A new passkey on this device, from auth's creation options. */
export async function passkeyCreation(options: PasskeyOptions): Promise<Record<string, unknown>> {
  const answer = await startRegistration({
    optionsJSON: options as unknown as PublicKeyCredentialCreationOptionsJSON,
  });
  return { ...answer };
}

/** The person cancelled or the device refused: not worth an error message of its own. */
export const cancelled = (error: unknown) =>
  error instanceof Error && (error.name === "NotAllowedError" || error.name === "AbortError");

/** The device already holds a passkey for this person, and refuses a second. */
export const alreadyOnDevice = (error: unknown) =>
  error instanceof WebAuthnError && error.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED";

/** The options auth answered for a passkey step; none means the step went off its path. */
export function passkeyOptionsOf(answer: { passkey: PasskeyOptions | null }): PasskeyOptions {
  if (answer.passkey === null) {
    throw new ApiRequestError(
      0,
      "NO_PASSKEY",
      "A passkey can't be used for this. Start again.",
      null,
    );
  }
  return answer.passkey;
}
