import { Inject, Injectable, Module } from "@nestjs/common";
import type { AppConfig } from "../../core/config/config.js";
import { APP_CONFIG } from "../../core/config/config.module.js";
import { IntervalJob, ScheduledJobs } from "../../core/jobs/interval-job.js";
import { BrandModule } from "../../guest/brand/brand.module.js";
import { RoutersModule } from "../../network/routers/routers.module.js";
import { BillingModule } from "../../platform/billing/billing.module.js";
import { OnboardingModule } from "../../platform/onboarding/onboarding.module.js";
import { VenueRemoval } from "./venue-removal.js";
import { VenuesController } from "./venues.controller.js";
import { VenuesService } from "./venues.service.js";

const HOUR = 3_600_000;

/** Reminds and removes venues still waiting for their router. */
@Injectable()
class VenueJobs extends ScheduledJobs {
  protected readonly jobs: IntervalJob[];

  constructor(@Inject(APP_CONFIG) config: AppConfig, removal: VenueRemoval) {
    super(config.jobsEnabled);
    this.jobs = [new IntervalJob("venues.removal", HOUR, () => removal.sweep())];
  }
}

@Module({
  imports: [RoutersModule, BrandModule, OnboardingModule, BillingModule],
  controllers: [VenuesController],
  providers: [VenuesService, VenueRemoval, VenueJobs],
  exports: [VenuesService],
})
export class VenuesModule {}
