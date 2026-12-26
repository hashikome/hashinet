import type { TeamRemoval } from "@hashinet/types";
import {
  INVITED_ROLES,
  type InvitationRecord,
  type MembershipRole,
  type TeamList,
  VENUE_ROLES,
} from "@hashinet/types";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { z } from "zod";
import { returnHandovers } from "../../books/cash/returns.js";
import type { Principal } from "../../core/access/principal.js";
import { assignableRoles, outranks } from "../../core/access/rank.js";
import { reachesAll } from "../../core/access/venue-scope.js";
import { AuditLog } from "../../core/audit/audit-log.js";
import { requireConfirmed } from "../../core/auth/confirmed.js";
import {
  SIGN_IN_SERVICE,
  type SignInService,
  type Visitor,
} from "../../core/auth/sign-in-service.js";
import type { AppConfig } from "../../core/config/config.js";
import { APP_CONFIG } from "../../core/config/config.module.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { letterheadOf } from "../../core/email/layout.js";
import { ProductMail } from "../../core/email/product-mail.js";
import { apiError } from "../../core/http/error-envelope.js";
import { captureFailure } from "../../core/observability/telemetry.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { IssuesService } from "../../platform/issues/issues.service.js";
import { InvitationSender } from "../invitations/invitation-sender.js";
import { invitationRecordOf } from "../invitations/invitations.service.js";
import {
  isReplaced,
  latestOnly,
  resentOnly,
  shown,
  stateOf,
  unended,
} from "../invitations/listing.js";
import { pending, withdrawInvitations, withdrawOffersTo } from "../invitations/pending.js";
import { removedEmail } from "../lifecycle/removed-email.js";
import { removedIfNoRole } from "../lifecycle/rules.js";

const venueIds = z.array(z.uuid()).max(50).default([]);

export const inviteMemberInput = z.object({
  email: z.string().trim().toLowerCase().max(255).pipe(z.email("must be an email address")),
  role: z.enum(INVITED_ROLES),
  venueIds,
});

export const changeRoleInput = z.object({ role: z.enum(INVITED_ROLES), venueIds });

const notFound = () =>
  new NotFoundException(apiError("NOT_FOUND", "No such person or invitation."));
const outranked = () =>
  new ForbiddenException(
    apiError("FORBIDDEN", "You can only invite, change or remove roles below your own."),
  );
const outOfReach = () =>
  new ForbiddenException(apiError("FORBIDDEN", "You can only give the venues you manage."));
const badVenues = (message: string) =>
  new BadRequestException(
    apiError("VALIDATION_FAILED", "Check the highlighted fields.", { venueIds: message }),
  );

const isVenueRole = (role: MembershipRole) => (VENUE_ROLES as readonly string[]).includes(role);

/**
 * A workspace's team: its people and the invitations not yet accepted, for HashiNet's team or one
 * business's. Who may give, change or take away a role is by rank: nobody gives more than they
 * have, and nobody acts on someone at or above their own rank (ADR-0011, 3 and 6). A venue manager
 * reaches only the people and venues of their own venues.
 */
