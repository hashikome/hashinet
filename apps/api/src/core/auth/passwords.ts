import { randomBytes } from "node:crypto";
import type { Auth } from "./create-auth.js";
import { invitationSignInIdentifier } from "./invitation-sign-in.js";
import { RESET_LINK_MINUTES } from "./password-emails.js";

/**
 * A one-time token for an invited person's first sign-in, given only to the browser that just
 * accepted the invitation, whose link proved the address (ADR-0018, 5). It works once, either way:
 *
 * - for choosing a password, as a reset link's token does (`POST /api/auth/reset-password`);
 * - or for a session to create a passkey in (`POST /api/auth/invitation/sign-in`).
 *
 * Both are stored hashed by Better Auth, for the reset link's hour. Null for someone who already signs
 * in, with a password or a passkey: they sign in as usual.
 */
export async function firstSignInToken(auth: Auth, userId: string): Promise<string | null> {
  const ctx = await auth.$context;
  const [credential, passkeys] = await Promise.all([
    ctx.internalAdapter.findCredentialAccount(userId),
    ctx.adapter.count({ model: "passkey", where: [{ field: "userId", value: userId }] }),
  ]);
  if (credential?.password || passkeys > 0) return null;
  const token = randomBytes(24).toString("base64url");
  const expiresAt = new Date(Date.now() + RESET_LINK_MINUTES * 60_000);
  await ctx.internalAdapter.createVerificationValue({
    value: userId,
    identifier: `reset-password:${token}`,
    expiresAt,
  });
  await ctx.internalAdapter.createVerificationValue({
    value: userId,
    identifier: invitationSignInIdentifier(token),
    expiresAt,
  });
  return token;
}

/**
 * Whether `password` is the person's, or they have none to give (a passkey only). Better Auth asks for
 * it before turning on the authenticator or making recovery codes (ADR-0018, 6); HashiNet asks the
 * same before replacing the app, so a wrong password stops the replacement before the old app goes.
 */
export async function passwordConfirms(
  auth: Auth,
  userId: string,
  password: string | null,
): Promise<boolean> {
  const ctx = await auth.$context;
  const hash = (await ctx.internalAdapter.findCredentialAccount(userId))?.password ?? null;
  if (hash === null) return true;
  if (password === null) return false;
  return ctx.password.verify({ hash, password });
}
