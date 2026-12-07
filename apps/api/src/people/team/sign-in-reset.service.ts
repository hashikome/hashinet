import { randomBytes } from "node:crypto";
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { z } from "zod";
import type { Principal } from "../../core/access/principal.js";
import { outranks } from "../../core/access/rank.js";
import { AuditLog } from "../../core/audit/audit-log.js";
import { type Auth, BETTER_AUTH } from "../../core/auth/create-auth.js";
import {
  appRemovedEmail,
  RESET_LINK_MINUTES,
  signInResetEmail,
} from "../../core/auth/password-emails.js";
import type { AppConfig } from "../../core/config/config.js";
import { APP_CONFIG } from "../../core/config/config.module.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { EMAIL_SENDER, type EmailSender } from "../../core/email/email-sender.js";
import { letterheadOf } from "../../core/email/layout.js";
import { apiError } from "../../core/http/error-envelope.js";
import { captureFailure } from "../../core/observability/telemetry.js";

export const signInResetInput = z.object({ lost: z.enum(["authenticator", "everything"]) });

const notFound = () => new NotFoundException(apiError("NOT_FOUND", "No such person."));
const outranked = () =>
  new ForbiddenException(
    apiError(
      "FORBIDDEN",
      "You can reset the sign-in of your team below you, or a business's owner.",
    ),
  );

/**
 * Support's step for someone who can't get back in (ADR-0018): HashiNet's admin and managers, once
 * they've confirmed by phone that it's the person, reset the sign-in of someone on HashiNet's team
 * below them, or of a business's owner. Never their own, and never someone who holds a platform role
 * at or above theirs, whichever membership is asked for. The person is signed out everywhere.
 *
 * - Lost the authenticator app: it's removed, and they're emailed that it was; they sign in with their
 *   password and set up a new one.
 * - Lost every way in: their passkeys, the app and their password are removed, and an email says so,
 *   with a link to set a new password: only that link gets them back in, so an old password someone else
 *   holds can't add a factor of its own first. Nothing is removed unless the email was handed to
 *   the sender.
 *
 * After the move to auth (Zitadel), this is support's job in auth's admin panel.
 */
@Injectable()
export class SignInResetService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditLog,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(EMAIL_SENDER) private readonly email: EmailSender,
    @Inject(BETTER_AUTH) private readonly auth: Auth,
  ) {}

  async reset(
    staff: Principal,
    membershipId: string,
    { lost }: z.infer<typeof signInResetInput>,
  ): Promise<void> {
    const target = await this.target(staff, membershipId);
    if (lost === "authenticator" && !target.user.twoFactorEnabled) {
      throw new ConflictException(
        apiError("NO_AUTHENTICATOR", "There is no authenticator app to remove."),
      );
    }
    if (lost === "everything") await this.sendResetLink(target.user);
    await this.db.$transaction(async (tx) => {
      const userId = target.user.id;
      if (lost === "everything") {
        await tx.passkey.deleteMany({ where: { userId } });
        await tx.account.updateMany({
          where: { userId, providerId: "credential" },
          data: { password: null },
        });
      }
      await tx.twoFactor.deleteMany({ where: { userId } });
      await tx.user.update({ where: { id: userId }, data: { twoFactorEnabled: false } });
      await tx.session.deleteMany({ where: { userId } });
      await this.audit.record(
        staff,
        {
          action: "signin.reset",
          businessId: target.businessId,
          venueId: null,
          target: { type: "membership", id: target.id },
          change: { before: { lost: null }, after: { lost } },
        },
        tx,
      );
    });
    // Every way in was told by its reset link; a removed app is told once it's done. Not awaited:
    // the reset stands whether or not the notice goes.
    if (lost === "authenticator") {
      void this.email
        .send(appRemovedEmail(target.user.email, new Date(), letterheadOf(this.config)))
        .catch(captureFailure);
    }
  }

  /** The membership asked for, if the reader may reset its person's sign-in. */
  private async target(staff: Principal, membershipId: string) {
    const member = await this.db.membership.findFirst({
      where: { id: membershipId, status: "active" },
      include: {
        user: {
          include: { memberships: { where: { status: "active", scope: "platform" } } },
        },
      },
    });
    if (!member) throw notFound();
    if (member.userId === staff.userId) {
      throw new BadRequestException(
        apiError("BAD_REQUEST", "Reset your own sign-in from Account and security."),
      );
    }
    const reachable =
      (member.scope === "platform" && outranks(staff.role, member.role)) ||
      (member.scope === "business" && member.role === "owner");
    // Decided by the person, not the membership asked for: someone on HashiNet's team at or above
    // the reader keeps their sign-in, whichever of their memberships is named.
    const above = member.user.memberships.some((m) => !outranks(staff.role, m.role));
    if (!reachable || above) throw outranked();
    return member;
  }

  /**
   * A link to set a new password, as a reset email's: any waiting link goes first, so only this one
   * works. Throws if the email can't be handed to the sender, so nothing is removed without it.
   */
  private async sendResetLink(user: { id: string; email: string }): Promise<void> {
    const ctx = await this.auth.$context;
    await this.db.verification.deleteMany({ where: { value: user.id } });
    const token = randomBytes(24).toString("base64url");
    await ctx.internalAdapter.createVerificationValue({
      value: user.id,
      identifier: `reset-password:${token}`,
      expiresAt: new Date(Date.now() + RESET_LINK_MINUTES * 60_000),
    });
    try {
      await this.email.send(
        signInResetEmail(user.email, token, new Date(), letterheadOf(this.config)),
      );
    } catch (error) {
      captureFailure(error);
      await this.db.verification.deleteMany({ where: { value: user.id } });
      throw new BadGatewayException(
        apiError("EMAIL_FAILED", "The email couldn't be sent, so nothing was reset. Try again."),
      );
    }
  }
}
