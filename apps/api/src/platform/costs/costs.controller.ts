import type { PlatformCost, PlatformCostList } from "@hashinet/types";
import { Body, Controller, Get, Post, Query } from "@nestjs/common";
import { Can, CurrentPrincipal } from "../../core/access/access.guard.js";
import type { Principal } from "../../core/access/principal.js";
import { CostsService } from "./costs.service.js";

@Controller("api/costs")
export class CostsController {
  constructor(private readonly costs: CostsService) {}

  @Get()
  @Can("cost.read")
  list(@Query() query: unknown): Promise<PlatformCostList> {
    return this.costs.list(query);
  }

  @Post()
  @Can("cost.add")
  add(@CurrentPrincipal() staff: Principal, @Body() body: unknown): Promise<PlatformCost> {
    return this.costs.add(staff, body);
  }
}
