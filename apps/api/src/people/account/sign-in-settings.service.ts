import type { AuditAction, AuthenticatorSetup, SignInAnswer, SignInMethods } from "@hashinet/types";
import {
  ConflictException,
  GoneException,
  Inject,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import type { Principal } from "../../core/access/principal.js";
import { AuditLog } from "../../core/audit/audit-log.js";
import { answerOf } from "../../core/auth/answers.js";
import { OIDC, type Oidc } from "../../core/auth/oidc.js";
import { signInFailure } from "../../core/auth/refusals.js";
import { CHANGES_MINUTES } from "../../core/auth/sessions.js";
import {
  type Credential,
  SIGN_IN_SERVICE,
  SignInRefused,
  type SignInService,
  type Step,
  type Visitor,
} from "../../core/auth/sign-in-service.js";
import type { AppConfig } from "../../core/config/config.js";
import { APP_CONFIG } from "../../core/config/config.module.js";
import { SecretBox } from "../../core/crypto/secret-box.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { apiError } from "../../core/http/error-envelope.js";
import { captureFailure } from "../../core/observability/telemetry.js";

const confirmFirst = () =>
  new GoneException(apiError("CONFIRM_REQUIRED", "Confirm it's you first."));

/** Null for a lookup that failed; a failure that isn't the person's refusal is reported. */
function reportedAsNull(error: unknown): null {
  if (!(error instanceof SignInRefused)) captureFailure(error);
  return null;
}

/**
 * Settings › Sign-in and security (ADR-0019): the person's ways in, held by auth, changed through
 * its sign-in service. Each change takes the session's change flow while it is fresh: the sign-in's
 * own for 10 minutes after a passkey or the authenticator, else a Confirm it's you, which starts
 * from an ID token refreshed just now. What HashiNet keeps (whether they have each way in, their
 * passkeys' names and dates) is written after every change, for the access guard and the page.
 */
@Injectable()
export class SignInSettings {
  private readonly box: SecretBox;

  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditLog,
    @Inject(SIGN_IN_SERVICE) private readonly service: SignInService,
    @Inject(OIDC) private readonly oidc: Oidc,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    this.box = new SecretBox(config.encryptionKey);
  }

  /** Runs a call to the service, answering its refusals in HashiNet's words. */
  private async relay<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      return signInFailure(error);
    }
  }

  private async session(principal: Principal) {
    return this.db.session.findUniqueOrThrow({
      where: { id: principal.sessionId },
      include: { user: true },
    });
  }

  /** The session's flow while it may change the sign-in; otherwise the person confirms first. */
  private async changeFlow(principal: Principal): Promise<string> {
    const session = await this.session(principal);
    if (
      session.changeFlow === null ||
      session.changesUntil === null ||
      session.changesUntil.getTime() <= Date.now()
    ) {
      throw confirmFirst();
    }
    return this.box.open(session.changeFlow);
  }

  /** A change on the session's fresh flow; a flow the service has let go asks to confirm again. */
  private async change<T>(principal: Principal, run: (flow: string) => Promise<T>): Promise<T> {
    const flow = await this.changeFlow(principal);
    try {
      return await run(flow);
    } catch (error) {
      if (error instanceof SignInRefused && error.reason === "flow-expired") {
        await this.db.session.update({
          where: { id: principal.sessionId },
          data: { changeFlow: null, changesUntil: null },
        });
        throw confirmFirst();
      }
      return signInFailure(error);
    }
  }

  /** What auth says of the person's ways in, kept for the guard; their passkeys reconciled when the
   * session may read them. */
  async view(principal: Principal, visitor: Visitor): Promise<SignInMethods> {
    const session = await this.session(principal);
    const person = await this.relay(() => this.service.person(visitor, session.user.subject));
    await this.db.user.update({
      where: { id: principal.userId },
      data: {
        email: person.email.toLowerCase() || session.user.email,
        hasPassword: person.password,
        hasAuthenticator: person.totp,
        passkeyCount: person.passkeys,
      },
    });
    let changedAt: string | null = null;
    const fresh =
      session.changeFlow !== null &&
      session.changesUntil !== null &&
      session.changesUntil.getTime() > Date.now();
    if (fresh && session.changeFlow !== null) {
      const flow = this.box.open(session.changeFlow);
      // A flow auth has let go is expected here; the service failing is reported.
      const methods = await this.service.methods(visitor, flow).catch(reportedAsNull);
      if (methods !== null) {
        changedAt = methods.password.changedAt || null;
        await this.reconcile(principal.userId, methods.passkeys);
      }
    }
    const passkeys = await this.db.passkey.findMany({
      where: { userId: principal.userId },
      orderBy: { addedAt: "asc" },
    });
    return {
      passkeys: passkeys.map((p) => ({
        id: p.id,
        name: p.name,
        credentialId: p.credentialId,
        addedAt: p.addedAt?.toISOString() ?? null,
        lastUsedAt: p.lastUsedAt?.toISOString() ?? null,
      })),
      password: { set: person.password, changedAt },
      authenticator: person.totp,
      givenName: person.givenName,
      familyName: person.familyName,
      email: person.email,
    };
  }

  /** HashiNet's record of passkeys follows auth's: new ones named, gone ones dropped. */
  private async reconcile(userId: string, held: { id: string; name: string }[]): Promise<void> {
    await this.db.$transaction([
      this.db.passkey.deleteMany({ where: { userId, id: { notIn: held.map((p) => p.id) } } }),
      ...held.map((p) =>
        this.db.passkey.upsert({
          where: { id: p.id },
          create: { id: p.id, userId, name: p.name },
          update: { name: p.name },
        }),
      ),
    ]);
  }

  /** Starts Confirm it's you with an ID token refreshed now; a refused refresh signs them out. */
  async confirmStart(principal: Principal, visitor: Visitor): Promise<SignInAnswer> {
    const session = await this.session(principal);
    const refreshed = await this.relay(() =>
      this.oidc.refresh(this.box.open(session.refreshToken)),
    );
    if (refreshed === null) {
      await this.db.session.deleteMany({ where: { id: session.id } });
      throw new UnauthorizedException(apiError("SIGN_IN_REQUIRED", "Sign in again to continue."));
    }
    // The old refresh token is used up now: the new one is kept before anything else can fail.
    await this.db.session.update({
      where: { id: session.id },
      data: { refreshToken: this.box.seal(refreshed.refreshToken) },
    });
    const started = await this.relay(() => this.service.confirmStart(visitor, refreshed.idToken));
    await this.db.session.update({
      where: { id: session.id },
      data: { changeFlow: this.box.seal(started.flow), changesUntil: null },
    });
    return answerOf(started);
  }

  /** One step of Confirm it's you; at `confirmed`, the session may change its sign-in. */
  async confirmStep(
    principal: Principal,
    run: (flow: string) => Promise<Step>,
  ): Promise<SignInAnswer> {
    const session = await this.session(principal);
    if (session.changeFlow === null) throw confirmFirst();
    const flow = this.box.open(session.changeFlow);
    const answered = await this.relay(() => run(flow));
    if (answered.next === "confirmed") {
      await this.db.session.update({
        where: { id: session.id },
        data: { changesUntil: new Date(Date.now() + CHANGES_MINUTES * 60_000) },
      });
    }
    return answerOf(answered);
  }

  /** After a change: what auth now says of the ways in, kept; the change audited. */
  private async changed(
    principal: Principal,
    visitor: Visitor,
    action: AuditAction,
    proves: "passkey" | "authenticator" | null = null,
  ): Promise<void> {
    const session = await this.session(principal);
    const person = await this.service.person(visitor, session.user.subject).catch(reportedAsNull);
    await this.db.$transaction(async (tx) => {
      if (person !== null) {
        await tx.user.update({
          where: { id: principal.userId },
          data: {
            email: person.email.toLowerCase() || session.user.email,
            hasPassword: person.password,
            hasAuthenticator: person.totp,
            passkeyCount: person.passkeys,
          },
        });
      }
      // A person's first protection, set up from a password session, proves the session holds it
      // (ADR-0011, 9).
      if (proves !== null && session.signedInWith === "password") {
        await tx.session.update({ where: { id: session.id }, data: { signedInWith: proves } });
      }
      await this.audit.record(
        principal,
        {
          action,
          category: "auth",
          businessId: principal.businessId,
          venueId: null,
          target: { type: "user", id: principal.userId },
        },
        tx,
      );
    });
  }

  /**
   * After a change that takes a way in away or replaces one (the password, an address, a passkey,
   * the authenticator), every other session of the person's ends, HashiNet's and auth's: one of them
   * may be the reason for the change.
   */
  private async endOtherSessions(principal: Principal, v: Visitor): Promise<void> {
    const others = await this.db.session.findMany({
      where: { userId: principal.userId, id: { not: principal.sessionId } },
      select: { id: true, serviceSession: true },
    });
    await this.db.session.deleteMany({ where: { id: { in: others.map((o) => o.id) } } });
    for (const other of others) {
      await this.service.signOut(v, other.serviceSession).catch(captureFailure);
    }
  }

  async setName(principal: Principal, v: Visitor, givenName: string, familyName: string) {
    await this.change(principal, (flow) => this.service.setName(v, flow, givenName, familyName));
    // The name HashiNet shows its teams follows the official one.
    await this.db.user.update({
      where: { id: principal.userId },
      data: { name: `${givenName} ${familyName}`.slice(0, 160) },
    });
    await this.changed(principal, v, "account.name");
  }

  async emailChange(principal: Principal, v: Visitor, newEmail: string) {
    const sent = await this.change(principal, (flow) =>
      this.service.emailChange(v, flow, newEmail),
    );
    return { expiresIn: sent.expiresIn, resendAfter: sent.resendAfter };
  }

  async emailConfirm(principal: Principal, v: Visitor, code: string) {
    await this.change(principal, (flow) => this.service.emailChangeConfirm(v, flow, code));
    await this.changed(principal, v, "account.email");
    await this.endOtherSessions(principal, v);
  }

  async passkeyBegin(principal: Principal, v: Visitor): Promise<SignInAnswer> {
    const begun = await this.change(principal, (flow) => this.service.setupPasskeyBegin(v, flow));
    return answerOf(begun);
  }

  async passkeyFinish(principal: Principal, v: Visitor, credential: Credential, name: string) {
    const added = await this.change(principal, (flow) =>
      this.service.setupPasskeyFinish(v, flow, credential, name),
    );
    if ("id" in added && typeof added.id === "string" && !("flow" in added)) {
      const now = new Date();
      await this.db.passkey.upsert({
        where: { id: added.id },
        create: {
          id: added.id,
          userId: principal.userId,
          name,
          credentialId: added.credentialId,
          addedAt: now,
        },
        update: { name, credentialId: added.credentialId },
      });
    }
    await this.changed(principal, v, "passkey.add", "passkey");
  }

  async passkeyRemove(principal: Principal, v: Visitor, id: string) {
    await this.change(principal, (flow) => this.service.remove(v, flow, "passkey", id));
    await this.db.passkey.deleteMany({ where: { id, userId: principal.userId } });
    await this.changed(principal, v, "passkey.remove");
    await this.endOtherSessions(principal, v);
  }

  async setPassword(principal: Principal, v: Visitor, password: string) {
    await this.change(principal, (flow) => this.service.setupPassword(v, flow, password));
    await this.changed(principal, v, "password.set");
    await this.endOtherSessions(principal, v);
  }

  async authenticatorBegin(
    principal: Principal,
    v: Visitor,
    currentCode: string | null,
  ): Promise<AuthenticatorSetup> {
    return this.change(principal, (flow) => this.service.setupTotpBegin(v, flow, currentCode));
  }

  async authenticatorFinish(principal: Principal, v: Visitor, code: string) {
    await this.change(principal, (flow) => this.service.setupTotpFinish(v, flow, code));
    await this.changed(principal, v, "authenticator.add", "authenticator");
  }

  async authenticatorRemove(principal: Principal, v: Visitor) {
    await this.change(principal, (flow) => this.service.remove(v, flow, "totp", null));
    await this.changed(principal, v, "authenticator.remove");
    await this.endOtherSessions(principal, v);
  }

  /**
   * Leaves HashiNet: the person's teams first (refused for the only owner of a business, or the only
   * admin of HashiNet), then their account at auth, which is deleted and told. What they recorded
   * stays in the books and the audit log, under their name.
   */
  async leave(principal: Principal, v: Visitor) {
    const held = await this.db.membership.findMany({
      where: { userId: principal.userId, status: "active", role: { in: ["owner", "admin"] } },
      include: { business: { select: { name: true } } },
    });
    for (const m of held) {
      const others = await this.db.membership.count({
        where: {
          scope: m.scope,
          businessId: m.businessId,
          role: m.role,
          status: "active",
          id: { not: m.id },
        },
      });
      if (others === 0) {
        const of = m.business?.name ?? "HashiNet";
        throw new ConflictException(
          apiError(
            "ONLY_OWNER",
            `You're the only ${m.role === "admin" ? "admin" : "owner"} of ${of}. Make someone else one first.`,
          ),
        );
      }
    }
    await this.change(principal, (flow) => this.service.leave(v, flow));
    await this.db.$transaction(async (tx) => {
      await tx.membership.updateMany({
        where: { userId: principal.userId, status: "active" },
        data: { status: "removed" },
      });
      await tx.passkey.deleteMany({ where: { userId: principal.userId } });
      await tx.user.update({
        where: { id: principal.userId },
        data: { hasPassword: false, hasAuthenticator: false, passkeyCount: 0 },
      });
      await this.audit.record(
        principal,
        {
          action: "account.leave",
          category: "auth",
          businessId: principal.businessId,
          venueId: null,
          target: { type: "user", id: principal.userId },
        },
        tx,
      );
      await tx.session.deleteMany({ where: { userId: principal.userId } });
    });
  }
}
