import { getLogger } from "@logtape/logtape";
import { type DynamicModule, Global, Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { AccessGuard } from "../access/access.guard.js";
import type { AppConfig } from "../config/config.js";
import { APP_CONFIG } from "../config/config.module.js";
import { OIDC, type Oidc, ZitadelOidc } from "./oidc.js";
import {
  HttpSignInService,
  SIGN_IN_SERVICE,
  type SignInService,
  SignInUnavailable,
} from "./sign-in-service.js";
import { SignInStandIn } from "./stand-in.js";

/** Auth's sign-in service and HashiNet's OIDC application; tests pass stand-ins for both. */
export interface SignInOutside {
  service: SignInService;
  oidc: Oidc;
}

const OUTSIDE = Symbol("SIGN_IN_OUTSIDE");

/** Every call refused as unavailable: sign-in isn't configured here. */
function notConfigured<T extends object>(): T {
  return new Proxy({} as T, {
    get: () => () => {
      throw new SignInUnavailable("Sign-in isn't configured: set SIGNIN_URL and the OIDC settings");
    },
  });
}

/** The configured outside services: auth's, the development stand-in, or none. */
function outsideOf(config: AppConfig): SignInOutside {
  if (config.signIn !== null) {
    return {
      service: new HttpSignInService(config.signIn),
      oidc: new ZitadelOidc(config.signIn, config.appUrl),
    };
  }
  if (config.signInStandIn) {
    const standIn = new SignInStandIn("open", {
      clientId: "hashinet-development",
      redirectUri: `${config.appUrl.replace(/\/+$/, "")}/api/auth/callback`,
    });
    // Development reads the links and codes auth would have emailed here.
    const logger = getLogger(["hashinet", "sign-in-stand-in"]);
    standIn.onSend = (email) => logger.info("Would email {kind} to {to}: {value}", { ...email });
    return { service: standIn, oidc: standIn };
  }
  return { service: notConfigured<SignInService>(), oidc: notConfigured<Oidc>() };
}

@Global()
@Module({})
class AuthModule {}

/** Sign-in through auth's service (ADR-0019) and the access guard every route passes. */
export function authModule(outside: SignInOutside | null): DynamicModule {
  return {
    module: AuthModule,
    providers: [
      {
        provide: OUTSIDE,
        inject: [APP_CONFIG],
        useFactory: (config: AppConfig): SignInOutside => outside ?? outsideOf(config),
      },
      { provide: SIGN_IN_SERVICE, inject: [OUTSIDE], useFactory: (o: SignInOutside) => o.service },
      { provide: OIDC, inject: [OUTSIDE], useFactory: (o: SignInOutside) => o.oidc },
      { provide: APP_GUARD, useClass: AccessGuard },
    ],
    exports: [SIGN_IN_SERVICE, OIDC],
  };
}
