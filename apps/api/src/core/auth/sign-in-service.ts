import { SIGN_IN_REFUSALS, SIGN_IN_STEPS, type SignInRefusal } from "@hashinet/types";
import { z } from "zod";
import type { SignInConfig } from "../config/config.js";

/**
 * Auth's sign-in service (ADR-0019), as HashiNet's API calls it: `POST /v1/<endpoint>` on HashiNet's
 * private network to it, with HashiNet's key and the visitor the edge saw. Every answer is a step or
 * one of a closed set of refusals; this is the one place that reads them, so the rest of HashiNet
 * sees typed answers only. The service's code (auth `signin/service.go` and `signin/settings.go`) is the contract.
 */

export const SIGN_IN_SERVICE = Symbol("SIGN_IN_SERVICE");

/** Who is signing in, as HashiNet's edge saw them. */
export interface Visitor {
  ip: string;
  agent: string;
}

/** The service refused the step, with one of its closed reasons. */
export class SignInRefused extends Error {
  constructor(
    readonly reason: SignInRefusal | "not-yours",
    readonly retryAfter: number | null,
  ) {
    super(`The sign-in service refused: ${reason}`);
  }
}

/** The service, or Zitadel or the mailer behind it, couldn't be reached or failed. */
export class SignInUnavailable extends Error {}

const step = z.object({
  flow: z.string().min(1),
  next: z.enum(SIGN_IN_STEPS),
  email: z.string().nullable().default(null),
  app: z.string().nullable().default(null),
  publicKey: z.record(z.string(), z.unknown()).nullable().default(null),
  sent: z.boolean().nullable().default(null),
  expiresIn: z.number().nullable().default(null),
  resendAfter: z.number().nullable().default(null),
  callbackUrl: z.string().nullable().default(null),
  session: z.string().nullable().default(null),
  credentialId: z.string().nullable().default(null),
  id: z.string().nullable().default(null),
  ways: z
    .array(z.enum(["passkey", "totp", "password"]))
    .nullable()
    .default(null),
});
export type Step = z.infer<typeof step>;

/** The set-up an invitation's link opens: for whom, and which invitation, once auth has checked it. */
const acceptedInvitation = step.extend({
  email: z.string().min(1),
  invitation: z.string().min(1),
});
export type AcceptedInvitation = z.infer<typeof acceptedInvitation>;

const empty = z.object({});
/** Exactly `{}`, read as null: told apart from a step in the answers that may be either. */
const nothing = z.strictObject({}).transform(() => null);
const sentEmail = z.object({
  sent: z.literal(true),
  expiresIn: z.number(),
  resendAfter: z.number(),
});
const invited = z.object({
  sent: z.literal(true),
  existing: z.boolean().default(false),
  expiresIn: z.number(),
  /** Auth's ID for the invitation, which `accept` answers for its link. */
  invitation: z.string().min(1),
});
const resetAsked = z.object({ expiresIn: z.number() });
const resetChecked = z.object({ email: z.string() });
const authenticatorSetup = z.object({ uri: z.string(), secret: z.string() });
const passkeyAdded = z.object({ id: z.string(), credentialId: z.string() });
/** A passkey as auth records it; a date is RFC 3339 UTC, or "" when auth doesn't know it. */
const passkey = z.object({
  id: z.string(),
  name: z.string(),
  addedAt: z.string(),
  lastUsedAt: z.string(),
});
const methods = z.object({
  passkeys: z.array(passkey),
  password: z.object({ set: z.boolean(), changedAt: z.string() }),
  totp: z.object({ set: z.boolean() }),
  person: z.object({ givenName: z.string(), familyName: z.string(), email: z.string() }),
});
export type Methods = z.infer<typeof methods>;
const person = z.object({
  givenName: z.string(),
  familyName: z.string(),
  // Every account has one; an answer without it is refused, never stored or worked around.
  email: z.string().min(1),
  passkeys: z.number().int(),
  /** Each passkey, as `methods` gives it: what Account and security lists. */
  passkeyList: z.array(passkey),
  password: z.boolean(),
  totp: z.boolean(),
});
export type Person = z.infer<typeof person>;
const emailChanged = z.object({ email: z.string() });

/** The product's OIDC authorize request, which the service sends to Zitadel as the login client. */
export interface Authorize {
  client_id: string;
  redirect_uri: string;
  scope: string;
  code_challenge: string;
  state: string;
}

/** The person's own names, for the account an invitation's set-up makes. */
export interface Names {
  givenName: string;
  familyName: string;
}

/** A passkey ceremony's answer from the browser, passed through as it came. */
export type Credential = Record<string, unknown>;

/**
 * One method per endpoint HashiNet uses. `invitations` names only `member`, HashiNet's one role in
 * auth; what a person may do in HashiNet is their membership's (ADR-0019, 3).
 */
