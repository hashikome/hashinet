import {
  type AcceptedInvitation,
  type InvitationPreview,
  type InvitationRecord,
  REGIONS,
} from "@hashinet/types";
import { ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { z } from "zod";
import type { Principal } from "../../core/access/principal.js";
import { AuditLog } from "../../core/audit/audit-log.js";
import { type Auth, BETTER_AUTH } from "../../core/auth/create-auth.js";
import { firstSignInToken } from "../../core/auth/passwords.js";
import type { AppConfig } from "../../core/config/config.js";
import { APP_CONFIG } from "../../core/config/config.module.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import type { EmailMessage } from "../../core/email/email-sender.js";
import { letterheadOf } from "../../core/email/layout.js";
import { ProductMail } from "../../core/email/product-mail.js";
import { apiError } from "../../core/http/error-envelope.js";
import { oneLine } from "../../core/http/validation.js";
import { normalizeTzPhone } from "../../core/phone.js";
import { copyToBusiness, copyToVenue } from "../../guest/portal/copy-down.js";
import { BillingSettings, feeTermsColumns } from "../../platform/billing/billing-settings.js";
import { OnboardingService } from "../../platform/onboarding/onboarding.service.js";
import { businessInvitationEmail } from "./invitation-emails.js";
import { digestOf, INVITATION_HOURS, newInvitationToken } from "./invitation-token.js";

const line = (max: number) => oneLine(max).min(1, "is required");

export const inviteBusinessInput = z.object({
  // Trimmed and lower-cased before it is checked, as a pasted address often carries both.
  email: z.string().trim().toLowerCase().max(255).pipe(z.email("must be an email address")),
});

const place = { region: z.enum(REGIONS), area: line(160) };

export const acceptMemberInput = z.object({
  token: z.string().min(20).max(100),
  person: z.object({ name: line(160) }),
});

export const acceptBusinessInput = z.object({
  token: z.string().min(20).max(100),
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

/** A new business's packages start at this speed; the owner changes it per package. */
const STARTING_DOWNLOAD_MBPS = 10;

const invitationGone = () =>
  new NotFoundException(
    apiError("INVITATION_NOT_FOUND", "This invitation has expired, been used, or was replaced."),
  );

/**
 * Invitations are the only way in (ADR-0011): issuing one creates nothing but the invitation,
 * its token's digest, the email and the audit row; accepting creates the person, the business,
 * its first venue, its packages and the owner's membership, in one transaction.
 */
@Injectable()
export class InvitationsService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditLog,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly mail: ProductMail,
    private readonly onboarding: OnboardingService,
    private readonly billing: BillingSettings,
    @Inject(BETTER_AUTH) private readonly auth: Auth,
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
  async inviteBusiness(staff: Principal, email: string): Promise<InvitationRecord> {
    const send = await this.mail.reserve({ businessId: null });
    const { token, digest } = newInvitationToken();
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
          tokenDigest: digest,
          invitedById: staff.membershipId,
          expiresAt: new Date(Date.now() + INVITATION_HOURS * 3600_000),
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
    await this.send(send, email, token);
    const [record] = (await this.listedBusinesses()).filter((r) => r.id === row.id);
    if (!record) throw invitationGone();
    return record;
  }

  /** Sends a pending invitation again, with a new link; the old link stops working. */
  async resend(staff: Principal, id: string): Promise<InvitationRecord> {
    // Waiting, or lapsed in the last 30 days: sending it again gives it a new link and 72 hours.
    const current = await this.db.invitation.findFirst({
      where: { id, ...listed(), ...NEW_BUSINESS },
    });
    if (!current) throw invitationGone();
    const send = await this.mail.reserve({ businessId: null });
    const { token, digest } = newInvitationToken();
    await this.db.$transaction(async (tx) => {
      await tx.invitation.update({
        where: { id },
        data: {
          tokenDigest: digest,
          expiresAt: new Date(Date.now() + INVITATION_HOURS * 3600_000),
        },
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
    await this.send(send, current.email, token);
    const [record] = (await this.listedBusinesses()).filter((r) => r.id === id);
    if (!record) throw invitationGone();
    return record;
  }

  async revoke(staff: Principal, id: string): Promise<void> {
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
  }

  /** What the invitation page shows first: whom it is for, as what, and until when. Nothing else. */
  async preview(token: string): Promise<InvitationPreview> {
    const row = await this.db.invitation.findFirst({
      where: { tokenDigest: digestOf(token), ...pending() },
      include: { business: { select: { name: true } } },
    });
    if (!row) throw invitationGone();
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

  /**
   * Accepts an invitation to a team, HashiNet's or a business's, in one transaction: the token is
   * claimed first; the person is found or created, and their membership in that workspace made or
   * given back, with the invitation's venues for a venue role (those the business still has). It
   * never signs anyone in; someone with no password yet is handed a token to choose one.
   */
  async acceptMember(input: z.infer<typeof acceptMemberInput>): Promise<AcceptedInvitation> {
    const accepted = await this.db.$transaction(async (tx) => {
      const now = new Date();
      const digest = digestOf(input.token);
      const claimed = await tx.invitation.updateMany({
        where: {
          tokenDigest: digest,
          ...pending(now),
          OR: [{ scope: "platform" }, { scope: "business", businessId: { not: null } }],
        },
        data: { acceptedAt: now },
      });
      if (claimed.count === 0) throw invitationGone();
      const invitation = await tx.invitation.findUniqueOrThrow({ where: { tokenDigest: digest } });
      const user =
        (await tx.user.findUnique({ where: { email: invitation.email } })) ??
        (await tx.user.create({
          data: {
            id: Bun.randomUUIDv7(),
            email: invitation.email,
            name: input.person.name,
            emailVerified: true,
          },
        }));
      const where = {
        userId: user.id,
        scope: invitation.scope,
        businessId: invitation.businessId,
      };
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
      return { email: invitation.email, businessId: invitation.businessId, userId: user.id };
    });
    return this.withSignInToken(accepted);
  }

  /**
   * Accepts an invitation to start a business, in one transaction: the token is claimed first,
   * so two acceptances of one link never both create a business. It never signs anyone in; someone
   * with no password yet is handed a token to choose one.
   */
  async acceptBusiness(input: z.infer<typeof acceptBusinessInput>): Promise<AcceptedInvitation> {
    const { terms } = await this.billing.get();
    const accepted = await this.db.$transaction(async (tx) => {
      const now = new Date();
      const digest = digestOf(input.token);
      const claimed = await tx.invitation.updateMany({
        where: {
          tokenDigest: digest,
          ...pending(now),
          scope: "business",
          role: "owner",
          businessId: null,
        },
        data: { acceptedAt: now },
      });
      if (claimed.count === 0) throw invitationGone();
      const invitation = await tx.invitation.findUniqueOrThrow({ where: { tokenDigest: digest } });

      const existing = await tx.user.findUnique({ where: { email: invitation.email } });
      const user = existing
        ? await tx.user.update({
            where: { id: existing.id },
            data: { phone: existing.phone ?? input.person.phone },
          })
        : await tx.user.create({
            data: {
              id: Bun.randomUUIDv7(),
              email: invitation.email,
              name: input.person.name,
              phone: input.person.phone,
              emailVerified: true,
            },
          });

      const business = await tx.business.create({
        data: {
          name: input.business.name,
          region: input.business.region,
          area: input.business.area,
          // Its own copy of the fee terms as they stand (ADR-0013, 3).
          ...feeTermsColumns(terms),
          venues: { create: { ...input.venue } },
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
      // Accepting comes before any session: the person signs in next.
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
          target: { type: "invitation", id: invitation.id },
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
      return { email: invitation.email, businessId: business.id, userId: user.id };
    });
    return this.withSignInToken(accepted);
  }

  /** The answer to an acceptance: after it commits, a first sign-in token for whoever is new. */
  private async withSignInToken(accepted: {
    email: string;
    businessId: string | null;
    userId: string;
  }): Promise<AcceptedInvitation> {
    return {
      email: accepted.email,
      businessId: accepted.businessId,
      signInToken: await firstSignInToken(this.auth, accepted.userId),
    };
  }

  /** Sends the invitation with the email reserved from today's share before it was written. */
  private async send(
    send: (message: EmailMessage) => Promise<void>,
    email: string,
    token: string,
  ): Promise<void> {
    const link = `${this.config.frontendOrigin}/invite#token=${token}`;
    await send(businessInvitationEmail(email, link, letterheadOf(this.config)));
  }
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

/** An invitation that can still be accepted. */
function pending(now = new Date()) {
  return { acceptedAt: null, revokedAt: null, expiresAt: { gt: now } };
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
