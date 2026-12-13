import { HttpException, HttpStatus, Inject, Injectable } from "@nestjs/common";
import type { PrismaClient } from "../database/client.js";
import { PrismaService } from "../database/prisma.service.js";
import { apiError } from "../http/error-envelope.js";
import { captureFailure } from "../observability/telemetry.js";
import { businessDayOf } from "../time/business-day.js";
import { EMAIL_SENDER, type EmailMessage, type EmailSender } from "./email-sender.js";
import { DAILY_PRODUCT_EMAILS, EMAIL_SHARE } from "./email-share.js";

// Sign-in mail (password resets) goes straight to the sender and isn't counted in the share.

/** The day's share is used up: what someone sent by hand is refused with this. */
export class MailLimitReached extends HttpException {
  constructor() {
    super(
      apiError(
        "EMAIL_LIMIT",
        `HashiNet has sent its ${DAILY_PRODUCT_EMAILS} emails for today. Try again tomorrow.`,
      ),
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

/**
 * Sends HashiNet's own email within its daily share. Past it, a notice (a bill, a reminder) is held and
 * sent, oldest first, once a new day has room; what someone is waiting on (an invitation) is refused, so
 * they know at once.
 */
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

  /** Takes one email from today's share, atomically; false when it is used up. */
  private async take(now: Date): Promise<boolean> {
    if (this.share === null) return true;
    const day = new Date(`${businessDayOf(now)}T00:00:00Z`);
    const rows = await this.db.$queryRaw<{ sent: number }[]>`
      INSERT INTO email_days (day, sent) VALUES (${day}::date, 1)
      ON CONFLICT (day) DO UPDATE SET sent = email_days.sent + 1
      WHERE email_days.sent < ${this.share}
      RETURNING sent`;
    return rows.length > 0;
  }

  /**
   * A notice: sent now if today has room, held otherwise. `ownerOf` names the business whose owner it
   * is for: held, it goes out only if the recipient is still an active owner there when released. A
   * failure to send is reported, not fatal.
   */
  async notify(message: EmailMessage, ownerOf: string | null, now = new Date()): Promise<void> {
    if (await this.take(now)) {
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
   * For what someone is waiting on: takes one email from today's share before anything is written, or
   * refuses with MailLimitReached, so a refusal leaves nothing behind (no invitation nobody received).
   * Returns the send that uses it; a failure to send is reported, not fatal, as what was written stays
   * listed to send again.
   */
  async reserve(now = new Date()): Promise<(message: EmailMessage) => Promise<void>> {
    if (!(await this.take(now))) throw new MailLimitReached();
    return (message) => this.sender.send(message).catch(captureFailure);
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
      if (!(await this.take(now))) {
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
