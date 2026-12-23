import type { CashView, ReceiptUpload } from "@hashinet/types";
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Req,
  StreamableFile,
} from "@nestjs/common";
import type { Request } from "express";
import { Can, CurrentPrincipal } from "../../core/access/access.guard.js";
import type { Principal } from "../../core/access/principal.js";
import { readUpload } from "../../core/files/upload.js";
import { idParam } from "../../core/http/id-param.js";
import { CashService } from "./cash.service.js";

/** Cash in people's hands: handing over, counting, small costs from cash and their approval. */
@Controller("api/cash")
export class CashController {
  constructor(private readonly cash: CashService) {}

  @Get()
  @Can("cash.read")
  view(@CurrentPrincipal() staff: Principal): Promise<CashView> {
    return this.cash.view(staff);
  }

  @Post("handovers")
  @HttpCode(204)
  @Can("cash.hand_over")
  handOver(@CurrentPrincipal() staff: Principal, @Body() body: unknown): Promise<void> {
    return this.cash.handOver(staff, body);
  }

  @Post("handovers/:id/count")
  @HttpCode(204)
  @Can("cash.count")
  count(
    @CurrentPrincipal() staff: Principal,
    @Param("id", idParam()) id: string,
    @Body() body: unknown,
  ): Promise<void> {
    return this.cash.count(staff, id, body);
  }

  @Post("handovers/:id/settle")
  @HttpCode(204)
  @Can("cash.settle")
  settle(
    @CurrentPrincipal() staff: Principal,
    @Param("id", idParam()) id: string,
    @Body() body: unknown,
  ): Promise<void> {
    return this.cash.settle(staff, id, body);
  }

  /** The photo is the request's body; the cost names the key it returns. */
  @Post("receipts")
  @Can("cash.pay_cost")
  async saveReceipt(
    @CurrentPrincipal() staff: Principal,
    @Req() request: Request,
  ): Promise<ReceiptUpload> {
    return this.cash.saveReceipt(staff, await readUpload(request));
  }

  @Get("receipts/:id")
  @Can("cash.read")
  async receipt(
    @CurrentPrincipal() staff: Principal,
    @Param("id", idParam()) id: string,
  ): Promise<StreamableFile> {
    const bytes = await this.cash.receipt(staff, id);
    return new StreamableFile(bytes, { type: "image/webp", length: bytes.length });
  }

  @Post("costs")
  @Can("cash.pay_cost")
  payCost(
    @CurrentPrincipal() staff: Principal,
    @Body() body: unknown,
  ): Promise<{ waiting: boolean }> {
    return this.cash.payCost(staff, body);
  }

  @Post("costs/:id/approve")
  @HttpCode(204)
  @Can("cash.approve")
  approve(@CurrentPrincipal() staff: Principal, @Param("id", idParam()) id: string): Promise<void> {
    return this.cash.approve(staff, id);
  }

  @Put("limit")
  @HttpCode(204)
  @Can("cash.limit")
  setLimit(@CurrentPrincipal() staff: Principal, @Body() body: unknown): Promise<void> {
    return this.cash.setLimit(staff, body);
  }
}
