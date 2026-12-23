import { Module } from "@nestjs/common";
import { ExpensesModule } from "../expenses/expenses.module.js";
import { FinancialController } from "./financial.controller.js";
import { FinancialService } from "./financial.service.js";

/** Reports › Financial and closing months (business-books.md, B5). */
@Module({
  imports: [ExpensesModule],
  controllers: [FinancialController],
  providers: [FinancialService],
})
export class FinancialModule {}
