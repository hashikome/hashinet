import type { MembershipRole } from "@hashinet/types";
import { Inject, Injectable } from "@nestjs/common";
import { signInFailure } from "../../core/auth/refusals.js";
import {
  SIGN_IN_SERVICE,
  type SignInService,
  type Visitor,
} from "../../core/auth/sign-in-service.js";
import { ProductMail } from "../../core/email/product-mail.js";

/** The role as the invitation email says it, after "as". */
const AS: Record<MembershipRole, string> = {
  admin: "an admin",
  manager: "a manager",
  operator: "an operator",
  owner: "its owner",
  business_manager: "a business manager",
  venue_manager: "a venue manager",
  venue_operator: "a venue operator",
};

/** What a sent invitation gives HashiNet back: whose link it is, and until when it works. */
export interface Sent {
  /** Auth's ID for the person; the link carries it. Null until auth answers it. */
  subject: string | null;
  expiresAt: Date;
}

/**
 * Asks auth's sign-in service to invite an address to HashiNet (ADR-0019): auth makes the account if
 * there is none and emails the link, naming the team and the role. What the person may do once in is
 * the HashiNet invitation's, recorded beside it; auth knows only that they may use HashiNet.
 */
@Injectable()
export class InvitationSender {
  constructor(
    @Inject(SIGN_IN_SERVICE) private readonly service: SignInService,
    private readonly mail: ProductMail,
  ) {}

  /** Sends an invitation for `businessId`'s team (null for HashiNet's own, or a new business). */
  async send(
    visitor: Visitor,
    email: string,
    to: { team: string | null; role: MembershipRole; businessId: string | null },
  ): Promise<Sent> {
    await this.mail.reserveInvitation({ businessId: to.businessId });
    try {
      const sent = await this.service.invite(visitor, {
        email,
        team: to.team ?? "HashiNet",
        as: to.team === null && to.role === "owner" ? "the owner of a new business" : AS[to.role],
      });
      return { subject: sent.sub, expiresAt: new Date(Date.now() + sent.expiresIn * 1000) };
    } catch (error) {
      return signInFailure(error);
    }
  }
}
