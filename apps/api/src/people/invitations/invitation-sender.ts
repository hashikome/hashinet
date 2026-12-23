import type { MembershipRole } from "@hashinet/types";
import { Inject, Injectable } from "@nestjs/common";
import { signInFailure } from "../../core/auth/refusals.js";
import {
  SIGN_IN_SERVICE,
  type SignInService,
  type Visitor,
} from "../../core/auth/sign-in-service.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { ProductMail } from "../../core/email/product-mail.js";
import { captureFailure } from "../../core/observability/telemetry.js";
import { pending } from "./pending.js";

/** The role as the invitation email says it, after "as". */
const AS: Record<MembershipRole, string> = {
  admin: "an admin",
  manager: "a manager",
  operator: "an operator",
  owner: "its owner",
  business_manager: "a business manager",
  accountant: "its accountant",
  venue_manager: "a venue manager",
  venue_operator: "a venue operator",
};

/**
 * After HashiNet withdrew invitations: auth's link for each address ends too, unless another of HashiNet's
 * invitations to it still waits on it (auth holds one link per address). HashiNet's own refusal already
 * stands, so a failure here is reported, not answered.
 */
export async function endLinks(
  db: Pick<PrismaService, "invitation">,
  service: SignInService,
  visitor: Visitor,
  emails: string[],
): Promise<void> {
  for (const email of emails) {
    const waiting = await db.invitation.count({ where: { email, ...pending() } });
    if (waiting === 0) await service.revokeInvitation(visitor, email).catch(captureFailure);
  }
}

/** What a sent invitation gives HashiNet back: auth's ID for it, and until when its link works. */
export interface Sent {
  authInvitationId: string;
  expiresAt: Date;
}

/**
 * Asks auth's sign-in service to invite an address to HashiNet (ADR-0019): auth emails the link, naming
 * the team and the role, and makes no account until the person accepts. What the person may do once in is
 * the HashiNet invitation's, recorded beside it; auth knows only that they may use HashiNet.
 */
@Injectable()
export class InvitationSender {
  constructor(
    @Inject(SIGN_IN_SERVICE) private readonly service: SignInService,
    private readonly mail: ProductMail,
    private readonly db: PrismaService,
  ) {}

  /** After HashiNet withdrew invitations to these addresses: their links at auth end too (`endLinks`). */
  async withdrawAll(visitor: Visitor, emails: string[]): Promise<void> {
    await endLinks(this.db, this.service, visitor, emails);
  }

  /** Sends an invitation for `businessId`'s team (null for HashiNet's own, or a new business). */
  async send(
    visitor: Visitor,
    email: string,
    to: { team: string | null; role: MembershipRole; businessId: string | null; inviter: string },
  ): Promise<Sent> {
    await this.mail.reserveInvitation({ businessId: to.businessId });
    try {
      const sent = await this.service.invite(visitor, {
        email,
        team: to.team,
        as:
          to.businessId === null && to.role === "owner"
            ? "the owner of a new business"
            : AS[to.role],
        inviter: to.inviter,
      });
      return {
        authInvitationId: sent.invitation,
        expiresAt: new Date(Date.now() + sent.expiresIn * 1000),
      };
    } catch (error) {
      return signInFailure(error);
    }
  }
}
