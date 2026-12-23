import { Inject, Injectable, Module } from "@nestjs/common";
import type { AppConfig } from "../../core/config/config.js";
import { APP_CONFIG } from "../../core/config/config.module.js";
import { IntervalJob, ScheduledJobs } from "../../core/jobs/interval-job.js";
import { IssuesModule } from "../../platform/issues/issues.module.js";
import { CashController } from "./cash.controller.js";
import { CashService } from "./cash.service.js";
import { Receipts } from "./receipts.js";

const DAY = 24 * 60 * 60_000;

/** Sweeps receipt photos no cost names, once a day. */
@Injectable()
class CashJobs extends ScheduledJobs {
  protected readonly jobs: IntervalJob[];

  constructor(@Inject(APP_CONFIG) config: AppConfig, receipts: Receipts) {
    super(config.jobsEnabled);
    this.jobs = [
      new IntervalJob("books.receipts_sweep", DAY, async () => {
        await receipts.sweep();
      }),
    ];
  }
}

/** Cash in people's hands (business-books.md, B3). */
@Module({
  imports: [IssuesModule],
  controllers: [CashController],
  providers: [CashService, Receipts, CashJobs],
  exports: [Receipts],
})
export class CashModule {}
