import { type InvitationPreview, type InvitationRecord, REGIONS } from "@hashinet/types";
import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { z } from "zod";
import type { Principal } from "../../core/access/principal.js";
import { AuditLog } from "../../core/audit/audit-log.js";
import type { InvitationAnswers } from "../../core/auth/attempts.js";
import type { Visitor } from "../../core/auth/sign-in-service.js";
import type { PrismaClient } from "../../core/database/client.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { apiError } from "../../core/http/error-envelope.js";
import { oneLine, parseInput } from "../../core/http/validation.js";
import { normalizeTzPhone } from "../../core/phone.js";
import { copyToBusiness, copyToVenue } from "../../guest/portal/copy-down.js";
import { BillingSettings, feeTermsColumns } from "../../platform/billing/billing-settings.js";
import { OnboardingService } from "../../platform/onboarding/onboarding.service.js";
import { keptByInvitation } from "../lifecycle/rules.js";
import { InvitationSender } from "./invitation-sender.js";
import { isReplaced, latestOnly, resentOnly, shown, stateOf, unended } from "./listing.js";
import { pending } from "./pending.js";

const line = (max: number) => oneLine(max).min(1, "is required");

export const inviteBusinessInput = z.object({
  // Trimmed and lower-cased before it is checked, as a pasted address often carries both.
  email: z.string().trim().toLowerCase().max(255).pipe(z.email("must be an email address")),
});

const place = { region: z.enum(REGIONS), area: line(160) };

/**
 * An invitation link's token, as auth signed it: only auth can read or check it, so it is passed on
 * as it came.
 */
export const invitationToken = z.string().regex(/^\S{1,1024}$/, "isn't a link HashiNet sent");

const named = {
  givenName: oneLine(200).min(1, "is required"),
  familyName: oneLine(200).min(1, "is required"),
};
const mobile = z
  .string()
  .transform((raw) => normalizeTzPhone(raw))
  .refine((phone): phone is string => phone !== null, "must be a Tanzanian mobile number");

/** What starting a business asks of anyone, with an account or not. */
export const businessAnswers = z.object({
  phone: mobile,
  business: z.object({ name: line(160), ...place }),
  venue: z.object({ name: line(180), ...place }),
});

/** Someone new also gives their names, which auth makes their account with. */
const newMemberAnswers = z.object(named);
const newOwnerAnswers = businessAnswers.extend(named);

/** A new business's packages start at this speed; the owner changes it per package. */
const STARTING_DOWNLOAD_MBPS = 10;

export const invitationGone = () =>
  new NotFoundException(
    apiError("INVITATION_NOT_FOUND", "This invitation has expired, been used, or was replaced."),
  );

/** What starting a business applies once its owner is signed in; joining a team applies nothing more. */
export type BusinessAnswers = z.infer<typeof businessAnswers>;

/** An invitation to start a business, rather than to join a team. */
export const startsBusiness = (i: { scope: string; role: string; businessId: string | null }) =>
  i.scope === "business" && i.role === "owner" && i.businessId === null;

/** What the invitation page's sentence needs beside the invitation itself. */
const SHOWN = {
  business: { select: { name: true, venues: { select: { id: true, name: true } } } },
  invitedBy: { select: { user: { select: { name: true } } } },
} as const;

type Tx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

/**
 * Invitations are the only way in (ADR-0011). Issuing one asks auth to invite the address
 * (`InvitationSender`, which emails the link) and records the invitation with auth's ID for it and the
 * audit row. Accepting comes after the person has a way in and is signed in
 * (ADR-0019): it creates their membership, or the business, its first venue, its packages and the
 * owner's membership, in the sign-in's transaction.
 */
