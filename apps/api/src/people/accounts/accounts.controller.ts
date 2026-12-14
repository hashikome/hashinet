import type { AccountList } from "@hashinet/types";
import { Controller, Get, HttpCode, Param, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { Can, CurrentPrincipal } from "../../core/access/access.guard.js";
import type { Principal } from "../../core/access/principal.js";
import { visitorOf } from "../../core/auth/sessions.js";
import { idParam } from "../../core/http/id-param.js";
import { AccountsService } from "./accounts.service.js";

/** Accounts: everyone who signs in to HashiNet, for its admin and managers (prototype `accounts`). */
@Controller("api/accounts")
export class AccountsController {
  constructor(private readonly accounts: AccountsService) {}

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
}
