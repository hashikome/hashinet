import { Module } from "@nestjs/common";
import { IssuesModule } from "../../platform/issues/issues.module.js";
import { ExpensesModule } from "../expenses/expenses.module.js";
import { MoneyController } from "./money.controller.js";
import { MoneyService } from "./money.service.js";

/** Cash and loans, and statement checks (business-books.md, B4). */
@Module({
  imports: [IssuesModule, ExpensesModule],
  controllers: [MoneyController],
  providers: [MoneyService],
})
export class MoneyModule {}
