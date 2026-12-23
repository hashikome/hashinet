import type { FinancialView } from "@hashinet/types";
import { Controller, Get, HttpCode, Param, Post, Query, StreamableFile } from "@nestjs/common";
import { Can, CurrentPrincipal } from "../../core/access/access.guard.js";
import type { Principal } from "../../core/access/principal.js";
import { FinancialService } from "./financial.service.js";

/** Reports › Financial, and closing and reopening a month of the books. */
@Controller("api/books")
export class FinancialController {
  constructor(private readonly financial: FinancialService) {}

  @Get("financial")
  @Can("books.read")
  view(@CurrentPrincipal() staff: Principal, @Query() query: unknown): Promise<FinancialView> {
    return this.financial.view(staff, query);
  }

  /** The month's statements for the bank, as a PDF: the whole business's. */
  @Get("financial/statements")
  @Can("money_account.read")
  async statements(
    @CurrentPrincipal() staff: Principal,
    @Query() query: unknown,
  ): Promise<StreamableFile> {
    const { bytes, name } = await this.financial.statements(staff, query);
    return new StreamableFile(bytes, {
      type: "application/pdf",
      // A plain ASCII name for every browser, and the business's own name in UTF-8 for those that read it.
      disposition: `attachment; filename="${name.replace(/[^\x20-\x7e]/g, "").trim()}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      length: bytes.length,
    });
  }

  @Post("months/:month/close")
  @HttpCode(204)
  @Can("month.close")
  close(@CurrentPrincipal() staff: Principal, @Param("month") month: string): Promise<void> {
    return this.financial.close(staff, month);
  }

  @Post("months/:month/reopen")
  @HttpCode(204)
  @Can("month.reopen")
  reopen(@CurrentPrincipal() staff: Principal, @Param("month") month: string): Promise<void> {
    return this.financial.reopen(staff, month);
  }
}
