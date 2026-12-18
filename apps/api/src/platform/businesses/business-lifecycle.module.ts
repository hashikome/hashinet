import { Inject, Injectable, Module } from "@nestjs/common";
import type { AppConfig } from "../../core/config/config.js";
import { APP_CONFIG } from "../../core/config/config.module.js";
import { IntervalJob, ScheduledJobs } from "../../core/jobs/interval-job.js";
import { RoutersModule } from "../../network/routers/routers.module.js";
import { InvitationsModule } from "../../people/invitations/invitations.module.js";
import { BusinessDeletion } from "./business-deletion.js";

import { BusinessLifecycleController } from "./business-lifecycle.controller.js";
import { BusinessLifecycle } from "./business-lifecycle.service.js";

const HOUR = 60 * 60 * 1000;

/** Deletes closed businesses on their day. */
@Injectable()
class BusinessJobs extends ScheduledJobs {
  protected readonly jobs: IntervalJob[];

  constructor(@Inject(APP_CONFIG) config: AppConfig, deletion: BusinessDeletion) {
    super(config.jobsEnabled);
    this.jobs = [new IntervalJob("businesses.deletion", HOUR, () => deletion.sweep())];
  }
}

/** Closing, archiving, restoring, handing over and deleting a business (ADR-0020, 4 and 5). */
@Module({
  imports: [RoutersModule, InvitationsModule],
  controllers: [BusinessLifecycleController],
  providers: [BusinessLifecycle, BusinessDeletion, BusinessJobs],
})
export class BusinessLifecycleModule {}
