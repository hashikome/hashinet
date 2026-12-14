import type { InvitationPreview } from "@hashinet/types";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import type { SignInMethod } from "../../core/access/principal.js";
import { Attempts, type Factor, type InvitationAnswers } from "../../core/auth/attempts.js";
import { OIDC, type Oidc } from "../../core/auth/oidc.js";
import {
  ATTEMPT_COOKIE,
  CHANGES_MINUTES,
  cookieOf,
  digestOf,
  sessionOf,
  startSession,
  visitorOf,
} from "../../core/auth/sessions.js";
import {
  SIGN_IN_SERVICE,
  SignInRefused,
  type SignInService,
  type Step,
} from "../../core/auth/sign-in-service.js";
import type { AppConfig } from "../../core/config/config.js";
import { APP_CONFIG } from "../../core/config/config.module.js";
import { SecretBox } from "../../core/crypto/secret-box.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { parseInput } from "../../core/http/validation.js";
import { captureFailure } from "../../core/observability/telemetry.js";
import type { SignInAttempt } from "../../generated/prisma/client.js";
import type { SignInPurpose } from "../../generated/prisma/enums.js";
import {
  type AcceptAnswers,
  acceptBusinessInput,
  InvitationsService,
  invitationGone,
  linkToken,
} from "../invitations/invitations.service.js";
import { pending } from "../invitations/pending.js";

/** Why a callback didn't sign anyone in, as the sign-in page words it. */
type CallbackProblem = "expired" | "unavailable" | "no-access" | "invitation";

export type Finished =
  | { kind: "refused"; problem: CallbackProblem }
  | { kind: "signed-in"; token: string; maxAgeSeconds: number; goTo: string };

/** How a session signed in, from the factors its steps proved. */
function methodOf(factors: string[]): SignInMethod {
  if (factors.includes("passkey")) return "passkey";
  if (factors.includes("totp")) return "authenticator";
  return "password";
}

/** The answers an invitation's attempt kept, read back as they were checked. */
const answersShape = z.object({
  person: z.object({ name: z.string(), phone: z.string().nullable() }),
  business: acceptBusinessInput.shape.business.nullable(),
  venue: acceptBusinessInput.shape.venue.nullable(),
});
const passkeyShape = z.object({ id: z.string(), credentialId: z.string(), name: z.string() });

/**
 * Signing in through auth's sign-in service (ADR-0019): the attempt, and at its end HashiNet's own
 * session. The person is found by auth's ID for them; an invitation is applied in the same
 * transaction as their session, so nobody is left signed in to nothing.
 */
@Injectable()
export class SignIn {
  readonly attempts: Attempts;
  private readonly box: SecretBox;

  constructor(
    private readonly db: PrismaService,
    @Inject(SIGN_IN_SERVICE) readonly service: SignInService,
    @Inject(OIDC) private readonly oidc: Oidc,
    @Inject(APP_CONFIG) config: AppConfig,
    private readonly invitations: InvitationsService,
  ) {
    this.box = new SecretBox(config.encryptionKey);
    this.attempts = new Attempts(db, this.box);
  }

  begin(purpose: SignInPurpose, extra: Parameters<Attempts["begin"]>[2]) {
    return this.attempts.begin(this.oidc, purpose, extra);
  }

  /** Keeps a step's flow and what it proved; at `done`, what the callback needs. */
  async recorded(attempt: SignInAttempt, step: Step, proved: Factor | null): Promise<void> {
    await this.attempts.record(attempt, step, proved);
    if (step.next === "done") {
      await this.db.signInAttempt.update({
        where: { id: attempt.id },
        data: { serviceSession: step.session, credentialId: step.credentialId },
      });
    }
  }

  preview(token: string, visitorIp: string): Promise<InvitationPreview> {
    return this.invitations.preview(token, visitorIp);
  }

