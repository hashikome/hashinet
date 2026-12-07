import { randomInt } from "node:crypto";
import { passkey } from "@better-auth/passkey";
import type { ProofAction } from "@hashinet/types";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { twoFactor } from "better-auth/plugins";
import type { SignInMethod } from "../access/principal.js";
import type { AppConfig } from "../config/config.js";
import type { PrismaClient } from "../database/client.js";
import type { EmailSender } from "../email/email-sender.js";
import { letterheadOf } from "../email/layout.js";
import { captureFailure } from "../observability/telemetry.js";
import { invitationSignIn, invitationSignInIdentifier } from "./invitation-sign-in.js";
import { passwordChangedEmail, passwordResetEmail, RESET_LINK_MINUTES } from "./password-emails.js";
import { consumeResetEmail } from "./password-reset-budget.js";
import { proofRequired, provedFor } from "./proof.js";

export const AUTH_BASE_PATH = "/api/auth";
export const BETTER_AUTH = Symbol("BETTER_AUTH");

export interface AuthDependencies {
  config: AppConfig;
  db: PrismaClient;
  email: EmailSender;
}

export type Auth = ReturnType<typeof createAuth>;

/**
 * Better Auth, configured to ADR-0018 rather than to the library's defaults:
 *
 * - A passkey, or a password of 12 to 128 characters. No sign-up: everyone arrives by invitation.
 * - A person with an authenticator app gives its code after the password; no device is ever trusted
 *   to skip it (`withoutTrustedDevices`). Each session records how it signed in, which the access
 *   guard reads for ADR-0011's protection rule.
 * - A reset link is emailed only to someone with an active membership, within a per-person budget
 *   (`consumeResetEmail`), and every caller gets the same answer. Its token is stored hashed, works
 *   once for an hour, and setting the password signs the person out everywhere. Every change of
 *   password is emailed to the person.
 * - Rate limits are on in every environment and kept in PostgreSQL, shared by every process.
 * - Someone with no active membership cannot get a session.
 * - Passkeys sign in on their own, and only with user verification (ADR-0011, 9).
 * - Library telemetry is off.
 */
