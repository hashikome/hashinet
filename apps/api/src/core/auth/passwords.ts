import { randomBytes } from "node:crypto";
import type { PrismaClient } from "../database/client.js";
import type { Auth } from "./create-auth.js";
import { hasAuthenticator, invitationSignInIdentifier } from "./invitation-sign-in.js";
import { RESET_LINK_MINUTES } from "./password-emails.js";

/**
 * A one-time token for an invited person's first sign-in, given only to the browser that just
 * accepted the invitation, whose link proved the address (ADR-0018, 5). It works once, either way:
 *
 * - for choosing a password, as a reset link's token does (`POST /api/auth/reset-password`);
 * - or for a session to create a passkey in (`POST /api/auth/invitation/sign-in`).
 *
 * Both are stored hashed by Better Auth, for the reset link's hour. Null for someone who already signs
 * in, with a password, a passkey or an authenticator app (whose code a sign-in by token would skip):
 * they sign in as usual.
 */
export async function firstSignInToken(auth: Auth, userId: string): Promise<string | null> {
  const ctx = await auth.$context;
  const [user, credential, passkeys] = await Promise.all([
    ctx.internalAdapter.findUserById(userId),
    ctx.internalAdapter.findCredentialAccount(userId),
    ctx.adapter.count({ model: "passkey", where: [{ field: "userId", value: userId }] }),
  ]);
  if (!user || hasAuthenticator(user) || credential?.password || passkeys > 0) return null;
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
 * Withdraws the password links still waiting for someone with no password, once they make a passkey,
 * as after an invitation: so none sets a password for the rest of its hour. Their value is the bare
 * user id; so is a two-factor challenge's, but someone with no password has none in flight, as the
 * authenticator follows only a password sign-in. Someone with a password keeps everything.
 */
export async function withdrawPasswordLinks(
  db: Pick<PrismaClient, "account" | "verification">,
  userId: string,
): Promise<void> {
  const password = await db.account.findFirst({ where: { userId, password: { not: null } } });
  if (password) return;
  await db.verification.deleteMany({ where: { value: userId } });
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
