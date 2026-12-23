import type {
  BillingAccount,
  BillingOverview,
  BillingSettingsResponse,
  InvoiceResponse,
} from "@hashinet/types";
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  StreamableFile,
} from "@nestjs/common";
import { z } from "zod";
import { monthParam } from "../../analytics/analytics.service.js";
import { Can, CurrentPrincipal } from "../../core/access/access.guard.js";
import type { Principal } from "../../core/access/principal.js";
import { idParam } from "../../core/http/id-param.js";
import { parseInput } from "../../core/http/validation.js";
import type { BillSettled } from "./access-emails.js";
import { BillReminders } from "./bill-reminders.js";
import { BillingAccounts } from "./billing-accounts.js";
import { BillingEvents } from "./billing-events.js";
import { BillingSettings, billingSettingsInput } from "./billing-settings.js";
import { BillClaims } from "./claims.js";
import { creditNoteInput, InvoiceCorrections, voidInput } from "./corrections.js";
import { invoicePdf } from "./invoice-pdf.js";
import { BillPayments, recordPaymentInput } from "./payments.js";
import { ServiceAccessService } from "./service-access.js";

const accountQuery = z.object({ businessId: z.uuid().optional() });
const remindInput = z.object({ businessId: z.uuid() });
const overviewQuery = z
  .object({
    from: monthParam.optional(),
    to: monthParam.optional(),
    // Narrowed to one business by the menu's picker.
    businessId: z.uuid().nullable().default(null),
  })
  .refine((q) => (q.from === undefined) === (q.to === undefined), {
    path: ["to"],
    message: "comes with from",
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    path: ["to"],
    message: "must not be before from",
  });

@Controller("api/billing")
export class BillingController {
  constructor(
    private readonly settings: BillingSettings,
    private readonly accounts: BillingAccounts,
    private readonly reminders: BillReminders,
    private readonly payments: BillPayments,
    private readonly access: ServiceAccessService,
    private readonly events: BillingEvents,
    private readonly corrections: InvoiceCorrections,
    private readonly claims: BillClaims,
  ) {}

  @Get("settings")
  @Can("fees.read")
  async getSettings(): Promise<BillingSettingsResponse> {
    return { settings: await this.settings.get() };
  }

  /** Replaces them: Fees sends every field. */
  @Put("settings")
  @Can("fees.update")
  async saveSettings(
    @CurrentPrincipal() staff: Principal,
    @Body() body: unknown,
  ): Promise<BillingSettingsResponse> {
    return { settings: await this.settings.save(staff, parseInput(billingSettingsInput, body)) };
  }

  /** A business's account: the owner's own, or the one HashiNet's staff name. */
  @Get("account")
  @Can("billing.read")
  async account(
    @CurrentPrincipal() staff: Principal,
    @Query() query: unknown,
  ): Promise<BillingAccount> {
    const { businessId } = parseInput(accountQuery, query);
    return this.accounts.account(staff, businessId ?? null);
  }

  @Get("overview")
  @Can("billing.overview")
  async overview(@Query() query: unknown): Promise<BillingOverview> {
    const { from, to, businessId } = parseInput(overviewQuery, query);
    return this.accounts.overview(from && to ? { from, to } : null, businessId);
  }

  /** Money a business paid, as it arrived: on an invoice, or the oldest first. */
  @Post("payments")
  @HttpCode(204)
  @Can("billing.record")
  async record(@CurrentPrincipal() staff: Principal, @Body() body: unknown): Promise<void> {
    const input = parseInput(recordPaymentInput, body);
    const paid = await this.payments.record(staff, input);
    await this.settledChanged(input.businessId, { by: "payment", ...paid });
  }

  /** "I've paid": the business tells HashiNet it paid an invoice; HashiNet confirms it on arrival. */
  @Post("invoices/:id/claims")
  @HttpCode(204)
  @Can("bill.claim")
  async claim(
    @CurrentPrincipal() staff: Principal,
    @Param("id", idParam()) id: string,
    @Body() body: unknown,
  ): Promise<void> {
    await this.claims.claim(staff, id, body);
  }

