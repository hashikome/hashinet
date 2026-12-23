import { createHash, createHmac, randomBytes, randomInt } from "node:crypto";
import type { Oidc, SignedIn } from "./oidc.js";
import {
  type AcceptedInvitation,
  type Authorize,
  type Credential,
  type Methods,
  type Names,
  type Person,
  SignInRefused,
  type SignInService,
  SignInUnavailable,
  type Step,
  type Visitor,
} from "./sign-in-service.js";

/**
 * A stand-in for auth's sign-in service and HashiNet's OIDC application, in memory, for tests and
 * for local development without auth (`SIGNIN_STAND_IN`, refused in production). It follows the
 * service's steps and refusals (auth `signin/service.go` and `signin/settings.go`) closely enough for HashiNet's
 * routes, but checks no passkey's signature and keeps no limits: it is never a sign-in for real.
 *
 * In `open` mode (development) every address has an account with the development password and
 * HashiNet's role; in `closed` mode (tests) only those invited or added exist.
 */

interface Account {
  sub: string;
  email: string;
  givenName: string;
  familyName: string;
  password: string | null;
  totpSecret: string | null;
  passkeys: {
    id: string;
    credentialId: string;
    name: string;
    addedAt: string;
    lastUsedAt: string;
  }[];
  member: boolean;
  invite: string | null;
}

/** An open invitation to an address with no account; nothing else is made until it is accepted. */
interface Invitation {
  id: string;
  email: string;
  state: "open" | "used" | "revoked";
  until: number;
}

interface Flow {
  purpose: "sign-in" | "set-up" | "confirm";
  next: Step["next"];
  email: string | null;
  sub: string;
  factors: Set<string>;
  authorize: Authorize | null;
  finished: number | null;
  code: string | null;
  passkey: string | null;
  totpSecret: string | null;
  /** The invitation a set-up accepts, used up once it is done. */
  invitation: Invitation | null;
}

const INVITE_SECONDS = 7 * 24 * 3600;

/** An email the stand-in "sent", for tests to read and development to log. */
export interface StandInEmail {
  to: string;
  kind: "invite" | "reset" | "code" | "invite-existing";
  /** The link's token or `?invite=`, or the code. */
  value: string;
}

const FRESH_MS = 10 * 60_000;

/** The development password every account has in `open` mode. */
export const DEV_PASSWORD = "hashinet2026";

/** A stable ID for an address, as the open stand-in gives it (the seed uses the same). */
export function standInSubject(email: string): string {
  const digits = BigInt(`0x${createHash("sha256").update(email).digest("hex").slice(0, 15)}`);
  return `3${digits.toString().padStart(18, "0").slice(0, 18)}`;
}

/** RFC 6238: SHA-1, 6 digits, 30 seconds, one step either side. */
export function totpCode(secret: string, at = Date.now()): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const char of secret.toUpperCase())
    bits += alphabet.indexOf(char).toString(2).padStart(5, "0");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => Number.parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const mac = createHmac("sha1", key).update(counter).digest();
  const offset = (mac[mac.length - 1] ?? 0) & 0x0f;
  return ((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, "0");
}

function totpMatches(secret: string, code: string): boolean {
  const now = Date.now();
  return [-30_000, 0, 30_000].some((d) => totpCode(secret, now + d) === code.trim());
}

/** Stands for auth's signature on a link, and for the address in it. */
const digest = (value: string) =>
  createHash("sha256").update(`stand-in:${value}`).digest("hex").slice(0, 32);

function refuse(reason: ConstructorParameters<typeof SignInRefused>[0]): never {
  throw new SignInRefused(reason, null);
}

export class SignInStandIn implements SignInService, Oidc {
  readonly sent: StandInEmail[] = [];
  private readonly accounts = new Map<string, Account>();
  /** By address: inviting it again replaces the last. */
  private readonly invitations = new Map<string, Invitation>();
  private readonly flows = new Map<string, Flow>();
  private readonly codes = new Map<string, { sub: string; challenge: string; redirect: string }>();
  private readonly refreshTokens = new Map<string, string>();
  private readonly sessions = new Set<string>();
  /** Whatever is sent, for development's log. */
  onSend: (email: StandInEmail) => void = () => {};

