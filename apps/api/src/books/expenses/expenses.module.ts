import { Inject, Injectable, Module } from "@nestjs/common";
import type { AppConfig } from "../../core/config/config.js";
import { APP_CONFIG } from "../../core/config/config.module.js";
import { IntervalJob, ScheduledJobs } from "../../core/jobs/interval-job.js";
import { IssuesModule } from "../../platform/issues/issues.module.js";
import { SupplierBillIssues } from "./bill-issues.js";
import { ExpensesController } from "./expenses.controller.js";
import { ExpensesService } from "./expenses.service.js";

const HOUR = 60 * 60 * 1000;

/** Every hour: each supplier's bill falling due or overdue, as an issue for the books' people. */
@Injectable()
class ExpenseJobs extends ScheduledJobs {
  protected readonly jobs: IntervalJob[];

  constructor(@Inject(APP_CONFIG) config: AppConfig, bills: SupplierBillIssues) {
    super(config.jobsEnabled);
    this.jobs = [new IntervalJob("books.bill_issues", HOUR, () => bills.sync())];
  }
}

/** What a business spends and the bills it owes (Finance › Expenses, Bills to pay). */
@Module({
  imports: [IssuesModule],
  controllers: [ExpensesController],
  providers: [ExpensesService, SupplierBillIssues, ExpenseJobs],
  exports: [ExpensesService],
})
export class ExpensesModule {}