  /** A payment HashiNet recorded with no "I've paid": the business names the account it left. */
  @Post("payments/:id/account")
  @HttpCode(204)
  @Can("bill.claim")
  async nameAccount(
    @CurrentPrincipal() staff: Principal,
    @Param("id", idParam()) id: string,
    @Body() body: unknown,
  ): Promise<void> {
    await this.claims.nameAccount(staff, id, body);
  }

  /** The money a business told HashiNet about arrived: recorded on its invoice, once. */
  @Post("claims/:id/confirm")
  @HttpCode(204)
  @Can("bill.confirm")
  async confirm(
    @CurrentPrincipal() staff: Principal,
    @Param("id", idParam()) id: string,
  ): Promise<void> {
    const { businessId, ...paid } = await this.claims.confirm(staff, id);
    await this.settledChanged(businessId, { by: "payment", ...paid });
  }

  /** Voids a month's fees issued in error, with nothing paid or credited on it (ADR-0013, 6). */
  @Post("invoices/:id/void")
  @HttpCode(204)
  @Can("billing.correct")
  async void(
    @CurrentPrincipal() staff: Principal,
    @Param("id", idParam()) id: string,
    @Body() body: unknown,
  ): Promise<void> {
    const { businessId, settled } = await this.corrections.void(
      staff,
      id,
      parseInput(voidInput, body),
    );
    await this.settledChanged(businessId, settled);
  }

  /** A credit note taking up to what is left off an invoice (ADR-0013, 6). */
  @Post("invoices/:id/credit-notes")
  @HttpCode(204)
  @Can("billing.correct")
  async credit(
    @CurrentPrincipal() staff: Principal,
    @Param("id", idParam()) id: string,
    @Body() body: unknown,
  ): Promise<void> {
    const { businessId, settled } = await this.corrections.credit(
      staff,
      id,
      parseInput(creditNoteInput, body),
    );
    await this.settledChanged(businessId, settled);
  }

  /** The credit note as a PDF, downloaded as a file named by its number. */
  @Get("credit-notes/:id/pdf")
  @Can("billing.read")
  async creditNotePdf(
    @CurrentPrincipal() staff: Principal,
    @Param("id", idParam()) id: string,
  ): Promise<StreamableFile> {
    const { response, note } = await this.accounts.creditNote(staff, id);
    const bytes = await invoicePdf(response, await this.settings.get(), note);
    return new StreamableFile(bytes, {
      type: "application/pdf",
      disposition: `attachment; filename="${note.number}.pdf"`,
      length: bytes.length,
    });
  }

  /**
   * After a payment, a void or a credit note: the business's bill issue, and its access restored at
   * once rather than at the next hour; what it paid for opens (a venue's extra site).
   */
  private async settledChanged(businessId: string, settled: BillSettled): Promise<void> {
    await Promise.all([
      this.reminders.syncBillIssues(businessId),
      this.access.sync(businessId, new Date(), settled),
      this.events.paid(businessId),
    ]);
  }

  /** Emails the business's owners what they owe. */
  @Post("reminders")
  @HttpCode(204)
  @Can("billing.remind")
  async remind(@CurrentPrincipal() staff: Principal, @Body() body: unknown): Promise<void> {
    await this.reminders.remind(staff, parseInput(remindInput, body).businessId);
  }

  /** The invoice as a PDF, downloaded as a file named by its number. */
  @Get("invoices/:id/pdf")
  @Can("billing.read")
  async pdf(
    @CurrentPrincipal() staff: Principal,
    @Param("id", idParam()) id: string,
  ): Promise<StreamableFile> {
    const invoice = await this.accounts.get(staff, id);
    const bytes = await invoicePdf(invoice, await this.settings.get());
    return new StreamableFile(bytes, {
      type: "application/pdf",
      disposition: `attachment; filename="${invoice.invoice.number}.pdf"`,
      length: bytes.length,
    });
  }

  @Get("invoices/:id")
  @Can("billing.read")
  async get(
    @CurrentPrincipal() staff: Principal,
    @Param("id", idParam()) id: string,
  ): Promise<InvoiceResponse> {
    return this.accounts.get(staff, id);
  }
}