  constructor(
    private readonly mode: "open" | "closed",
    private readonly app: { clientId: string; redirectUri: string },
  ) {}

  // --- setting up accounts (tests)

  /** Forgets every account, flow, code and email: each test starts with auth empty, as its database. */
  /** Auth's IDs whose `person` lookup fails as if the service were down, for tests. */
  readonly unreachable = new Set<string>();

  forget(): void {
    for (const kept of [
      this.accounts,
      this.invitations,
      this.flows,
      this.codes,
      this.refreshTokens,
    ])
      kept.clear();
    this.sessions.clear();
    this.unreachable.clear();
    this.sent.length = 0;
    this.removed.length = 0;
    this.failRemovals = 0;
  }

  /** An account with HashiNet's role and the given ways in; `sub` matches a person HashiNet has. */
  addAccount(
    email: string,
    ways: {
      sub: string | null;
      password: string | null;
      totpSecret: string | null;
      passkey: boolean;
    },
  ): Account {
    const account = this.account(email, true);
    if (ways.sub !== null) account.sub = ways.sub;
    account.member = true;
    account.password = ways.password ?? account.password;
    account.totpSecret = ways.totpSecret ?? account.totpSecret;
    if (ways.passkey) {
      account.passkeys.push({
        id: `pk-${account.passkeys.length + 1}`,
        credentialId: `cred-${email}`,
        name: "Passkey",
        addedAt: "",
        lastUsedAt: "",
      });
    }
    return account;
  }

  accountOf(email: string): Account | null {
    return this.accounts.get(email) ?? null;
  }

  /** Whether auth's session the service signed is still live. */
  sessionLive(session: string): boolean {
    return this.sessions.has(session);
  }

  private account(email: string, create: boolean): Account {
    const found = this.accounts.get(email) ?? null;
    if (found !== null) return found;
    const opened = this.mode === "open";
    const account: Account = {
      sub: opened
        ? standInSubject(email)
        : `${randomInt(100_000, 999_999)}${randomInt(100_000, 999_999)}`,
      email,
      givenName: "",
      familyName: "",
      password: opened ? DEV_PASSWORD : null,
      totpSecret: null,
      passkeys: [],
      member: opened,
      invite: null,
    };
    if (create || opened) this.accounts.set(email, account);
    return account;
  }

  private bySub(sub: string): Account | null {
    for (const a of this.accounts.values()) if (a.sub === sub) return a;
    return null;
  }

  private send(email: StandInEmail): void {
    this.sent.push(email);
    this.onSend(email);
  }

  private flow(handle: string): Flow {
    return this.flows.get(handle) ?? refuse("flow-expired");
  }

  private answer(handle: string, flow: Flow, extra: Partial<Step> = {}): Step {
    return {
      flow: handle,
      next: flow.next,
      email: flow.email,
      app: null,
      publicKey: null,
      sent: null,
      expiresIn: null,
      resendAfter: null,
      callbackUrl: null,
      session: null,
      credentialId: null,
      id: null,
      ways: null,
      ...extra,
    };
  }

  private newFlow(
    flow: Omit<Flow, "factors" | "finished" | "code" | "passkey" | "totpSecret" | "invitation">,
  ) {
    const handle = randomBytes(16).toString("base64url");
    const made: Flow = {
      ...flow,
      factors: new Set(),
      finished: null,
      code: null,
      passkey: null,
      totpSecret: null,
      invitation: null,
    };
    this.flows.set(handle, made);
    return { handle, flow: made };
  }

  private checkAuthorize(a: Authorize): void {
    if (a.client_id !== this.app.clientId) refuse("not-yours");
  }

