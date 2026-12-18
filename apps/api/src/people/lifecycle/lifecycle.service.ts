import type { LeavingState } from "@hashinet/types";
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { z } from "zod";
import type { Principal } from "../../core/access/principal.js";
import type { SignedInPerson } from "../../core/access/principal-from-session.js";
import { AuditLog } from "../../core/audit/audit-log.js";
import { requireConfirmed } from "../../core/auth/confirmed.js";
import {
  SIGN_IN_SERVICE,
  type SignInService,
  type Visitor,
} from "../../core/auth/sign-in-service.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { apiError } from "../../core/http/error-envelope.js";
import { parseInput } from "../../core/http/validation.js";
import { captureFailure } from "../../core/observability/telemetry.js";
import type { Prisma } from "../../generated/prisma/client.js";

/**
 * A person's data is deleted this many days after they leave, are deactivated or are removed, and a
 * business's records this many days after it closes (ADR-0020).
 */
const DELETE_AFTER_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
export const deletesAtFrom = (since: Date) =>
  new Date(since.getTime() + DELETE_AFTER_DAYS * DAY_MS);

const reasonInput = z.object({
  reason: z.string().trim().min(1, "Say why: it's kept in the audit log.").max(200),
});

type Tx = Prisma.TransactionClient;

/**
 * The only holder of a role that can't be left empty: a business's only owner, or HashiNet's admin. The
 * admin role moves only at the server (`platform:transfer-admin`); an owner's business is handed to
 * another member by HashiNet's team, or closed (ADR-0020, 5).
 */
export async function soleHolder(db: Tx | PrismaService, userId: string) {
  const held = await db.membership.findMany({
    where: { userId, status: "active", role: { in: ["owner", "admin"] } },
    include: { business: { select: { name: true, status: true } } },
  });
  for (const m of held) {
    if (m.role === "admin") return { role: "admin" as const, of: "HashiNet" };
    if (m.business?.status === "closed") continue;
    const others = await db.membership.count({
      where: {
        businessId: m.businessId,
        role: "owner",
        status: "active",
        id: { not: m.id },
        user: { state: "active" },
      },
    });
    if (others === 0) return { role: "owner" as const, of: m.business?.name ?? "" };
  }
  return null;
}

/**
 * A person's lifecycle (ADR-0020): HashiNet creates its people, so it removes them, and nothing is deleted
 * at once. Leave (the person) and Deactivate (the platform admin) end access and keep their memberships, so
 * Cancel deletion and Reactivate restore them; removing someone's last role ends it too. Each is deleted 30
 * days on, by the deletion job.
 */
