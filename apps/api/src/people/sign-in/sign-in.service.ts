import type { InvitationPreview } from "@hashinet/types";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import type { SignInMethod } from "../../core/access/principal.js";
import { Attempts, attemptExpired, type Factor } from "../../core/auth/attempts.js";
import { OIDC, type Oidc, type SignedIn } from "../../core/auth/oidc.js";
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
  type Names,
  SIGN_IN_SERVICE,
  SignInRefused,
  type SignInService,
  SignInUnavailable,
  type Step,
  type Visitor,
} from "../../core/auth/sign-in-service.js";
import type { AppConfig } from "../../core/config/config.js";
import { APP_CONFIG } from "../../core/config/config.module.js";
import { SecretBox } from "../../core/crypto/secret-box.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { parseInput } from "../../core/http/validation.js";
import { captureFailure } from "../../core/observability/telemetry.js";
import { businessDayOf } from "../../core/time/business-day.js";
import type { SignInAttempt } from "../../generated/prisma/client.js";
import type { SignInPurpose } from "../../generated/prisma/enums.js";
import {
  businessAnswers,
  InvitationsService,
  invitationToken,
  previewOf,
} from "../invitations/invitations.service.js";
import { pending } from "../invitations/pending.js";

/** Why a callback didn't sign anyone in, as the sign-in page words it. */
type CallbackProblem =
  | "expired"
  | "unavailable"
  | "no-access"
  | "invitation"
  | "deactivated"
  | "removed";

export type Finished =
  /** `deletesOn`: a removed person's deletion day in Dar es Salaam, which their page names. */
  | { kind: "refused"; problem: CallbackProblem; deletesOn: string | null }
  | { kind: "signed-in"; token: string; maxAgeSeconds: number; goTo: string };

/** The account's name, as auth holds it: every account is made with one, so one without is refused. */
function nameOf(signedIn: SignedIn): string {
  if (signedIn.name === null) throw new SignInUnavailable("Auth's account has no name");
  return signedIn.name.slice(0, 160);
}

/** How a session signed in, from the factors its steps proved. */
function methodOf(factors: string[]): SignInMethod {
  if (factors.includes("passkey")) return "passkey";
  if (factors.includes("totp")) return "authenticator";
  return "password";
}