  /** After a factor: the authenticator first, then the end. */
  private advance(handle: string, flow: Flow, extra: Partial<Step> = {}): Step {
    const account = this.bySub(flow.sub) ?? refuse("not-recognised");
    const second = [
      "passkey",
      "totp",
      "new-credential",
      ...(flow.purpose === "confirm" ? ["email"] : []),
    ];
    if (!second.some((f) => flow.factors.has(f)) && account.totpSecret !== null) {
      flow.next = "totp";
      return this.answer(handle, flow);
    }
    if (
      flow.purpose === "confirm" &&
      !["passkey", "totp", "email"].some((f) => flow.factors.has(f))
    ) {
      flow.code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      flow.next = "email-code";
      this.send({ to: account.email, kind: "code", value: flow.code });
      return this.answer(handle, flow, { sent: true, expiresIn: 600, resendAfter: 30 });
    }
    if (flow.invitation !== null) {
      if (!this.isOpen(flow.invitation)) refuse("expired");
      flow.invitation.state = "used";
      flow.invitation = null;
      account.member = true;
    }
    if (!account.member) refuse("no-access");
    flow.finished = Date.now();
    if (flow.purpose === "confirm") {
      flow.next = "confirmed";
      return this.answer(handle, flow);
    }
    const session = `session:${randomBytes(8).toString("hex")}`;
    this.sessions.add(session);
    const a = flow.authorize ?? refuse("invalid");
    const code = randomBytes(16).toString("base64url");
    this.codes.set(code, {
      sub: account.sub,
      challenge: a.code_challenge,
      redirect: a.redirect_uri,
    });
    flow.next = "done";
    const url = new URL(a.redirect_uri);
    url.searchParams.set("code", code);
    url.searchParams.set("state", a.state);
    return this.answer(handle, flow, { callbackUrl: url.toString(), session, ...extra });
  }

  // --- SignInService

  async start(_v: Visitor, authorize: Authorize, _invite: string | null): Promise<Step> {
    this.checkAuthorize(authorize);
    const { handle, flow } = this.newFlow({
      purpose: "sign-in",
      next: "email",
      email: null,
      sub: "",
      authorize,
    });
    return this.answer(handle, flow, { app: "HashiNet" });
  }

  async identify(_v: Visitor, handle: string, email: string): Promise<Step> {
    const flow = this.flow(handle);
    if (flow.next !== "email") refuse("invalid");
    flow.email = email;
    flow.sub =
      this.mode === "open" ? this.account(email, true).sub : (this.accounts.get(email)?.sub ?? "");
    flow.next = "choose";
    return this.answer(handle, flow);
  }

  async passkeyBegin(_v: Visitor, handle: string): Promise<Step> {
    const flow = this.flow(handle);
    if (flow.next !== "choose") refuse("invalid");
    const challenge = randomBytes(32).toString("base64url");
    return this.answer(handle, flow, {
      publicKey: {
        challenge,
        timeout: 300000,
        rpId: new URL(this.app.redirectUri).hostname,
        userVerification: "required",
      },
    });
  }

  async passkeyFinish(_v: Visitor, handle: string, credential: Credential): Promise<Step> {
    const flow = this.flow(handle);
    if (flow.next !== "choose") refuse("invalid");
    const account = this.bySub(flow.sub);
    const used = account?.passkeys.find((p) => p.credentialId === credential.id) ?? null;
    if (!used) refuse("not-recognised");
    flow.factors.add("passkey");
    if (used) used.lastUsedAt = new Date().toISOString();
    return this.advance(handle, flow, { credentialId: String(credential.id) });
  }

  async password(_v: Visitor, handle: string, password: string): Promise<Step> {
    const flow = this.flow(handle);
    if (flow.next !== "choose") refuse("invalid");
    const account = this.bySub(flow.sub);
    if (!account || account.password === null || account.password !== password)
      refuse("not-recognised");
    flow.factors.add("password");
    return this.advance(handle, flow);
  }

