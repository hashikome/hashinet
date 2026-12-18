import { Module } from "@nestjs/common";
import { LifecycleModule } from "../lifecycle/lifecycle.module.js";
import { AccountsController } from "./accounts.controller.js";
import { AccountsService } from "./accounts.service.js";
import { VerifyIdentity } from "./verify-identity.js";

/** Accounts: everyone who signs in to HashiNet; signing someone out, Deactivate and Reactivate. */
@Module({
  imports: [LifecycleModule],
  controllers: [AccountsController],
  providers: [AccountsService, VerifyIdentity],
})
export class AccountsModule {}
