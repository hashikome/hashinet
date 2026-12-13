import { Inject, Injectable } from "@nestjs/common";
import type { AppConfig } from "../../core/config/config.js";
import { APP_CONFIG } from "../../core/config/config.module.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import type { EmailMessage } from "../../core/email/email-sender.js";
import { type Letterhead, letterheadOf } from "../../core/email/layout.js";
import { ProductMail } from "../../core/email/product-mail.js";
import { captureFailure } from "../../core/observability/telemetry.js";
import type { Prisma } from "../../generated/prisma/client.js";

/** A business's active owners: who is billed, and who hears of it. */
export const OWNERS = {
  role: "owner",
  status: "active",
} as const satisfies Prisma.MembershipWhereInput;

/** What a business's owners hear about billing and their service, by email. */
@Injectable()
export class OwnerMail {
  constructor(
    private readonly db: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly mail: ProductMail,
  ) {}

  /** Each owner gets `build`'s email, held past the day's share; a failure to send is reported, not fatal. */
  async send(businessId: string, build: (to: string, letterhead: Letterhead) => EmailMessage) {
    const owners = await this.db.membership.findMany({
      where: { businessId, ...OWNERS },
      select: { user: { select: { email: true } } },
    });
    const letterhead = letterheadOf(this.config);
    for (const o of owners) {
      void this.mail.notify(build(o.user.email, letterhead), businessId).catch(captureFailure);
    }
  }
}