  async totp(_v: Visitor, handle: string, code: string): Promise<Step> {
    const flow = this.flow(handle);
    const alone = flow.purpose === "confirm" && flow.next === "choose";
    if (flow.next !== "totp" && !alone) refuse("invalid");
    const account = this.bySub(flow.sub);
    if (!account?.totpSecret || !totpMatches(account.totpSecret, code)) refuse("wrong-code");
    flow.factors.add("totp");
    return this.advance(handle, flow);
  }

  async sendCode(_v: Visitor, handle: string): Promise<Step> {
    const flow = this.flow(handle);
    if (flow.next !== "email-code") refuse("invalid");
    flow.code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    this.send({ to: flow.email ?? "", kind: "code", value: flow.code });
    return this.answer(handle, flow, { sent: true, expiresIn: 600, resendAfter: 30 });
  }

  async confirmEmail(_v: Visitor, handle: string, code: string): Promise<Step> {
    const flow = this.flow(handle);
    if (flow.next !== "email-code" || flow.code === null) refuse("invalid");
    if (code.trim() !== flow.code) refuse("wrong-code");
    flow.factors.add("email");
    return this.advance(handle, flow);
  }

  async changePassword(): Promise<Step> {
    return refuse("invalid");
  }

  async signOut(_v: Visitor, session: string): Promise<void> {
    this.sessions.delete(session);
  }

  async resetRequest(_v: Visitor, email: string): Promise<{ expiresIn: number }> {
    const account = this.accounts.get(email) ?? null;
    if (account?.member) {
      account.invite = randomBytes(8).toString("hex");
      this.send({ to: email, kind: "reset", value: `${account.sub}.${account.invite}` });
    }
    return { expiresIn: 3600 };
  }

  async resetCheck(_v: Visitor, token: string): Promise<{ email: string }> {
    const [sub = "", code = ""] = token.split(".");
    const account = this.bySub(sub);
    if (!account?.member || account.invite !== code) refuse("wrong-code");
    return { email: account.email };
  }

  async resetComplete(
    _v: Visitor,
    authorize: Authorize,
    token: string,
    password: string,
  ): Promise<Step> {
    this.checkAuthorize(authorize);
    const [sub = "", code = ""] = token.split(".");
    const account = this.bySub(sub);
    if (!account?.member || account.invite !== code) refuse("wrong-code");
    if (password.length < 12) refuse("weak-password");
    account.password = password;
    account.invite = null;
    const { handle, flow } = this.newFlow({
      purpose: "sign-in",
      next: "choose",
      email: account.email,
      sub,
      authorize,
    });
    flow.factors.add("password");
    return this.advance(handle, flow);
  }

  /** The words of the last invitation sent to each address, for tests to read. */
  readonly invited = new Map<string, { team: string | null; as: string; inviter: string | null }>();

  async revokeInvitation(_v: Visitor, email: string) {
    const invitation = this.invitations.get(email) ?? null;
    if (invitation?.state === "open") invitation.state = "revoked";
    // An account a set-up made and left without a way in goes with it.
    if (!this.hasWay(email)) this.accounts.delete(email);
  }

  async invite(
    _v: Visitor,
    i: { email: string; team: string | null; as: string; inviter: string | null },
  ) {
    this.invited.set(i.email, { team: i.team, as: i.as, inviter: i.inviter });
    const id = randomBytes(12).toString("hex");
    const answer = { sent: true as const, expiresIn: INVITE_SECONDS, invitation: id };
    if (this.hasWay(i.email)) {
      const account = this.account(i.email, true);
      account.member = true;
      this.send({ to: i.email, kind: "invite-existing", value: `invite:${account.sub}` });
      return { ...answer, existing: true };
    }
    this.invitations.set(i.email, {
      id,
      email: i.email,
      state: "open",
      until: Date.now() + INVITE_SECONDS * 1000,
    });
    const value = `invitation:hashinet:${digest(i.email)}:${id}`;
    this.send({ to: i.email, kind: "invite", value: `${value}.${digest(value)}` });
    return { ...answer, existing: false };
  }

