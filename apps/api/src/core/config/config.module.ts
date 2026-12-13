import { type DynamicModule, Global, Module } from "@nestjs/common";
import {
  EMAIL_SENDER,
  type EmailSender,
  OutboxEmailSender,
  ResendEmailSender,
} from "../email/email-sender.js";
import { DAILY_PRODUCT_EMAILS, EMAIL_SHARE } from "../email/email-share.js";
import type { AppConfig } from "./config.js";

export const APP_CONFIG = Symbol("APP_CONFIG");

/**
 * The configuration, and the email sender chosen from it; tests pass their own sender. Each area
 * builds its own outside services from the configuration (payments, SMS, the brand store).
 */
@Global()
@Module({})
class ConfigModule {}

export function configModule(config: AppConfig, email: EmailSender | null): DynamicModule {
  return {
    module: ConfigModule,
    providers: [
      { provide: APP_CONFIG, useValue: config },
      { provide: EMAIL_SENDER, useValue: email ?? emailSenderFor(config) },
      {
        provide: EMAIL_SHARE,
        useValue:
          email === null && config.email.resendApiKey !== null && config.email.from !== null
            ? DAILY_PRODUCT_EMAILS
            : null,
      },
    ],
    exports: [APP_CONFIG, EMAIL_SENDER, EMAIL_SHARE],
  };
}

function emailSenderFor(config: AppConfig): EmailSender {
  const { resendApiKey, from, supportInbox, outboxDir } = config.email;
  // loadConfig requires the sender alongside the key.
  return resendApiKey === null || from === null
    ? new OutboxEmailSender(outboxDir)
    : new ResendEmailSender(resendApiKey, from, supportInbox);
}
