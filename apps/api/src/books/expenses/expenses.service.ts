import {
  EXPENSE_CATEGORIES,
  EXPENSE_PAID,
  type ExpenseLine,
  type ExpenseList,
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
import { oneLine, optionalLine, parseInput, shillings } from "../../core/http/validation.js";
import { businessDayOf, dateOf, monthBefore } from "../../core/time/business-day.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { lockBusiness } from "../../platform/billing/business-lock.js";
import { tsh } from "../../platform/billing/invoice-emails.js";
import { INVOICE_INCLUDE } from "../../platform/billing/invoice-record.js";
import { IssuesService } from "../../platform/issues/issues.service.js";
import { freeOf, heldBy } from "../cash/held.js";
import { receiptRoute } from "../cash/receipts.js";
import { bookedFor, bookOn, booksDay, closedMonths, monthKey } from "../months/closed.js";
import { GROUP_OF, hashinetLines } from "./costs.js";

const expenseInput = z
  .object({
    what: oneLine(160).min(1, "is required"),
    category: z.enum(EXPENSE_CATEGORIES, "choose a category"),
    /** Null: the whole business. */
    venueId: z.uuid().nullable(),
    amountTsh: shillings(),
    on: booksDay,
    paid: z.enum(EXPENSE_PAID),
    accountId: z.uuid().nullable().default(null),
    owedTo: optionalLine(120),
    invoiceNo: optionalLine(60),
    dueOn: booksDay.nullable().default(null),
  })
  .superRefine((e, ctx) => {
    if (e.paid === "business" && e.accountId === null) {
      ctx.addIssue({ code: "custom", path: ["accountId"], message: "choose an account" });
    }
    if (e.paid === "owed" && e.owedTo === null) {
      ctx.addIssue({ code: "custom", path: ["owedTo"], message: "is required" });
    }
  });

const correctInput = z.object({
  what: oneLine(160).min(1, "is required"),
  category: z.enum(EXPENSE_CATEGORIES, "choose a category"),
  venueId: z.uuid().nullable(),
  amountTsh: shillings(),
  reason: oneLine(240).min(1, "is required"),
});

const voidInput = z.object({ reason: oneLine(240).min(1, "is required") });

const payInput = z.object({
  amountTsh: shillings(),
  on: booksDay,
  reference: optionalLine(80),
  accountId: z.uuid("choose an account"),
});

const listQuery = z.object({
  /** YYYY-MM; empty for every month. */
  month: z
    .string()
    .regex(/^(\d{4}-\d{2})?$/)
    .default(""),
  /** A venue's id, `business` for the whole business, or empty for all. */
  venue: z.string().default(""),
  status: z.enum(["", "paid", "due", "overdue", "credited", "void", "investment"]).default(""),
  q: z.string().trim().max(80).default(""),
  /** Only the bills still owed, oldest due first (Bills to pay). */
  owed: z.enum(["", "true"]).default(""),
});

const invalid = (fields: Record<string, string>) =>
  new BadRequestException(apiError("VALIDATION_FAILED", "Check the highlighted fields.", fields));
const notFound = () => new NotFoundException(apiError("NOT_FOUND", "There is no such expense."));

const businessOf = (staff: Principal): string => {
  if (staff.businessId === null) {
    throw new NotFoundException(apiError("NOT_FOUND", "Expenses are a business's own."));
  }
  return staff.businessId;
};

/** Whether a row is at the reader's venues: a venue manager reaches only theirs, never the whole business's. */
const reaches = (staff: Principal, venueId: string | null) =>
  staff.venueIds === null || (venueId !== null && staff.venueIds.includes(venueId));

const ROW_INCLUDE = {
  venue: { select: { id: true, name: true } },
  account: { select: { name: true } },
  recordedBy: { select: { user: { select: { name: true } } } },
  owedToMember: { select: { user: { select: { name: true } } } },
  heldBy: { select: { user: { select: { name: true } } } },
  writtenOff: { select: { id: true } },
  charges: { select: { id: true } },
} as const satisfies Prisma.ExpenseInclude;
type Row = Prisma.ExpenseGetPayload<{ include: typeof ROW_INCLUDE }>;
type PaymentRow = Prisma.ExpensePaymentGetPayload<{
  include: { account: { select: { name: true } } };
}>;

/** The first row of a correction chain: the bill its payments hang on. */
const firstOf = (row: { id: string; firstId: string | null }) => row.firstId ?? row.id;

/** Where its money came from: its account, someone's own pocket, or the account that paid the bill off. */
function paidFromOf(
  row: Row,
  payer: string | null,
  lastPayment: PaymentRow | null,
): ExpenseLine["paidFrom"] {
  if (row.paid === "business" && row.account) return { kind: "account", name: row.account.name };
  if (row.paid === "own_money") return { kind: "own_money", who: payer };
  if (row.paid === "cash") {
    return {
      kind: "cash",
      who: row.heldBy?.user.name ?? "",
      receipt: row.receiptKey === null ? null : receiptRoute(row.id),
      selfApproved: row.approvedById !== null && row.approvedById === row.heldById,
    };
  }
  return lastPayment ? { kind: "account", name: lastPayment.account.name } : null;
}

/**
 * One expense as the reader sees it. `payer` is whoever paid it with their own money: the first row's
 * recorder, whoever corrected it since.
 */
function lineOf(row: Row, paid: PaymentRow[], payer: string | null, today: string): ExpenseLine {
  const paidTsh = paid.reduce((sum, p) => sum + p.amountTsh, 0);
  const owed = row.paid === "owed";
  const leftTsh = owed ? Math.max(0, row.amountTsh - paidTsh) : 0;
  const dueOn = row.dueOn === null ? null : dateOf(row.dueOn);
  const paidFrom = paidFromOf(row, payer, leftTsh === 0 ? (paid.at(-1) ?? null) : null);
  return {
    id: row.id,
    on: dateOf(row.on),
    bookedOn: dateOf(row.bookedOn),
    recordedLate: monthKey(dateOf(row.bookedOn)) !== monthKey(dateOf(row.on)),
    what: row.what,
    category: row.category,
    group: GROUP_OF[row.category],
    venue: row.venue,
    amountTsh: row.amountTsh,
    leftTsh,
    status: leftTsh === 0 ? "paid" : dueOn !== null && dueOn < today ? "overdue" : "due",
    paidFrom,
    owedTo: row.owedToMember?.user.name ?? row.owedTo,
    invoiceNo: row.invoiceNo,
    dueOn,
    hashinet: false,
    // Correct and Void: not for what settles a handover or explains a statement. In a closed month they
    // are booked in the open one (`bookedLines`).
    fixable: row.writtenOff === null && row.charges === null,
    voidable: row.writtenOff === null && row.charges === null && paid.length === 0,
    corrected: row.reason,
    payments: paid.map((p) => ({
      on: dateOf(p.on),
      bookedOn: dateOf(p.bookedOn),
      amountTsh: p.amountTsh,
      account: p.account.name,
      reference: p.reference,
    })),
  };
}

/**
 * An expense's lines in the months they are booked in. Its correction chain (`rows`, oldest first, the
 * current row last) is read as states: each correction is booked when it was made, in its month unless
 * that month was closed by then, and a void is a last state of nothing. Within one month only the last
 * state counts, so an expense whose changes all fall in one month is its current line alone, or nothing
 * once void. Across months, a closed month keeps the state it was closed with, and the next month takes
 * it back and books what followed: a closed month's figures never move.
 */
function bookedLines(rows: Row[], current: ExpenseLine, closed: Map<string, Date>): ExpenseLine[] {
  const head = rows[rows.length - 1];
  const first = rows[0];
  if (head === undefined || first === undefined) return [];
  const states: { row: Row | null; on: string }[] = [];
  let booked = dateOf(first.bookedOn);
  rows.forEach((row, i) => {
    if (i > 0) booked = bookedFor(closed, booked, row.createdAt);
    states.push({ row, on: booked });
  });
  if (head.voidedAt !== null)
    states.push({ row: null, on: bookedFor(closed, booked, head.voidedAt) });
  // The last state of each month.
  const months = states.filter((st, i) => monthKey(st.on) !== monthKey(states[i + 1]?.on ?? ""));
  const asBooked = (row: Row, on: string, id: string, what: string, sign: 1 | -1): ExpenseLine => ({
    ...current,
    id,
    bookedOn: on,
    recordedLate: monthKey(on) !== monthKey(current.on),
    what,
    category: row.category,
    group: GROUP_OF[row.category],
    venue: row.venue,
    amountTsh: sign * row.amountTsh,
    leftTsh: 0,
    // Its own state, never the current row's: a void or a change of how it was paid since doesn't
    // change what the month it is booked in paid.
    status: row.paid === "owed" ? "due" : "paid",
    // A bill's money is in its payments, on its current line; these lines move only its cost.
    paidFrom: row.paid === "owed" ? null : current.paidFrom,
    fixable: false,
    voidable: false,
    corrected: row.reason,
    payments: [],
  });
  // A bill's payments stay with the line booked in their month, so the cash flow keeps their kind.
  const paidIn = (from: string, to: string | null) =>
    current.payments.filter(
      (p) =>
        monthKey(p.bookedOn) >= monthKey(from) &&
        (to === null || monthKey(p.bookedOn) < monthKey(to)),
    );
  return months.flatMap((st, i) => {
    const next = months[i + 1] ?? null;
    if (st.row === null) return [];
    const isCurrent = next === null;
    const line = isCurrent
      ? {
          ...current,
          bookedOn: st.on,
          recordedLate: monthKey(st.on) !== monthKey(current.on),
          payments: months.length > 1 ? paidIn(st.on, null) : current.payments,
        }
      : {
          ...asBooked(st.row, st.on, `${current.id}~${i}`, st.row.what, 1),
          payments: paidIn(i === 0 ? "0000-01" : st.on, next.on),
        };
    return next === null
      ? [line]
      : [
          line,
          asBooked(
            st.row,
            next.on,
            `${current.id}~${i}r`,
            `${st.row.what}, reversed (recorded late)`,
            -1,
          ),
        ];
  });
}

/**
 * Finance › Expenses and the bills a business owes (business-books.md, B2). An expense is recorded with
 * how it was paid; a bill is paid in parts from an account; a mistake is corrected by a new row or voided,
 * never edited. HashiNet's own invoices enter by themselves, derived from billing. A venue manager reaches
 * their venues' alone.
 */
@Injectable()
export class ExpensesService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditLog,
    private readonly issues: IssuesService,
  ) {}

  /** Every current line in the reader's reach, HashiNet's invoices among them; Cash and loans reads them. */
  async linesFor(staff: Principal, now: Date): Promise<ExpenseLine[]> {
    const businessId = businessOf(staff);
    const today = businessDayOf(now);
    const [rows, invoices, closed] = await Promise.all([
      this.db.expense.findMany({
        // A cost from someone's cash counts once approved; until then it waits in Cash.
        // Void ones too, and at every venue: what a closed month holds of them stays in it.
        where: {
          businessId,
          correctedBy: null,
          OR: [{ paid: { not: "cash" } }, { approvedAt: { not: null } }],
        },
        include: ROW_INCLUDE,
      }),
      // Void ones too: one voided after its month was closed stays in that month.
      this.db.invoice.findMany({ where: { businessId }, include: INVOICE_INCLUDE }),
      closedMonths(this.db, businessId),
    ]);
    const ownMoney = rows.filter((r) => r.paid === "own_money");
    const [payments, firsts, earlier] = await Promise.all([
      this.db.expensePayment.findMany({
        where: { expenseId: { in: rows.map(firstOf) } },
        include: { account: { select: { name: true } } },
        orderBy: [{ on: "asc" }, { createdAt: "asc" }],
      }),
      this.db.expense.findMany({
        where: { id: { in: ownMoney.map(firstOf) } },
        select: { id: true, recordedBy: { select: { user: { select: { name: true } } } } },
      }),
      // The rows each current one corrected, oldest first.
      this.db.expense.findMany({
        where: {
          businessId,
          correctedBy: { isNot: null },
          OR: [{ id: { in: rows.map(firstOf) } }, { firstId: { in: rows.map(firstOf) } }],
        },
        include: ROW_INCLUDE,
        orderBy: { createdAt: "asc" },
      }),
    ]);
    // Null once the person who paid has left and their membership is gone; the web says so.
    const payerOf = (r: Row) =>
      firsts.find((f) => f.id === firstOf(r))?.recordedBy?.user.name ?? null;
    const entered = rows
      .flatMap((r) => {
        const current = lineOf(
          r,
          payments.filter((p) => p.expenseId === firstOf(r)),
          r.paid === "own_money" ? payerOf(r) : null,
          today,
        );
        const chain = [...earlier.filter((e) => firstOf(e) === firstOf(r)), r];
        return bookedLines(
          chain,
          r.voidedAt === null
            ? current
            : { ...current, status: "void", leftTsh: 0, fixable: false, voidable: false },
          closed,
        );
      })
      .filter((l) => reaches(staff, l.venue === null ? null : l.venue.id));
    const hashinet = invoices
      .flatMap((i) => hashinetLines(i, closed, now))
      .filter((l) => reaches(staff, l.venue === null ? null : l.venue.id));
    // In the month each is booked, as Reports › Financial counts it; a record dated in a closed month
    // is booked in the open one, recorded late.
    return [...entered, ...hashinet].sort(
      (a, b) =>
        b.bookedOn.localeCompare(a.bookedOn) ||
        b.on.localeCompare(a.on) ||
        b.id.localeCompare(a.id),
    );
  }

  async list(staff: Principal, query: unknown): Promise<ExpenseList> {
    const q = parseInput(listQuery, query);
    const now = new Date();
    const every = await this.linesFor(staff, now);
    // The figures follow the venue in view, as the lines do; month, status and words narrow only the lines.
    const all = every.filter(
      (l) => !q.venue || (q.venue === "business" ? l.venue === null : l.venue?.id === q.venue),
    );
    // Unasked, the last whole month, as the prototype reads it: its HashiNet fees are invoiced by then.
    const month = q.month || monthBefore(businessDayOf(now)).slice(0, 7);
    const inMonth = all.filter((l) => l.bookedOn.startsWith(month) && l.group !== "investment");
    const owed = all.filter((l) => l.leftTsh > 0);
    const figures = {
      costsTsh: inMonth.reduce((sum, l) => sum + l.amountTsh, 0),
      hashinetFeesTsh: inMonth
        .filter((l) => l.category === "hashinet_fees")
        .reduce((sum, l) => sum + l.amountTsh, 0),
      owedTsh: owed.reduce((sum, l) => sum + l.leftTsh, 0),
      owedBills: owed.length,
      overdueBills: owed.filter((l) => l.status === "overdue").length,
      investedTsh: all
        .filter((l) => l.group === "investment")
        .reduce((sum, l) => sum + l.amountTsh, 0),
    };
    const words = q.q.toLowerCase();
    // A bill's lines as booked in an earlier month keep its state then, but only its current line owes.
    const owes = (l: ExpenseLine) =>
      (l.status === "due" || l.status === "overdue") === l.leftTsh > 0;
    const shown = all.filter(
      (l) =>
        (!q.month || l.bookedOn.startsWith(q.month)) &&
        (!q.status ||
          (q.status === "investment"
            ? l.group === "investment"
            : l.status === q.status && owes(l))) &&
        (!words ||
          [l.what, l.owedTo ?? "", l.invoiceNo ?? ""].join(" ").toLowerCase().includes(words)),
    );
    const lines =
      q.owed === "true"
        ? shown
            .filter((l) => l.leftTsh > 0 && !l.hashinet)
            .sort((a, b) => (a.dueOn ?? "9").localeCompare(b.dueOn ?? "9"))
        : shown;
    return {
      month,
      figures,
      months: [...new Set(every.map((l) => l.bookedOn.slice(0, 7)))].sort().reverse(),
      lines,
    };
  }

  /** The venue an expense is for, at the reader's reach and in their business. */
  private async venueFor(
    tx: Prisma.TransactionClient,
    staff: Principal,
    businessId: string,
    venueId: string | null,
  ) {
    if (venueId === null) {
      if (staff.venueIds !== null) throw invalid({ venueId: "choose one of your venues" });
      return;
    }
    const venue = await tx.venue.findFirst({ where: { id: venueId, businessId } });
    if (!venue || !reaches(staff, venueId)) throw invalid({ venueId: "isn't one of your venues" });
  }

  private async accountFor(tx: Prisma.TransactionClient, businessId: string, accountId: string) {
    const account = await tx.moneyAccount.findFirst({ where: { id: accountId, businessId } });
    if (!account) throw invalid({ accountId: "isn't one of the business's accounts" });
    return account;
  }

  async add(staff: Principal, body: unknown, now = new Date()): Promise<void> {
    const input = parseInput(expenseInput, body);
    const businessId = businessOf(staff);
    if (input.on > businessDayOf(now)) throw invalid({ on: "can't be in the future" });
    // The owner's own money is capital put in, then paid out; anyone else who paid it themselves is
    // owed it back by the business, whatever was sent.
    const ownPocket = input.paid === "own_money" && staff.role !== "owner";
    const paid = ownPocket ? "owed" : input.paid;
    await this.db.$transaction(async (tx) => {
      await lockBusiness(tx, businessId);
      await this.venueFor(tx, staff, businessId, input.venueId);
      const account =
        paid === "business" && input.accountId !== null
          ? await this.accountFor(tx, businessId, input.accountId)
          : null;
      const on = new Date(`${input.on}T00:00:00Z`);
      const booked = bookOn(await closedMonths(tx, businessId), input.on, businessDayOf(now));
      const expense = await tx.expense.create({
        data: {
          businessId,
          venueId: input.venueId,
          what: input.what,
          category: input.category,
          amountTsh: input.amountTsh,
          on,
          bookedOn: new Date(`${booked}T00:00:00Z`),
          paid,
          accountId: account?.id ?? null,
          owedTo: ownPocket ? staff.name : paid === "owed" ? input.owedTo : null,
          owedToId: ownPocket ? staff.membershipId : null,
          invoiceNo: paid === "owed" && !ownPocket ? input.invoiceNo : null,
          dueOn:
            paid === "owed" && !ownPocket && input.dueOn !== null
              ? new Date(`${input.dueOn}T00:00:00Z`)
              : null,
          recordedById: staff.membershipId,
        },
      });
      await this.audit.record(
        staff,
        {
          action: "expense.create",
          businessId,
          venueId: input.venueId,
          target: { type: "expense", id: expense.id },
          change: {
            before: {},
            after: {
              what: input.what,
              category: input.category,
              amountTsh: input.amountTsh,
              on: input.on,
              paid,
              ...(account ? { account: account.name } : {}),
              // The supplier owed; a person paid back with their own money is no name for the log.
              ...(expense.owedToId === null && expense.owedTo ? { owedTo: expense.owedTo } : {}),
            },
          },
        },
        tx,
      );
    });
  }

  /** A current expense the reader reaches, entered (never one of HashiNet's), with what was paid on it. */
  private async current(tx: Prisma.TransactionClient, staff: Principal, id: string) {
    const businessId = businessOf(staff);
    const row = await tx.expense.findFirst({
      where: { id, businessId },
      include: {
        correctedBy: { select: { id: true } },
        writtenOff: { select: { id: true } },
        charges: { select: { id: true } },
      },
    });
    if (!row || !reaches(staff, row.venueId)) throw notFound();
    if (row.paid === "cash" && row.approvedAt === null) {
      throw new ConflictException(apiError("CONFLICT", "It is waiting for approval."));
    }
    // A short handover's write-off stands with the handover it settled.
    if (row.writtenOff !== null) {
      throw new ConflictException(apiError("CONFLICT", "It settles a short handover."));
    }
    // Charges recorded from a statement check stand with the check they explained.
    if (row.charges !== null) {
      throw new ConflictException(apiError("CONFLICT", "It explains a statement check."));
    }
    if (row.voidedAt !== null) {
      throw new ConflictException(apiError("CONFLICT", "It is void."));
    }
    if (row.correctedBy !== null) {
      throw new ConflictException(apiError("CONFLICT", "It was corrected: open the newer one."));
    }
    const paid = await tx.expensePayment.findMany({
      where: { expenseId: firstOf(row) },
      select: { amountTsh: true },
    });
    return {
      row,
      businessId,
      paidTsh: paid.reduce((sum, p) => sum + p.amountTsh, 0),
      payments: paid.length,
    };
  }

  async correct(staff: Principal, id: string, body: unknown): Promise<void> {
    const input = parseInput(correctInput, body);
    await this.db.$transaction(async (tx) => {
      await lockBusiness(tx, businessOf(staff));
      const { row, businessId, paidTsh } = await this.current(tx, staff, id);
      await this.venueFor(tx, staff, businessId, input.venueId);
      if (input.amountTsh < paidTsh) {
        throw invalid({ amountTsh: `can't be below what was paid on it` });
      }
      // Raised above the petty-cash limit, its new amount is approved by whoever corrects it.
      let reapproved = false;
      // Paid from someone's cash, a higher amount takes more of it: they must hold it.
      if (row.paid === "cash" && row.heldById !== null && input.amountTsh > row.amountTsh) {
        const free = freeOf(await heldBy(tx, businessId, row.heldById));
        if (input.amountTsh - row.amountTsh > free) {
          throw invalid({
            amountTsh: `is more than its payer holds: ${tsh(Math.max(0, free))} more`,
          });
        }
        // Above the petty-cash limit it needs approval, as paying it would have: whoever corrects it
        // approves the new amount, so they must be one who approves, and never its payer for their own
        // cash (the owner aside).
        const { pettyLimitTsh } = await tx.business.findUniqueOrThrow({
          where: { id: businessId },
          select: { pettyLimitTsh: true },
        });
        if (
          input.amountTsh > pettyLimitTsh &&
          (!allows(staff.role, "cash.approve") ||
            (row.heldById === staff.membershipId && staff.role !== "owner"))
        ) {
          throw invalid({
            amountTsh: `is above the ${tsh(pettyLimitTsh)} limit: someone else corrects it`,
          });
        }
        reapproved = input.amountTsh > pettyLimitTsh;
      }
      const fixed = await tx.expense.create({
        data: {
          businessId,
          venueId: input.venueId,
          what: input.what,
          category: input.category,
          amountTsh: input.amountTsh,
          on: row.on,
          bookedOn: row.bookedOn,
          paid: row.paid,
          accountId: row.accountId,
          owedTo: row.owedTo,
          owedToId: row.owedToId,
          invoiceNo: row.invoiceNo,
          dueOn: row.dueOn,
          heldById: row.heldById,
          receiptKey: row.receiptKey,
          approvedAt: reapproved ? new Date() : row.approvedAt,
          approvedById: reapproved ? staff.membershipId : row.approvedById,
          recordedById: staff.membershipId,
          correctsId: row.id,
          firstId: firstOf(row),
          reason: input.reason,
        },
      });
      await this.audit.record(
        staff,
        {
          action: "expense.correct",
          businessId,
          venueId: input.venueId,
          target: { type: "expense", id: fixed.id },
          change: {
            before: {
              what: row.what,
              category: row.category,
              venueId: row.venueId,
              amountTsh: row.amountTsh,
            },
            after: {
              what: input.what,
              category: input.category,
              venueId: input.venueId,
              amountTsh: input.amountTsh,
              reason: input.reason,
            },
          },
        },
        tx,
      );
      // Corrected down to what was paid, a bill is owed no more: its issue closes now.
      if (row.paid === "owed" && input.amountTsh === paidTsh) {
        await this.issues.resolve(
          { scope: "business", businessId },
          `bill:${firstOf(row)}`,
          { reason: "paid" },
          tx,
        );
      }
    });
  }

  async void(staff: Principal, id: string, body: unknown): Promise<void> {
    const input = parseInput(voidInput, body);
    await this.db.$transaction(async (tx) => {
      await lockBusiness(tx, businessOf(staff));
      const { row, businessId, payments } = await this.current(tx, staff, id);
      // Money paid out on it would then stand against nothing: correct it instead.
      if (payments > 0) {
        throw new ConflictException(
          apiError("CONFLICT", "Payments were recorded on it: correct it instead."),
        );
      }
      await tx.expense.update({
        where: { id: row.id },
        data: { voidedAt: new Date(), voidedById: staff.membershipId, voidReason: input.reason },
      });
      // A void bill is owed no more: its issue closes.
      await this.issues.resolve(
        { scope: "business", businessId },
        `bill:${firstOf(row)}`,
        { reason: "void" },
        tx,
      );
      await this.audit.record(
        staff,
        {
          action: "expense.void",
          businessId,
          venueId: row.venueId,
          target: { type: "expense", id: row.id },
          change: {
            before: { what: row.what, amountTsh: row.amountTsh },
            after: { reason: input.reason },
          },
        },
        tx,
      );
    });
  }

  /** A payment on a bill, a part or all of what is left, from one of the business's accounts. */
  async pay(staff: Principal, id: string, body: unknown, now = new Date()): Promise<void> {
    const input = parseInput(payInput, body);
    if (input.on > businessDayOf(now)) throw invalid({ on: "can't be in the future" });
    await this.db.$transaction(async (tx) => {
      await lockBusiness(tx, businessOf(staff));
      const { row, businessId, paidTsh } = await this.current(tx, staff, id);
      if (row.paid !== "owed") throw new ConflictException(apiError("CONFLICT", "It is paid."));
      const left = row.amountTsh - paidTsh;
      if (left <= 0) throw new ConflictException(apiError("CONFLICT", "It is paid."));
      if (input.amountTsh > left) {
        throw invalid({ amountTsh: `is more than is left: ${tsh(left)}` });
      }
      const account = await this.accountFor(tx, businessId, input.accountId);
      const on = new Date(`${input.on}T00:00:00Z`);
      const booked = bookOn(await closedMonths(tx, businessId), input.on, businessDayOf(now));
      const payment = await tx.expensePayment.create({
        data: {
          expenseId: firstOf(row),
          amountTsh: input.amountTsh,
          on,
          bookedOn: new Date(`${booked}T00:00:00Z`),
          reference: input.reference,
          accountId: account.id,
          recordedById: staff.membershipId,
        },
      });
      // A bill paid in full closes its issue.
      if (input.amountTsh === left) {
        await this.issues.resolve(
          { scope: "business", businessId },
          `bill:${firstOf(row)}`,
          { reason: "paid" },
          tx,
        );
      }
      await this.audit.record(
        staff,
        {
          action: "expense.pay",
          businessId,
          venueId: row.venueId,
          target: { type: "expense_payment", id: payment.id },
          change: {
            before: { leftTsh: left },
            after: {
              what: row.what,
              // The supplier paid; a person paid back is no name for the log.
              ...(row.owedToId === null && row.owedTo ? { owedTo: row.owedTo } : {}),
              amountTsh: input.amountTsh,
              on: input.on,
              account: account.name,
              leftTsh: left - input.amountTsh,
            },
          },
        },
        tx,
      );
    });
  }
}
