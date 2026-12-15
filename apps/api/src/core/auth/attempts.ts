import { GoneException } from "@nestjs/common";
import type { SignInAttempt } from "../../generated/prisma/client.js";
import type { SignInPurpose } from "../../generated/prisma/enums.js";
import type { SecretBox } from "../crypto/secret-box.js";
import type { PrismaClient } from "../database/client.js";
import { apiError } from "../http/error-envelope.js";
import type { Oidc } from "./oidc.js";
import { ATTEMPT_COOKIE, ATTEMPT_MINUTES, cookieOf, digestOf, newToken } from "./sessions.js";
import type { Authorize, Step } from "./sign-in-service.js";

/** A factor a relayed step proved; the session's `signedInWith` is read from them at the end. */
export type Factor = "passkey" | "totp" | "password";

/**
 * What an attempt for an invitation keeps: the names the account is made with, and what is applied
 * once the person is signed in.
 */
export interface InvitationAnswers {
  givenName: string;
  familyName: string;
  phone: string | null;
  business: { name: string; region: string; area: string } | null;
  venue: { name: string; region: string; area: string } | null;
}

export const attemptExpired = () =>
  new GoneException(
    apiError("FLOW_EXPIRED", "This took too long, so it was stopped. Start again."),
  );

/**
 * A sign-in under way (ADR-0019): its row keeps what the browser never sees (the service's flow,
 * sealed; the PKCE verifier; the OIDC state), named by a cookie of its own.
 */
export class Attempts {
  constructor(
    private readonly db: PrismaClient,
    private readonly box: SecretBox,
  ) {}

  /** A new attempt and the authorize request it sends; the token goes in the attempt's cookie. */
  async begin(
    oidc: Oidc,
    purpose: SignInPurpose,
    next: string | null,
  ): Promise<{ token: string; attempt: SignInAttempt; authorize: Authorize }> {
    const { authorize, verifier } = oidc.authorize();
    const { token, digest } = newToken();
    // Attempts left unfinished go when they lapse; this keeps the table to what is under way.
    await this.db.signInAttempt.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    const attempt = await this.db.signInAttempt.create({
      data: {
        tokenDigest: digest,
        purpose,
        verifier,
        state: authorize.state,
        next,
        expiresAt: new Date(Date.now() + ATTEMPT_MINUTES * 60_000),
      },
    });
    return { token, attempt, authorize };
  }

  /** The attempt the request's cookie names, still in time; refused as expired otherwise. */
  async of(cookieHeader: string | null): Promise<SignInAttempt> {
    const token = cookieOf(cookieHeader, ATTEMPT_COOKIE);
    if (token === null) throw attemptExpired();
    const attempt = await this.db.signInAttempt.findUnique({
      where: { tokenDigest: digestOf(token) },
    });
    if (!attempt || attempt.expiresAt.getTime() <= Date.now()) throw attemptExpired();
    return attempt;
  }

  /** The service's flow handle, opened. */
  flowOf(attempt: SignInAttempt): string {
    if (attempt.flow === null) throw attemptExpired();
    return this.box.open(attempt.flow);
  }

  /** Keeps the step's flow, and the factor it proved, if any. */
  async record(attempt: SignInAttempt, step: Step, proved: Factor | null = null): Promise<void> {
    // Each step answers after the last one's row was read, so its factors are this request's.
    const factors =
      proved !== null && !attempt.factors.includes(proved)
        ? [...attempt.factors, proved]
        : attempt.factors;
    await this.db.signInAttempt.update({
      where: { id: attempt.id },
      data: { flow: this.box.seal(step.flow), factors },
    });
  }

  /** The invitation the attempt accepts, once auth has checked its link, and what was answered. */
  async keepInvitation(
    attempt: SignInAttempt,
    invitationId: string,
    answers: InvitationAnswers,
  ): Promise<void> {
    await this.db.signInAttempt.update({
      where: { id: attempt.id },
      data: { invitationId, answers: { ...answers } },
    });
  }

  /** A passkey set up on the way, recorded once the person is signed in. */
  async keepPasskey(
    attempt: SignInAttempt,
    passkey: { id: string; credentialId: string; name: string },
  ): Promise<void> {
    await this.db.signInAttempt.update({ where: { id: attempt.id }, data: { passkey } });
  }

  /** The attempt the callback's `state` names, taken: a callback finishes it once. */
  async take(state: string): Promise<SignInAttempt | null> {
    const attempt = await this.db.signInAttempt.findUnique({ where: { state } });
    if (!attempt) return null;
    const taken = await this.db.signInAttempt.deleteMany({ where: { id: attempt.id } });
    if (taken.count === 0 || attempt.expiresAt.getTime() <= Date.now()) return null;
    return attempt;
  }
}
