import type {
  InvoiceKind,
  PlatformCashFlow,
  PlatformFinancialBusiness,
  PlatformFinancialView,
  PlatformMonth,
} from "@hashinet/types";
import { PLATFORM_COST_KINDS } from "@hashinet/types";
import { BadRequestException, Injectable } from "@nestjs/common";
import { z } from "zod";
import { monthsBetween } from "../../books/money/flow.js";
import { monthKey } from "../../books/months/closed.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { apiError } from "../../core/http/error-envelope.js";
import { parseInput } from "../../core/http/validation.js";
import { businessDayOf, dateOf } from "../../core/time/business-day.js";
import { invoiceSummary, SETTLED_SELECT } from "../billing/invoice-state.js";
import { BILLING_STARTS } from "../billing/invoices.js";
import { estimateFees } from "../billing/month-fees.js";

const viewInput = z.object({
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "is a month, YYYY-MM")
    .nullable()
    .default(null),
});

/** What HashiNet bills, in the statement's order. */
const KINDS: InvoiceKind[] = ["monthly_fees", "onboarding", "site_slot"];

/** Amounts by key, added to. */
class Tally {
  private readonly sums = new Map<string, number>();
  add(key: string, n: number) {
    this.sums.set(key, (this.sums.get(key) ?? 0) + n);
  }
  of(key: string) {
    return this.sums.get(key) ?? 0;
  }
}
const at = (...parts: string[]) => parts.join(":");

/**
 * HashiNet's own books (Reports › Financial for the platform): read from its invoices, credit notes,
 * payments and costs, nothing entered here, and never a business's own books. A month's fees count in
 * the month they are for (the month in progress at its fee to date), a one-off charge in the month it
 * was issued, a credit note, a payment and a cost in the month each is dated. A void invoice was never
 * billed. HashiNet closes no months: an issued invoice is never changed, and a correction is a credit
 * note dated when it was issued.
 */
@Injectable()
export class PlatformFinancialService {
  constructor(private readonly db: PrismaService) {}