export interface SignInService {
  start(v: Visitor, authorize: Authorize, invite: string | null): Promise<Step>;
  identify(v: Visitor, flow: string, email: string): Promise<Step>;
  passkeyBegin(v: Visitor, flow: string): Promise<Step>;
  passkeyFinish(v: Visitor, flow: string, credential: Credential): Promise<Step>;
  password(v: Visitor, flow: string, password: string): Promise<Step>;
  totp(v: Visitor, flow: string, code: string): Promise<Step>;
  sendCode(v: Visitor, flow: string): Promise<Step>;
  confirmEmail(v: Visitor, flow: string, code: string): Promise<Step>;
  changePassword(v: Visitor, flow: string, password: string): Promise<Step>;
  signOut(v: Visitor, session: string): Promise<void>;
  resetRequest(v: Visitor, email: string): Promise<{ expiresIn: number }>;
  /** The address a reset link is for, without using the link up; a wrong one counts as a wrong code. */
  resetCheck(v: Visitor, token: string): Promise<{ email: string }>;
  resetComplete(v: Visitor, authorize: Authorize, token: string, password: string): Promise<Step>;
  invite(
    v: Visitor,
    invitation: { email: string; team: string | null; as: string; inviter: string | null },
  ): Promise<z.infer<typeof invited>>;
  /** Ends an address's invitation at auth: its link answers expired from then on. */
  revokeInvitation(v: Visitor, email: string): Promise<void>;
  /**
   * Opens an invitation's link, as often as it is opened: nothing is made or used up until a way in
   * is set up.
   */
  accept(v: Visitor, authorize: Authorize, token: string): Promise<AcceptedInvitation>;
  confirmStart(v: Visitor, idToken: string): Promise<Step>;
  methods(v: Visitor, flow: string): Promise<Methods>;
  person(v: Visitor, sub: string): Promise<Person>;
  setName(v: Visitor, flow: string, givenName: string, familyName: string): Promise<void>;
  emailChange(v: Visitor, flow: string, newEmail: string): Promise<z.infer<typeof sentEmail>>;
  emailChangeConfirm(v: Visitor, flow: string, code: string): Promise<{ email: string }>;
  /**
   * A set-up flow's first way in answers the next step, and makes the account with `names`; a
   * Settings flow's answers nothing, and gives none.
   */
  setupPassword(
    v: Visitor,
    flow: string,
    password: string,
    names: Names | null,
  ): Promise<Step | null>;
  setupPasskeyBegin(v: Visitor, flow: string, names: Names | null): Promise<Step>;
  /** Auth names the passkey: its provider, else the browser and system the visitor's agent says. */
  setupPasskeyFinish(
    v: Visitor,
    flow: string,
    credential: Credential,
  ): Promise<Step | { id: string; credentialId: string }>;
  setupTotpBegin(
    v: Visitor,
    flow: string,
    currentCode: string | null,
  ): Promise<{ uri: string; secret: string }>;
  setupTotpFinish(v: Visitor, flow: string, code: string): Promise<void>;
  remove(v: Visitor, flow: string, method: "passkey" | "totp", id: string | null): Promise<void>;
  /**
   * Deletes one of HashiNet's people at auth, once HashiNet has deleted its own data of them (ADR-0020):
   * the same answer for someone already gone. Auth tells them.
   */
  removePerson(v: Visitor, sub: string): Promise<void>;
}

const refusal = z.object({
  error: z.enum([...SIGN_IN_REFUSALS, "not-yours"]),
  retryAfter: z.number().int().positive().nullable().default(null),
});

