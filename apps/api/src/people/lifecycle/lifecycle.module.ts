import { Inject, Injectable, Module } from "@nestjs/common";
import type { AppConfig } from "../../core/config/config.js";
import { APP_CONFIG } from "../../core/config/config.module.js";
import { IntervalJob, ScheduledJobs } from "../../core/jobs/interval-job.js";
import { IssuesModule } from "../../platform/issues/issues.module.js";
import { InvitationsModule } from "../invitations/invitations.module.js";
import { PeopleDeletion } from "./deletion.js";
import { LifecycleController } from "./lifecycle.controller.js";
import { LifecycleService } from "./lifecycle.service.js";

const HOUR = 3_600_000;

/** Deletes people on their day, and asks auth until it has deleted their account. */
@Injectable()
class LifecycleJobs extends ScheduledJobs {
  protected readonly jobs: IntervalJob[];

  constructor(@Inject(APP_CONFIG) config: AppConfig, deletion: PeopleDeletion) {
    super(config.jobsEnabled);
    this.jobs = [new IntervalJob("people.deletion", HOUR, () => deletion.sweep())];
  }
}

/** A person's lifecycle (ADR-0020): Leave and Cancel, Deactivate and Reactivate, and deletion. */
@Module({
  imports: [IssuesModule, InvitationsModule],
  controllers: [LifecycleController],
  providers: [LifecycleService, PeopleDeletion, LifecycleJobs],
  exports: [LifecycleService],
})
export class LifecycleModule {}
