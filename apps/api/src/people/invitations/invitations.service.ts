import { type InvitationPreview, type InvitationRecord, REGIONS } from "@hashinet/types";
import {
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { z } from "zod";
import type { Principal } from "../../core/access/principal.js";
import { AuditLog } from "../../core/audit/audit-log.js";
import type { Visitor } from "../../core/auth/sign-in-service.js";
import type { PrismaClient } from "../../core/database/client.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { apiError } from "../../core/http/error-envelope.js";
import { countFailure, isLimited } from "../../core/http/rate-limit.js";
import { oneLine, parseInput } from "../../core/http/validation.js";
import { normalizeTzPhone } from "../../core/phone.js";
import { copyToBusiness, copyToVenue } from "../../guest/portal/copy-down.js";
import { BillingSettings, feeTermsColumns } from "../../platform/billing/billing-settings.js";
import { OnboardingService } from "../../platform/onboarding/onboarding.service.js";
import { InvitationSender } from "./invitation-sender.js";
import { pending } from "./pending.js";

const line = (max: number) => oneLine(max).min(1, "is required");

export const inviteBusinessInput = z.object({
  // Trimmed and lower-cased before it is checked, as a pasted address often carries both.
  email: z.string().trim().toLowerCase().max(255).pipe(z.email("must be an email address")),
});

const place = { region: z.enum(REGIONS), area: line(160) };

/** A reset or invitation link's token, as auth writes it: `<auth's ID for the person>.<code>`. */
export const linkToken = z.string().regex(/^\d{1,32}\.[^\s.]{1,64}$/, "isn't a link HashiNet sent");

const acceptMemberInput = z.object({
  token: linkToken,
  person: z.object({ name: line(160) }),
});

export const acceptBusinessInput = z.object({
  token: linkToken,
  person: z.object({
    name: line(160),
    phone: z
      .string()
      .transform((raw) => normalizeTzPhone(raw))
      .refine((phone): phone is string => phone !== null, "must be a Tanzanian mobile number"),
  }),
  business: z.object({ name: line(160), ...place }),
  venue: z.object({ name: line(180), ...place }),
});

/** Invitation links a visitor may open that name nothing, in a window, before they're refused. */
const PREVIEW_MISSES = 10;
const PREVIEW_WINDOW_SECONDS = 15 * 60;

/** A new business's packages start at this speed; the owner changes it per package. */
const STARTING_DOWNLOAD_MBPS = 10;

export const invitationGone = () =>
  new NotFoundException(
    apiError("INVITATION_NOT_FOUND", "This invitation has expired, been used, or was replaced."),
  );

/** What accepting an invitation applies once the person is signed in. */
export type AcceptAnswers =
  | { kind: "member"; person: { name: string } }
  | {
      kind: "business";
      person: { name: string; phone: string };
      business: z.infer<typeof acceptBusinessInput>["business"];
      venue: z.infer<typeof acceptBusinessInput>["venue"];
    };

type Tx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

/**
 * Invitations are the only way in (ADR-0011). Issuing one asks auth to invite the address
 * (`InvitationSender`, which emails the link) and records the invitation with auth's ID for the
 * person and the audit row. Accepting comes after the person has a way in and is signed in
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

  /** The invitations to start a business still listed (waiting, or lately lapsed), newest first. */
  async listedBusinesses(): Promise<InvitationRecord[]> {
    const rows = await this.db.invitation.findMany({
      where: { ...listed(), scope: "business", role: "owner", businessId: null },
      include: { invitedBy: { include: { user: { select: { name: true } } } } },
      orderBy: { createdAt: "desc" },
    });
    return rows.map(invitationRecordOf);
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
        where: { ...listed(), email, scope: "business", role: "owner", businessId: null },
        data: { revokedAt: new Date() },
      });
      const created = await tx.invitation.create({
        data: {
          email,
          scope: "business",
          role: "owner",
          subject: sent.subject,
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

  /** Sends a pending invitation again, with a new link and 72 hours. */
  async resend(staff: Principal, visitor: Visitor, id: string): Promise<InvitationRecord> {
    // Waiting, or lapsed in the last 30 days: sending it again gives it a new link and 72 hours.
    const current = await this.db.invitation.findFirst({
      where: { id, ...listed(), ...NEW_BUSINESS },
    });
    if (!current) throw invitationGone();
    const sent = await this.sender.send(visitor, current.email, {
      team: null,
      role: "owner",
      businessId: null,
      inviter: staff.name,
    });
    await this.db.$transaction(async (tx) => {
      await tx.invitation.update({
        where: { id },
        data: { subject: sent.subject, expiresAt: sent.expiresAt },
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

  async revoke(staff: Principal, visitor: Visitor, id: string): Promise<void> {
    const row = await this.db.invitation.findUnique({ where: { id }, select: { email: true } });
    await this.db.$transaction(async (tx) => {
      const revoked = await tx.invitation.updateMany({
        where: { id, ...listed(), ...NEW_BUSINESS },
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
    if (row !== null) await this.sender.withdraw(visitor, row.email);
  }

  /**
   * The newest pending invitation whose link this is, by auth's ID for the person in the link's
   * token; null when there is none. The code in the token is auth's to check, when it is accepted.
   */
  async ofLink(token: string) {
    const subject = token.slice(0, token.indexOf("."));
    return this.db.invitation.findFirst({
      where: { subject, ...pending() },
      include: { business: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
    });
  }

  /**
   * What the invitation page shows first: the team and the role, and until when; never the address,
   * as the link's ID is guessable (its code is auth's to check, at acceptance). Misses are counted
   * per visitor, so guessing IDs soon stops answering.
   */
  async preview(token: string, visitorIp: string): Promise<InvitationPreview> {
    const key = `invitation-preview:${visitorIp}`;
    if (await isLimited(this.db, key, PREVIEW_MISSES, PREVIEW_WINDOW_SECONDS)) {
      throw new HttpException(
        apiError(
          "TOO_MANY_ATTEMPTS",
          "Too many tries. Wait a few minutes and open the link again.",
        ),
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const row = await this.ofLink(token);
    if (!row) {
      await countFailure(this.db, key, PREVIEW_WINDOW_SECONDS);
      throw invitationGone();
    }
    return { ...previewOf(row), email: null };
  }

  /** The signed-in person's invitations still pending, newest first, as the invitation page shows them. */
  async pendingFor(person: { userId: string }): Promise<(InvitationPreview & { id: string })[]> {
    const user = await this.db.user.findUniqueOrThrow({ where: { id: person.userId } });
    const rows = await this.db.invitation.findMany({
      where: { OR: [{ subject: user.subject }, { email: user.email }], ...pending() },
      include: { business: { select: { name: true } } },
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

  /** What an invitation asks for before it is accepted, checked for its kind. */
  answersFor(
    invitation: { scope: string; role: string; businessId: string | null },
    body: unknown,
  ): AcceptAnswers {
    if (
      invitation.scope === "business" &&
      invitation.role === "owner" &&
      invitation.businessId === null
    ) {
      const input = parseInput(acceptBusinessInput.omit({ token: true }), body);
      return { kind: "business", ...input };
    }
    return { kind: "member", ...parseInput(acceptMemberInput.omit({ token: true }), body) };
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
    user: { id: string; email: string; subject: string },
    answers: AcceptAnswers,
  ): Promise<{ businessId: string | null }> {
    const now = new Date();
    const claimed = await tx.invitation.updateMany({
      where: {
        id: invitationId,
        OR: [{ subject: user.subject }, { email: user.email }],
        ...pending(now),
      },
      data: { acceptedAt: now },
    });
    if (claimed.count === 0) throw invitationGone();
    const invitation = await tx.invitation.findUniqueOrThrow({ where: { id: invitationId } });
    const startsBusiness =
      invitation.scope === "business" &&
      invitation.role === "owner" &&
      invitation.businessId === null;
    if (startsBusiness !== (answers.kind === "business")) throw invitationGone();
    if (answers.kind === "business") {
      return this.startBusiness(tx, invitation.id, user, answers);
    }
    if (invitation.scope === "business" && invitation.businessId === null) throw invitationGone();
    const where = { userId: user.id, scope: invitation.scope, businessId: invitation.businessId };
    // One membership per person in a workspace: someone removed earlier is given it back.
    const existing = await tx.membership.findFirst({ where });
    const membership = existing
      ? await tx.membership.update({
          where: { id: existing.id },
          data: { role: invitation.role, status: "active" },
        })
      : await tx.membership.create({ data: { ...where, role: invitation.role } });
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
    answers: Extract<AcceptAnswers, { kind: "business" }>,
  ): Promise<{ businessId: string }> {
    const { terms } = await this.billing.get();
    const existing = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
    if (existing.phone === null) {
      await tx.user.update({ where: { id: user.id }, data: { phone: answers.person.phone } });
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
      data: { userId: user.id, scope: "business", businessId: business.id, role: "owner" },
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
function previewOf(row: {
  email: string;
  scope: "platform" | "business";
  role: InvitationRecord["role"];
  businessId: string | null;
  business: { name: string } | null;
  expiresAt: Date;
}): InvitationPreview {
  const expiresAt = row.expiresAt.toISOString();
  if (row.scope === "platform") {
    return {
      email: row.email,
      kind: "platform_member",
      role: row.role,
      businessName: null,
      expiresAt,
    };
  }
  if (row.business !== null) {
    return {
      email: row.email,
      kind: "business_member",
      role: row.role,
      businessName: row.business.name,
      expiresAt,
    };
  }
  if (row.role !== "owner") throw invitationGone();
  return { email: row.email, kind: "business_owner", role: null, businessName: null, expiresAt };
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
    state: row.expiresAt.getTime() > Date.now() ? "waiting" : "lapsed",
  };
}

/** How long a lapsed invitation stays listed, to be sent again (owner, 7 December 2026). */
const LAPSED_DAYS = 30;

/**
 * The invitations a list shows: waiting, or lapsed in the last 30 days, so they can be sent again.
 * Accepted and revoked ones drop out; none is ever deleted. Only a waiting one can be accepted.
 */
export function listed(now = new Date()) {
  return {
    acceptedAt: null,
    revokedAt: null,
    expiresAt: { gt: new Date(now.getTime() - LAPSED_DAYS * 86_400_000) },
  };
}