export function createAuth({ config, db, email }: AuthDependencies) {
  const letterhead = letterheadOf(config);
  /** Not awaited, so no answer waits on Resend. */
  const tell = (message: Parameters<EmailSender["send"]>[0]) => {
    void email.send(message).catch(captureFailure);
  };
  /**
   * The reset requests that set someone's first password, a change not to tell of, with whose it is.
   * Kept per request, so the mark ends with it, whether the reset succeeds or fails; a request the
   * library doesn't pass on is told of, as every change is.
   */
  const choosingFirst = new WeakMap<Request, string>();
  return betterAuth({
    appName: "HashiNet",
    baseURL: config.appUrl,
    basePath: AUTH_BASE_PATH,
    secret: config.auth.secret,
    trustedOrigins: [config.frontendOrigin],
    database: prismaAdapter(db, { provider: "postgresql" }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      resetPasswordTokenExpiresIn: RESET_LINK_MINUTES * 60,
      revokeSessionsOnPasswordReset: true,
      // Reached only for an active member within their budget (`hooks.before`).
      sendResetPassword: async ({ user, token }) => {
        tell(passwordResetEmail(user.email, token, letterhead));
      },
      onPasswordReset: async ({ user }, request) => {
        if (request && choosingFirst.get(request) === user.id) return;
        tell(passwordChangedEmail(user.email, new Date(), letterhead));
      },
    },
    // Reset tokens and challenges are stored hashed, so a database copy doesn't reveal a live link.
    verification: { storeIdentifier: "hashed" },
    session: {
      additionalFields: {
        // Written only by HashiNet: the access guard and `POST /api/me/membership`, and the
        // create hook below.
        activeMembershipId: { type: "string", required: false, input: false },
        signedInWith: { type: "string", required: false, input: false },
        provedAt: { type: "date", required: false, input: false },
        provedWith: { type: "string", required: false, input: false },
      },
    },
    telemetry: { enabled: false },
    advanced: {
      database: { generateId: () => Bun.randomUUIDv7() },
      ipAddress: { trustedProxies: config.auth.trustedProxies },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      modelName: "rateLimit",
      // Per client address. Minute-long windows rather than the library's ten seconds.
      customRules: {
        "/sign-in/email": { window: 60, max: 5 },
        "/request-password-reset": { window: 60, max: 3 },
        "/reset-password": { window: 60, max: 5 },
        "/invitation/sign-in": { window: 60, max: 5 },
        "/change-password": { window: 60, max: 5 },
        // Both check the password of someone who has one (ADR-0018, 6).
        "/two-factor/enable": { window: 60, max: 5 },
        "/two-factor/generate-backup-codes": { window: 60, max: 5 },
        "/two-factor/verify-totp": { window: 60, max: 5 },
        "/two-factor/verify-backup-code": { window: 60, max: 5 },
      },
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session, ctx) => {
            const member = await db.membership.findFirst({
              where: { userId: session.userId, status: "active" },
            });
            if (!member) {
              throw new APIError("FORBIDDEN", {
                code: "ACCOUNT_INACTIVE",
                message: "This account cannot sign in.",
              });
            }
            const kept = keptFrom(ctx?.path, ctx?.context.session?.session ?? null);
            if (kept !== null) return { data: { ...session, ...kept } };
            const signedInWith = signInMethodOf(ctx?.path);
            const proving = PROVING_METHODS.has(signedInWith);
            return {
              data: {
                ...session,
                signedInWith,
                provedAt: proving ? new Date() : null,
                provedWith: proving ? signedInWith : null,
              },
            };
          },
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/request-password-reset") {
          // Refusals give the library's own answer, so no caller learns who has an account. The
          // link is HashiNet's own page (`resetLink`), never a redirect a caller names.
          const address = String(ctx.body?.email ?? "").toLowerCase();
          if (!(await maySendReset(db, address))) {
            return ctx.json({ status: true, message: RESET_ANSWER });
          }
          return { context: { body: { email: address } } };
        }
        if (ctx.path === "/reset-password" && typeof ctx.body?.token === "string") {
          // Someone with no password yet, from an invitation or a passkey only, is choosing their
          // first: `onPasswordReset` sends no "changed" email for it.
          const pending = await ctx.context.internalAdapter.findVerificationValue(
            `reset-password:${ctx.body.token}`,
          );
          if (
            pending &&
            !(await ctx.context.internalAdapter.findCredentialAccount(pending.value))
          ) {
            if (ctx.request) choosingFirst.set(ctx.request, pending.value);
          }
        }
        if (ctx.path === "/change-password") {
          // A changed password signs out every other session (ADR-0018, 3).
          return { context: { body: { ...ctx.body, revokeOtherSessions: true } } };
        }
        if (ctx.path === "/two-factor/verify-backup-code" && typeof ctx.body?.code === "string") {
          // Recovery codes are read off paper: any case, spaces or a missing dash still match.
          return {
            context: {
              body: { ...ctx.body, code: normalRecoveryCode(ctx.body.code), trustDevice: false },
            },
          };
        }
        if (ctx.path.startsWith("/two-factor/verify-") && ctx.body?.trustDevice === true) {
          // HashiNet trusts no device to skip the authenticator (`withoutTrustedDevices`).
          return { context: { body: { ...ctx.body, trustDevice: false } } };
        }
        if (ctx.path === "/two-factor/enable") {
          // Enabling again would replace the authenticator with a session alone.
          const current = await getSessionFromCtx(ctx);
          if (current?.user.twoFactorEnabled === true) {
            throw new APIError("BAD_REQUEST", {
              code: "TWO_FACTOR_ALREADY_ENABLED",
              message: "An authenticator app is already set up.",
            });
          }
        }
        const changes = CHANGES_PROTECTION.get(ctx.path);
        if (changes) {
          // Removing a passkey or making new recovery codes asks for proof first, from a factor
          // that change accepts (ADR-0011, 9; `proof.ts`).
          const current = await getSessionFromCtx(ctx);
          if (!current || !(await provedFor(db, current.session.id, changes))) {
            throw new APIError("FORBIDDEN", proofRequired(changes));
          }
        }
        if (ADDS_PROTECTION.has(ctx.path)) {
          // Someone who already has protection adds more only with proof from the last 2 hours:
          // otherwise a stolen password, or a stolen session that signed in with protection long
          // ago, could add a factor of its own and use it to take over the rest (ADR-0011, 9).
          const current = await getSessionFromCtx(ctx);
          if (
            current &&
            (await hasProtection(db, current.user.id)) &&
            !(await provedFor(db, current.session.id, "add"))
          ) {
            throw new APIError("FORBIDDEN", proofRequired("add"));
          }
        }
        if (ctx.path === "/passkey/generate-register-options") {
          // The passkey's account is the email the person signs in with, whatever the client asks:
          // a device or password manager then files it under HashiNet and that address, rather
          // than under a display name it can match to nothing, or another site's login.
          const current = await getSessionFromCtx(ctx);
          if (current) return { context: { query: { ...ctx.query, name: current.user.email } } };
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        // After hooks run for failures too, with the error as the result: a wrong code proves
        // nothing.
        if (ctx.context.returned instanceof APIError) return;
        if (ctx.path === "/reset-password" && typeof ctx.body?.token === "string") {
          // An invitation's token works once, either way: a password chosen with it ends its sign-in.
          await ctx.context.internalAdapter.deleteVerificationByIdentifier(
            invitationSignInIdentifier(ctx.body.token),
          );
          return;
        }
        if (ctx.path === "/change-password") {
          const changed = ctx.context.newSession?.user;
          if (changed) tell(passwordChangedEmail(changed.email, new Date(), letterhead));
          return;
        }
        // A passkey, an authenticator code or a recovery code proves the session afresh, whether it
        // signs in or confirms a change.
        if (PROVES.has(ctx.path)) {
          const proving = await getSessionFromCtx(ctx);
          if (proving) {
            await db.session.updateMany({
              where: { id: proving.session.id },
              data: { provedAt: new Date(), provedWith: signInMethodOf(ctx.path) },
            });
          }
        }
        // A passkey that signed in or confirmed a change is marked used: "Try it" reads it back.
        if (ctx.path === "/passkey/verify-authentication") {
          const used = credentialOf(ctx.body);
          if (used !== null) {
            await db.passkey.updateMany({
              where: { credentialID: used },
              data: { lastUsedAt: new Date() },
            });
          }
        }
        // A person's first protection, set up from a password session, proves the session holds
        // it, so the session counts as protected from then on (ADR-0011, 9). Someone who already
        // had protection cannot reach here from a password session (`hooks.before`), and a session
        // that already used protection is left as it signed in.
        const proved =
          ctx.path === "/two-factor/verify-totp"
            ? "authenticator"
            : ctx.path === "/passkey/verify-registration"
              ? "passkey"
              : null;
        if (proved === null) return;
        const current = await getSessionFromCtx(ctx);
        if (!current) return;
        await db.session.updateMany({
          where: { id: current.session.id, signedInWith: "password" },
          data: { signedInWith: proved, provedAt: new Date(), provedWith: proved },
        });
        // Someone with no password who makes a passkey, as after an invitation, has no use for a
        // password link still waiting: its token is withdrawn, so it sets nothing for the rest of
        // its hour. A reset link's and an invitation's tokens are the only ones holding the bare id.
        if (
          proved === "passkey" &&
          !(await db.account.findFirst({
            where: { userId: current.user.id, password: { not: null } },
          }))
        ) {
          await db.verification.deleteMany({ where: { value: current.user.id } });
        }
      }),
    },
    plugins: [
      withoutTrustedDevices(
        twoFactor({
          issuer: "HashiNet",
          allowPasswordless: true,
          backupCodeOptions: { customBackupCodesGenerate: recoveryCodes },
        }),
      ),
      // A passkey counts only with user verification (the device unlock), requested and checked
      // at registration and at every sign-in, so it is two factors whatever holds it
      // (ADR-0011, 9). It is bound to the web's host; WebAuthn allows `localhost` without HTTPS.
      invitationSignIn(),
      passkey({
        rpID: new URL(config.frontendOrigin).hostname,
        rpName: "HashiNet",
        origin: config.frontendOrigin,
        authenticatorSelection: { userVerification: "required", residentKey: "preferred" },
      }),
    ],
  });
}

