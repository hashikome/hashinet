import type { InvitationList, InvitationPreview, InvitationRecord } from "@hashinet/types";
import { Body, Controller, Delete, Get, HttpCode, Param, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import {
  Can,
  CurrentPerson,
  CurrentPrincipal,
  SignedInRoute,
} from "../../core/access/access.guard.js";
import type { Principal } from "../../core/access/principal.js";
import type { SignedInPerson } from "../../core/access/principal-from-session.js";
import { visitorOf } from "../../core/auth/sessions.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { idParam } from "../../core/http/id-param.js";
import { parseInput } from "../../core/http/validation.js";
import { InvitationsService, invitationGone, inviteBusinessInput } from "./invitations.service.js";

/** HashiNet's team invites businesses and manages the invitations not yet accepted. */
@Controller("api/invitations")
export class InvitationsController {
  constructor(
    private readonly invitations: InvitationsService,
    private readonly db: PrismaService,
  ) {}

  /** The signed-in person's invitations still pending: to accept now, member or not yet. */
  @Get("mine")
  @SignedInRoute()
  mine(@CurrentPerson() person: SignedInPerson): Promise<(InvitationPreview & { id: string })[]> {
    return this.invitations.pendingFor(person);
  }

  /** Accepts one of them, with what it asks for (a name; for a new business, it and its venue). */
  @Post(":id/accept")
  @HttpCode(200)
  @SignedInRoute()
  async accept(
    @CurrentPerson() person: SignedInPerson,
    @Param("id", idParam()) id: string,
    @Body() body: unknown,
  ): Promise<{ businessId: string | null }> {
    const invitation = await this.db.invitation.findUnique({ where: { id } });
    const user = await this.db.user.findUniqueOrThrow({ where: { id: person.userId } });
    if (!invitation) throw invitationGone();
    // Someone who signs in already has a name: a team's invitation asks nothing more of them.
    const startsBusiness = invitation.role === "owner" && invitation.businessId === null;
    const answers = this.invitations.answersFor(
      invitation,
      startsBusiness ? body : { person: { name: user.name } },
    );
    return this.db.$transaction((tx) => this.invitations.accept(tx, id, user, answers));
  }

  @Get("businesses")
  @Can("business.read")
  async listed(): Promise<InvitationList> {
    return { invitations: await this.invitations.listedBusinesses() };
  }

  @Post("businesses")
  @Can("business.invite")
  async invite(
    @CurrentPrincipal() staff: Principal,
    @Req() request: Request,
    @Body() body: unknown,
  ): Promise<{ invitation: InvitationRecord }> {
    const { email } = parseInput(inviteBusinessInput, body);
    return {
      invitation: await this.invitations.inviteBusiness(staff, visitorOf(request), email),
    };
  }

  @Post(":id/resend")
  @HttpCode(200)
  @Can("business.invite")
  async resend(
    @CurrentPrincipal() staff: Principal,
    @Req() request: Request,
    @Param("id", idParam()) id: string,
  ): Promise<{ invitation: InvitationRecord }> {
    return { invitation: await this.invitations.resend(staff, visitorOf(request), id) };
  }

  @Delete(":id")
  @HttpCode(204)
  @Can("business.invite")
  async revoke(
    @CurrentPrincipal() staff: Principal,
    @Req() request: Request,
    @Param("id", idParam()) id: string,
  ): Promise<void> {
    await this.invitations.revoke(staff, visitorOf(request), id);
  }
}
