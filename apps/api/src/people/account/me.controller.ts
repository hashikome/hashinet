import {
  type ClosedBusiness,
  type Me,
  type MembershipSummary,
  THEME_PREFERENCES,
} from "@hashinet/types";
import { Body, Controller, Get, NotFoundException, Post, Put } from "@nestjs/common";
import { z } from "zod";
import { AccountRoute, CurrentPrincipal } from "../../core/access/access.guard.js";
import { capabilitiesOf, needsProtectedSession } from "../../core/access/policy.js";
import { mustProtect, type Principal, SETUP_DAYS } from "../../core/access/principal.js";
import { AuditLog } from "../../core/audit/audit-log.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { apiError } from "../../core/http/error-envelope.js";
import { parseInput } from "../../core/http/validation.js";
import { logoUrl } from "../../guest/brand/logos.js";
import { businessDeletesAt } from "../../platform/businesses/business-deletion.js";
import { deletesAtFrom } from "../lifecycle/rules.js";

const profileInput = z.object({ theme: z.enum(THEME_PREFERENCES) });

const switchInput = z.object({ membershipId: z.uuid() });

/** The signed-in person: Account and security, reachable by every session (ADR-0011, 9). */
@Controller("api/me")
export class MeController {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditLog,
  ) {}

  /** Who is signed in, their workspaces, and what the active one allows. */
  @Get()
  @AccountRoute()
  me(@CurrentPrincipal() principal: Principal): Promise<Me> {
    return this.answer(principal);
  }

  /** Everyone sets their own theme; their name is their account's (Settings › Sign-in). */
  @Put()
  @AccountRoute()
  async update(@CurrentPrincipal() principal: Principal, @Body() body: unknown): Promise<Me> {
    const { theme } = parseInput(profileInput, body);
    await this.db.userPreference.upsert({
      where: { userId: principal.userId },
      create: { userId: principal.userId, theme },
      update: { theme },
    });
    return this.answer(principal);
  }

  /**
   * Switches the workspace this session acts as, to another of the person's own active
   * memberships; audited (ADR-0011, 7). Anything else answers not found.
   */
  @Post("membership")
  @AccountRoute()
  async switchMembership(
    @CurrentPrincipal() principal: Principal,
    @Body() body: unknown,
  ): Promise<{ membershipId: string }> {
    const { membershipId } = parseInput(switchInput, body);
    const target = await this.db.membership.findFirst({
      where: { id: membershipId, userId: principal.userId, status: "active" },
    });
    if (!target) throw new NotFoundException(apiError("NOT_FOUND", "No such workspace."));
    await this.db.$transaction(async (tx) => {
      await tx.session.update({
        where: { id: principal.sessionId },
        data: { activeMembershipId: target.id },
      });
      await tx.membership.update({ where: { id: target.id }, data: { lastUsedAt: new Date() } });
      await this.audit.record(
        principal,
        {
          action: "membership.switch",
          target: { type: "membership", id: target.id },
          businessId: target.businessId,
          venueId: null,
          change: {
            before: { membership: principal.membershipId },
            after: { membership: target.id },
          },
        },
        tx,
      );
    });
    return { membershipId: target.id };
  }

  private async answer(principal: Principal): Promise<Me> {
    const [memberships, user, preference, session] = await Promise.all([
      this.db.membership.findMany({
        where: { userId: principal.userId, status: "active" },
        include: {
          business: {
            select: {
              id: true,
              name: true,
              logoKey: true,
              status: true,
              closedAt: true,
              deletesAt: true,
              closedByUserId: true,
              closedReason: true,
            },
          },
        },
        orderBy: { createdAt: "asc" },
      }),
      this.db.user.findUniqueOrThrow({ where: { id: principal.userId } }),
      this.db.userPreference.findUnique({ where: { userId: principal.userId } }),
      this.db.session.findUniqueOrThrow({
        where: { id: principal.sessionId },
        select: { changesUntil: true },
      }),
    ]);
    const closers = await this.db.user.findMany({
      where: {
        id: {
          in: memberships.flatMap((m) =>
            m.business?.closedByUserId ? [m.business.closedByUserId] : [],
          ),
        },
      },
      select: { id: true, name: true },
    });
    const changesUntil =
      session.changesUntil !== null && session.changesUntil.getTime() > Date.now()
        ? session.changesUntil.toISOString()
        : null;
    const summaries: MembershipSummary[] = memberships.map((m) => ({
      id: m.id,
      scope: m.scope,
      role: m.role,
      business: m.business && {
        id: m.business.id,
        name: m.business.name,
        logoUrl: logoUrl(m.business.logoKey),
        closed: closedOf(m.business, closers),
      },
    }));
    const active = summaries.find((m) => m.id === principal.membershipId);
    const started = memberships.find((m) => m.id === principal.membershipId)?.createdAt;
    if (!active || !started) {
      throw new NotFoundException(apiError("NOT_FOUND", "No active workspace."));
    }
    return {
      id: principal.userId,
      email: principal.email,
      name: principal.name,
      theme: preference?.theme ?? "system",
      deletesIfNow: deletesAtFrom(new Date()).toISOString(),
      businessDeletesIfNow: businessDeletesAt(new Date()).toISOString(),
      memberships: summaries,
      active: {
        ...active,
        venueIds: principal.venueIds,
        access: principal.access,
        // What this session may do now: nothing beyond Account and security until it may act,
        // and nothing sellable while it gets set up without protection (ADR-0011, 9).
        capabilities:
          principal.access === "account"
            ? []
            : capabilitiesOf(principal.role).filter(
                (action) => principal.access === "full" || !needsProtectedSession(action),
              ),
        // While its business can't sell, its selling and package actions stay, paused, saying why.
        pause: principal.pause,
      },
      protection: {
        required: mustProtect(principal.role),
        authenticator: user.hasAuthenticator,
        passkeys: user.passkeyCount,
        password: user.hasPassword,
        setupEndsAt:
          principal.access === "setup"
            ? new Date(started.getTime() + SETUP_DAYS * 86_400_000).toISOString()
            : null,
        changesUntil,
      },
    };
  }
}

/**
 * A closed business as its team's page says it: closed by its owner, who gives no reason, or archived by
 * HashiNet's admin, who always does (as the platform's business page decides it).
 */
function closedOf(
  b: {
    status: string;
    closedAt: Date | null;
    deletesAt: Date | null;
    closedByUserId: string | null;
    closedReason: string | null;
  },
  closers: { id: string; name: string }[],
): ClosedBusiness | null {
  if (b.status !== "closed" || b.closedAt === null || b.deletesAt === null) return null;
  const closer = closers.find((c) => c.id === b.closedByUserId);
  if (b.closedReason === null && closer === undefined) {
    throw new Error("A business its owner closed has no closer on record");
  }
  return {
    since: b.closedAt.toISOString(),
    byOwner: b.closedReason === null ? (closer?.name ?? null) : null,
    deletesAt: b.deletesAt.toISOString(),
  };
}