/** The routes that add a second factor or a passkey. */
const ADDS_PROTECTION: ReadonlySet<string> = new Set([
  "/two-factor/enable",
  "/passkey/generate-register-options",
  "/passkey/verify-registration",
]);

/** Letters and digits that can't be mistaken for one another on paper: no 0, O, 1, I or L. */
const RECOVERY_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** Eight recovery codes such as K7QM-2XFD (40 bits each), each working once. */
function recoveryCodes(): string[] {
  return Array.from({ length: 8 }, () => {
    const chars = Array.from(
      { length: 8 },
      () => RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)],
    );
    return `${chars.slice(0, 4).join("")}-${chars.slice(4).join("")}`;
  });
}

/** A recovery code as typed, in the form it was issued. */
function normalRecoveryCode(typed: string): string {
  const clean = typed.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return clean.length === 8 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : typed.trim();
}

/** The ways of signing in that prove protection; anything else proves nothing. */
const PROVING_METHODS: ReadonlySet<SignInMethod> = new Set([
  "authenticator",
  "recovery_code",
  "passkey",
]);

/**
 * The routes whose success proves the person's protection. Registering a passkey is not one:
 * adding a factor never proves the session by itself, except a person's first protection (below).
 */
const PROVES: ReadonlySet<string> = new Set([
  "/two-factor/verify-totp",
  "/two-factor/verify-backup-code",
  "/passkey/verify-authentication",
]);

/** The routes that change the protection a person already has, and the change each one is. */
const CHANGES_PROTECTION: ReadonlyMap<string, ProofAction> = new Map([
  ["/passkey/delete-passkey", "removePasskey"],
  ["/two-factor/generate-backup-codes", "newRecoveryCodes"],
]);