@Injectable()
export class LifecycleService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditLog,
    @Inject(SIGN_IN_SERVICE) private readonly service: SignInService,
  ) {}

  /** Why this person can't leave now, said when Leave is pressed (the prototype's refusal); null if they can. */
  async leaveRefused(principal: Principal): Promise<string | null> {
    const sole = await soleHolder(this.db, principal.userId);
    if (sole === null) return null;
    return sole.role === "admin"
      ? "You're HashiNet's admin. The role moves to someone on HashiNet's team at the server first; once it has, you can leave."
      : `You're the only owner of ${sole.of}. Ask HashiNet's team to hand it to another member, or close the business in Settings, first.`;
  }

  /**
   * Leave HashiNet: signed out at once; within 30 days they can sign in and cancel. The invitations they
   * sent stay valid, unlike on a removal or Deactivate.
   */
  async leave(principal: Principal, visitor: Visitor): Promise<void> {
    // A refusal is said first: Confirm it's you is asked only for what would go through.
    const refused = await this.leaveRefused(principal);
    if (refused !== null) throw new ConflictException(apiError("ONLY_OWNER", refused));
    await requireConfirmed(this.db, principal.sessionId);
    const now = new Date();
    const ended = await this.db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: principal.userId },
        data: {
          state: "leaving",
          stateSince: now,
          stateByUserId: null,
          stateReason: null,
          stateFrom: null,
          deletesAt: deletesAtFrom(now),
        },
      });
      await this.audit.record(
        principal,
        {
          action: "account.leave",
          category: "auth",
          businessId: principal.businessId,
          venueId: null,
          target: { type: "user", id: principal.userId },
          change: { before: { state: "active" }, after: { state: "leaving" } },
        },
        tx,
      );
      return this.endSessions(tx, principal.userId);
    });
    await this.endServiceSessions(visitor, ended);
  }

  /** What a leaving person's one page shows. */
  async leaving(person: SignedInPerson): Promise<LeavingState> {
    const user = await this.db.user.findUniqueOrThrow({
      where: { id: person.userId },
      include: {
        memberships: {
          where: { status: "active" },
          include: { business: { select: { name: true } } },
        },
      },
    });
    // Whose books keep what they recorded: their businesses', or HashiNet's for its own team.
    const books = [
      ...new Set(user.memberships.map((m) => (m.business ? m.business.name : "HashiNet"))),
    ];
    return {
      state: user.state,
      deletesAt: user.deletesAt?.toISOString() ?? null,
      daysLeft:
        user.deletesAt === null
          ? null
          : Math.max(1, Math.ceil((user.deletesAt.getTime() - Date.now()) / DAY_MS)),
      books,
    };
  }

  /** Cancel deletion: a leaving person is back as they were, with their memberships. */
  async cancel(person: SignedInPerson): Promise<void> {
    const user = await this.db.user.findUniqueOrThrow({ where: { id: person.userId } });
    if (user.state !== "leaving" || user.deletedAt !== null) {
      throw new ConflictException(
        apiError("NOT_LEAVING", "Your account isn't scheduled for deletion."),
      );
    }
    await this.db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: activeAgain });
      const membership = await tx.membership.findFirstOrThrow({
        where: { userId: user.id, status: "active" },
      });
      await this.audit.record(
        {
          membershipId: membership.id,
          userId: user.id,
          signedInWith: null,
          sessionId: person.sessionId,
        },
        {
          action: "account.leave_cancel",
          category: "auth",
          businessId: membership.businessId,
          venueId: null,
          target: { type: "user", id: user.id },
          change: { before: { state: "leaving" }, after: { state: "active" } },
        },
        tx,
      );
    });
  }

  /**
   * Deactivate, by the platform admin after Confirm it's you: signed out, sign-in refused, their data and
   * records kept; deleted 30 days on unless reactivated. Never the admin, nor a business's only owner.
   */
  async deactivate(
    staff: Principal,
    visitor: Visitor,
    userId: string,
    body: unknown,
  ): Promise<void> {
    const { reason } = parseInput(reasonInput, body);
    const user = await this.db.user.findUnique({ where: { id: userId } });
    if (user === null || user.deletedAt !== null) throw notOnHashiNet();
    if (user.id === staff.userId) {
      throw new ForbiddenException(
        apiError("OUT_OF_REACH", "You can't deactivate your own account."),
      );
    }
    if (user.state !== "active") {
      throw new ConflictException(
        apiError("NOT_ACTIVE", `${user.name} isn't active: nothing to deactivate.`),
      );
    }
    const sole = await soleHolder(this.db, user.id);
    if (sole?.role === "admin") {
      throw new ForbiddenException(
        apiError(
          "OUT_OF_REACH",
          "HashiNet's admin isn't deactivated here: the role moves only at the server.",
        ),
      );
    }
    if (sole?.role === "owner") {
      throw new ConflictException(
        apiError(
          "ONLY_OWNER",
          `${user.name} is the only owner of ${sole.of}. Suspend ${sole.of} on its page, then hand it to another member or close it.`,
        ),
      );
    }
    await requireConfirmed(this.db, staff.sessionId);
    const now = new Date();
    const ended = await this.db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          state: "deactivated",
          stateSince: now,
          stateByUserId: staff.userId,
          stateReason: reason,
          stateFrom: null,
          deletesAt: deletesAtFrom(now),
        },
      });
      await this.audit.record(
        staff,
        {
          action: "account.deactivate",
          businessId: null,
          venueId: null,
          target: { type: "user", id: user.id },
          change: { before: { state: "active" }, after: { state: "deactivated", reason } },
        },
        tx,
      );
      // What they sent and nobody has accepted goes with them; Reactivate doesn't bring it back.
      await tx.invitation.updateMany({
        where: { invitedBy: { userId: user.id }, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return this.endSessions(tx, user.id);
    });
    await this.endServiceSessions(visitor, ended);
  }

  /** Reactivate, by the platform admin after Confirm it's you: back as they were. */
  async reactivate(staff: Principal, userId: string): Promise<void> {
    const user = await this.db.user.findUnique({ where: { id: userId } });
    if (user === null || user.deletedAt !== null) throw notOnHashiNet();
    if (user.state !== "deactivated") {
      throw new ConflictException(apiError("NOT_DEACTIVATED", `${user.name} isn't deactivated.`));
    }
    await requireConfirmed(this.db, staff.sessionId);
    await this.db.$transaction(async (tx) => {
      const roles = await tx.membership.count({ where: { userId: user.id, status: "active" } });
      // Their last role was taken while they were deactivated: they're back as removed, on the same day,
      // so an invitation keeps the account and nothing leaves it with no role and no deletion.
      await tx.user.update({
        where: { id: user.id },
        data:
          roles > 0 ? activeAgain : { state: "removed", stateByUserId: null, stateReason: null },
      });
      await this.audit.record(
        staff,
        {
          action: "account.reactivate",
          businessId: null,
          venueId: null,
          target: { type: "user", id: user.id },
          change: {
            before: { state: "deactivated" },
            after: { state: roles > 0 ? "active" : "removed" },
          },
        },
        tx,
      );
    });
  }

  private async endSessions(tx: Tx, userId: string): Promise<string[]> {
    const sessions = await tx.session.findMany({
      where: { userId },
      select: { serviceSession: true },
    });
    await tx.session.deleteMany({ where: { userId } });
    return sessions.map((s) => s.serviceSession);
  }

  private async endServiceSessions(visitor: Visitor, ended: string[]): Promise<void> {
    for (const s of ended) await this.service.signOut(visitor, s).catch(captureFailure);
  }
}

