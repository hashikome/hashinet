import { sessionOf } from "../auth/sessions.js";
import type { PrismaClient } from "../database/client.js";
import { accessLevel, type Principal, type SignInMethod } from "./principal.js";
import { resolveMembership } from "./resolve-membership.js";
import { pauseOf } from "./service-pause.js";

/** Someone signed in, before any membership: who they are, and their session. */
export interface SignedInPerson {
  sessionId: string;
  userId: string;
  email: string;
  name: string;
}

/** The signed-in person a request's session cookie names; null without a live session. */
export async function personFromSession(
  db: PrismaClient,
  cookieHeader: string | null,
): Promise<SignedInPerson | null> {
  const session = await sessionOf(db, cookieHeader);
  if (!session) return null;
  return {
    sessionId: session.id,
    userId: session.userId,
    email: session.user.email,
    name: session.user.name,
  };
}

/**
 * The principal for a request's session, or null when there is no session or the person has no
 * active membership. One rule for every way in: the HTTP guard and the live view's websocket. It
 * reads only HashiNet's database, so a signed-in session keeps working while auth is down
 * (ADR-0019).
 */
export async function principalFromSession(
  db: PrismaClient,
  cookieHeader: string | null,
): Promise<Principal | null> {
  const session = await sessionOf(db, cookieHeader);
  // Leaving, deactivated or removed: no principal, so nothing but a leaving person's own page answers.
  if (!session || session.user.state !== "active") return null;
  const membership = await resolveMembership(db, session);
  if (!membership) return null;
  const signedInWith: SignInMethod = session.signedInWith;
  return {
    sessionId: session.id,
    signedInWith,
    userId: session.userId,
    email: session.user.email,
    name: session.user.name,
    membershipId: membership.id,
    scope: membership.scope,
    businessId: membership.businessId,
    role: membership.role,
    venueIds:
      membership.role === "venue_manager" || membership.role === "venue_operator"
        ? membership.venues.map((v) => v.venueId)
        : null,
    access: accessLevel({
      role: membership.role,
      signedInWith,
      personProtected: isProtected(session.user),
      membershipStartedAt: membership.createdAt,
      now: new Date(),
    }),
    pause: membership.business ? pauseOf(membership.business) : null,
    closed: membership.business?.status === "closed",
  };
}

/** A passkey or the authenticator app, as HashiNet last heard from auth (ADR-0011, 9). */
export function isProtected(user: { hasAuthenticator: boolean; passkeyCount: number }): boolean {
  return user.hasAuthenticator || user.passkeyCount > 0;
}
