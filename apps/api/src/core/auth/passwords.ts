import { randomBytes } from "node:crypto";
import type { Auth } from "./create-auth.js";
import { RESET_LINK_MINUTES } from "./password-emails.js";

/**
 * A one-time token for choosing a first password, for someone who has none: the same kind a reset
 * link carries, stored hashed by Better Auth, spent at `POST /api/auth/reset-password`. Given only
 * to the browser that just accepted an invitation, whose link proved the address (ADR-0018, 5).
 * Null for someone who already has a password: they sign in with it.
 */
export async function firstPasswordToken(auth: Auth, userId: string): Promise<string | null> {
  const ctx = await auth.$context;
  const credential = await ctx.internalAdapter.findCredentialAccount(userId);
  if (credential?.password) return null;
  const token = randomBytes(24).toString("base64url");
  await ctx.internalAdapter.createVerificationValue({
    value: userId,
    identifier: `reset-password:${token}`,
    expiresAt: new Date(Date.now() + RESET_LINK_MINUTES * 60_000),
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