const activeAgain = {
  state: "active",
  stateSince: null,
  stateByUserId: null,
  stateReason: null,
  stateFrom: null,
  deletesAt: null,
} as const;

const notOnHashiNet = () =>
  new NotFoundException(apiError("NOT_FOUND", "That account isn't on HashiNet."));

/**
 * After a membership is removed: someone left with no role is removed too, so their account is deleted 30
 * days on unless they accept an invitation before then (ADR-0020, 3). Runs in the removal's transaction.
 * Someone leaving is removed on the day they already have; someone deactivated stays deactivated, so only
 * the admin restores them. Returns the deletion day when it was set now, else null.
 */
export async function removedIfNoRole(
  tx: Tx,
  userId: string,
  by: string | null,
  from: string,
): Promise<Date | null> {
  const left = await tx.membership.count({ where: { userId, status: "active" } });
  if (left > 0) return null;
  const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
  // Deactivated stays deactivated (only the admin undoes it), but where the last role went is kept for
  // the day they're reactivated with none.
  if (user.state === "deactivated") {
    await tx.user.update({ where: { id: userId }, data: { stateFrom: from } });
    return null;
  }
  if (user.state === "removed") return null;
  const now = new Date();
  const since = user.state === "leaving" && user.stateSince !== null ? user.stateSince : now;
  const deletesAt =
    user.state === "leaving" && user.deletesAt !== null ? user.deletesAt : deletesAtFrom(now);
  await tx.user.update({
    where: { id: userId },
    data: {
      state: "removed",
      stateSince: since,
      stateByUserId: by,
      stateReason: null,
      stateFrom: from,
      deletesAt,
    },
  });
  return user.state === "active" ? deletesAt : null;
}

/** An invitation accepted by someone removed keeps their account: they're active again. */
export async function keptByInvitation(tx: Tx, userId: string): Promise<void> {
  await tx.user.updateMany({ where: { id: userId, state: "removed" }, data: activeAgain });
}
