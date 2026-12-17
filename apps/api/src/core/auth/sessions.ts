import { createHash, randomBytes } from "node:crypto";
import type { Request, Response } from "express";
import type { SignInMethod } from "../access/principal.js";
import type { PrismaClient } from "../database/client.js";

/** HashiNet's session cookie, and the cookie of a sign-in under way (ADR-0019). */
export const SESSION_COOKIE = "hashinet_session";
export const ATTEMPT_COOKIE = "hashinet_sign_in";

/** A session lasts 7 days from its last use, renewed at most once a day. */
const SESSION_DAYS = 7;
const RENEW_AFTER_MS = 24 * 3600_000;
/** A sign-in under way lasts as long as the service's flow. */
export const ATTEMPT_MINUTES = 15;
/** How long a sign-in or Confirm it's you that proved enough lets the session change its sign-in. */
export const CHANGES_MINUTES = 10;

/** 256 random bits for a cookie, and the SHA-256 that is all the database keeps of it. */
export function newToken(): { token: string; digest: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, digest: digestOf(token) };
}

export function digestOf(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** One cookie's value from a `Cookie` header; null when it isn't there. */
export function cookieOf(header: string | null, name: string): string | null {
  for (const part of (header ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) {
      const value = part.slice(at + 1).trim();
      return value === "" ? null : value;
    }
  }
  return null;
}

/** Cookies are HTTPS-only wherever the API is served over HTTPS. */
export function setCookie(
  response: Response,
  secure: boolean,
  name: string,
  value: string,
  maxAgeSeconds: number,
  path = "/",
): void {
  response.cookie(name, value, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path,
    maxAge: maxAgeSeconds * 1000,
  });
}

export function clearCookie(response: Response, secure: boolean, name: string, path = "/"): void {
  response.clearCookie(name, { httpOnly: true, secure, sameSite: "lax", path });
}

export interface NewSession {
  userId: string;
  signedInWith: SignInMethod;
  serviceSession: string;
  /** Sealed. */
  refreshToken: string;
  /** The sign-in's own flow, sealed, when it may change the sign-in (a passkey or the authenticator). */
  changeFlow: string | null;
  changesUntil: Date | null;
  ip: string | null;
  agent: string | null;
}

/** Starts a session; the token goes in the cookie, its digest in the row. */
export async function startSession(
  db: Pick<PrismaClient, "session">,
  s: NewSession,
): Promise<{ token: string; maxAgeSeconds: number }> {
  const { token, digest } = newToken();
  await db.session.create({
    data: {
      tokenDigest: digest,
      expiresAt: new Date(Date.now() + SESSION_DAYS * 86_400_000),
      userId: s.userId,
      signedInWith: s.signedInWith,
      serviceSession: s.serviceSession,
      refreshToken: s.refreshToken,
      changeFlow: s.changeFlow,
      changesUntil: s.changesUntil,
      ipAddress: s.ip?.slice(0, 45) ?? null,
      userAgent: s.agent,
    },
  });
  return { token, maxAgeSeconds: SESSION_DAYS * 86_400 };
}

/**
 * The live session a request's cookie names, with its person; null when there is none, or it ended.
 * One in daily use is renewed, so it lasts 7 days from its last use.
 */
export async function sessionOf(db: PrismaClient, cookieHeader: string | null) {
  const token = cookieOf(cookieHeader, SESSION_COOKIE);
  if (token === null) return null;
  const session = await db.session.findUnique({
    where: { tokenDigest: digestOf(token) },
    include: { user: true },
  });
  if (!session) return null;
  const now = Date.now();
  if (session.expiresAt.getTime() <= now) {
    await db.session.deleteMany({ where: { id: session.id } });
    return null;
  }
  const full = SESSION_DAYS * 86_400_000;
  if (session.expiresAt.getTime() - now < full - RENEW_AFTER_MS) {
    await db.session.update({
      where: { id: session.id },
      data: { expiresAt: new Date(now + full) },
    });
  }
  return session;
}

/**
 * The visitor the edge saw (the address Express trusts by `trust proxy`), for the sign-in service. An empty
 * address counts as none: auth answers `invalid` to an empty X-Visitor-IP.
 */
export function visitorOf(request: Request): { ip: string; agent: string } {
  return {
    ip: request.ip || request.socket.remoteAddress || "0.0.0.0",
    agent: String(request.headers["user-agent"] ?? ""),
  };
}
