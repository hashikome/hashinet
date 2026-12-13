import { Global, Inject, Injectable, Module } from "@nestjs/common";
import type { AppConfig } from "../config/config.js";
import { APP_CONFIG } from "../config/config.module.js";
import { IntervalJob, ScheduledJobs } from "../jobs/interval-job.js";
import { ProductMail } from "./product-mail.js";

const HOUR = 60 * 60 * 1000;

/** Every hour: notices held past a day's share, sent oldest first while the new day has room. */
@Injectable()
class EmailJobs extends ScheduledJobs {
  protected readonly jobs: IntervalJob[];

  constructor(@Inject(APP_CONFIG) config: AppConfig, mail: ProductMail) {
    super(config.jobsEnabled);
    this.jobs = [
      new IntervalJob("email.release-held", HOUR, async () => void (await mail.releaseHeld())),
    ];
  }
}

/** HashiNet's own email within its daily share of the shared Resend account. */
@Global()
@Module({ providers: [ProductMail, EmailJobs], exports: [ProductMail] })
export class EmailModule {}