/** The credential a passkey ceremony answered with, from the request body; null if none. */
function credentialOf(body: unknown): string | null {
  if (typeof body !== "object" || body === null || !("response" in body)) return null;
  const response: unknown = body.response;
  if (typeof response !== "object" || response === null || !("id" in response)) return null;
  return typeof response.id === "string" ? response.id : null;
}

/** Whether the person already has an authenticator app or a passkey. */
export async function hasProtection(
  db: Pick<PrismaClient, "user" | "passkey">,
  userId: string,
): Promise<boolean> {
  const [user, passkeys] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { twoFactorEnabled: true } }),
    db.passkey.count({ where: { userId } }),
  ]);
  return user?.twoFactorEnabled === true || passkeys > 0;
}

/** The library's answer to every reset request, sent or not. */
const RESET_ANSWER = "If this email exists in our system, check your email for the reset link";

/**
 * Whether a reset link may be sent to this address: it belongs to someone with an active
 * membership, and takes one from their budget. Every address costs the same lookup.
 */
async function maySendReset(db: PrismaClient, address: string): Promise<boolean> {
  const user = await db.user.findUnique({
    where: { email: address },
    include: { memberships: { where: { status: "active" }, take: 1 } },
  });
  if (!user || user.memberships.length === 0) return false;
  return consumeResetEmail(db, user.id);
}

/** What a session HashiNet keeps from the one it replaces. */
interface KeptSession {
  activeMembershipId: string | null;
  signedInWith: SignInMethod | null;
  provedAt: Date | null;
  provedWith: SignInMethod | null;
}

/**
 * Changing the password replaces the session that asked (ADR-0018, 3); the new one keeps how the old
 * one signed in and its proof, so a change never lowers what the person may do. Null for any other
 * route, and for a replaced session the library didn't pass on.
 */
function keptFrom(path: string | undefined, replaced: unknown): KeptSession | null {
  if (path !== "/change-password" || typeof replaced !== "object" || replaced === null) return null;
  const field = (name: string): unknown => (name in replaced ? Reflect.get(replaced, name) : null);
  const method = (value: unknown): SignInMethod | null =>
    typeof value === "string" && SIGN_IN_METHODS.has(value as SignInMethod)
      ? (value as SignInMethod)
      : null;
  const membership = field("activeMembershipId");
  const provedAt = field("provedAt");
  return {
    activeMembershipId: typeof membership === "string" ? membership : null,
    signedInWith: method(field("signedInWith")) ?? "password",
    provedAt: provedAt instanceof Date ? provedAt : null,
    provedWith: method(field("provedWith")),
  };
}

const SIGN_IN_METHODS: ReadonlySet<SignInMethod> = new Set([
  "password",
  "authenticator",
  "passkey",
  "recovery_code",
]);

/**
 * How a session signed in, from the route that created it. A password followed by the
 * authenticator creates its session at the authenticator's route, so a `password` session had
 * nothing after the password. Anything unknown counts as the weakest.
 */
function signInMethodOf(path: string | undefined): SignInMethod {
  if (path === "/two-factor/verify-totp") return "authenticator";
  if (path === "/two-factor/verify-backup-code") return "recovery_code";
  if (path?.startsWith("/passkey/")) return "passkey";
  return "password";
}

const TRUST_DEVICE_COOKIE = "trust_device";

function withoutTrustCookie(headers: HeadersInit | null): Headers {
  const copy = new Headers(headers ?? {});
  const cookie = copy.get("cookie");
  if (cookie !== null) {
    const kept = cookie
      .split(";")
      .map((part) => part.trim())
      .filter((part) => !part.split("=")[0]?.endsWith(TRUST_DEVICE_COOKIE));
    copy.set("cookie", kept.join("; "));
  }
  return copy;
}

/**
 * The two-factor plugin's sign-in gate, with any "trust this device" cookie hidden from it, so no
 * device skips the second factor; none is issued either (`hooks.before`).
 */
function withoutTrustedDevices<TPlugin extends ReturnType<typeof twoFactor>>(
  plugin: TPlugin,
): TPlugin {
  const after = plugin.hooks?.after;
  const gate = after?.[0];
  if (!gate || after.length !== 1) {
    // A library upgrade changed the hook layout; refuse to start rather than sign people in
    // without their second factor.
    throw new Error("The Better Auth two-factor plugin no longer has exactly one sign-in gate");
  }
  return {
    ...plugin,
    hooks: {
      ...plugin.hooks,
      after: [
        {
          matcher: gate.matcher,
          handler: async (context) =>
            gate.handler({ ...context, headers: withoutTrustCookie(context.headers ?? null) }),
        },
      ],
    },
  };
}
