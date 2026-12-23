import type { MoneyAccountPage, MoneyView, StatementCheckRecord } from "@hashinet/types";
import { Body, Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import { Can, CurrentPrincipal } from "../../core/access/access.guard.js";
import type { Principal } from "../../core/access/principal.js";
import { idParam } from "../../core/http/id-param.js";
import { MoneyService } from "./money.service.js";

/** Cash and loans: the accounts' balances, money added and taken out, transfers and statement checks. */
@Controller("api/money")
export class MoneyController {
  constructor(private readonly money: MoneyService) {}

  @Get()
  @Can("money_account.read")
  view(@CurrentPrincipal() staff: Principal): Promise<MoneyView> {
    return this.money.view(staff);
  }

  @Get("accounts/:id")
  @Can("money_account.read")
  page(
    @CurrentPrincipal() staff: Principal,
    @Param("id", idParam()) id: string,
  ): Promise<MoneyAccountPage> {
    return this.money.page(staff, id);
  }

  @Post("moves")
  @HttpCode(204)
  @Can("money_account.move")
  move(@CurrentPrincipal() staff: Principal, @Body() body: unknown): Promise<void> {
    return this.money.move(staff, body);
  }

  @Post("transfers")
  @HttpCode(204)
  @Can("money_account.transfer")
  transfer(@CurrentPrincipal() staff: Principal, @Body() body: unknown): Promise<void> {
    return this.money.transfer(staff, body);
  }

  @Post("accounts/:id/checks")
  @Can("money_account.check")
  check(
    @CurrentPrincipal() staff: Principal,
    @Param("id", idParam()) id: string,
    @Body() body: unknown,
  ): Promise<StatementCheckRecord> {
    return this.money.check(staff, id, body);
  }

  @Post("checks/:id/cause")
  @HttpCode(204)
  @Can("money_account.check")
  explain(
    @CurrentPrincipal() staff: Principal,
    @Param("id", idParam()) id: string,
    @Body() body: unknown,
  ): Promise<void> {
    return this.money.explain(staff, id, body);
  }
}