  async accept(_v: Visitor, authorize: Authorize, token: string): Promise<AcceptedInvitation> {
    const [value = "", signature = ""] = token.split(".");
    const [kind, , address, id = ""] = value.split(":");
    if (kind !== "invitation" || signature !== digest(value)) refuse("wrong-code");
    this.checkAuthorize(authorize);
    const invitation =
      [...this.invitations.values()].find((i) => digest(i.email) === address && i.id === id) ??
      refuse("expired");
    if (this.hasWay(invitation.email)) refuse("used");
    if (!this.isOpen(invitation)) refuse("expired");
    const { email } = invitation;
    const { handle, flow } = this.newFlow({
      purpose: "set-up",
      next: "set-up",
      email,
      sub: "",
      authorize,
    });
    flow.invitation = invitation;
    flow.factors.add("email");
    return { ...this.answer(handle, flow), email, invitation: id };
  }

  async confirmStart(_v: Visitor, idToken: string): Promise<Step> {
    const [, sub = "", at = "0"] = idToken.split(".");
    if (this.unreachable.has(sub)) throw new SignInUnavailable("The stand-in is down for this ID");
    const account = this.bySub(sub);
    if (!account?.member || Date.now() - Number(at) > 5 * 60_000) refuse("not-allowed");
    const ways = [
      ...(account?.passkeys.length ? ["passkey" as const] : []),
      ...(account?.totpSecret ? ["totp" as const] : []),
    ];
    const { handle, flow } = this.newFlow({
      purpose: "confirm",
      next: "choose",
      email: account?.email ?? null,
      sub,
      authorize: null,
    });
    return this.answer(handle, flow, { ways: ways.length > 0 ? ways : ["password"] });
  }

  /** A flow that may change the sign-in: a set-up, or one that proved two things lately. */
  private fresh(handle: string): Flow {
    const flow = this.flow(handle);
    if (flow.purpose === "set-up") return flow;
    const two =
      flow.factors.has("passkey") ||
      flow.factors.has("totp") ||
      (flow.factors.has("password") && flow.factors.has("email"));
    if (flow.finished === null || Date.now() - flow.finished > FRESH_MS || !two)
      refuse("flow-expired");
    return flow;
  }

  /** Still the address's latest, neither used nor withdrawn, and in time. */
  private isOpen(invitation: Invitation): boolean {
    return (
      this.invitations.get(invitation.email)?.id === invitation.id &&
      invitation.state === "open" &&
      Date.now() < invitation.until
    );
  }

  /** The account a way in goes on: an invitation's set-up makes it here, with the person's names. */
  private settingUp(handle: string, names: Names | null): { flow: Flow; account: Account } {
    const flow = this.flow(handle);
    if (flow.purpose !== "set-up" || flow.invitation === null) return this.changeable(handle);
    const { email } = flow.invitation;
    if (this.hasWay(email)) refuse("used");
    if (!this.isOpen(flow.invitation)) refuse("expired");
    if (names === null) refuse("name-required");
    const account = this.account(email, true);
    Object.assign(account, names, { password: null, member: false });
    flow.sub = account.sub;
    return { flow, account };
  }

  private hasWay(email: string): boolean {
    const known = this.accounts.get(email) ?? null;
    return known !== null && (known.password !== null || known.passkeys.length > 0);
  }

  private changeable(handle: string): { flow: Flow; account: Account } {
    const flow = this.fresh(handle);
    return { flow, account: this.bySub(flow.sub) ?? refuse("flow-expired") };
  }

  async methods(_v: Visitor, handle: string): Promise<Methods> {
    const { account } = this.changeable(handle);
    return {
      passkeys: account.passkeys.map(({ credentialId: _, ...p }) => p),
      password: { set: account.password !== null, changedAt: "" },
      totp: { set: account.totpSecret !== null },
      person: {
        givenName: account.givenName,
        familyName: account.familyName,
        email: account.email,
      },
    };
  }