@Injectable()
export class TeamService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditLog,
    private readonly sender: InvitationSender,
    private readonly issues: IssuesService,
    @Inject(SIGN_IN_SERVICE) private readonly service: SignInService,
    private readonly mail: ProductMail,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async list(staff: Principal): Promise<TeamList> {
    const [members, invitations] = await Promise.all([
      this.db.membership.findMany({
        where: {
          ...workspace(staff),
          status: "active",
          // A venue manager sees themselves and the people at their venues.
          ...(staff.venueIds === null
            ? {}
            : {
                OR: [
                  { id: staff.membershipId },
                  { venues: { some: { venueId: { in: staff.venueIds } } } },
                ],
              }),
        },
        include: {
          user: { select: { name: true, email: true, state: true } },
          venues: { select: { venueId: true } },
          invitation: {
            select: {
              createdAt: true,
              invitedBy: { select: { user: { select: { name: true } } } },
            },
          },
          handedTo: {
            where: { gotTsh: null },
            select: {
              id: true,
              amountTsh: true,
              from: { select: { user: { select: { name: true } } } },
            },
            orderBy: { createdAt: "asc" },
          },
        },
        orderBy: { createdAt: "asc" },
      }),
      this.pendingInvitations(staff),
    ]);
    return {
      members: members.map((m) => {
        const venues = m.venues.map((v) => v.venueId);
        const manageable =
          m.id !== staff.membershipId && outranks(staff.role, m.role) && reachesAll(staff, venues);
        return {
          membershipId: m.id,
          name: m.user.name,
          email: m.user.email,
          role: m.role,
          venueIds: venues,
          roleSince: m.roleSince.toISOString(),
          invitedBy: m.invitation?.invitedBy?.user.name ?? null,
          invitedOn: m.invitation?.createdAt.toISOString() ?? null,
          lastUsedAt: m.lastUsedAt?.toISOString() ?? null,
          state: m.user.state,
          manageable,
          uncounted: manageable
            ? m.handedTo.map((h) => ({
                handoverId: h.id,
                from: h.from.user.name,
                amountTsh: h.amountTsh,
              }))
            : [],
        };
      }),
      invitations,
      assignable: assignableRoles(staff.role),
    };
  }

  /**
   * Invites someone to a role below the inviter's. A pending invitation to the same email is
   * replaced, when it is one the inviter could revoke.
   */
  async invite(
    staff: Principal,
    visitor: Visitor,
    input: z.infer<typeof inviteMemberInput>,
  ): Promise<InvitationRecord> {
    if (!assignableRoles(staff.role).includes(input.role)) throw outranked();
    const venues = await this.venuesFor(staff, input.role, input.venueIds);
    await this.mayInvite(staff, input.email, null);
    const sent = await this.sender.send(visitor, input.email, {
      team: await this.teamName(staff),
      role: input.role,
      businessId: staff.businessId,
      inviter: staff.name,
    });
    const id = await this.db.$transaction(async (tx) => {
      await lockAddress(tx, staff, input.email);
      await this.mayInvite(staff, input.email, null, tx);
      await tx.invitation.updateMany({
        where: { ...unended(), email: input.email, ...workspace(staff) },
        data: { revokedAt: new Date() },
      });
      const created = await tx.invitation.create({
        data: {
          email: input.email,
          ...workspace(staff),
          role: input.role,
          venueIds: venues,
          authInvitationId: sent.authInvitationId,
          invitedById: staff.membershipId,
          expiresAt: sent.expiresAt,
        },
      });
      await this.audit.record(
        staff,
        {
          action: "invitation.issue",
          businessId: staff.businessId,
          venueId: venues.length === 1 ? (venues[0] ?? null) : null,
          target: { type: "invitation", id: created.id },
          change: { before: {}, after: { role: input.role, venues: venues.length } },
        },
        tx,
      );
      return created.id;
    });
    return this.pendingInvitation(staff, id);
  }

  /** Sends a listed invitation again (waiting, expired or revoked), with a new link and 7 days. */
  async resend(staff: Principal, visitor: Visitor, id: string): Promise<InvitationRecord> {
    const current = await this.ownInvitation(staff, id, shown());
    if (await isReplaced(this.db, current)) throw notFound();
    // An ended invitation sent again is a new invitation: it passes invite's checks.
    if (stateOf(current) !== "waiting") await this.mayInvite(staff, current.email, id);
    const sent = await this.sender.send(visitor, current.email, {
      team: await this.teamName(staff),
      role: current.role,
      businessId: staff.businessId,
      inviter: staff.name,
    });
    await this.db.$transaction(async (tx) => {
      // What was checked above is checked again under the address's lock, so an invitation sent
      // meanwhile by someone above is never revoked by this one.
      await lockAddress(tx, staff, current.email);
      if (await isReplaced(tx, current)) throw notFound();
      await this.mayInvite(staff, current.email, id, tx);
      const resent = await tx.invitation.updateMany({
        where: resentOnly(current),
        data: {
          authInvitationId: sent.authInvitationId,
          expiresAt: sent.expiresAt,
          revokedAt: null,
          invitedById: staff.membershipId,
        },
      });
      if (resent.count === 0) throw notFound();
      await tx.invitation.updateMany({
        where: { ...unended(), email: current.email, ...workspace(staff), id: { not: id } },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(
        staff,
        {
          action: "invitation.resend",
          businessId: staff.businessId,
          venueId: null,
          target: { type: "invitation", id },
        },
        tx,
      );
    });
    return this.pendingInvitation(staff, id);
  }

  /** Revokes a waiting invitation: its link stops working. */
  async revoke(staff: Principal, visitor: Visitor, id: string): Promise<void> {
    const current = await this.ownInvitation(staff, id, pending());
    await this.db.$transaction(async (tx) => {
      await tx.invitation.update({ where: { id }, data: { revokedAt: new Date() } });
      await this.audit.record(
        staff,
        {
          action: "invitation.revoke",
          businessId: staff.businessId,
          venueId: null,
          target: { type: "invitation", id },
        },
        tx,
      );
    });
    await this.sender.withdrawAll(visitor, [current.email]);
  }

  /**
   * Gives someone below the reader another role below the reader's, with its venues. It acts on their
   * access, so it asks Confirm it's you first, as Remove does.
   */
  async changeRole(
    staff: Principal,
    visitor: Visitor,
    membershipId: string,
    input: z.infer<typeof changeRoleInput>,
  ) {
    const member = await this.manageable(staff, membershipId);
    if (!assignableRoles(staff.role).includes(input.role)) throw outranked();
    const venues = await this.venuesFor(staff, input.role, input.venueIds);
    await requireConfirmed(this.db, staff.sessionId);
    const sameVenues =
      venues.length === member.venueIds.length && venues.every((v) => member.venueIds.includes(v));
    if (member.role === input.role && sameVenues) return;
    const withdrawn = await this.db.$transaction(async (tx) => {
      if (member.role !== input.role) {
        await tx.membership.update({
          where: { id: member.id },
          data: { role: input.role, roleSince: new Date() },
        });
      }
      const offers = await withdrawOffersTo(tx, [member.userId], staff.businessId);
      await tx.membershipVenue.deleteMany({ where: { membershipId: member.id } });
      await tx.membershipVenue.createMany({
        data: venues.map((venueId) => ({ membershipId: member.id, venueId })),
      });
      await this.audit.record(
        staff,
        {
          action: "membership.role",
          businessId: staff.businessId,
          venueId: null,
          target: { type: "membership", id: member.id },
          change: {
            before: { role: member.role, venues: member.venueIds.length },
            after: { role: input.role, venues: venues.length },
          },
        },
        tx,
      );
      return offers;
    });
    await this.sender.withdrawAll(visitor, withdrawn);
  }

  /** Takes someone below the reader off the team: their sessions end, and their history stays. */
  async remove(staff: Principal, visitor: Visitor, membershipId: string): Promise<TeamRemoval> {
    const member = await this.manageable(staff, membershipId);
    // Removing someone shuts them out (and a last role schedules their account's deletion), so it asks
    // Confirm it's you first, whether or not it is their last role.
    await requireConfirmed(this.db, staff.sessionId);
    const others = await this.db.membership.count({
      where: { userId: member.userId, status: "active", id: { not: member.id } },
    });
    const ended = await this.db.$transaction(async (tx) => {
      await tx.membership.update({ where: { id: member.id }, data: { status: "removed" } });
      // What they sent and nobody has accepted goes with them, and so does what waits for them here.
      const withdrawn = [
        ...(await withdrawInvitations(tx, { invitedById: member.id })),
        ...(await withdrawOffersTo(tx, [member.userId], staff.businessId)),
      ];
      // Their last role gone, their account is deleted in 30 days unless an invitation keeps it, and
      // every session they have ends; otherwise only the sessions acting as this role.
      const from =
        staff.businessId === null
          ? "HashiNet's team"
          : (await tx.business.findUniqueOrThrow({ where: { id: staff.businessId } })).name;
      const last = others === 0;
      const deletesAt = last ? await removedIfNoRole(tx, member.userId, staff.userId, from) : null;
      const where = last ? { userId: member.userId } : { activeMembershipId: member.id };
      const sessions = await tx.session.findMany({ where, select: { serviceSession: true } });
      await tx.session.deleteMany({ where });
      // What they held goes back to the team, so nobody waits on someone who has left.
      await this.issues.releaseAllHeldBy(member.id, staff, tx);
      // Cash handed to them and not counted goes back to its giver.
      await returnHandovers(tx, [member.id], staff, this.audit, this.issues);
      await this.audit.record(
        staff,
        {
          action: "membership.remove",
          businessId: staff.businessId,
          venueId: null,
          target: { type: "membership", id: member.id },
          change: { before: { role: member.role }, after: { role: null } },
        },
        tx,
      );
      return { sessions: sessions.map((s) => s.serviceSession), deletesAt, withdrawn, from };
    });
    for (const s of ended.sessions) await this.service.signOut(visitor, s).catch(captureFailure);
    await this.sender.withdrawAll(visitor, ended.withdrawn);
    // Their last role gone, they're told the day their account is deleted (ADR-0020, 3).
    if (ended.deletesAt !== null) {
      const nameOf = (id: string) =>
        this.db.user.findUniqueOrThrow({ where: { id }, select: { email: true, name: true } });
      const removed = await nameOf(member.userId);
      const by = await nameOf(staff.userId);
      const message = removedEmail(
        removed.email,
        { from: ended.from, by: by.name, deletesAt: ended.deletesAt },
        letterheadOf(this.config),
      );
      void this.mail.notify(message, null).catch(captureFailure);
    }
    return { deletesAt: ended.deletesAt?.toISOString() ?? null };
  }

  /**
   * The venues a role is given: none for a role over the whole workspace; for a venue role at
   * least one, all of this business's, and within the reader's own venues.
   */
  private async venuesFor(
    staff: Principal,
    role: MembershipRole,
    venueIds: string[],
  ): Promise<string[]> {
    const chosen = [...new Set(venueIds)];
    if (!isVenueRole(role)) {
      if (chosen.length > 0) throw badVenues("are given only to a venue manager or operator");
      return [];
    }
    if (chosen.length === 0) throw badVenues("choose at least one venue");
    // A venue role is a business's, so only someone in that business gives one.
    if (staff.businessId === null) throw outranked();
    const found = await this.db.venue.count({
      where: { id: { in: chosen }, businessId: staff.businessId },
    });
    if (found !== chosen.length) throw badVenues("must be this business's venues");
    if (!reachesAll(staff, chosen)) throw outOfReach();
    return chosen;
  }

  private async manageable(staff: Principal, membershipId: string) {
    const member = await this.db.membership.findFirst({
      where: { id: membershipId, ...workspace(staff), status: "active" },
      include: { venues: { select: { venueId: true } } },
    });
    if (!member) throw notFound();
    if (member.id === staff.membershipId) {
      throw new BadRequestException(
        apiError("BAD_REQUEST", "You can't change or remove yourself."),
      );
    }
    if (!outranks(staff.role, member.role)) throw outranked();
    const venues = member.venues.map((v) => v.venueId);
    if (!reachesAll(staff, venues)) throw outOfReach();
    return { id: member.id, userId: member.userId, role: member.role, venueIds: venues };
  }

  /**
   * An invitation in the reader's workspace that `rule` keeps (listed, to resend; waiting, to revoke), for
   * a role below theirs, within their venues.
   */
  /**
   * Refuses inviting someone already on this team, or whose earlier invitation the inviter could not
   * revoke: a new invitation replaces a pending one only where the inviter outranks and reaches it.
   */
  private async mayInvite(
    staff: Principal,
    email: string,
    except: string | null,
    db: Prisma.TransactionClient = this.db,
  ) {
    const already = await db.membership.findFirst({
      where: { ...workspace(staff), status: "active", user: { email } },
    });
    if (already) {
      throw new ConflictException(apiError("CONFLICT", "This person is already on this team."));
    }
    const earlier = await db.invitation.findMany({
      where: {
        ...unended(),
        email,
        ...workspace(staff),
        ...(except ? { id: { not: except } } : {}),
      },
      select: { role: true, venueIds: true },
    });
    if (earlier.some((i) => !outranks(staff.role, i.role) || !reachesAll(staff, i.venueIds))) {
      throw new ConflictException(
        apiError("CONFLICT", "Someone above you has already invited this person."),
      );
    }
  }

  private async ownInvitation(staff: Principal, id: string, rule: Prisma.InvitationWhereInput) {
    const row = await this.db.invitation.findFirst({
      where: { id, ...workspace(staff), ...rule },
    });
    if (!row) throw notFound();
    if (!outranks(staff.role, row.role)) throw outranked();
    if (!reachesAll(staff, row.venueIds)) throw outOfReach();
    return row;
  }

  private async pendingInvitations(staff: Principal): Promise<InvitationRecord[]> {
    const rows = await this.db.invitation.findMany({
      where: { ...shown(), ...workspace(staff) },
      include: { invitedBy: { include: { user: { select: { name: true } } } } },
      orderBy: { createdAt: "desc" },
    });
    return (await latestOnly(this.db, rows))
      .filter((r) => reachesAll(staff, r.venueIds))
      .map(invitationRecordOf);
  }

  private async pendingInvitation(staff: Principal, id: string): Promise<InvitationRecord> {
    const found = (await this.pendingInvitations(staff)).find((r) => r.id === id);
    if (!found) throw notFound();
    return found;
  }

  /** Sends the invitation with the email reserved from today's share before it was written. */
  /** The business an invitation names; none for HashiNet's own team (auth's email says HashiNet). */
  private async teamName(staff: Principal): Promise<string | null> {
    if (staff.businessId === null) return null;
    const business = await this.db.business.findUniqueOrThrow({
      where: { id: staff.businessId },
      select: { name: true },
    });
    return business.name;
  }
}

/** The reader's workspace: HashiNet's own, or their business. */
function workspace(staff: Principal) {
  return staff.scope === "platform"
    ? { scope: "platform" as const, businessId: null }
    : { scope: "business" as const, businessId: staff.businessId };
}

/**
 * Holds, until the transaction ends, the lock on one address in one workspace: inviting and sending again
 * to it take turns, so each one's checks still hold when it writes.
 */
async function lockAddress(tx: Prisma.TransactionClient, staff: Principal, email: string) {
  const key = `invitation:${staff.businessId ?? "platform"}:${email}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}