@Injectable()
export class InvitationsService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditLog,
    private readonly sender: InvitationSender,
    private readonly onboarding: OnboardingService,
    private readonly billing: BillingSettings,
  ) {}

  /** The invitations to start a business a list shows (waiting, or lately ended), newest first. */
  async listedBusinesses(): Promise<InvitationRecord[]> {
    const rows = await this.db.invitation.findMany({
      where: { ...shown(), ...NEW_BUSINESS },
      include: { invitedBy: { include: { user: { select: { name: true } } } } },
      orderBy: { createdAt: "desc" },
    });
    return (await latestOnly(this.db, rows)).map(invitationRecordOf);
  }

  /** Invites someone to start a business. A listed invitation to the same email is replaced. */
  async inviteBusiness(
    staff: Principal,
    visitor: Visitor,
    email: string,
  ): Promise<InvitationRecord> {
    const sent = await this.sender.send(visitor, email, {
      team: null,
      role: "owner",
      businessId: null,
      inviter: staff.name,
    });
    const row = await this.db.$transaction(async (tx) => {
      await tx.invitation.updateMany({
        where: { ...unended(), email, ...NEW_BUSINESS },
        data: { revokedAt: new Date() },
      });
      const created = await tx.invitation.create({
        data: {
          email,
          scope: "business",
          role: "owner",
          authInvitationId: sent.authInvitationId,
          invitedById: staff.membershipId,
          expiresAt: sent.expiresAt,
        },
      });
      await this.audit.record(
        staff,
        {
          action: "invitation.issue",
          businessId: null,
          venueId: null,
          target: { type: "invitation", id: created.id },
        },
        tx,
      );
      return created;
    });
    const [record] = (await this.listedBusinesses()).filter((r) => r.id === row.id);
    if (!record) throw invitationGone();
    return record;
  }

  /** Sends a listed invitation again (waiting, expired or revoked), with a new link and 7 days. */
  async resend(staff: Principal, visitor: Visitor, id: string): Promise<InvitationRecord> {
    const current = await this.db.invitation.findFirst({
      where: { id, ...shown(), ...NEW_BUSINESS },
    });
    if (!current || (await isReplaced(this.db, current))) throw invitationGone();
    const sent = await this.sender.send(visitor, current.email, {
      team: null,
      role: "owner",
      businessId: null,
      inviter: staff.name,
    });
    await this.db.$transaction(async (tx) => {
      const resent = await tx.invitation.updateMany({
        where: { ...resentOnly(current), ...NEW_BUSINESS },
        data: {
          authInvitationId: sent.authInvitationId,
          expiresAt: sent.expiresAt,
          revokedAt: null,
          invitedById: staff.membershipId,
        },
      });
      if (resent.count === 0) throw invitationGone();
      await tx.invitation.updateMany({
        where: { ...unended(), email: current.email, ...NEW_BUSINESS, id: { not: id } },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(
        staff,
        {
          action: "invitation.resend",
          businessId: null,
          venueId: null,
          target: { type: "invitation", id },
        },
        tx,
      );
    });
    const [record] = (await this.listedBusinesses()).filter((r) => r.id === id);
    if (!record) throw invitationGone();
    return record;
  }

  /** Revokes a waiting invitation: its link stops working. */
  async revoke(staff: Principal, visitor: Visitor, id: string): Promise<void> {
    const row = await this.db.invitation.findUnique({ where: { id }, select: { email: true } });
    await this.db.$transaction(async (tx) => {
      const revoked = await tx.invitation.updateMany({
        where: { id, ...pending(), ...NEW_BUSINESS },
        data: { revokedAt: new Date() },
      });
      if (revoked.count === 0) throw invitationGone();
      await this.audit.record(
        staff,
        {
          action: "invitation.revoke",
          businessId: null,
          venueId: null,
          target: { type: "invitation", id },
        },
        tx,
      );
    });
    if (row !== null) await this.sender.withdrawAll(visitor, [row.email]);
  }

  /**
   * The pending invitation auth's ID names, once auth has checked its link. One HashiNet withdrew,
   * or that expired here, is gone even where auth's link still answers.
   */
  async ofAuth(authInvitationId: string) {
    const row = await this.db.invitation.findFirst({
      where: { authInvitationId, ...pending() },
      include: SHOWN,
    });
    if (!row) throw invitationGone();
    return row;
  }

  /** The signed-in person's invitations still pending, newest first, as the invitation page shows them. */
  async pendingFor(person: { userId: string }): Promise<(InvitationPreview & { id: string })[]> {
    const user = await this.db.user.findUniqueOrThrow({ where: { id: person.userId } });
    const rows = await this.db.invitation.findMany({
      where: { email: user.email, ...pending() },
      include: SHOWN,
      orderBy: { createdAt: "desc" },
    });
    return rows.flatMap((row) => {
      try {
        return [{ id: row.id, ...previewOf(row) }];
      } catch {
        return [];
      }
    });
  }

  /** What an invitation asks of someone new before it is accepted, checked for its kind. */
  answersFor(
    invitation: { scope: string; role: string; businessId: string | null },
    body: unknown,
  ): InvitationAnswers {
    return startsBusiness(invitation)
      ? parseInput(newOwnerAnswers, body)
      : { ...parseInput(newMemberAnswers, body), phone: null, business: null, venue: null };
  }

  /**
   * Accepts an invitation for someone signed in, in the given transaction: the invitation is claimed
   * first, so it is accepted once. A member's invitation makes or gives back their membership in that
   * workspace, with the invitation's venues for a venue role (those the business still has); one to
   * start a business creates it, its first venue, its packages and the owner's membership.
   */
  async accept(
    tx: Tx,
    invitationId: string,
    user: { id: string; email: string },
    answers: BusinessAnswers | null,
  ): Promise<{ businessId: string | null }> {
    const now = new Date();
    const claimed = await tx.invitation.updateMany({
      where: {
        id: invitationId,
        email: user.email,
        ...pending(now),
      },
      data: { acceptedAt: now },
    });
    if (claimed.count === 0) throw invitationGone();
    // Someone removed who accepts within their 30 days keeps their account (ADR-0020, 3).
    await keptByInvitation(tx, user.id);
    const invitation = await tx.invitation.findUniqueOrThrow({ where: { id: invitationId } });
    if (startsBusiness(invitation)) {
      if (answers === null) throw invitationGone();
      return this.startBusiness(tx, invitation.id, user, answers);
    }
    if (invitation.scope === "business" && invitation.businessId === null) throw invitationGone();
    const where = { userId: user.id, scope: invitation.scope, businessId: invitation.businessId };
    // One membership per person in a workspace: someone removed earlier is given it back.
    const existing = await tx.membership.findFirst({ where });
    const joined = { role: invitation.role, roleSince: now, invitationId: invitation.id };
    const membership = existing
      ? await tx.membership.update({
          where: { id: existing.id },
          data: { ...joined, status: "active" },
        })
      : await tx.membership.create({ data: { ...where, ...joined } });
    const venues =
      invitation.businessId === null
        ? []
        : await tx.venue.findMany({
            where: { id: { in: invitation.venueIds }, businessId: invitation.businessId },
            select: { id: true },
          });
    await tx.membershipVenue.deleteMany({ where: { membershipId: membership.id } });
    await tx.membershipVenue.createMany({
      data: venues.map((v) => ({ membershipId: membership.id, venueId: v.id })),
    });
    await this.audit.record(
      { membershipId: membership.id, userId: user.id, sessionId: null, signedInWith: null },
      {
        action: "invitation.accept",
        businessId: invitation.businessId,
        venueId: null,
        target: { type: "invitation", id: invitation.id },
        change: { before: {}, after: { role: invitation.role, venues: venues.length } },
      },
      tx,
    );
    return { businessId: invitation.businessId };
  }

  /** The new business, its first venue, its packages and its owner's membership. */
  private async startBusiness(
    tx: Tx,
    invitationId: string,
    user: { id: string },
    answers: BusinessAnswers,
  ): Promise<{ businessId: string }> {
    const { terms } = await this.billing.get();
    const existing = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
    if (existing.phone === null) {
      await tx.user.update({ where: { id: user.id }, data: { phone: answers.phone } });
    }
    const business = await tx.business.create({
      data: {
        name: answers.business.name,
        region: answers.business.region,
        area: answers.business.area,
        // Its own copy of the fee terms as they stand (ADR-0013, 3).
        ...feeTermsColumns(terms),
        venues: { create: { ...answers.venue } },
      },
      include: { venues: true },
    });
    const venue = business.venues[0];
    if (!venue) throw new ConflictException(apiError("CONFLICT", "The venue was not created."));
    // Its portal starts as the platform's new businesses do, and its first venue's from it.
    await copyToBusiness(tx, business.id);
    await copyToVenue(tx, venue.id, business.id);
    await this.onboarding.begin(venue.id, tx);

    // A new business starts with the platform's default packages, sold at every venue
    // (ADR-0011, 10); a later change to the defaults never reaches it.
    const defaults = await tx.platformDefaultPackage.findMany({ orderBy: { position: "asc" } });
    for (const d of defaults) {
      await tx.package.create({
        data: {
          businessId: business.id,
          name: d.name,
          durationMinutes: d.durationMinutes,
          deviceLimit: d.deviceLimit,
          priceTsh: d.priceTsh,
          downloadSpeedMbps: STARTING_DOWNLOAD_MBPS,
        },
      });
    }

    const membership = await tx.membership.create({
      data: {
        userId: user.id,
        scope: "business",
        businessId: business.id,
        role: "owner",
        invitationId,
      },
    });
    const actor = {
      membershipId: membership.id,
      userId: user.id,
      sessionId: null,
      signedInWith: null,
    };
    await this.audit.record(
      actor,
      {
        action: "invitation.accept",
        businessId: business.id,
        venueId: null,
        target: { type: "invitation", id: invitationId },
      },
      tx,
    );
    await this.audit.record(
      actor,
      {
        action: "business.create",
        businessId: business.id,
        venueId: null,
        target: { type: "business", id: business.id },
        change: { before: {}, after: { venues: 1, packages: defaults.length } },
      },
      tx,
    );
    return { businessId: business.id };
  }
}

/** The invitation page's view of one invitation. */
export function previewOf(row: {
  email: string;
  scope: "platform" | "business";
  role: InvitationRecord["role"];
  businessId: string | null;
  venueIds: string[];
  business: { name: string; venues: { id: string; name: string }[] } | null;
  invitedBy: { user: { name: string } } | null;
}): InvitationPreview {
  const shown = { email: row.email, inviter: row.invitedBy?.user.name ?? null };
  if (startsBusiness(row)) {
    return { ...shown, kind: "business_owner", role: null, businessName: null, venues: [] };
  }
  if (row.scope === "platform") {
    return { ...shown, kind: "platform_member", role: row.role, businessName: null, venues: [] };
  }
  if (row.business === null) throw invitationGone();
  const venues = row.business.venues.filter((v) => row.venueIds.includes(v.id));
  return {
    ...shown,
    kind: "business_member",
    role: row.role,
    businessName: row.business.name,
    // A role for every venue there is names none: the business says where.
    venues: venues.length === row.business.venues.length ? [] : venues.map((v) => v.name),
  };
}

/** An invitation to start a business: the only kind these routes resend or revoke. */
const NEW_BUSINESS = { scope: "business", role: "owner", businessId: null } as const;

export function invitationRecordOf(row: {
  id: string;
  email: string;
  scope: InvitationRecord["scope"];
  role: InvitationRecord["role"];
  businessId: string | null;
  venueIds: string[];
  invitedBy: { user: { name: string } } | null;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
}): InvitationRecord {
  return {
    id: row.id,
    email: row.email,
    scope: row.scope,
    role: row.role,
    businessId: row.businessId,
    venueIds: row.venueIds,
    invitedBy: row.invitedBy?.user.name ?? null,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    revokedAt: row.revokedAt?.toISOString() ?? null,
    state: stateOf(row),
  };
}
