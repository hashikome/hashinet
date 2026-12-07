import { afterAll, beforeAll, expect } from "bun:test";
import { createHmac } from "node:crypto";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { type Auth, BETTER_AUTH } from "../../src/core/auth/create-auth.js";
import { loadConfig } from "../../src/core/config/config.js";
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

  /** The token in the newest reset link sent to `to`, by a reset email or support's sign-in reset. */
  async resetTokenFor(to: string, after = 0): Promise<string> {
    const mail = await this.waitFor(
      to,
      /Reset your HashiNet password|Your HashiNet sign-in was reset/,
      after,
    );
    const token = mail.text.match(/reset-password#token=([^\s)&]+)/)?.[1] ?? null;
    if (token === null) throw new Error(`no reset link in the email to ${to}`);
    return decodeURIComponent(token);
  }
}

/** The API on a free port, on the test database, for every test in the file. */
export function useApi(env: Record<string, string> = {}): {
  readonly url: string;
  readonly email: CapturingEmailSender;
  readonly app: NestExpressApplication;
} {
  const email = new CapturingEmailSender();
  const holder: { app: NestExpressApplication | null; url: string } = { app: null, url: "" };
  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: "test",
      DATABASE_URL: TEST_DATABASE_URL,
      ENCRYPTION_KEY: "ab".repeat(32),
      PIN_KEY: "ef".repeat(32),
      BETTER_AUTH_SECRET: "cd".repeat(32),
      FRONTEND_ORIGIN,
      JOBS_ENABLED: "false",
      ...env,
    });
    const app = await bootstrap(config, { port: 0, email });
    holder.app = app;
    holder.url = (await app.getUrl()).replace("[::1]", "127.0.0.1");
  });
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
  };
}

export interface Reply {
  status: number;
  body: unknown;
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
    const response = await fetch(`${this.base()}${path}`, { method, headers, body });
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
    return { status: response.status, body: text === "" ? null : json ? JSON.parse(text) : text };
  }

  /** The cookies this browser would send, as a `Cookie` header. */
  cookieHeader(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }

  has(cookieSuffix: string): boolean {
    return [...this.cookies.keys()].some((name) => name.endsWith(cookieSuffix));
  }
}

/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s), as an authenticator app computes it. */
export function totp(otpauthUri: string, at = Date.now()): string {
  const secret = new URL(otpauthUri).searchParams.get("secret") ?? "";
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const char of secret.replace(/=+$/, "").toUpperCase()) {
    bits += alphabet.indexOf(char).toString(2).padStart(5, "0");
  }
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const mac = createHmac("sha1", key).update(counter).digest();
  const offset = (mac[mac.length - 1] ?? 0) & 0x0f;
  return ((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, "0");
}

type Api = ReturnType<typeof useApi>;

/** The password every test person signs in with. */
export const TEST_PASSWORD = "a long test password";

/**
 * Gives `email` the test password, as accepting an invitation would, unless they already have one.
 * An unknown address is left unknown, so signing in with it fails as it should.
 */
export async function givePassword(api: Api, email: string): Promise<void> {
  const auth = api.app.get<Auth>(BETTER_AUTH);
  const ctx = await auth.$context;
  const found = await ctx.internalAdapter.findUserByEmail(email);
  if (!found || (await ctx.internalAdapter.findCredentialAccount(found.user.id))) return;
  await ctx.internalAdapter.createAccount({
    userId: found.user.id,
    providerId: "credential",
    accountId: found.user.id,
    password: await ctx.password.hash(TEST_PASSWORD),
  });
}

export function signInWithPassword(c: Client, email: string, password = TEST_PASSWORD) {
  return c.request("POST", "/api/auth/sign-in/email", { email, password });
}

/** Gives the person the test password and signs in with it. */
export async function signIn(api: Api, c: Client, email: string): Promise<Reply> {
  await givePassword(api, email);
  return signInWithPassword(c, email);
}

/** Signs in and sets up an authenticator app; returns its otpauth URI. */
export async function enrollAuthenticatorFor(api: Api, c: Client, email: string): Promise<string> {
  expect((await signIn(api, c, email)).status).toBe(200);
  const enabled = await c.request("POST", "/api/auth/two-factor/enable", {
    password: TEST_PASSWORD,
  });
  expect(enabled.status).toBe(200);
  const { totpURI, backupCodes } = enabled.body as { totpURI: string; backupCodes: string[] };
  // No recovery codes (ADR-0018): setting up the app makes none.
  expect(backupCodes).toEqual([]);
  const verified = await c.request("POST", "/api/auth/two-factor/verify-totp", {
    code: totp(totpURI),
  });
  expect(verified.status).toBe(200);
  return totpURI;
}

let lastIp = 0;

/** A browser with its own client address, so per-address rate limits stay out of the way. */
export function browser(api: Api): Client {
  lastIp += 1;
  return new Client(() => api.url, `198.18.${Math.floor(lastIp / 250)}.${lastIp % 250}`);
}
