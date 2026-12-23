import type { MoneyAccountList } from "@hashinet/types";
import { Body, Controller, Get, Post } from "@nestjs/common";
import { Can, CurrentPrincipal } from "../../core/access/access.guard.js";
import type { Principal } from "../../core/access/principal.js";
import { MoneyAccountsService } from "./money-accounts.service.js";

/** A business's accounts, in Finance › Accounts. */
@Controller("api/money-accounts")
export class MoneyAccountsController {
  constructor(private readonly accounts: MoneyAccountsService) {}

  @Get()
  @Can("money_account.read")
  list(@CurrentPrincipal() staff: Principal): Promise<MoneyAccountList> {
    return this.accounts.list(staff);
  }

  @Post()
  @Can("money_account.manage")
  add(@CurrentPrincipal() staff: Principal, @Body() body: unknown): Promise<MoneyAccountList> {
    return this.accounts.add(staff, body);
  }
}
