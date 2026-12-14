import { HttpException, HttpStatus, Inject, Injectable } from "@nestjs/common";
import type { PrismaClient } from "../database/client.js";
import { PrismaService } from "../database/prisma.service.js";
import { apiError } from "../http/error-envelope.js";
import { captureFailure } from "../observability/telemetry.js";
import { EMAIL_SENDER, type EmailMessage, type EmailSender } from "./email-sender.js";
import {
  DAILY_BUSINESS_INVITATIONS,
  DAILY_INVITATION_EMAILS,
  DAILY_PRODUCT_EMAILS,
  EMAIL_SHARE,
} from "./email-share.js";

// Sign-in mail (invitations, resets, codes) is auth's to send (ADR-0019) and isn't counted in the share.

/** Which daily limit refused an email: the share, the invitations' part of it, or a business's own. */
type Limit = "share" | "invitations" | "business";

const REFUSED: Record<Limit, string> = {
  share: `HashiNet has sent its ${DAILY_PRODUCT_EMAILS} emails for today. Try again tomorrow.`,
  invitations: "HashiNet has sent all the invitations it can today. Try again tomorrow.",
  business: `Your business has sent its ${DAILY_BUSINESS_INVITATIONS} invitations for today. Try again tomorrow.`,
};

/** A daily limit is reached: what someone sent by hand is refused with this. */
export class MailLimitReached extends HttpException {
  constructor(readonly limit: Limit) {
    super(apiError("EMAIL_LIMIT", REFUSED[limit]), HttpStatus.TOO_MANY_REQUESTS);
  }
}

/** Rolls back a take that found one of its limits reached. */
class Refused extends Error {
  constructor(readonly limit: Limit) {
    super(limit);
  }
}

@Injectable()
export class ProductMail {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaClient,
    @Inject(EMAIL_SENDER) private readonly sender: EmailSender,
    @Inject(EMAIL_SHARE) private readonly share: number | null,
  ) {}

  /** Whether `email` is still an active owner of `businessId`. */
  private async stillOwner(email: string, businessId: string): Promise<boolean> {
    const found = await this.db.membership.findFirst({
      where: { businessId, role: "owner", status: "active", user: { email } },
      select: { id: true },
    });
    return found !== null;
  }

  /**
   * Takes one email from today's share, and from each further count it must stay within, atomically:
   * all of them, or none. Returns the limit reached, or null once taken.
   */
  private async take(
    now: Date,
    counts: [key: string, limit: Limit, max: number][],
  ): Promise<Limit | null> {
    // The UTC day, as every product counts, so the shares add up within the account's day.
    const day = new Date(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
    try {
      await this.db.$transaction(async (tx) => {
        for (const [key, limit, max] of counts) {
          const rows = await tx.$queryRaw<{ sent: number }[]>`
            INSERT INTO email_counts (day, key, sent) VALUES (${day}::date, ${key}, 1)
            ON CONFLICT (day, key) DO UPDATE SET sent = email_counts.sent + 1
            WHERE email_counts.sent < ${max}
            RETURNING sent`;
          if (rows.length === 0) throw new Refused(limit);
        }
      });
      return null;
    } catch (error) {
      if (error instanceof Refused) return error.limit;
      throw error;
    }
  }

  /**
   * A notice: sent now if today has room, held otherwise. `ownerOf` names the business whose owner it
   * is for: held, it goes out only if the recipient is still an active owner there when released. A
   * failure to send is reported, not fatal.
   */
  /** Today's share, when HashiNet sends through the shared account; null counts nothing. */
  private takeShare(now: Date): Promise<Limit | null> {
    return this.share === null
      ? Promise.resolve(null)
      : this.take(now, [["all", "share", this.share]]);
  }

  async notify(message: EmailMessage, ownerOf: string | null, now = new Date()): Promise<void> {
    if ((await this.takeShare(now)) === null) {
      await this.sender.send(message).catch(captureFailure);
      return;
    }
    await this.db.heldEmail.create({
      data: {
        id: Bun.randomUUIDv7(),
        recipient: message.to,
        ownerOf,
        subject: message.subject,
        text: message.text,
        html: message.html,
      },
    });
  }

  /**
   * For an invitation: one from the day's invitations, and from the inviting business's own
   * (`businessId` null for HashiNet's team), before anything is sent or written; or MailLimitReached.
   * Auth sends the email (ADR-0019), so this counts invitations, not HashiNet's share: one business
   * still never sends more than its few a day, nor HashiNet more than its few.
   */
  async reserveInvitation(
    invitedFor: { businessId: string | null },
    now = new Date(),
  ): Promise<void> {
    // Counted where HashiNet's mail is (production); development and tests count nothing.
    if (this.share === null) return;
    const refused = await this.take(now, [
      ["invitations", "invitations", DAILY_INVITATION_EMAILS],
      ...(invitedFor.businessId === null
        ? []
        : [
            [`invitations:${invitedFor.businessId}`, "business", DAILY_BUSINESS_INVITATIONS] as [
              string,
              Limit,
              number,
            ],
          ]),
    ]);
    if (refused !== null) throw new MailLimitReached(refused);
  }

  /** Sends held notices, oldest first, while today has room; the hourly job calls it. */
  async releaseHeld(now = new Date()): Promise<number> {
    let sent = 0;
    for (;;) {
      const next = await this.db.heldEmail.findFirst({ orderBy: { createdAt: "asc" } });
      if (!next) return sent;
      // Removed before it is sent, so another instance releasing at once never sends it twice.
      const { count } = await this.db.heldEmail.deleteMany({ where: { id: next.id } });
      if (count === 0) continue;
      if (next.ownerOf !== null && !(await this.stillOwner(next.recipient, next.ownerOf))) continue;
      if ((await this.takeShare(now)) !== null) {
        await this.db.heldEmail.create({ data: next });
        return sent;
      }
      await this.sender
        .send({ to: next.recipient, subject: next.subject, text: next.text, html: next.html })
        .catch(captureFailure);
      sent += 1;
    }
  }
}