  async view(query: unknown, now = new Date()): Promise<PlatformFinancialView> {
    const input = parseInput(viewInput, query);
    const current = monthKey(businessDayOf(now));
    const first = monthKey(BILLING_STARTS);
    const months = monthsBetween(first, current);
    const before = (m: string) => months[months.indexOf(m) - 1] ?? null;
    const month = input.month ?? before(current) ?? current;
    if (!months.includes(month)) {
      throw new BadRequestException(
        apiError("VALIDATION_FAILED", "Check the highlighted fields.", {
          month: "is outside HashiNet's books",
        }),
      );
    }

    const [businesses, invoices, notes, payments, costs, runs] = await Promise.all([
      this.db.business.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
      this.db.invoice.findMany({
        include: {
          ...SETTLED_SELECT,
          business: { select: { name: true } },
          venue: { select: { name: true } },
        },
      }),
      this.db.creditNote.findMany({
        select: { businessId: true, amountTsh: true, issuedAt: true },
      }),
      this.db.billPayment.findMany({
        select: { businessId: true, amountTsh: true, receivedOn: true },
      }),
      this.db.platformCost.findMany({ select: { kind: true, amountTsh: true, occurredOn: true } }),
      this.db.invoiceRun.findMany({ select: { period: true } }),
    ]);

    // Billed, by business, kind and month; a void invoice was never billed.
    const billed = new Tally();
    const feesInvoiced = new Set<string>();
    for (const i of invoices) {
      if (i.voidedAt !== null) continue;
      const m =
        i.kind === "monthly_fees" && i.period !== null
          ? monthKey(dateOf(i.period))
          : monthKey(businessDayOf(i.issuedAt));
      if (i.kind === "monthly_fees") feesInvoiced.add(at(i.businessId, m));
      billed.add(at(i.businessId, i.kind, m), i.totalTsh);
    }
    // A month the run hasn't priced yet: each business's fee to date, as the run would price it.
    const run = new Set(runs.map((r) => monthKey(dateOf(r.period))));
    const toDate = months.filter((m) => !run.has(m));
    for (const m of toDate) {
      const fees = await Promise.all(
        businesses
          .filter((b) => !feesInvoiced.has(at(b.id, m)))
          .map(async (b) => {
            const venues = await estimateFees(this.db, b.id, `${m}-01`, now);
            return [b.id, [...venues.values()].reduce((s, n) => s + n, 0)] as const;
          }),
      );
      for (const [id, fee] of fees) billed.add(at(id, "monthly_fees", m), fee);
    }
    const credited = new Tally();
    for (const n of notes)
      credited.add(at(n.businessId, monthKey(businessDayOf(n.issuedAt))), n.amountTsh);
    const received = new Tally();
    for (const p of payments)
      received.add(at(p.businessId, monthKey(dateOf(p.receivedOn))), p.amountTsh);
    const spent = new Tally();
    const recorded = new Tally();
    for (const c of costs) {
      spent.add(at(c.kind, monthKey(dateOf(c.occurredOn))), c.amountTsh);
      recorded.add(monthKey(dateOf(c.occurredOn)), 1);
    }

    const ids = businesses.map((b) => b.id);
    const total = (f: (id: string) => number) => ids.reduce((s, id) => s + f(id), 0);
    const netOf = (id: string, m: string) =>
      KINDS.reduce((s, k) => s + billed.of(at(id, k, m)), 0) - credited.of(at(id, m));
    const monthOf = (m: string): PlatformMonth => {
      const billedTsh = (k: InvoiceKind) => total((id) => billed.of(at(id, k, m)));
      const gross = KINDS.reduce((s, k) => s + billedTsh(k), 0);
      const creditsTsh = total((id) => credited.of(at(id, m)));
      const costsTsh = PLATFORM_COST_KINDS.reduce((s, k) => s + spent.of(at(k, m)), 0);
      return {
        month: m,
        billed: KINDS.map((kind) => ({ kind, amountTsh: billedTsh(kind) })),
        creditsTsh,
        netTsh: gross - creditsTsh,
        costs: PLATFORM_COST_KINDS.map((kind) => ({ kind, amountTsh: spent.of(at(kind, m)) })),
        costsTsh,
        costCount: recorded.of(m),
        profitTsh: gross - creditsTsh - costsTsh,
        receivedTsh: total((id) => received.of(at(id, m))),
        feeToDate: toDate.includes(m),
      };
    };
    // The lines either month compared has, in the statement's order.
    const compared = (p: PlatformMonth, q: PlatformMonth | null): PlatformMonth => ({
      ...p,
      billed: p.billed.filter(
        (b) => b.amountTsh !== 0 || q?.billed.some((x) => x.kind === b.kind && x.amountTsh !== 0),
      ),
      costs: p.costs.filter(
        (c) => c.amountTsh !== 0 || q?.costs.some((x) => x.kind === c.kind && x.amountTsh !== 0),
      ),
    });
    const p = monthOf(month);
    const prior = before(month);
    const q = prior === null ? null : monthOf(prior);

    // What is owed now, from any month, as Billing's Due now and Overdue now count it.
    const owing = invoices
      .map((i) => ({ i, s: invoiceSummary(i, now) }))
      .filter(({ s }) => s.dueTsh > 0);
    const overdue = owing.filter(({ s }) => s.state === "overdue");
    const owedBy = new Tally();
    const lateBy = new Tally();
    for (const { i, s } of owing) owedBy.add(i.businessId, s.dueTsh);
    for (const { i, s } of overdue) lateBy.add(i.businessId, s.dueTsh);

    const rows: PlatformFinancialBusiness[] = businesses
      .map((b) => ({
        businessId: b.id,
        name: b.name,
        netTsh: netOf(b.id, month),
        paidTsh: received.of(at(b.id, month)),
        owedTsh: owedBy.of(b.id),
        overdueTsh: lateBy.of(b.id),
      }))
      .filter((r) => r.netTsh !== 0 || r.paidTsh !== 0 || r.owedTsh !== 0);
    const upTo = months.filter((m) => m <= month).map(monthOf);
    const flowOf = (list: PlatformMonth[]): PlatformCashFlow => {
      const receivedTsh = list.reduce((s, x) => s + x.receivedTsh, 0);
      const costsTsh = list.reduce((s, x) => s + x.costsTsh, 0);
      return { receivedTsh, costsTsh, changeTsh: receivedTsh - costsTsh };
    };

    return {
      month,
      months: [...months].reverse(),
      current,
      figures: compared(p, q),
      before: q === null ? null : compared(q, p),
      byMonth: months.map((m) => ({ month: m, profitTsh: monthOf(m).profitTsh })),
      owedNowTsh: total((id) => owedBy.of(id)),
      overdueNowTsh: total((id) => lateBy.of(id)),
      overdue: overdue
        .sort((x, y) => x.s.dueOn.localeCompare(y.s.dueOn))
        .map(({ i, s }) => ({
          businessId: i.businessId,
          business: i.business.name,
          kind: i.kind,
          period: i.period === null ? null : dateOf(i.period).slice(0, 7),
          venueName: i.kind === "monthly_fees" ? null : (i.venue?.name ?? null),
          amountTsh: s.dueTsh,
          dueOn: s.dueOn,
        })),
      businesses: rows,
      cashFlow: { since: first, month: flowOf([p]), sinceFigures: flowOf(upTo) },
    };
  }
}
