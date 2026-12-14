import {
  type AccountInvitation,
  type AccountList,
  type AccountRecord,
  type MembershipRole,
  VENUE_ROLES,
} from "@hashinet/types";
import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Principal } from "../../core/access/principal.js";
import { outranks } from "../../core/access/rank.js";
import { AuditLog } from "../../core/audit/audit-log.js";
import {
  SIGN_IN_SERVICE,
  type SignInService,
  type Visitor,
} from "../../core/auth/sign-in-service.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { apiError } from "../../core/http/error-envelope.js";
import { captureFailure } from "../../core/observability/telemetry.js";
import { listed } from "../invitations/invitations.service.js";

const isVenueRole = (role: MembershipRole) => (VENUE_ROLES as readonly string[]).includes(role);

/**
 * Accounts (prototype `accounts`): everyone who signs in to HashiNet, for its admin and managers to
 * find a person and see where they work and how they sign in. Read from HashiNet's own records (its
 * memberships, and the ways in auth last reported); changing the account itself is auth's console's,
 * so the one action here is HashiNet's own: ending someone's HashiNet sessions.
 */
@Injectable()
export class AccountsService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditLog,
    @Inject(SIGN_IN_SERVICE) private readonly service: SignInService,
  ) {}

  async list(staff: Principal): Promise<AccountList> {
    const users = await this.db.user.findMany({
      where: { memberships: { some: { status: "active" } } },
      orderBy: { name: "asc" },
      include: {
        memberships: {
          where: { status: "active" },
          include: {
            business: { select: { name: true } },
            venues: { select: { venue: { select: { name: true } } } },
          },
        },
        sessions: { select: { updatedAt: true }, orderBy: { updatedAt: "desc" }, take: 1 },
      },
    });
    const accounts = users.map((u): AccountRecord => {
      const team = u.memberships.find((m) => m.scope === "platform")?.role ?? null;
      const lastSession = u.sessions[0]?.updatedAt ?? null;
      const last = [u.lastSignedInAt, lastSession]
        .filter((d): d is Date => d !== null)
        .sort((a, b) => b.getTime() - a.getTime())[0];
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        lastActiveAt: last ? last.toISOString() : null,
        team,
        businesses: u.memberships.flatMap((m) =>
          m.businessId !== null && m.business !== null
            ? [
                {
                  businessId: m.businessId,
                  business: m.business.name,
                  role: m.role,
                  venues: isVenueRole(m.role) ? m.venues.map((v) => v.venue.name) : null,
                },
              ]
            : [],
        ),
        password: u.hasPassword,
        passkeys: u.passkeyCount,
        authenticator: u.hasAuthenticator,
        mayBeSignedOut: mayReach(staff, u.id, team),
      };
    });
    const known = new Set(accounts.map((a) => a.email));
    const waiting = await this.db.invitation.findMany({
      where: listed(),
      orderBy: { createdAt: "desc" },
      include: { business: { select: { name: true } } },
    });
    const invitations = waiting
      .filter((i) => !known.has(i.email))
      .map(
        (i): AccountInvitation => ({
          id: i.id,
          email: i.email,
          scope: i.scope,
          role: i.role,
          business: i.business?.name ?? null,
          state: i.expiresAt.getTime() > Date.now() ? "waiting" : "lapsed",
          expiresAt: i.expiresAt.toISOString(),
        }),
      );
    return { accounts, invitations };
  }

  /**
   * Ends someone's HashiNet sessions, and auth's sessions behind them; their account and their other
   * products are untouched. Never the reader's own, or someone at or above them on HashiNet's team.
   */
  async signOut(staff: Principal, visitor: Visitor, userId: string): Promise<void> {
    const user = await this.db.user.findFirst({
      where: { id: userId, memberships: { some: { status: "active" } } },
      include: { memberships: { where: { status: "active", scope: "platform" } } },
    });
    if (user === null) {
      throw new NotFoundException(apiError("NOT_FOUND", "That account isn't on HashiNet."));
    }
    if (!mayReach(staff, user.id, user.memberships[0]?.role ?? null)) {
      throw new ForbiddenException(
        apiError("OUT_OF_REACH", "You can't sign yourself, or someone at or above you, out."),
      );
    }
    const ended = await this.db.$transaction(async (tx) => {
      const sessions = await tx.session.findMany({
        where: { userId: user.id },
        select: { serviceSession: true },
      });
      await tx.session.deleteMany({ where: { userId: user.id } });
      await this.audit.record(
        staff,
        {
          action: "account.sign_out",
          businessId: null,
          venueId: null,
          target: { type: "user", id: user.id },
          change: { before: { sessions: sessions.length }, after: { sessions: 0 } },
        },
        tx,
      );
      return sessions;
    });
    for (const s of ended) {
      await this.service.signOut(visitor, s.serviceSession).catch(captureFailure);
    }
  }
}

/** Whether the reader may sign this person out: not themselves, nor anyone on HashiNet's team at or
 * above their own role. */
function mayReach(staff: Principal, userId: string, team: MembershipRole | null): boolean {
  if (userId === staff.userId) return false;
  return team === null || outranks(staff.role, team);
}
