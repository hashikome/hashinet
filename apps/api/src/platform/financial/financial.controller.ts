import type { PlatformFinancialView } from "@hashinet/types";
import { Controller, Get, Query } from "@nestjs/common";
import { Can } from "../../core/access/access.guard.js";
import { PlatformFinancialService } from "./financial.service.js";

@Controller("api/platform/financial")
export class PlatformFinancialController {
  constructor(private readonly financial: PlatformFinancialService) {}

  @Get()
  @Can("books.platform.read")
  view(@Query() query: unknown): Promise<PlatformFinancialView> {
    return this.financial.view(query);
  }
}
