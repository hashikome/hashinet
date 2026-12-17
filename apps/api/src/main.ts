import "reflect-metadata";
import { getLogger } from "@logtape/logtape";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { appModule } from "./app.module.js";
import type { SignInOutside } from "./core/auth/auth.module.js";
import type { AppConfig } from "./core/config/config.js";
import { PrismaService } from "./core/database/prisma.service.js";
import type { EmailSender } from "./core/email/email-sender.js";
import { ErrorEnvelopeFilter } from "./core/http/error-envelope.js";
import {
  guestSessionPreflight,
  httpWideEvents,
  requireTrustedOrigin,
  revalidateByDefault,
} from "./core/http/http-middleware.js";
import { LiveHub } from "./network/live/live-hub.js";
import { adminStatus, describeAdmin } from "./platform/bootstrap/admin-status.js";

export interface BootstrapOptions {
  /** Port to listen on; 0 picks a free one (tests). */
  port: number;
  email: EmailSender | null;
  /** Stand-ins for auth's sign-in service and OIDC (tests); null uses the configured ones. */
  signIn: SignInOutside | null;
}

/** Builds and starts the HTTP application. Telemetry is already running (entrypoint.ts). */
export async function bootstrap(
  config: AppConfig,
  options: BootstrapOptions = { port: config.port, email: null, signIn: null },
): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(
    appModule(config, options.email, options.signIn),
    { logger: ["error", "warn"], bodyParser: false, rawBody: true },
  );
  app.disable("x-powered-by");
  // The client address for audit records comes from the proxies named here, never a header
  // anyone could write.
  app.set("trust proxy", config.trustedProxies.length > 0 ? config.trustedProxies : false);
  // Order matters: the wide event first, so every refusal below it is recorded.
  app.use(httpWideEvents());
  app.use(revalidateByDefault());
  app.use(guestSessionPreflight());
  app.enableCors({ origin: config.frontendOrigin, credentials: true });
  app.use(requireTrustedOrigin([config.frontendOrigin]));
  app.getHttpAdapter().registerParserMiddleware(undefined, true);
  app.useGlobalFilters(new ErrorEnvelopeFilter());
  app.get(LiveHub).attach(app.getHttpServer());
  app.enableShutdownHooks();
  await app.listen(options.port, "0.0.0.0");
  // With no admin HashiNet still starts and its health stays 200; the log says how to make one.
  const admin = await adminStatus(app.get(PrismaService));
  if (admin.admin === null) getLogger(["hashinet", "startup"]).warn(describeAdmin(admin));
  return app;
}
