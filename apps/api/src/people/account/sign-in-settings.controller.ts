import type { AuthenticatorSetup, SignInAnswer, SignInMethods } from "@hashinet/types";
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Req,
} from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { AccountRoute, CurrentPrincipal } from "../../core/access/access.guard.js";
import type { Principal } from "../../core/access/principal.js";
import { visitorOf } from "../../core/auth/sessions.js";
import { SIGN_IN_SERVICE, type SignInService } from "../../core/auth/sign-in-service.js";
import { oneLine, parseInput } from "../../core/http/validation.js";
import { SignInSettings } from "./sign-in-settings.service.js";

const credential = z.record(z.string(), z.unknown());
const codeInput = z.object({ code: z.string().trim().min(1, "is required").max(16) });
const passwordInput = z.object({ password: z.string().min(1, "is required").max(1024) });
const passkeyInput = z.object({ credential });
const newPasskeyInput = z.object({
  credential,
  name: oneLine(120).min(1, "is required"),
});
const nameInput = z.object({
  givenName: oneLine(200).min(1, "is required"),
  familyName: oneLine(200).min(1, "is required"),
});
const emailInput = z.object({
  newEmail: z.string().trim().toLowerCase().max(255).pipe(z.email("must be an email address")),
});
const authenticatorInput = z.object({
  currentCode: z.string().trim().max(16).nullable().default(null),
});
const passkeyId = z.string().regex(/^[\w-]{1,64}$/);

/**
 * Settings › Sign-in and security (ADR-0019), reachable by every session, as Account and security
 * always is (ADR-0011, 9). Confirm it's you comes first for any change the session can't make on
 * its own sign-in's fresh flow; each change then goes through auth's sign-in service.
 */
@AccountRoute()
@Controller("api/me/sign-in")
export class SignInSettingsController {
  constructor(
    private readonly settings: SignInSettings,
    @Inject(SIGN_IN_SERVICE) private readonly service: SignInService,
  ) {}

  @Get()
  view(@CurrentPrincipal() p: Principal, @Req() r: Request): Promise<SignInMethods> {
    return this.settings.view(p, visitorOf(r));
  }

  @Post("confirm/start")
  @HttpCode(200)
  confirmStart(@CurrentPrincipal() p: Principal, @Req() r: Request): Promise<SignInAnswer> {
    return this.settings.confirmStart(p, visitorOf(r));
  }

  @Post("confirm/passkey/begin")
  @HttpCode(200)
  confirmPasskeyBegin(@CurrentPrincipal() p: Principal, @Req() r: Request) {
    return this.settings.confirmStep(p, (flow) => this.service.passkeyBegin(visitorOf(r), flow));
  }

  @Post("confirm/passkey/finish")
  @HttpCode(200)
  confirmPasskeyFinish(@CurrentPrincipal() p: Principal, @Req() r: Request, @Body() body: unknown) {
    const input = parseInput(passkeyInput, body);
    return this.settings.confirmStep(p, (flow) =>
      this.service.passkeyFinish(visitorOf(r), flow, input.credential),
    );
  }

  @Post("confirm/totp")
  @HttpCode(200)
  confirmTotp(@CurrentPrincipal() p: Principal, @Req() r: Request, @Body() body: unknown) {
    const { code } = parseInput(codeInput, body);
    return this.settings.confirmStep(p, (flow) => this.service.totp(visitorOf(r), flow, code));
  }

  @Post("confirm/password")
  @HttpCode(200)
  confirmPassword(@CurrentPrincipal() p: Principal, @Req() r: Request, @Body() body: unknown) {
    const { password } = parseInput(passwordInput, body);
    return this.settings.confirmStep(p, (flow) =>
      this.service.password(visitorOf(r), flow, password),
    );
  }

  @Post("confirm/email/send-code")
  @HttpCode(200)
  confirmSendCode(@CurrentPrincipal() p: Principal, @Req() r: Request) {
    return this.settings.confirmStep(p, (flow) => this.service.sendCode(visitorOf(r), flow));
  }

