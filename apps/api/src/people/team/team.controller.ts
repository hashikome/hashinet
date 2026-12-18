import type { InvitationRecord, TeamList, TeamRemoval } from "@hashinet/types";
import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Req } from "@nestjs/common";
import type { Request } from "express";
import { Can, CurrentPrincipal } from "../../core/access/access.guard.js";
import type { Principal } from "../../core/access/principal.js";
import { visitorOf } from "../../core/auth/sessions.js";
import { idParam } from "../../core/http/id-param.js";
import { parseInput } from "../../core/http/validation.js";
import { changeRoleInput, inviteMemberInput, TeamService } from "./team.service.js";

/** A workspace's team, HashiNet's or a business's: its people and pending invitations, by rank. */
@Controller("api/team")
export class TeamController {
  constructor(private readonly team: TeamService) {}

  @Get()
  @Can("team.read")
  list(@CurrentPrincipal() staff: Principal): Promise<TeamList> {
    return this.team.list(staff);
  }

  @Post("invitations")
  @Can("team.manage")
  async invite(
    @CurrentPrincipal() staff: Principal,
    @Req() request: Request,
    @Body() body: unknown,
  ): Promise<{ invitation: InvitationRecord }> {
    const input = parseInput(inviteMemberInput, body);
    return { invitation: await this.team.invite(staff, visitorOf(request), input) };
  }

  @Post("invitations/:id/resend")
  @HttpCode(200)
  @Can("team.manage")
  async resend(
    @CurrentPrincipal() staff: Principal,
    @Req() request: Request,
    @Param("id", idParam()) id: string,
  ): Promise<{ invitation: InvitationRecord }> {
    return { invitation: await this.team.resend(staff, visitorOf(request), id) };
  }

  @Delete("invitations/:id")
  @HttpCode(204)
  @Can("team.manage")
  async revoke(
    @CurrentPrincipal() staff: Principal,
    @Req() request: Request,
    @Param("id", idParam()) id: string,
  ) {
    await this.team.revoke(staff, visitorOf(request), id);
  }

  @Put(":membershipId")
  @HttpCode(204)
  @Can("team.manage")
  async changeRole(
    @CurrentPrincipal() staff: Principal,
    @Req() request: Request,
    @Param("membershipId", idParam()) membershipId: string,
    @Body() body: unknown,
  ) {
    await this.team.changeRole(
      staff,
      visitorOf(request),
      membershipId,
      parseInput(changeRoleInput, body),
    );
  }

  /** Asks Confirm it's you for any removal; says when their account is deleted, when this took their last role. */
  @Delete(":membershipId")
  @HttpCode(200)
  @Can("team.manage")
  remove(
    @CurrentPrincipal() staff: Principal,
    @Req() request: Request,
    @Param("membershipId", idParam()) membershipId: string,
  ): Promise<TeamRemoval> {
    return this.team.remove(staff, visitorOf(request), membershipId);
  }
}