  async person(_v: Visitor, sub: string): Promise<Person> {
    if (this.unreachable.has(sub)) throw new SignInUnavailable("The stand-in is down for this ID");
    const account = this.bySub(sub) ?? refuse("not-recognised");
    return {
      givenName: account.givenName,
      familyName: account.familyName,
      email: account.email,
      passkeys: account.passkeys.length,
      passkeyList: account.passkeys.map(({ credentialId: _, ...p }) => p),
      password: account.password !== null,
      totp: account.totpSecret !== null,
    };
  }

  async setName(_v: Visitor, handle: string, givenName: string, familyName: string) {
    const { account } = this.changeable(handle);
    account.givenName = givenName;
    account.familyName = familyName;
  }

  async emailChange(_v: Visitor, handle: string, newEmail: string) {
    const { flow } = this.changeable(handle);
    flow.code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    flow.email = newEmail;
    this.send({ to: newEmail, kind: "code", value: flow.code });
    return { sent: true as const, expiresIn: 600, resendAfter: 30 };
  }

  async emailChangeConfirm(_v: Visitor, handle: string, code: string) {
    const { flow, account } = this.changeable(handle);
    if (flow.code === null || flow.email === null || code.trim() !== flow.code)
      refuse("wrong-code");
    this.accounts.delete(account.email);
    account.email = flow.email ?? account.email;
    this.accounts.set(account.email, account);
    return { email: account.email };
  }

  async setupPassword(
    _v: Visitor,
    handle: string,
    password: string,
    names: Names | null,
  ): Promise<Step | null> {
    if (password.length < 12) refuse("weak-password");
    const { flow, account } = this.settingUp(handle, names);
    account.password = password;
    if (flow.purpose !== "set-up") return null;
    flow.factors.add("new-credential");
    flow.factors.add("password");
    return this.advance(handle, flow);
  }

  async setupPasskeyBegin(_v: Visitor, handle: string, names: Names | null): Promise<Step> {
    const { flow, account } = this.settingUp(handle, names);
    if (account.passkeys.length >= 10) refuse("too-many-passkeys");
    flow.passkey = `pk-${randomBytes(4).toString("hex")}`;
    return this.answer(handle, flow, {
      publicKey: {
        challenge: randomBytes(32).toString("base64url"),
        rp: { id: new URL(this.app.redirectUri).hostname, name: "HashiNet" },
        user: {
          id: Buffer.from(account.sub).toString("base64url"),
          name: account.email,
          displayName: account.email,
        },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
      },
    });
  }

  async setupPasskeyFinish(v: Visitor, handle: string, credential: Credential) {
    const name = browserAndSystem(v.agent);
    const { flow, account } = this.changeable(handle);
    if (flow.passkey === null || typeof credential.id !== "string") refuse("invalid");
    const id = flow.passkey ?? "";
    const now = new Date().toISOString();
    account.passkeys.push({
      id,
      credentialId: String(credential.id),
      name,
      addedAt: now,
      lastUsedAt: "",
    });
    flow.passkey = null;
    if (flow.purpose !== "set-up") return { id, credentialId: String(credential.id) };
    flow.factors.add("new-credential");
    return this.advance(handle, flow, { id, credentialId: String(credential.id) });
  }

  async setupTotpBegin(_v: Visitor, handle: string, currentCode: string | null) {
    const { flow, account } = this.changeable(handle);
    if (account.totpSecret !== null) {
      if (currentCode === null || !totpMatches(account.totpSecret, currentCode))
        refuse("wrong-code");
      account.totpSecret = null;
    }
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    flow.totpSecret = Array.from(randomBytes(20), (b) => alphabet[b % 32]).join("");
    return {
      uri: `otpauth://totp/HashiNet:${account.email}?secret=${flow.totpSecret}&issuer=HashiNet`,
      secret: flow.totpSecret,
    };
  }

