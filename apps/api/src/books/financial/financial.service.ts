import type {
  CostCategory,
  ExpenseLine,
  FinancialAttention,
  FinancialVenue,
  FinancialView,
  ProfitFigures,
} from "@hashinet/types";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { z } from "zod";
import { allows } from "../../core/access/policy.js";
import type { Principal } from "../../core/access/principal.js";
import { AuditLog } from "../../core/audit/audit-log.js";
import { PrismaService } from "../../core/database/prisma.service.js";
import { apiError } from "../../core/http/error-envelope.js";
import { parseInput } from "../../core/http/validation.js";
import { businessDayOf, dateOf, monthBefore, monthEnd } from "../../core/time/business-day.js";
import { lockBusiness } from "../../platform/billing/business-lock.js";
import { BILLING_STARTS } from "../../platform/billing/invoices.js";
import { estimateFees } from "../../platform/billing/month-fees.js";
import { cashHeld, type Held } from "../cash/held.js";
import { GROUP_OF } from "../expenses/costs.js";
import { ExpensesService } from "../expenses/expenses.service.js";
import { accountsOf } from "../money/accounts.js";
import { booksBegin, cashFlowOf, flowRecords, monthsBetween, sumFlows } from "../money/flow.js";
import { balanceOn } from "../money/ledger.js";
import { bookedFor, closedMonths, monthKey, monthWords } from "../months/closed.js";
import { statementsPdf } from "./statements-pdf.js";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const viewInput = z.object({
  month: z.string().regex(MONTH, "is a month, YYYY-MM").nullable().default(null),
  venue: z.uuid().nullable().default(null),
});
const monthParam = z.string().regex(MONTH, "is a month, YYYY-MM");

const businessOf = (staff: Principal): string => {
  if (staff.businessId === null) {
    throw new NotFoundException(apiError("NOT_FOUND", "The books are a business's own."));
  }
  return staff.businessId;
};
const invalid = (fields: Record<string, string>) =>
  new BadRequestException(apiError("VALIDATION_FAILED", "Check the highlighted fields.", fields));

/** The month before, YYYY-MM. */
const prior = (m: string) => monthKey(monthBefore(`${m}-01`));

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
const at = (venueId: string, month: string) => `${venueId}:${month}`;
/** Fees on an invoice line whose venue was removed: the whole business's. */
const BUSINESS = "business";
/** The cost categories in the statement's order: direct costs, overheads, finance, investment. */
const CATEGORIES = Object.keys(GROUP_OF) as CostCategory[];

/**
 * Reports › Financial (business-books.md): accounts for running the business, not tax accounts. Each
 * sale and cost counts in the month it is booked; a closed month keeps its figures, and a record dated
 * in it is booked in the open month, recorded late. Every figure is worked out from the records
 * (ADR-0021).
 */
