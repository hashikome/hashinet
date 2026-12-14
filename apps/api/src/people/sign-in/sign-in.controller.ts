import type { InvitationPreview, SignInAnswer } from "@hashinet/types";
import { Body, Controller, Get, HttpCode, Inject, Post, Query, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";
import { Public } from "../../core/access/access.guard.js";
import { answerOf } from "../../core/auth/answers.js";
import { attemptExpired, type Factor } from "../../core/auth/attempts.js";
import { signInFailure } from "../../core/auth/refusals.js";
import {
  ATTEMPT_COOKIE,
  ATTEMPT_MINUTES,
  clearCookie,
  SESSION_COOKIE,
  setCookie,
  visitorOf,
} from "../../core/auth/sessions.js";
import type { Step } from "../../core/auth/sign-in-service.js";
import type { AppConfig } from "../../core/config/config.js";
import { APP_CONFIG } from "../../core/config/config.module.js";
import { parseInput } from "../../core/http/validation.js";
import type { SignInAttempt } from "../../generated/prisma/client.js";
import type { SignInPurpose } from "../../generated/prisma/enums.js";
import { SignIn } from "./sign-in.service.js";

const email = z.string().trim().toLowerCase().max(255).pipe(z.email("must be an email address"));
const secret = (max: number) => z.string().min(1, "is required").max(max);
const credential = z.record(z.string(), z.unknown());
/** A path on HashiNet's web to return to: never another site (`//host`). */
const next = z
  .string()
  .max(512)
  .regex(/^\/(?![/\\])[^\s]*$/)
  .nullable()
  .default(null);

const startInput = z.object({ next, invite: z.string().max(4096).nullable().default(null) });
const identifyInput = z.object({ email });
const passwordInput = z.object({ password: secret(1024) });
const codeInput = z.object({ code: z.string().trim().min(1, "is required").max(16) });
const passkeyInput = z.object({ credential });
const newPasskeyInput = z.object({
  credential,
  name: z.string().trim().max(120).default("Passkey"),
});
const resetRequestInput = z.object({ email });
/** A reset or invitation link's token: `<auth's ID for the person>.<code>`. */
const linkToken = z.string().regex(/^\d{1,32}\.[^\s.]{1,64}$/, "isn't a link HashiNet sent");
const resetCompleteInput = z.object({ token: linkToken, password: secret(1024) });
const linkInput = z.object({ token: linkToken });

/**
 * Signing in through auth's sign-in service (ADR-0019), one route per step. The web's screens call
 * these; the API relays each step and keeps the flow, the PKCE verifier and the state in the
 * attempt's row, named by an HttpOnly cookie, so the browser holds nothing that would let it finish
 * a sign-in elsewhere. A token from a link comes in the body, never in an address.
 */
@Public()
@Controller("api/auth")
export class SignInController {
  constructor(
    private readonly signIn: SignIn,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private get secure(): boolean {
    return this.config.appUrl.startsWith("https:");
  }

  /** Begins an attempt; its cookie names it for the steps that follow. */
  private async begin(
    response: Response,
    purpose: SignInPurpose,
    extra: Parameters<SignIn["begin"]>[1],
  ) {
    const begun = await this.signIn.begin(purpose, extra);
    setCookie(
      response,
      this.secure,
      ATTEMPT_COOKIE,
      begun.token,
      ATTEMPT_MINUTES * 60,
      "/api/auth",
    );
    return begun;
  }

  /** Relays one step of the attempt the cookie names. */
  private async step(
    request: Request,
    run: (flow: string, attempt: SignInAttempt) => Promise<Step>,
    proved: Factor | null,
  ): Promise<SignInAnswer> {
    const attempt = await this.signIn.attempts.of(request.headers.cookie ?? null);
    try {
      const answered = await run(this.signIn.attempts.flowOf(attempt), attempt);
      await this.signIn.recorded(attempt, answered, proved);
      return answerOf(answered);
    } catch (error) {
      return signInFailure(error);
    }
  }

  @Post("start")
  @HttpCode(200)
  async start(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<SignInAnswer> {
    const input = parseInput(startInput, body);
    const { attempt, authorize } = await this.begin(response, "sign_in", {
      invitationId: null,
      answers: null,
      // Someone who came by an invitation's link sees it once signed in.
      next: input.next ?? (input.invite !== null ? "/invite" : null),
    });
    try {
      const started = await this.signIn.service.start(visitorOf(request), authorize, input.invite);
      await this.signIn.recorded(attempt, started, null);
      return answerOf(started);
    } catch (error) {
      return signInFailure(error);
    }
  }

  @Post("identify")
  @HttpCode(200)
  identify(@Req() request: Request, @Body() body: unknown): Promise<SignInAnswer> {
    const { email } = parseInput(identifyInput, body);
    return this.step(
      request,
      (flow) => this.signIn.service.identify(visitorOf(request), flow, email),
      null,
    );
  }

  @Post("passkey/begin")
  @HttpCode(200)
  passkeyBegin(@Req() request: Request): Promise<SignInAnswer> {
    return this.step(
      request,
      (flow) => this.signIn.service.passkeyBegin(visitorOf(request), flow),
      null,
    );
  }

  @Post("passkey/finish")
  @HttpCode(200)
  passkeyFinish(@Req() request: Request, @Body() body: unknown): Promise<SignInAnswer> {
    const input = parseInput(passkeyInput, body);
    return this.step(
      request,
      (flow) => this.signIn.service.passkeyFinish(visitorOf(request), flow, input.credential),
      "passkey",
    );
  }

  @Post("password")
  @HttpCode(200)
  password(@Req() request: Request, @Body() body: unknown): Promise<SignInAnswer> {
    const { password } = parseInput(passwordInput, body);
    return this.step(
      request,
      (flow) => this.signIn.service.password(visitorOf(request), flow, password),
      "password",
    );
  }

  @Post("totp")
  @HttpCode(200)
  totp(@Req() request: Request, @Body() body: unknown): Promise<SignInAnswer> {
    const { code } = parseInput(codeInput, body);
    return this.step(
      request,
      (flow) => this.signIn.service.totp(visitorOf(request), flow, code),
      "totp",
    );
  }

  @Post("email/send-code")
  @HttpCode(200)
  sendCode(@Req() request: Request): Promise<SignInAnswer> {
    return this.step(
      request,
      (flow) => this.signIn.service.sendCode(visitorOf(request), flow),
      null,
    );
  }

  @Post("email/confirm")
  @HttpCode(200)
  confirmEmail(@Req() request: Request, @Body() body: unknown): Promise<SignInAnswer> {
    const { code } = parseInput(codeInput, body);
    return this.step(
      request,
      (flow) => this.signIn.service.confirmEmail(visitorOf(request), flow, code),
      null,
    );
  }

  @Post("password/change")
  @HttpCode(200)
  changePassword(@Req() request: Request, @Body() body: unknown): Promise<SignInAnswer> {
    const { password } = parseInput(passwordInput, body);
    return this.step(
      request,
      (flow) => this.signIn.service.changePassword(visitorOf(request), flow, password),
      null,
    );
  }

  /** A first way in, after an invitation: a password. */
  @Post("setup/password")
  @HttpCode(200)
  setupPassword(@Req() request: Request, @Body() body: unknown): Promise<SignInAnswer> {
    const { password } = parseInput(passwordInput, body);
    return this.step(
      request,
      async (flow) => {
        const set = await this.signIn.service.setupPassword(visitorOf(request), flow, password);
        // A set-up flow always answers its next step; nothing else reaches here.
        if (set === null) throw attemptExpired();
        return set;
      },
      "password",
    );
  }

  @Post("setup/passkey/begin")
  @HttpCode(200)
  setupPasskeyBegin(@Req() request: Request): Promise<SignInAnswer> {
    return this.step(
      request,
      (flow) => this.signIn.service.setupPasskeyBegin(visitorOf(request), flow),
      null,
    );
  }

  /** A first way in, after an invitation: a passkey, kept to record once signed in. */
  @Post("setup/passkey/finish")
  @HttpCode(200)
  setupPasskeyFinish(@Req() request: Request, @Body() body: unknown): Promise<SignInAnswer> {
    const input = parseInput(newPasskeyInput, body);
    return this.step(
      request,
      async (flow, attempt) => {
        const added = await this.signIn.service.setupPasskeyFinish(
          visitorOf(request),
          flow,
          input.credential,
          input.name,
        );
        if (!("flow" in added)) throw attemptExpired();
        if (added.id !== null) {
          await this.signIn.attempts.keepPasskey(attempt, {
            id: added.id,
            credentialId: added.credentialId ?? String(input.credential.id ?? ""),
            name: input.name,
          });
        }
        return added;
      },
      "passkey",
    );
  }

  /** Asks for a reset link. Everyone gets the same answer, whether or not an email went. */
  @Post("reset/request")
  @HttpCode(200)
  async resetRequest(
    @Req() request: Request,
    @Body() body: unknown,
  ): Promise<{ expiresIn: number }> {
    const { email } = parseInput(resetRequestInput, body);
    try {
      return await this.signIn.service.resetRequest(visitorOf(request), email);
    } catch (error) {
      return signInFailure(error);
    }
  }

  /** The address a reset link is for, shown before the form; the link stays usable. */
  @Post("reset/check")
  @HttpCode(200)
  async resetCheck(@Req() request: Request, @Body() body: unknown): Promise<{ email: string }> {
    const { token } = parseInput(linkInput, body);
    try {
      return await this.signIn.service.resetCheck(visitorOf(request), token);
    } catch (error) {
      return signInFailure(error);
    }
  }

  /** Sets the new password from the link, then signs the person in ("Save and sign in"). */
  @Post("reset/complete")
  @HttpCode(200)
  async resetComplete(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<SignInAnswer> {
    const input = parseInput(resetCompleteInput, body);
    const { attempt, authorize } = await this.begin(response, "reset", {
      invitationId: null,
      answers: null,
      next: null,
    });
    try {
      const reset = await this.signIn.service.resetComplete(
        visitorOf(request),
        authorize,
        input.token,
        input.password,
      );
      await this.signIn.recorded(attempt, reset, "password");
      return answerOf(reset);
    } catch (error) {
      return signInFailure(error);
    }
  }

  /** What an invitation's link offers: the team and the role, before anything is entered. */
  @Post("invitation/preview")
  @HttpCode(200)
  preview(@Req() request: Request, @Body() body: unknown): Promise<InvitationPreview> {
    return this.signIn.preview(parseInput(linkInput, body).token, visitorOf(request).ip);
  }

  /**
   * Accepts an invitation's link with the answers it needs (a name; for a new business, it and its
   * first venue), kept until the person has set up a way in and is signed in, when they are applied.
   */
  @Post("invitation/accept")
  @HttpCode(200)
  async accept(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<SignInAnswer> {
    const { invitation, token, answers } = await this.signIn.invitationAnswers(body);
    const { attempt, authorize } = await this.begin(response, "invitation", {
      invitationId: invitation,
      answers,
      next: null,
    });
    try {
      const accepted = await this.signIn.service.accept(visitorOf(request), authorize, token);
      await this.signIn.recorded(attempt, accepted, null);
      return answerOf(accepted);
    } catch (error) {
      return signInFailure(error);
    }
  }

  /**
   * Where auth sends the browser at `done`: the code becomes HashiNet's session. Any failure goes
   * back to sign-in with a reason the page words; nothing here is shown as a raw error.
   */
  @Get("callback")
  async callback(
    @Req() request: Request,
    @Res() response: Response,
    @Query("code") code: unknown,
    @Query("state") state: unknown,
  ): Promise<void> {
    const web = this.config.frontendOrigin;
    if (typeof code !== "string" || typeof state !== "string") {
      response.redirect(303, `${web}/sign-in?problem=expired`);
      return;
    }
    const finished = await this.signIn.finish(request, code, state);
    clearCookie(response, this.secure, ATTEMPT_COOKIE, "/api/auth");
    if (finished.kind === "refused") {
      response.redirect(303, `${web}/sign-in?problem=${finished.problem}`);
      return;
    }
    setCookie(response, this.secure, SESSION_COOKIE, finished.token, finished.maxAgeSeconds);
    response.redirect(303, `${web}${finished.goTo}`);
  }

  /** Ends HashiNet's session and auth's. */
  @Post("sign-out")
  @HttpCode(204)
  async signOut(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.signIn.signOut(request);
    clearCookie(response, this.secure, SESSION_COOKIE);
  }
}
