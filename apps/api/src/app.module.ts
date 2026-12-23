import { type DynamicModule, Module } from "@nestjs/common";
import { AnalyticsModule } from "./analytics/analytics.module.js";
import { MoneyAccountsModule } from "./books/accounts/money-accounts.module.js";
import { CashModule } from "./books/cash/cash.module.js";
import { ExpensesModule } from "./books/expenses/expenses.module.js";
import { FinancialModule } from "./books/financial/financial.module.js";
import { MoneyModule } from "./books/money/money.module.js";
import { AuditModule } from "./core/audit/audit.module.js";
import { authModule, type SignInOutside } from "./core/auth/auth.module.js";
import type { AppConfig } from "./core/config/config.js";
import { configModule } from "./core/config/config.module.js";
import { DatabaseModule } from "./core/database/database.module.js";
import { EmailModule } from "./core/email/email.module.js";
import type { EmailSender } from "./core/email/email-sender.js";
import { FilesModule } from "./core/files/files.module.js";
import { HealthController } from "./core/health/health.controller.js";
import { BrandModule } from "./guest/brand/brand.module.js";
import { PortalModule } from "./guest/portal/portal.module.js";
import { GuestModule } from "./guest/sign-in/guest.module.js";
import { RadiusModule } from "./network/radius/radius.module.js";
import { RoutersModule } from "./network/routers/routers.module.js";
import { AccountModule } from "./people/account/account.module.js";
import { AccountsModule } from "./people/accounts/accounts.module.js";
import { InvitationsModule } from "./people/invitations/invitations.module.js";
import { LifecycleModule } from "./people/lifecycle/lifecycle.module.js";
import { SignInModule } from "./people/sign-in/sign-in.module.js";
import { TeamModule } from "./people/team/team.module.js";
import { BillingModule } from "./platform/billing/billing.module.js";
import { BusinessLifecycleModule } from "./platform/businesses/business-lifecycle.module.js";
import { BusinessesModule } from "./platform/businesses/businesses.module.js";
import { CostsModule } from "./platform/costs/costs.module.js";
import { PlatformFinancialModule } from "./platform/financial/financial.module.js";
import { IssuesModule } from "./platform/issues/issues.module.js";
import { OnboardingModule } from "./platform/onboarding/onboarding.module.js";
import { MobileMoneyModule } from "./sales/payments/mobile-money.module.js";
import { PaymentsModule } from "./sales/payments/payments.module.js";
import { SessionsModule } from "./sales/sessions/sessions.module.js";
import { SmsModule } from "./sales/sms/sms.module.js";
import { VouchersModule } from "./sales/vouchers/vouchers.module.js";
import { PackagesModule } from "./venues/packages/packages.module.js";
import { PaymentWaysModule } from "./venues/payment-ways/payment-ways.module.js";
import { SitesModule } from "./venues/sites/sites.module.js";
import { VenuesModule } from "./venues/venues/venues.module.js";

@Module({})
class AppModule {}

export function appModule(
  config: AppConfig,
  email: EmailSender | null,
  signIn: SignInOutside | null,
): DynamicModule {
  return {
    module: AppModule,
    imports: [
      configModule(config, email),
      DatabaseModule,
      FilesModule,
      EmailModule,
      MobileMoneyModule,
      SmsModule,
      AuditModule,
      authModule(signIn),
      SignInModule,
      AccountModule,
      InvitationsModule,
      BusinessesModule,
      IssuesModule,
      OnboardingModule,
      TeamModule,
      AccountsModule,
      LifecycleModule,
      BusinessLifecycleModule,
      CostsModule,
      PlatformFinancialModule,
      MoneyAccountsModule,
      ExpensesModule,
      CashModule,
      MoneyModule,
      FinancialModule,
      RoutersModule,
      RadiusModule,
      VenuesModule,
      PackagesModule,
      VouchersModule,
      SessionsModule,
      AnalyticsModule,
      PortalModule,
      BillingModule,
      BrandModule,
      GuestModule,
      PaymentWaysModule,
      SitesModule,
      PaymentsModule,
    ],
    controllers: [HealthController],
  };
}