@Injectable()
export class FinancialService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditLog,
    private readonly expenses: ExpensesService,
  ) {}

  async view(staff: Principal, query: unknown, now = new Date()): Promise<FinancialView> {
    const input = parseInput(viewInput, query);
    const businessId = businessOf(staff);
    const whole = staff.venueIds === null;
    const today = businessDayOf(now);
    const current = monthKey(today);
    const [lines, closed, { accounts, lines: ledger }, venues, invoices, runs] = await Promise.all([
      this.expenses.linesFor(staff, now),
      closedMonths(this.db, businessId),
      accountsOf(this.db, businessId, now),
      this.db.venue.findMany({
        where: {
          businessId,
          ...(whole ? {} : { id: { in: staff.venueIds ?? [] } }),
          ...(input.venue ? { AND: { id: input.venue } } : {}),
        },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      this.db.invoice.findMany({
        where: { businessId, kind: "monthly_fees" },
        include: { lines: true, creditNotes: { select: { amountTsh: true, issuedAt: true } } },
      }),
      this.db.invoiceRun.findMany({ select: { period: true } }),
    ]);
    const records = await flowRecords(this.db, businessId, closed);
    const since = booksBegin(
      accounts.map((a) => a.openingOn),
      lines,
      records,
      current,
    );
    const firstOpening = accounts.map((a) => a.openingOn).sort()[0] ?? null;
    const opensIn = firstOpening === null ? current : monthKey(firstOpening);
    const months = monthsBetween(since, current);
    const month = input.month ?? (months.includes(prior(current)) ? prior(current) : current);
    if (!months.includes(month)) throw invalid({ month: "is outside the books" });
    if (input.venue && venues.length === 0) throw invalid({ venue: "isn't one of your venues" });
    const venueIds = venues.map((v) => v.id);
    // Every venue in view: the business-wide costs, the cash flow and what it owns and owes show.
    const all = whole && input.venue === null;

    // Sales and refunds, venue by venue and month by month.
    const salesRows = await this.db.$queryRaw<
      { venue_id: string; month: string; sales: number; refunds: number }[]
    >`
      SELECT venue_id, month, SUM(sales)::int AS sales, SUM(refunds)::int AS refunds FROM (
        SELECT p.venue_id, to_char((p.paid_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date, 'YYYY-MM') AS month,
               p.amount_tsh AS sales, 0 AS refunds
        FROM payments p
        WHERE p.venue_id = ANY(${venueIds}::uuid[]) AND p.status = 'paid' AND p.paid_at IS NOT NULL
        UNION ALL
        SELECT r.venue_id, to_char((r.created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date, 'YYYY-MM'),
               0, r.amount_tsh
        FROM refunds r WHERE r.venue_id = ANY(${venueIds}::uuid[])
      ) s GROUP BY venue_id, month`;
    const sales = new Tally();
    const refunds = new Tally();
    for (const r of salesRows) {
      sales.add(at(r.venue_id, r.month), r.sales);
      refunds.add(at(r.venue_id, r.month), r.refunds);
    }

    // HashiNet's fees, venue by venue, in the month each invoice is booked, and each credit note's
    // share off them in the month it is booked (`BUSINESS` for a line whose venue is gone). A month not
    // invoiced yet has its fee to date, as the run would price it.
    const fees = new Tally();
    const feeToDate = new Set<string>();
    const feeInvoices = new Set(invoices.map((i) => i.number));
    for (const i of invoices) {
      if (i.period === null) continue;
      const total = i.lines.reduce((s, l) => s + l.amountTsh, 0);
      if (total <= 0) continue;
      const end = monthEnd(monthKey(dateOf(i.period)));
      const share = (amountTsh: number, issuedAt: Date) => {
        const booked = monthKey(bookedFor(closed, end, issuedAt));
        // Spread by running totals, so the shares add up to the amount to the shilling.
        let before = 0;
        let given = 0;
        for (const l of i.lines) {
          before += l.amountTsh;
          const upTo = Math.round((before * amountTsh) / total);
          fees.add(at(l.venueId ?? BUSINESS, booked), upTo - given);
          given = upTo;
        }
      };
      share(total, i.issuedAt);
      for (const c of i.creditNotes) share(-c.amountTsh, c.issuedAt);
      // A void takes back what is left, in the month it was voided: nothing, if that month was open.
      if (i.voidedAt !== null) {
        share(-(total - i.creditNotes.reduce((s, c) => s + c.amountTsh, 0)), i.voidedAt);
      }
    }
    const invoiced = new Set(
      invoices.flatMap((i) => (i.period ? [monthKey(dateOf(i.period))] : [])),
    );
    const run = new Set(runs.map((r) => monthKey(dateOf(r.period))));
    for (const m of months) {
      if (m < monthKey(BILLING_STARTS) || invoiced.has(m) || run.has(m)) continue;
      feeToDate.add(m);
      for (const [venueId, fee] of await estimateFees(this.db, businessId, `${m}-01`, now)) {
        fees.add(at(venueId, m), fee);
      }
    }

    // Costs booked in a month, investment apart; HashiNet's month fees come from `fees` above.
    const inView = (l: ExpenseLine) => all || (l.venue !== null && venueIds.includes(l.venue.id));
    const costLines = lines.filter(
      (l) =>
        l.group !== "investment" &&
        !(l.hashinet && feeInvoices.has(l.invoiceNo ?? "")) &&
        inView(l),
    );
    const inMonth = (l: ExpenseLine, m: string) => monthKey(l.bookedOn) === m;
    const profitOf = (
      m: string,
    ): Omit<ProfitFigures, "costs"> & {
      byCategory: Map<CostCategory, number>;
    } => {
      const salesTsh = venueIds.reduce((s, v) => s + sales.of(at(v, m)), 0);
      const refundsTsh = venueIds.reduce((s, v) => s + refunds.of(at(v, m)), 0);
      const byCategory = new Map<CostCategory, number>();
      for (const l of costLines.filter((x) => inMonth(x, m))) {
        byCategory.set(l.category, (byCategory.get(l.category) ?? 0) + l.amountTsh);
      }
      const fee =
        venueIds.reduce((s, v) => s + fees.of(at(v, m)), 0) + (all ? fees.of(at(BUSINESS, m)) : 0);
      if (fee !== 0) byCategory.set("hashinet_fees", (byCategory.get("hashinet_fees") ?? 0) + fee);
      const group = (g: string) =>
        [...byCategory].filter(([c]) => GROUP_OF[c] === g).reduce((s, [, n]) => s + n, 0);
      const netTsh = salesTsh - refundsTsh;
      const directTsh = group("direct");
      const overheadsTsh = group("overheads");
      const financeTsh = group("finance");
      return {
        month: m,
        salesTsh,
        refundsTsh,
        netTsh,
        byCategory,
        feeToDate: feeToDate.has(m),
        directTsh,
        grossTsh: netTsh - directTsh,
        overheadsTsh,
        operatingTsh: netTsh - directTsh - overheadsTsh,
        financeTsh,
        profitTsh: netTsh - directTsh - overheadsTsh - financeTsh,
      };
    };
    // The categories either month compared has, in the books' order.
    const figuresOf = (p: ReturnType<typeof profitOf>, q: ReturnType<typeof profitOf> | null) => {
      const { byCategory, ...rest } = p;
      return {
        ...rest,
        costs: CATEGORIES.filter(
          (c) => (byCategory.get(c) ?? 0) !== 0 || (q?.byCategory.get(c) ?? 0) !== 0,
        ).map((category) => ({
          category,
          group: GROUP_OF[category],
          amountTsh: byCategory.get(category) ?? 0,
        })),
      };
    };
    const p = profitOf(month);
    const before = months.includes(prior(month)) ? profitOf(prior(month)) : null;

    const venueRows: FinancialVenue[] = venues.map((v) => {
      const salesTsh = sales.of(at(v.id, month)) - refunds.of(at(v.id, month));
      const costsTsh =
        costLines
          .filter((l) => l.venue?.id === v.id && inMonth(l, month))
          .reduce((s, l) => s + l.amountTsh, 0) + fees.of(at(v.id, month));
      return { id: v.id, name: v.name, salesTsh, costsTsh, profitTsh: salesTsh - costsTsh };
    });
    const sharedTsh = all
      ? costLines
          .filter((l) => l.venue === null && inMonth(l, month))
          .reduce((s, l) => s + l.amountTsh, fees.of(at(BUSINESS, month)))
      : null;

    // What each person holds in cash: the whole business's, for handovers and what it owns.
    const held = all ? await cashHeld(this.db, businessId) : null;
    const attention: FinancialAttention[] = [
      ...(p.profitTsh < 0 ? [{ kind: "loss" as const, amountTsh: -p.profitTsh }] : []),
      // A venue manager's bills are their venues'; what HashiNet bills is the owner's to pay.
      ...lines
        .filter((l) => l.leftTsh > 0 && inView(l) && (whole || !l.hashinet))
        .map(
          (l): FinancialAttention => ({
            kind: "owed",
            amountTsh: l.leftTsh,
            to: l.owedTo ?? "",
            what: l.what,
            dueOn: l.dueOn,
            overdue: l.status === "overdue",
          }),
        ),
      ...(await this.cashAttention(businessId, held, venueIds)),
    ];

    const flowOf = cashFlowOf(lines, records);
    const upTo = months.filter((m) => m <= month);
    const cashFlow = all
      ? {
          month: flowOf(month),
          since,
          sinceFigures: sumFlows(upTo.map(flowOf)),
          monthEnds: months.map((m) => ({
            month: m,
            inAccountsTsh: accounts.reduce(
              (s, a) => s + balanceOn(a, ledger, m === current ? today : monthEnd(m)),
              0,
            ),
          })),
        }
      : null;

    let owns: FinancialView["owns"] = null;
    if (held !== null) {
      const loans = await this.db.moneyMove.findMany({
        where: { businessId, kind: { in: ["loan", "repayment"] } },
        select: { kind: true, amountTsh: true },
      });
      const inAccountsTsh = accounts.reduce((s, a) => s + a.balanceTsh, 0);
      const inHandsTsh = [...held.values()].reduce((s, h) => s + h.heldTsh, 0);
      const equipmentTsh = lines
        .filter((l) => l.group === "investment")
        .reduce((s, l) => s + l.amountTsh, 0);
      const billsTsh = lines.reduce((s, l) => s + l.leftTsh, 0);
      const loansTsh = loans.reduce(
        (s, m) => s + (m.kind === "loan" ? m.amountTsh : -m.amountTsh),
        0,
      );
      const ownsTsh = inAccountsTsh + inHandsTsh + equipmentTsh;
      const owesTsh = billsTsh + loansTsh;
      owns = {
        inAccountsTsh,
        accounts: accounts.map((a) => a.name),
        inHandsTsh,
        equipmentTsh,
        billsTsh,
        loansTsh,
        ownsTsh,
        owesTsh,
        worthTsh: ownsTsh - owesTsh,
      };
    }

    return {
      month,
      months: [...months].reverse(),
      current,
      figures: figuresOf(p, before),
      before: before ? figuresOf(before, p) : null,
      byMonth: months.map((m) => ({ month: m, profitTsh: profitOf(m).profitTsh })),
      attention,
      venues: venueRows,
      sharedTsh,
      cashFlow,
      owns,
      // A month can be closed from the first account's opening, once it is over.
      closes: whole
        ? months
            .filter((m) => m < current && m >= opensIn)
            .reverse()
            .map((m) => ({
              month: m,
              closed: closed.has(m),
              // Reopening it reopens these: it and every later closed month.
              reopens: closed.has(m) ? [...closed.keys()].filter((c) => c >= m).sort() : [],
              unchecked: accounts
                .filter((a) => a.checkedTo === null || a.checkedTo < monthEnd(m))
                .map((a) => a.name),
            }))
        : null,
      canClose: whole && allows(staff.role, "month.close"),
      canReopen: whole && allows(staff.role, "month.reopen"),
    };
  }

  /** The month's statements as a PDF for the bank, for the whole business, and its file name. */
  async statements(
    staff: Principal,
    query: unknown,
    now = new Date(),
  ): Promise<{ bytes: Buffer; name: string }> {
    const { month } = parseInput(viewInput.pick({ month: true }), query);
    const view = await this.view(staff, { month }, now);
    const business = await this.db.business.findUniqueOrThrow({
      where: { id: businessOf(staff) },
      select: { name: true, area: true, region: true },
    });
    return {
      bytes: await statementsPdf(view, business, businessDayOf(now)),
      name: `${business.name.replace(/[^\p{L}\p{N} ]/gu, "")} ${view.month}.pdf`,
    };
  }

  /** Costs from cash waiting for approval at the venues in view; with every venue, the cash in hands. */
  /** Cash costs waiting for approval, and, for the whole business (`held`), cash to hand over. */
  private async cashAttention(
    businessId: string,
    held: Map<string, Held> | null,
    venueIds: string[],
  ): Promise<FinancialAttention[]> {
    const waiting = await this.db.expense.findMany({
      where: {
        businessId,
        paid: "cash",
        approvedAt: null,
        voidedAt: null,
        correctedBy: null,
        ...(held !== null ? {} : { venueId: { in: venueIds } }),
      },
      select: {
        amountTsh: true,
        what: true,
        heldBy: { select: { user: { select: { name: true } } } },
      },
    });
    const approvals = waiting.map(
      (e): FinancialAttention => ({
        kind: "approve",
        amountTsh: e.amountTsh,
        who: e.heldBy?.user.name ?? "Someone who left",
        what: e.what,
      }),
    );
    if (held === null) return approvals;
    const people = await this.db.membership.findMany({
      where: { id: { in: [...held.keys()] } },
      select: { id: true, user: { select: { name: true } } },
    });
    const cash = people.flatMap((m): FinancialAttention[] => {
      const h = held.get(m.id);
      return h && h.heldTsh > 0 ? [{ kind: "cash", amountTsh: h.heldTsh, who: m.user.name }] : [];
    });
    return [...cash, ...approvals];
  }

  /** Close a month: its figures stay as they were; a record dated in it is booked in the open month. */
  async close(staff: Principal, month: string, now = new Date()): Promise<void> {
    const m = parseInput(monthParam, month);
    const businessId = businessOf(staff);
    if (m >= monthKey(businessDayOf(now))) {
      throw invalid({ month: "is not over yet" });
    }
    await this.db.$transaction(async (tx) => {
      await lockBusiness(tx, businessId);
      if ((await closedMonths(tx, businessId)).has(m)) {
        throw new ConflictException(apiError("CONFLICT", `${monthWords(m)} is closed already.`));
      }
      // The books begin with the first account's opening balance.
      const first = await tx.moneyAccount.findFirst({
        where: { businessId },
        orderBy: { openingOn: "asc" },
        select: { openingOn: true },
      });
      if (first === null || m < monthKey(dateOf(first.openingOn))) {
        throw new ConflictException(
          apiError(
            "CONFLICT",
            `${monthWords(m)} is before the first account's opening balance: there is nothing to close.`,
          ),
        );
      }
      // Its HashiNet fees are what the monthly run priced, never the estimate it carried before.
      const priced =
        m < monthKey(BILLING_STARTS) ||
        (await tx.invoiceRun.findUnique({ where: { period: new Date(`${m}-01T00:00:00Z`) } })) !==
          null;
      if (!priced) {
        throw new ConflictException(
          apiError(
            "CONFLICT",
            `HashiNet's fees for ${monthWords(m)} aren't invoiced yet: close it once they are.`,
          ),
        );
      }
      const row = await tx.monthClose.create({
        data: {
          businessId,
          month: new Date(`${m}-01T00:00:00Z`),
          closedById: staff.membershipId,
          closedAt: now,
        },
      });
      await this.audit.record(
        staff,
        {
          action: "month.close",
          businessId,
          venueId: null,
          target: { type: "month_close", id: row.id },
          change: { before: {}, after: { month: monthWords(m) } },
        },
        tx,
      );
    });
  }

  /** Reopen a month (the owner's): records dated in it are booked in it again from now. */
  async reopen(staff: Principal, month: string): Promise<void> {
    const m = parseInput(monthParam, month);
    const businessId = businessOf(staff);
    await this.db.$transaction(async (tx) => {
      await lockBusiness(tx, businessId);
      const row = await tx.monthClose.findFirst({
        where: { businessId, month: new Date(`${m}-01T00:00:00Z`) },
      });
      if (!row) {
        throw new ConflictException(apiError("CONFLICT", `${monthWords(m)} is open.`));
      }
      // What was booked late out of it is booked in a later month: reopening it reopens every later
      // closed month too, as accounting systems do, so no closed month moves; each is closed again.
      const reopened = await tx.monthClose.findMany({
        where: { businessId, month: { gte: row.month } },
        orderBy: { month: "asc" },
      });
      await tx.monthClose.deleteMany({ where: { id: { in: reopened.map((c) => c.id) } } });
      for (const c of reopened) {
        await this.audit.record(
          staff,
          {
            action: "month.reopen",
            businessId,
            venueId: null,
            target: { type: "month_close", id: c.id },
            change: { before: { month: monthWords(monthKey(dateOf(c.month))) }, after: {} },
          },
          tx,
        );
      }
    });
  }
}
