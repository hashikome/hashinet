import { Body, Controller, HttpCode, Param, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { Can, CurrentPrincipal } from "../../core/access/access.guard.js";
import type { Principal } from "../../core/access/principal.js";
import { visitorOf } from "../../core/auth/sessions.js";
import { idParam } from "../../core/http/id-param.js";

import { BusinessLifecycle } from "./business-lifecycle.service.js";

@Controller()
export class BusinessLifecycleController {
  constructor(private readonly lifecycle: BusinessLifecycle) {}

  @Post("api/business/close")
  @HttpCode(204)
  @Can("business.close")
  async close(@CurrentPrincipal() owner: Principal, @Body() body: unknown): Promise<void> {
    await this.lifecycle.close(owner, body);
  }

  @Post("api/businesses/:id/archive")
  @HttpCode(204)
  @Can("business.archive")
  async archive(
    @CurrentPrincipal() admin: Principal,
    @Param("id", idParam()) id: string,
    @Body() body: unknown,
  ): Promise<void> {
    await this.lifecycle.archive(admin, id, body);
  }

  @Post("api/businesses/:id/restore")
  @HttpCode(204)
  @Can("business.archive")
  async restore(
    @CurrentPrincipal() admin: Principal,
    @Param("id", idParam()) id: string,
  ): Promise<void> {
    await this.lifecycle.restore(admin, id);
  }

  @Post("api/businesses/:id/hand-over")
  @HttpCode(204)
  @Can("business.archive")
  async handOver(
    @CurrentPrincipal() admin: Principal,
    @Req() request: Request,
    @Param("id", idParam()) id: string,
    @Body() body: unknown,
  ): Promise<void> {
    await this.lifecycle.handOver(admin, visitorOf(request), id, body);
  }
}