  @Post("confirm/email/confirm")
  @HttpCode(200)
  confirmEmailCode(@CurrentPrincipal() p: Principal, @Req() r: Request, @Body() body: unknown) {
    const { code } = parseInput(codeInput, body);
    return this.settings.confirmStep(p, (flow) =>
      this.service.confirmEmail(visitorOf(r), flow, code),
    );
  }

  /** The account's official first and last name, as auth holds it. */
  @Put("name")
  @HttpCode(204)
  async setName(@CurrentPrincipal() p: Principal, @Req() r: Request, @Body() body: unknown) {
    const input = parseInput(nameInput, body);
    await this.settings.setName(p, visitorOf(r), input.givenName, input.familyName);
  }

  @Post("email")
  @HttpCode(200)
  emailChange(@CurrentPrincipal() p: Principal, @Req() r: Request, @Body() body: unknown) {
    const { newEmail } = parseInput(emailInput, body);
    return this.settings.emailChange(p, visitorOf(r), newEmail);
  }

  @Post("email/confirm")
  @HttpCode(204)
  async emailConfirm(@CurrentPrincipal() p: Principal, @Req() r: Request, @Body() body: unknown) {
    const { code } = parseInput(codeInput, body);
    await this.settings.emailConfirm(p, visitorOf(r), code);
  }

  @Post("passkeys/begin")
  @HttpCode(200)
  passkeyBegin(@CurrentPrincipal() p: Principal, @Req() r: Request): Promise<SignInAnswer> {
    return this.settings.passkeyBegin(p, visitorOf(r));
  }

  @Post("passkeys/finish")
  @HttpCode(204)
  async passkeyFinish(@CurrentPrincipal() p: Principal, @Req() r: Request, @Body() body: unknown) {
    const input = parseInput(newPasskeyInput, body);
    await this.settings.passkeyFinish(p, visitorOf(r), input.credential, input.name);
  }

  @Delete("passkeys/:id")
  @HttpCode(204)
  async passkeyRemove(
    @CurrentPrincipal() p: Principal,
    @Req() r: Request,
    @Param("id") id: string,
  ) {
    await this.settings.passkeyRemove(p, visitorOf(r), parseInput(passkeyId, id));
  }

  /** Sets or changes the password; a password is never removed. */
  @Put("password")
  @HttpCode(204)
  async setPassword(@CurrentPrincipal() p: Principal, @Req() r: Request, @Body() body: unknown) {
    const { password } = parseInput(passwordInput, body);
    await this.settings.setPassword(p, visitorOf(r), password);
  }

  /** A new authenticator app; replacing one takes the current app's code. */
  @Post("authenticator/begin")
  @HttpCode(200)
  authenticatorBegin(
    @CurrentPrincipal() p: Principal,
    @Req() r: Request,
    @Body() body: unknown,
  ): Promise<AuthenticatorSetup> {
    const { currentCode } = parseInput(authenticatorInput, body);
    return this.settings.authenticatorBegin(p, visitorOf(r), currentCode);
  }

  @Post("authenticator/finish")
  @HttpCode(204)
  async authenticatorFinish(
    @CurrentPrincipal() p: Principal,
    @Req() r: Request,
    @Body() body: unknown,
  ) {
    const { code } = parseInput(codeInput, body);
    await this.settings.authenticatorFinish(p, visitorOf(r), code);
  }

  /** Turns the authenticator off: only on a flow a passkey proved (the service checks). */
  @Delete("authenticator")
  @HttpCode(204)
  async authenticatorRemove(@CurrentPrincipal() p: Principal, @Req() r: Request) {
    await this.settings.authenticatorRemove(p, visitorOf(r));
  }

  /** Leaves HashiNet: the account is deleted, and this session ends with it. */
  @Post("leave")
  @HttpCode(204)
  async leave(@CurrentPrincipal() p: Principal, @Req() r: Request) {
    await this.settings.leave(p, visitorOf(r));
  }
}