/** The answers an invitation's attempt kept, read back as they were checked. */
const answersShape = z.object({
  givenName: z.string(),
  familyName: z.string(),
  phone: z.string().nullable(),
  business: businessAnswers.shape.business.nullable(),
  venue: businessAnswers.shape.venue.nullable(),
});
const invitationLink = z.object({ token: invitationToken });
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

  begin(purpose: SignInPurpose, next: string | null) {
    return this.attempts.begin(this.oidc, purpose, next);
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

  /**
   * What an invitation's link offers. Auth checks the link first, so nothing is said of who was
   * invited, or by whom, for one it didn't send. Opening it uses nothing up.
   */
  async openInvitation(visitor: Visitor, body: unknown): Promise<InvitationPreview> {
    const { token } = parseInput(invitationLink, body);
    const { authorize } = this.oidc.authorize();
    const opened = await this.service.accept(visitor, authorize, token);
    return previewOf(await this.invitations.ofAuth(opened.invitation));
  }

  /**
   * Opens the link's set-up with the answers its invitation asks for, checked before anything is
   * made; the attempt keeps them until the person has a way in and is signed in.
   */
  async acceptInvitation(
    visitor: Visitor,
    begun: Awaited<ReturnType<Attempts["begin"]>>,
    body: unknown,
  ): Promise<Step> {
    const { token } = parseInput(invitationLink, body);
    const opened = await this.service.accept(visitor, begun.authorize, token);
    const invitation = await this.invitations.ofAuth(opened.invitation);
    const answers = this.invitations.answersFor(invitation, body);
    await this.attempts.keepInvitation(begun.attempt, invitation.id, answers);
    await this.recorded(begun.attempt, opened, null);
    return opened;
  }

  /** The names an invitation's set-up makes the account with. */
  namesOf(attempt: SignInAttempt): Names {
    if (attempt.answers === null) throw attemptExpired();
    const { givenName, familyName } = answersShape.parse(attempt.answers);
    return { givenName, familyName };
  }

  /**
   * The callback: the attempt `state` names, taken once and only in the browser that began it; the
   * code exchanged for who signed in (the account, its email and name); the person found or made by
   * `sub`, with what auth's sign-in service says of their ways in; an invitation applied; and
   * HashiNet's session. Someone with no membership and no invitation waiting gets no session, and
   * auth's is ended.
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
      return { kind: "refused", problem: "expired", deletesOn: null };
    }
    const visitor = visitorOf(request);
    let signedIn: Awaited<ReturnType<Oidc["exchange"]>>;
    let ways: Awaited<ReturnType<SignInService["person"]>>;
    try {
      signedIn = await this.oidc.exchange(code, attempt.verifier);
      ways = await this.service.person(visitor, signedIn.sub);
    } catch (error) {
      captureFailure(error);
      return { kind: "refused", problem: "unavailable", deletesOn: null };
    }
    const email = signedIn.email.toLowerCase();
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
          return { kind: "refused", problem: "unavailable", deletesOn: null };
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
        return { kind: "refused", problem: "unavailable", deletesOn: null };
      }
    }
    const answers = attempt.answers === null ? null : answersShape.parse(attempt.answers);
    const kept = attempt.passkey === null ? null : passkeyShape.parse(attempt.passkey);
    const signedInWith = methodOf(attempt.factors);
    const fresh = signedInWith !== "password" || attempt.purpose === "invitation";
    const serviceSession = attempt.serviceSession;

    let outcome:
      | {
          token: string;
          maxAgeSeconds: number;
          waiting: number;
          members: number;
          ended: string[];
          leaving: boolean;
        }
      | { refused: "deactivated" | "removed"; deletesAt: Date | null }
      | null;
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
        // Deleted, with auth not yet done deleting the account: nothing of theirs comes back.
        if (known?.deletedAt) return { refused: "removed" as const, deletesAt: null };
        const user = known
          ? await tx.user.update({
              where: { id: known.id },
              // Someone who left and came back has a new account, with the names just given.
              data: {
                ...facts,
                subject: signedIn.sub,
                ...(relink ? { name: nameOf(signedIn) } : {}),
              },
            })
          : await tx.user.create({
              data: {
                subject: signedIn.sub,
                name: nameOf(signedIn),
                phone: answers?.phone ?? null,
                ...facts,
              },
            });
        // A deactivated person is refused before anything is accepted: no invitation of theirs is used up.
        if (user.state === "deactivated")
          return { refused: "deactivated" as const, deletesAt: null };
        if (attempt.invitationId !== null) {
          const business = answers?.business ? businessAnswers.parse(answers) : null;
          await this.invitations.accept(tx, attempt.invitationId, user, business);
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
        // A removed person's sign-in is refused with no invitation to accept; a leaving person signs in to
        // only the page that cancels it (ADR-0020). Read again: an accepted invitation keeps the account.
        const { state, deletesAt } = await tx.user.findUniqueOrThrow({
          where: { id: user.id },
          select: { state: true, deletesAt: true },
        });
        const members = await tx.membership.count({ where: { userId: user.id, status: "active" } });
        const waiting = await tx.invitation.count({
          where: { email: user.email, ...pending(now) },
        });
        if (state === "removed" && waiting === 0) return { refused: state, deletesAt };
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
        return {
          ...started,
          waiting,
          members,
          ended: ended.map((e) => e.serviceSession),
          leaving: state === "leaving",
        };
      });
    } catch (error) {
      // The invitation was used, revoked or replaced while the person set up their way in.
      if (error instanceof NotFoundException) {
        await this.endServiceSession(request, serviceSession);
        return { kind: "refused", problem: "invitation", deletesOn: null };
      }
      if (error instanceof SignInUnavailable) {
        captureFailure(error);
        await this.endServiceSession(request, serviceSession);
        return { kind: "refused", problem: "unavailable", deletesOn: null };
      }
      throw error;
    }
    if (outcome === null || "refused" in outcome) {
      await this.endServiceSession(request, serviceSession);
      return outcome === null
        ? { kind: "refused", problem: "no-access", deletesOn: null }
        : {
            kind: "refused",
            problem: outcome.refused,
            deletesOn: outcome.deletesAt ? businessDayOf(outcome.deletesAt) : null,
          };
    }
    for (const ended of outcome.ended) await this.endServiceSession(request, ended);
    // Someone with no team yet goes to the invitations waiting for them.
    return {
      kind: "signed-in",
      token: outcome.token,
      maxAgeSeconds: outcome.maxAgeSeconds,
      goTo: outcome.leaving
        ? "/leaving"
        : outcome.members === 0
          ? "/invite"
          : (attempt.next ?? "/"),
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