/** The service over HTTP. */
export class HttpSignInService implements SignInService {
  constructor(
    private readonly config: SignInConfig,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  private async call<T extends z.ZodType>(
    endpoint: string,
    v: Visitor,
    body: Record<string, unknown>,
    answer: T,
  ): Promise<z.infer<T>> {
    let response: Response;
    try {
      response = await this.fetchFn(`${this.config.serviceUrl}/v1/${endpoint}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.config.key}`,
          "Content-Type": "application/json",
          "X-Visitor-IP": v.ip,
          "X-Visitor-Agent": v.agent.slice(0, 512),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      throw new SignInUnavailable(`The sign-in service can't be reached: ${String(error)}`);
    }
    const json: unknown = await response.json().catch(() => null);
    if (response.status >= 400 && response.status < 500) {
      const refused = refusal.safeParse(json);
      // A refusal outside the closed set (a body too large), or HashiNet's key refused (401
      // `not-allowed`), is HashiNet's fault, never the person's: it is reported, not worded. A 401
      // otherwise is the person's (`not-recognised`, `wrong-code`).
      if (!refused.success || (response.status === 401 && refused.data.error === "not-allowed")) {
        throw new SignInUnavailable(
          `The sign-in service answered ${response.status} to ${endpoint}`,
        );
      }
      throw new SignInRefused(refused.data.error, refused.data.retryAfter);
    }
    if (!response.ok) {
      throw new SignInUnavailable(`The sign-in service answered ${response.status} to ${endpoint}`);
    }
    const parsed = answer.safeParse(json);
    if (!parsed.success) {
      throw new SignInUnavailable(`The sign-in service's answer to ${endpoint} wasn't understood`);
    }
    return parsed.data;
  }

  start(v: Visitor, authorize: Authorize, invite: string | null) {
    return this.call("start", v, { authorize, ...(invite ? { invite } : {}) }, step);
  }
  identify(v: Visitor, flow: string, email: string) {
    return this.call("identify", v, { flow, email }, step);
  }
  passkeyBegin(v: Visitor, flow: string) {
    return this.call("passkey/begin", v, { flow }, step);
  }
  passkeyFinish(v: Visitor, flow: string, credential: Credential) {
    return this.call("passkey/finish", v, { flow, credential }, step);
  }
  password(v: Visitor, flow: string, password: string) {
    return this.call("password", v, { flow, password }, step);
  }
  totp(v: Visitor, flow: string, code: string) {
    return this.call("totp", v, { flow, code }, step);
  }
  sendCode(v: Visitor, flow: string) {
    return this.call("email/send-code", v, { flow }, step);
  }
  confirmEmail(v: Visitor, flow: string, code: string) {
    return this.call("email/confirm", v, { flow, code }, step);
  }
  changePassword(v: Visitor, flow: string, password: string) {
    return this.call("password/change", v, { flow, password }, step);
  }
  async signOut(v: Visitor, session: string) {
    await this.call("sign-out", v, { session }, empty);
  }
  resetRequest(v: Visitor, email: string) {
    return this.call("reset/request", v, { email }, resetAsked);
  }
  resetCheck(v: Visitor, token: string) {
    return this.call("reset/check", v, { token }, resetChecked);
  }
  resetComplete(v: Visitor, authorize: Authorize, token: string, password: string) {
    return this.call("reset/complete", v, { authorize, token, password }, step);
  }
  invite(
    v: Visitor,
    i: { email: string; team: string | null; as: string; inviter: string | null },
  ) {
    // Auth's caps: team 120, as 60, inviter 80 characters; longer is refused, so they are cut here.
    const body = {
      email: i.email,
      role: "member",
      // `team` names a business inside HashiNet; HashiNet's own team sends none, and auth says HashiNet.
      ...(i.team ? { team: i.team.slice(0, 120) } : {}),
      as: i.as.slice(0, 60),
      ...(i.inviter ? { inviter: i.inviter.slice(0, 80) } : {}),
    };
    return this.call("invitations", v, body, invited);
  }
  async revokeInvitation(v: Visitor, email: string) {
    await this.call("invitations/revoke", v, { email }, empty);
  }
  accept(v: Visitor, authorize: Authorize, token: string) {
    return this.call("invitations/accept", v, { authorize, token }, acceptedInvitation);
  }
  confirmStart(v: Visitor, idToken: string) {
    return this.call("confirm/start", v, { idToken }, step);
  }
  methods(v: Visitor, flow: string) {
    return this.call("methods", v, { flow }, methods);
  }
  person(v: Visitor, sub: string) {
    return this.call("person", v, { sub }, person);
  }
  async setName(v: Visitor, flow: string, givenName: string, familyName: string) {
    await this.call("name", v, { flow, givenName, familyName }, empty);
  }
  emailChange(v: Visitor, flow: string, newEmail: string) {
    return this.call("email/change", v, { flow, newEmail }, sentEmail);
  }
  emailChangeConfirm(v: Visitor, flow: string, code: string) {
    return this.call("email/change/confirm", v, { flow, code }, emailChanged);
  }
  setupPassword(v: Visitor, flow: string, password: string, names: Names | null) {
    return this.call("setup/password", v, { flow, password, ...names }, step.or(nothing));
  }
  setupPasskeyBegin(v: Visitor, flow: string, names: Names | null) {
    return this.call("setup/passkey/begin", v, { flow, ...names }, step);
  }
  setupPasskeyFinish(v: Visitor, flow: string, credential: Credential) {
    return this.call(
      "setup/passkey/finish",
      v,
      { flow, credential, userAgent: v.agent },
      step.or(passkeyAdded),
    );
  }
  setupTotpBegin(v: Visitor, flow: string, currentCode: string | null) {
    return this.call(
      "setup/totp/begin",
      v,
      { flow, ...(currentCode ? { currentCode } : {}) },
      authenticatorSetup,
    );
  }
  async setupTotpFinish(v: Visitor, flow: string, code: string) {
    await this.call("setup/totp/finish", v, { flow, code }, empty);
  }
  async remove(v: Visitor, flow: string, method: "passkey" | "totp", id: string | null) {
    await this.call("remove", v, { flow, method, ...(id ? { id } : {}) }, empty);
  }
  async removePerson(v: Visitor, sub: string) {
    await this.call("people/remove", v, { sub }, empty);
  }
}
