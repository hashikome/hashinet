import type { InvitationRecord, TeamList } from "@hashinet/types";
import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from "@nestjs/common";
import { Can, CurrentPrincipal } from "../../core/access/access.guard.js";
import type { Principal } from "../../core/access/principal.js";
import { idParam } from "../../core/http/id-param.js";
import { parseInput } from "../../core/http/validation.js";
import { SignInResetService, signInResetInput } from "./sign-in-reset.service.js";
import { changeRoleInput, inviteMemberInput, TeamService } from "./team.service.js";

/** A workspace's team, HashiNet's or a business's: its people and pending invitations, by rank. */
@Controller("api/team")
export class TeamController {
  constructor(
    private readonly team: TeamService,
    private readonly signIn: SignInResetService,
  ) {}

  @Get()
  @Can("team.read")
  list(@CurrentPrincipal() staff: Principal): Promise<TeamList> {
    return this.team.list(staff);
  }

  @Post("invitations")
  @Can("team.manage")
  async invite(
    @CurrentPrincipal() staff: Principal,
    @Body() body: unknown,
  ): Promise<{ invitation: InvitationRecord }> {
    return { invitation: await this.team.invite(staff, parseInput(inviteMemberInput, body)) };
  }

  @Post("invitations/:id/resend")
  @HttpCode(200)
  @Can("team.manage")
  async resend(
    @CurrentPrincipal() staff: Principal,
    @Param("id", idParam()) id: string,
  ): Promise<{ invitation: InvitationRecord }> {
    return { invitation: await this.team.resend(staff, id) };
  }

  @Delete("invitations/:id")
  @HttpCode(204)
  @Can("team.manage")
  async revoke(@CurrentPrincipal() staff: Principal, @Param("id", idParam()) id: string) {
    await this.team.revoke(staff, id);
  }

  @Put(":membershipId")
  @HttpCode(204)
  @Can("team.manage")
  async changeRole(
    @CurrentPrincipal() staff: Principal,
    @Param("membershipId", idParam()) membershipId: string,
    @Body() body: unknown,
  ) {
    await this.team.changeRole(staff, membershipId, parseInput(changeRoleInput, body));
  }

  @Delete(":membershipId")
  @HttpCode(204)
  @Can("team.manage")
  async remove(
    @CurrentPrincipal() staff: Principal,
    @Param("membershipId", idParam()) membershipId: string,
  ) {
    await this.team.remove(staff, membershipId);
  }

  /** Support resets a person's sign-in, for HashiNet's team below the reader or a business's owner. */
  @Post(":membershipId/sign-in-reset")
  @HttpCode(204)
  @Can("signin.reset")
  async resetSignIn(
    @CurrentPrincipal() staff: Principal,
    @Param("membershipId", idParam()) membershipId: string,
    @Body() body: unknown,
  ) {
    await this.signIn.reset(staff, membershipId, parseInput(signInResetInput, body));
  }
}
