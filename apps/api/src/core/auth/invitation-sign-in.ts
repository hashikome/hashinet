import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { z } from "zod";

/** Whether the person has an authenticator app turned on (the two-factor plugin's field). */
export const hasAuthenticator = (user: object): boolean =>
  "twoFactorEnabled" in user && user.twoFactorEnabled === true;

/** The verification an accepted invitation leaves for its browser's sign-in (`firstSignInToken`). */
export const invitationSignInIdentifier = (token: string) => `invitation-sign-in:${token}`;

/**
 * `POST /invitation/sign-in`: the browser that just accepted an invitation, whose link proved the
 * address, swaps its one-time token for a session in order to create a passkey there (ADR-0018, 5).
 *
 * - Only an invitation's token works: a reset link's is stored under another name, so a reset email
 *   never signs anyone in.
 * - The token works once. The session is the weakest kind, as a password's (the create hook sees
 *   this route), until the passkey made from it proves the session (`hooks.after`).
 * - Someone with no active membership gets no session, as everywhere (the create hook).
 */
export const invitationSignIn = () =>
  ({
    id: "invitation-sign-in",
    endpoints: {
      invitationSignIn: createAuthEndpoint(
        "/invitation/sign-in",
        { method: "POST", body: z.object({ token: z.string().min(1).max(200) }) },
        async (ctx) => {
          const found = await ctx.context.internalAdapter.consumeVerificationValue(
            invitationSignInIdentifier(ctx.body.token),
          );
          if (!found || found.expiresAt < new Date()) {
            throw new APIError("BAD_REQUEST", {
              code: "INVALID_TOKEN",
              message: "This link has expired or was already used.",
            });
          }
          const user = await ctx.context.internalAdapter.findUserById(found.value);
          // Never past an authenticator app: its code follows only a password (ADR-0011, 9).
          if (!user || hasAuthenticator(user)) {
            throw new APIError("BAD_REQUEST", {
              code: "INVALID_TOKEN",
              message: "This link has expired or was already used.",
            });
          }
          const session = await ctx.context.internalAdapter.createSession(user.id);
          await setSessionCookie(ctx, { session, user });
          return ctx.json({ status: true });
        },
      ),
    },
  }) satisfies BetterAuthPlugin;