  /** The invitation a link names, and the answers it asks for, checked before anything is spent. */
  async invitationAnswers(
    body: unknown,
  ): Promise<{ invitation: string; token: string; answers: InvitationAnswers }> {
    const { token } = parseInput(z.object({ token: linkToken }).passthrough(), body);
    const invitation = await this.invitations.ofLink(token);
    if (!invitation) throw invitationGone();
    const answers = this.invitations.answersFor(invitation, body);
    return {
      invitation: invitation.id,
      token,
      answers: {
        person: {
          name: answers.person.name,
          phone: "phone" in answers.person ? answers.person.phone : null,
        },
        business: answers.kind === "business" ? answers.business : null,
        venue: answers.kind === "business" ? answers.venue : null,
      },
    };
  }

  /**
   * The callback: the attempt `state` names, taken once and only in the browser that began it; the
   * code exchanged for a verified ID token; the person found or made by `sub`, with what auth says of
   * their ways in; an invitation applied; and HashiNet's session. Someone with no membership and no
   * invitation waiting gets no session, and auth's is ended.
   */
  async finish(request: Request, code: string, state: string): Promise<Finished> {
    const attempt = await this.attempts.take(state);
    const browser = cookieOf(request.headers.cookie ?? null, ATTEMPT_COOKIE);
    if (
      !attempt ||
      browser === null ||
      digestOf(browser) !== attempt.tokenDigest ||
      attempt.serviceSession === null
    ) {
      return { kind: "refused", problem: "expired" };
    }
    const visitor = visitorOf(request);
    let signedIn: Awaited<ReturnType<Oidc["exchange"]>>;
    let ways: Awaited<ReturnType<SignInService["person"]>>;
    try {
      signedIn = await this.oidc.exchange(code, attempt.verifier);
      ways = await this.service.person(visitor, signedIn.sub);
    } catch (error) {
      captureFailure(error);
      return { kind: "refused", problem: "unavailable" };
    }
    const email = (ways.email || signedIn.email).toLowerCase();
    // Someone HashiNet knows by this address under another ID of auth's is the same person only
    // when that account is gone (they left, and were invited back). While it lives, the address is
    // stale here: it moves to what auth says of that account, and this sign-in is someone new.
    const byEmail = await this.db.user.findUnique({ where: { email } });
    let relink = false;
    if (byEmail !== null && byEmail.subject !== signedIn.sub) {
      let other: Awaited<ReturnType<SignInService["person"]>> | null;
      try {
        other = await this.service.person(visitor, byEmail.subject);
      } catch (error) {
        if (!(error instanceof SignInRefused && error.reason === "not-recognised")) {
          captureFailure(error);
          return { kind: "refused", problem: "unavailable" };
        }
        other = null;
      }
      if (other === null) relink = true;
      else if (other.email.toLowerCase() !== email) {
        await this.db.user.update({
          where: { id: byEmail.id },
          data: { email: other.email.toLowerCase() },
        });
      } else {
        captureFailure(new Error("Two of auth's accounts give HashiNet the same address"));
        return { kind: "refused", problem: "unavailable" };
      }
    }
    const answers = attempt.answers === null ? null : answersShape.parse(attempt.answers);
    const kept = attempt.passkey === null ? null : passkeyShape.parse(attempt.passkey);
    const signedInWith = methodOf(attempt.factors);
    const fresh = signedInWith !== "password" || attempt.purpose === "invitation";
    const serviceSession = attempt.serviceSession;

    let outcome: {
      token: string;
      maxAgeSeconds: number;
      waiting: number;
      members: number;
      ended: string[];
    } | null;
    try {
      outcome = await this.db.$transaction(async (tx) => {
        const known =
          (await tx.user.findUnique({ where: { subject: signedIn.sub } })) ??
          (relink ? await tx.user.findUnique({ where: { email } }) : null);
        const facts = {
          email,
          hasPassword: ways.password,
          hasAuthenticator: ways.totp,
          passkeyCount: ways.passkeys,
        };
        const user = known
          ? await tx.user.update({
              where: { id: known.id },
              data: { ...facts, subject: signedIn.sub },
            })
          : await tx.user.create({
              data: {
                subject: signedIn.sub,
                name:
                  answers?.person.name ||
                  [ways.givenName, ways.familyName].join(" ").trim() ||
                  signedIn.name ||
                  email.slice(0, email.indexOf("@")),
                phone: answers?.person.phone ?? null,
                ...facts,
              },
            });
        if (attempt.purpose === "invitation" && attempt.invitationId !== null && answers !== null) {
          const accepting: AcceptAnswers =
            answers.business !== null && answers.venue !== null && answers.person.phone !== null
              ? {
                  kind: "business",
                  person: { name: answers.person.name, phone: answers.person.phone },
                  business: answers.business,
                  venue: answers.venue,
                }
              : { kind: "member", person: { name: answers.person.name } };
          await this.invitations.accept(tx, attempt.invitationId, user, accepting);
        }
        const now = new Date();
        if (kept !== null) {
          await tx.passkey.upsert({
            where: { id: kept.id },
            create: { ...kept, userId: user.id, addedAt: now, lastUsedAt: now },
            update: { lastUsedAt: now },
          });
        }
        if (attempt.credentialId !== null) {
          await tx.passkey.updateMany({
            where: { userId: user.id, credentialId: attempt.credentialId },
            data: { lastUsedAt: now },
          });
        }
        const members = await tx.membership.count({ where: { userId: user.id, status: "active" } });
        const waiting = await tx.invitation.count({
          where: { OR: [{ subject: user.subject }, { email: user.email }], ...pending(now) },
        });
        if (members === 0 && waiting === 0) return null;
        // A reset password ends every session the person had, as a stolen one might be among them.
        const ended =
          attempt.purpose === "reset"
            ? await tx.session.findMany({
                where: { userId: user.id },
                select: { serviceSession: true },
              })
            : [];
        if (ended.length > 0) await tx.session.deleteMany({ where: { userId: user.id } });
        await tx.user.update({ where: { id: user.id }, data: { lastSignedInAt: now } });
        const started = await startSession(tx, {
          userId: user.id,
          signedInWith,
          serviceSession,
          refreshToken: this.box.seal(signedIn.refreshToken),
          changeFlow: fresh && attempt.flow !== null ? attempt.flow : null,
          changesUntil: fresh ? new Date(now.getTime() + CHANGES_MINUTES * 60_000) : null,
          ip: visitor.ip,
          agent: visitor.agent,
        });
        return { ...started, waiting, members, ended: ended.map((e) => e.serviceSession) };
      });
    } catch (error) {
      // The invitation was used, revoked or replaced while the person set up their way in.
      if (error instanceof NotFoundException) {
        await this.endServiceSession(request, serviceSession);
        return { kind: "refused", problem: "invitation" };
      }
      throw error;
    }
    if (outcome === null) {
      await this.endServiceSession(request, serviceSession);
      return { kind: "refused", problem: "no-access" };
    }
    for (const ended of outcome.ended) await this.endServiceSession(request, ended);
    // Someone with no team yet goes to the invitations waiting for them.
    return {
      kind: "signed-in",
      token: outcome.token,
      maxAgeSeconds: outcome.maxAgeSeconds,
      goTo: outcome.members === 0 ? "/invite" : (attempt.next ?? "/"),
    };
  }

  /** Ends the request's session, HashiNet's and auth's; nothing to end is fine. */
  async signOut(request: Request): Promise<void> {
    const session = await sessionOf(this.db, request.headers.cookie ?? null);
    if (!session) return;
    await this.db.session.deleteMany({ where: { id: session.id } });
    await this.endServiceSession(request, session.serviceSession);
  }

  private async endServiceSession(request: Request, serviceSession: string): Promise<void> {
    try {
      await this.service.signOut(visitorOf(request), serviceSession);
    } catch (error) {
      // HashiNet's session is gone either way; auth's lapses on its own.
      captureFailure(error);
    }
  }
}
