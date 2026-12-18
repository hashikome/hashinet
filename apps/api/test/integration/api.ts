import { afterAll, beforeAll, beforeEach, expect } from "bun:test";
import type { SignInAnswer } from "@hashinet/types";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { SignInStandIn, totpCode } from "../../src/core/auth/stand-in.js";
import { loadConfig } from "../../src/core/config/config.js";
import { PrismaService } from "../../src/core/database/prisma.service.js";
import type { EmailMessage, EmailSender } from "../../src/core/email/email-sender.js";
import { bootstrap } from "../../src/main.js";
import { TEST_DATABASE_URL } from "./harness.js";

export const FRONTEND_ORIGIN = "http://localhost:3006";

/** Keeps every message instead of sending it. */
export class CapturingEmailSender implements EmailSender {
  readonly sent: EmailMessage[] = [];

  async send(message: EmailMessage): Promise<void> {
    this.sent.push(message);
  }

  /** The newest message to `to` whose subject matches, waiting briefly: emails go in the background. */
  async waitFor(to: string, subject: RegExp, after = 0): Promise<EmailMessage> {
    for (let i = 0; i < 100; i++) {
      const found =
        this.sent
          .slice(after)
          .reverse()
          .find((m) => m.to === to && subject.test(m.subject)) ?? null;
      if (found !== null) return found;
      await Bun.sleep(20);
    }
    throw new Error(`no email matching ${subject} reached ${to}`);
  }
}

/** The API on a free port, on the test database, for every test in the file. */
export function useApi(env: Record<string, string> = {}): {
  readonly url: string;
  readonly email: CapturingEmailSender;
  readonly app: NestExpressApplication;
  /** Auth's sign-in service and OIDC, standing in (`core/auth/stand-in.ts`). */
  readonly auth: SignInStandIn;
} {
  const email = new CapturingEmailSender();
  const auth = new SignInStandIn("closed", {
    clientId: "hashinet-test",
    redirectUri: "http://localhost:4006/api/auth/callback",
  });
  const holder: { app: NestExpressApplication | null; url: string } = { app: null, url: "" };
  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: "test",
      DATABASE_URL: TEST_DATABASE_URL,
      ENCRYPTION_KEY: "ab".repeat(32),
      PIN_KEY: "ef".repeat(32),
      FRONTEND_ORIGIN,
      JOBS_ENABLED: "false",
      ...env,
    });
    const app = await bootstrap(config, { port: 0, email, signIn: { service: auth, oidc: auth } });
    holder.app = app;
    holder.url = (await app.getUrl()).replace("[::1]", "127.0.0.1");
  });
  beforeEach(() => auth.forget());
  afterAll(async () => {
    await holder.app?.close();
  });
  return {
    get url() {
      return holder.url;
    },
    get app() {
      if (!holder.app) throw new Error("API not started");
      return holder.app;
    },
    email,
    auth,
  };
}

export interface Reply {
  status: number;
  body: unknown;
  headers: { location: string | null };
}

/** A browser: keeps cookies, sends the web's origin, and reports a client address. */
export class Client {
  private readonly cookies = new Map<string, string>();

  constructor(
    private readonly base: () => string,
    public ip = "198.51.100.1",
  ) {}

  async request(method: string, path: string, body: unknown = null): Promise<Reply> {
    return this.requestWith(method, path, body === null ? null : JSON.stringify(body), {
      Origin: FRONTEND_ORIGIN,
      "Content-Type": body === null ? null : "application/json",
    });
  }

