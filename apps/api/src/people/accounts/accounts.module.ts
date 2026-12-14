import { Module } from "@nestjs/common";
import { AccountsController } from "./accounts.controller.js";
import { AccountsService } from "./accounts.service.js";

/** Accounts: everyone who signs in to HashiNet, read-only, and signing someone out of it. */
@Module({ controllers: [AccountsController], providers: [AccountsService] })
export class AccountsModule {}
