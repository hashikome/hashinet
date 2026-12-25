import type { LeaveState, LeavingState } from "@hashinet/types";
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { z } from "zod";
import { returnHandovers } from "../../books/cash/returns.js";
import type { Principal } from "../../core/access/principal.js";
import type { SignedInPerson } from "../../core/access/principal-from-session.js";
import { type AuditActor, AuditLog } from "../../core/audit/audit-log.js";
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
import { IssuesService } from "../../platform/issues/issues.service.js";
import { InvitationSender } from "../invitations/invitation-sender.js";
import { withdrawInvitations } from "../invitations/pending.js";
import {
  activeAgain,
  DAY_MS,
  deactivateRefusal,
  deletesAtFrom,
  leaveRefusal,
  lockOwnerships,
  soleHolder,
} from "./rules.js";

const reasonInput = z.object({
  reason: z.string().trim().min(1, "Say why: it's kept in the audit log.").max(200),
});

type Tx = Prisma.TransactionClient;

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
    private readonly sender: InvitationSender,
    private readonly issues: IssuesService,
  ) {}

  /** What Leave says before it goes: why it can't, or the cash that would go back to its givers. */
  async leaveState(principal: Principal): Promise<LeaveState> {
    const [refused, uncounted] = await Promise.all([
      this.leaveRefused(principal),
      this.db.cashHandover.findMany({
        where: { gotTsh: null, to: { userId: principal.userId } },
        select: {
          id: true,
          amountTsh: true,
          from: { select: { user: { select: { name: true } } } },
        },
        orderBy: { createdAt: "asc" },
      }),
    ]);
    return {
      refused,
      uncounted: uncounted.map((h) => ({
        handoverId: h.id,
        from: h.from.user.name,
        amountTsh: h.amountTsh,
      })),
    };
  }

  /** Why this person can't leave now, said when Leave is pressed (the prototype's refusal); null if they can. */
  private async leaveRefused(principal: Principal): Promise<string | null> {
    const sole = await soleHolder(this.db, principal.userId);
    return sole === null ? null : leaveRefusal(sole);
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
      await lockOwnerships(tx, principal.userId, leaveRefusal);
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
      // What they held goes back to the team, so nobody waits on someone who has left.
      await this.issues.releaseAllHeldByPerson(principal.userId, principal, tx);
      // Cash handed to them and not counted goes back to its giver now: nobody can count it for someone
      // who has gone, and cancelling within the 30 days doesn't hand it to them again.
      await this.returnHandovers(tx, principal.userId, principal);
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
      throw new ForbiddenException(apiError("OUT_OF_REACH", deactivateRefusal(user.name, sole)));
    }
    if (sole?.role === "owner") {
      throw new ConflictException(apiError("ONLY_OWNER", deactivateRefusal(user.name, sole)));
    }
    await requireConfirmed(this.db, staff.sessionId);
    const now = new Date();
    const ended = await this.db.$transaction(async (tx) => {
      await lockOwnerships(tx, user.id, (sole) => deactivateRefusal(user.name, sole));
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
      const withdrawn = await withdrawInvitations(tx, { invitedBy: { userId: user.id } });
      await this.issues.releaseAllHeldByPerson(user.id, staff, tx);
      await this.returnHandovers(tx, user.id, staff);
      return { sessions: await this.endSessions(tx, user.id), withdrawn };
    });
    await this.endServiceSessions(visitor, ended.sessions);
    await this.sender.withdrawAll(visitor, ended.withdrawn);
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

  /** Cash handed to this person, in every business, and not counted goes back to its givers. */
  private async returnHandovers(tx: Tx, userId: string, actor: AuditActor): Promise<void> {
    const memberships = await tx.membership.findMany({ where: { userId }, select: { id: true } });
    await returnHandovers(
      tx,
      memberships.map((m) => m.id),
      actor,
      this.audit,
      this.issues,
    );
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

const notOnHashiNet = () =>
  new NotFoundException(apiError("NOT_FOUND", "That account isn't on HashiNet."));
