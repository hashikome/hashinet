import type { ExpenseList } from "@hashinet/types";
import { Body, Controller, Get, HttpCode, Param, Post, Query } from "@nestjs/common";
import { Can, CurrentPrincipal } from "../../core/access/access.guard.js";
import type { Principal } from "../../core/access/principal.js";
import { idParam } from "../../core/http/id-param.js";
import { ExpensesService } from "./expenses.service.js";

/** Finance › Expenses and the bills the business owes its suppliers. */
@Controller("api/expenses")
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  @Get()
  @Can("expense.read")
  list(@CurrentPrincipal() staff: Principal, @Query() query: unknown): Promise<ExpenseList> {
    return this.expenses.list(staff, query);
  }

  @Post()
  @HttpCode(204)
  @Can("expense.record")
  add(@CurrentPrincipal() staff: Principal, @Body() body: unknown): Promise<void> {
    return this.expenses.add(staff, body);
  }

  @Post(":id/correct")
  @HttpCode(204)
  @Can("expense.record")
  correct(
    @CurrentPrincipal() staff: Principal,
    @Param("id", idParam()) id: string,
    @Body() body: unknown,
  ): Promise<void> {
    return this.expenses.correct(staff, id, body);
  }

  @Post(":id/void")
  @HttpCode(204)
  @Can("expense.record")
  void(
    @CurrentPrincipal() staff: Principal,
    @Param("id", idParam()) id: string,
    @Body() body: unknown,
  ): Promise<void> {
    return this.expenses.void(staff, id, body);
  }

  @Post(":id/payments")
  @HttpCode(204)
  @Can("expense.record")
  pay(
    @CurrentPrincipal() staff: Principal,
    @Param("id", idParam()) id: string,
    @Body() body: unknown,
  ): Promise<void> {
    return this.expenses.pay(staff, id, body);
  }
}
