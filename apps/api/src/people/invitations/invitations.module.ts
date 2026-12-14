import { Module } from "@nestjs/common";
import { BillingModule } from "../../platform/billing/billing.module.js";
import { OnboardingModule } from "../../platform/onboarding/onboarding.module.js";
import { InvitationSender } from "./invitation-sender.js";
import { InvitationsController } from "./invitations.controller.js";
import { InvitationsService } from "./invitations.service.js";

/** Invitations: the only way in (ADR-0011). */
@Module({
  imports: [OnboardingModule, BillingModule],
  controllers: [InvitationsController],
  providers: [InvitationsService, InvitationSender],
  exports: [InvitationsService, InvitationSender],
})
export class InvitationsModule {}
