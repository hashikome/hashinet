import type { AccountList, VerifyCheck, VerifyState } from "@hashinet/types";
import { Body, Controller, Get, HttpCode, Param, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { Can, CurrentPrincipal } from "../../core/access/access.guard.js";
import type { Principal } from "../../core/access/principal.js";
import { visitorOf } from "../../core/auth/sessions.js";
import { idParam } from "../../core/http/id-param.js";
import { LifecycleService } from "../lifecycle/lifecycle.service.js";
import { AccountsService } from "./accounts.service.js";
import { VerifyIdentity } from "./verify-identity.js";

/** Accounts: everyone who signs in to HashiNet, for its admin and managers (prototype `accounts`). */
@Controller("api/accounts")
export class AccountsController {
  constructor(
    private readonly accounts: AccountsService,
    private readonly lifecycle: LifecycleService,
    private readonly verify: VerifyIdentity,
  ) {}

  @Get()
  @Can("account.read")
  list(@CurrentPrincipal() staff: Principal): Promise<AccountList> {
    return this.accounts.list(staff);
  }

  /** Ends the person's HashiNet sessions (and auth's behind them); their account stays as it is. */
  @Post(":id/sign-out")
  @HttpCode(204)
  @Can("account.sign_out")
  async signOut(
    @CurrentPrincipal() staff: Principal,
    @Req() request: Request,
    @Param("id", idParam()) id: string,
  ): Promise<void> {
    await this.accounts.signOut(staff, visitorOf(request), id);
  }

  /** Deactivate, after Confirm it's you, with a reason: signed out, sign-in refused, deleted in 30 days. */
  @Post(":id/deactivate")
  @HttpCode(204)
  @Can("account.deactivate")
  async deactivate(
    @CurrentPrincipal() staff: Principal,
    @Req() request: Request,
    @Param("id", idParam()) id: string,
    @Body() body: unknown,
  ): Promise<void> {
    await this.lifecycle.deactivate(staff, visitorOf(request), id, body);
  }

  @Get(":id/verify")
  @Can("account.verify")
  verifyState(
    @CurrentPrincipal() staff: Principal,
    @Param("id", idParam()) id: string,
  ): Promise<VerifyState> {
    return this.verify.state(staff, id);
  }

  /** Checks what the person wrote to support; answers how many matched, never the records. */
  @Post(":id/verify")
  @HttpCode(200)
  @Can("account.verify")
  verifyCheck(
    @CurrentPrincipal() staff: Principal,
    @Param("id", idParam()) id: string,
    @Body() body: unknown,
  ): Promise<VerifyCheck> {
    return this.verify.check(staff, id, body);
  }

  @Post(":id/reactivate")
  @HttpCode(204)
  @Can("account.deactivate")
  async reactivate(
    @CurrentPrincipal() staff: Principal,
    @Param("id", idParam()) id: string,
  ): Promise<void> {
    await this.lifecycle.reactivate(staff, id);
  }
}
