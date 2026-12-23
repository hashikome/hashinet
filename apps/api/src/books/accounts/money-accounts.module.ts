import { Module } from "@nestjs/common";
import { MoneyAccountsController } from "./money-accounts.controller.js";
import { MoneyAccountsService } from "./money-accounts.service.js";

/** A business's accounts: where its money sits (Finance › Accounts). */
@Module({ controllers: [MoneyAccountsController], providers: [MoneyAccountsService] })
export class MoneyAccountsModule {}