  /** A request with a raw body and chosen headers; a null header is not sent. */
  async requestWith(
    method: string,
    path: string,
    body: string | Uint8Array<ArrayBuffer> | null,
    extra: Record<string, string | null>,
  ): Promise<Reply> {
    const headers: Record<string, string> = { "X-Forwarded-For": this.ip };
    for (const [name, value] of Object.entries(extra)) if (value !== null) headers[name] = value;
    if (this.cookies.size > 0) {
      headers.Cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    }
    // Redirects are the test's to follow: the sign-in callback sends the browser to the web.
    const response = await fetch(`${this.base()}${path}`, {
      method,
      headers,
      body,
      redirect: "manual",
    });
    for (const line of response.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const at = pair.indexOf("=");
      const name = pair.slice(0, at);
      const value = pair.slice(at + 1);
      if (value === "" || /max-age=0/i.test(line)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    const text = await response.text();
    const json = (response.headers.get("content-type") ?? "").includes("json");
    return {
      status: response.status,
      body: text === "" ? null : json ? JSON.parse(text) : text,
      headers: { location: response.headers.get("location") },
    };
  }

  /** The cookies this browser would send, as a `Cookie` header. */
  cookieHeader(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }

  has(cookieSuffix: string): boolean {
    return [...this.cookies.keys()].some((name) => name.endsWith(cookieSuffix));
  }
}

/** The code an authenticator app shows now for an otpauth URI. */
export function totp(otpauthUri: string, at = Date.now()): string {
  return totpCode(new URL(otpauthUri).searchParams.get("secret") ?? "", at);
}

type Api = ReturnType<typeof useApi>;

/** The password every test person signs in with. */
export const TEST_PASSWORD = "a long test password";

/** Auth's ID for the person HashiNet has at `email`; null for someone it doesn't have. */
async function subjectOf(api: Api, email: string): Promise<string | null> {
  const db = api.app.get(PrismaService);
  return (await db.user.findUnique({ where: { email } }))?.subject ?? null;
}

/**
 * Gives `email` an account in auth with the test password, matching the person HashiNet has, unless
 * auth already has one. An address nobody added stays unknown, so signing in with it fails.
 */
export async function givePassword(api: Api, email: string): Promise<void> {
  // Auth's account outlives a test; the person is the test's own, so their ID follows them.
  const existing = api.auth.accountOf(email);
  api.auth.addAccount(email, {
    sub: await subjectOf(api, email),
    password: existing?.password ?? TEST_PASSWORD,
    totpSecret: null,
    passkey: false,
  });
}

/**
 * Signs in through HashiNet's sign-in routes, as the web does: start, the email, the password (and
 * the authenticator's code when there is one), then the callback. The answer is the last step's, or
 * the callback's redirect; the browser keeps the session's cookie.
 */
export async function signInWithPassword(
  c: Client,
  email: string,
  password = TEST_PASSWORD,
  otpauthUri: string | null = null,
): Promise<Reply> {
  const started = await c.request("POST", "/api/auth/start", {});
  if (started.status !== 200) return started;
  const identified = await c.request("POST", "/api/auth/identify", { email });
  if (identified.status !== 200) return identified;
  let step = await c.request("POST", "/api/auth/password", { password });
  if (step.status === 200 && (step.body as SignInAnswer).step === "totp" && otpauthUri !== null) {
    step = await c.request("POST", "/api/auth/totp", { code: totp(otpauthUri) });
  }
  return finishSignIn(c, step);
}

/** Follows a `done` step to HashiNet's callback, as the browser does. */
export async function finishSignIn(c: Client, step: Reply): Promise<Reply> {
  if (step.status !== 200) return step;
  const answer = step.body as SignInAnswer;
  if (answer.step !== "done" || answer.goTo === null) return step;
  const callback = new URL(answer.goTo);
  const landed = await c.request("GET", `${callback.pathname}${callback.search}`);
  if (landed.status !== 303) return landed;
  const to = new URL(landed.headers.location ?? "/", "http://web");
  const problem = to.searchParams.get("problem");
  return problem === null
    ? { status: 200, body: { goTo: to.pathname }, headers: landed.headers }
    : { status: 403, body: { problem, on: to.searchParams.get("on") }, headers: landed.headers };
}

/** Gives the person the test password and signs in with it. */
export async function signIn(api: Api, c: Client, email: string): Promise<Reply> {
  await givePassword(api, email);
  return signInWithPassword(c, email, TEST_PASSWORD, otpauthOf(api, email));
}

/** The otpauth URI of the person's authenticator in auth; null without one. */
function otpauthOf(api: Api, email: string): string | null {
  const secret = api.auth.accountOf(email)?.totpSecret ?? null;
  return secret === null ? null : `otpauth://totp/HashiNet:${email}?secret=${secret}`;
}

/** Gives the person an authenticator app in auth and signs in with it; returns its otpauth URI. */
export async function enrollAuthenticatorFor(api: Api, c: Client, email: string): Promise<string> {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const secret =
    api.auth.accountOf(email)?.totpSecret ??
    Array.from(crypto.getRandomValues(new Uint8Array(20)), (b) => alphabet[b % 32]).join("");
  api.auth.addAccount(email, {
    sub: await subjectOf(api, email),
    password: TEST_PASSWORD,
    totpSecret: secret,
    passkey: false,
  });
  const uri = `otpauth://totp/HashiNet:${email}?secret=${secret}`;
  expect((await signInWithPassword(c, email, TEST_PASSWORD, uri)).status).toBe(200);
  return uri;
}

/** The token in the newest invitation link auth sent `to` (signed by auth). */
export function invitationTokenFor(api: Api, to: string): string {
  const sent = [...api.auth.sent].reverse().find((m) => m.to === to && m.kind === "invite") ?? null;
  if (sent === null) throw new Error(`no invitation reached ${to}`);
  return sent.value;
}

/**
 * Accepts an invitation's link as a new person does on the invitation page: the answers, then a
 * password as their first way in, then the callback into HashiNet's session.
 */
export async function acceptInvitation(
  c: Client,
  token: string,
  answers: Record<string, unknown>,
  password = TEST_PASSWORD,
): Promise<Reply> {
  const accepted = await c.request("POST", "/api/auth/invitation/accept", { token, ...answers });
  if (accepted.status !== 200) return accepted;
  return finishSignIn(c, await c.request("POST", "/api/auth/setup/password", { password }));
}

let lastIp = 0;

/** A browser with its own client address, so per-address rate limits stay out of the way. */
export function browser(api: Api): Client {
  lastIp += 1;
  return new Client(() => api.url, `198.18.${Math.floor(lastIp / 250)}.${lastIp % 250}`);
}
