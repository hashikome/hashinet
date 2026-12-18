import type { LeaveState, LeavingState } from "@hashinet/types";
import { Controller, Get, HttpCode, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import {
  AccountRoute,
  CurrentPerson,
  CurrentPrincipal,
  SignedInRoute,
} from "../../core/access/access.guard.js";
import type { Principal } from "../../core/access/principal.js";
import type { SignedInPerson } from "../../core/access/principal-from-session.js";
import { visitorOf } from "../../core/auth/sessions.js";
import { LifecycleService } from "./lifecycle.service.js";

/** Leave HashiNet, and the one page a leaving person reaches: when they're deleted, and Cancel deletion. */
@Controller("api/me")
export class LifecycleController {
  constructor(private readonly lifecycle: LifecycleService) {}

  /** Leaves HashiNet after Confirm it's you: signed out, and deleted in 30 days unless they come back. */
  @Post("leave")
  @AccountRoute()
  @HttpCode(204)
  async leave(@CurrentPrincipal() p: Principal, @Req() r: Request): Promise<void> {
    await this.lifecycle.leave(p, visitorOf(r));
  }

  /** Whether Leave can go through now; why not, in the person's words, when it can't. */
  @Get("leave")
  @AccountRoute()
  async leaveState(@CurrentPrincipal() p: Principal): Promise<LeaveState> {
    return { refused: await this.lifecycle.leaveRefused(p) };
  }

  @Get("leaving")
  @SignedInRoute()
  leaving(@CurrentPerson() person: SignedInPerson): Promise<LeavingState> {
    return this.lifecycle.leaving(person);
  }

  @Post("leaving/cancel")
  @SignedInRoute()
  @HttpCode(204)
  async cancel(@CurrentPerson() person: SignedInPerson): Promise<void> {
    await this.lifecycle.cancel(person);
  }
}