  async setupTotpFinish(_v: Visitor, handle: string, code: string) {
    const { flow, account } = this.changeable(handle);
    if (flow.totpSecret === null || !totpMatches(flow.totpSecret, code)) refuse("wrong-code");
    account.totpSecret = flow.totpSecret;
    flow.totpSecret = null;
  }

  async remove(_v: Visitor, handle: string, method: "passkey" | "totp", id: string | null) {
    const { flow, account } = this.changeable(handle);
    if (method === "totp") {
      if (!flow.factors.has("passkey")) refuse("needs-passkey");
      account.totpSecret = null;
      return;
    }
    if (!account.passkeys.some((p) => p.id === id)) refuse("invalid");
    if (account.passkeys.length === 1 && account.password === null) refuse("not-allowed");
    account.passkeys = account.passkeys.filter((p) => p.id !== id);
  }

  /** Tests read who was removed, in order. */
  readonly removed: string[] = [];
  /** How many `people/remove` calls fail before one answers, as when auth is down. */
  failRemovals = 0;

  async removePerson(_v: Visitor, sub: string) {
    if (!/^\d+$/.test(sub)) refuse("invalid");
    if (this.failRemovals > 0) {
      this.failRemovals -= 1;
      throw new SignInUnavailable("auth is down");
    }
    for (const [email, account] of this.accounts)
      if (account.sub === sub) this.accounts.delete(email);
    this.removed.push(sub);
  }

  // --- Oidc

  authorize(): { authorize: Authorize; verifier: string } {
    const verifier = randomBytes(32).toString("base64url");
    return {
      verifier,
      authorize: {
        client_id: this.app.clientId,
        redirect_uri: this.app.redirectUri,
        scope: "openid profile email offline_access",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        state: randomBytes(24).toString("base64url"),
      },
    };
  }

  async exchange(code: string, verifier: string): Promise<SignedIn> {
    const issued = this.codes.get(code) ?? null;
    this.codes.delete(code);
    if (!issued || createHash("sha256").update(verifier).digest("base64url") !== issued.challenge) {
      throw new Error("The stand-in refused the code");
    }
    const account = this.bySub(issued.sub) ?? refuse("not-recognised");
    const refreshToken = randomBytes(16).toString("hex");
    this.refreshTokens.set(refreshToken, account.sub);
    const name = [account.givenName, account.familyName].join(" ").trim();
    return {
      sub: account.sub,
      email: account.email,
      name: name === "" ? null : name,
      refreshToken,
    };
  }

  async refresh(refreshToken: string) {
    const sub = this.refreshTokens.get(refreshToken) ?? null;
    if (sub === null || !this.bySub(sub)?.member) return null;
    // Rotated, as Zitadel's are: the token given is used up.
    this.refreshTokens.delete(refreshToken);
    const next = randomBytes(16).toString("hex");
    this.refreshTokens.set(next, sub);
    return { idToken: `standin.${sub}.${Date.now()}`, refreshToken: next };
  }

  /** Signs the person out everywhere: their refresh tokens stop working, as auth's would. */
  revokeEverywhere(email: string): void {
    const sub = this.accounts.get(email)?.sub ?? null;
    for (const [token, owner] of this.refreshTokens)
      if (owner === sub) this.refreshTokens.delete(token);
  }
}

/** As auth names a passkey from an unknown provider: "Chrome on macOS", from the browser's agent. */
function browserAndSystem(ua: string): string {
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\//.test(ua)
      ? "Firefox"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Safari\//.test(ua)
          ? "Safari"
          : "Browser";
  const system = /Android/.test(ua)
    ? "Android"
    : /iPhone|iPad/.test(ua)
      ? "iOS"
      : /Mac OS X/.test(ua)
        ? "macOS"
        : /Windows/.test(ua)
          ? "Windows"
          : /Linux/.test(ua)
            ? "Linux"
            : "this device";
  return `${browser} on ${system}`;
}
