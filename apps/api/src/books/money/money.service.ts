import type {
  Loan,
  MoneyAccountPage,
  MoneyAdded,
  MoneyView,
  StatementCheckRecord,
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
import { businessDayOf, dateOf, longDay } from "../../core/time/business-day.js";
import { lockBusiness } from "../../platform/billing/business-lock.js";
import { UNNAMED } from "../../platform/billing/claims.js";
import { tsh } from "../../platform/billing/invoice-emails.js";
import { IssuesService } from "../../platform/issues/issues.service.js";
import { cashHeld } from "../cash/held.js";
import { ExpensesService } from "../expenses/expenses.service.js";
import { bookOn, booksDay, closedMonths, monthKey } from "../months/closed.js";
import { accountsOf } from "./accounts.js";
import { booksBegin, cashFlowOf, flowRecords, monthsBetween, sumFlows } from "./flow.js";
import { balanceOn, MOVE_KIND } from "./ledger.js";

const moveInput = z.object({
  kind: z.enum(["capital", "loan", "drawings", "repayment"], "choose what it is"),
  counterparty: oneLine(120),
  accountId: z.uuid("choose an account"),
  amountTsh: shillings(),
  note: optionalLine(200),
  loanId: z.uuid().nullable().default(null),
});
const transferInput = z.object({
  fromId: z.uuid("choose an account"),
  toId: z.uuid("choose an account"),
  amountTsh: shillings(),
});
const checkInput = z.object({
  statementOn: booksDay,
  statementTsh: z
    .number("must be a number")
    .int("must be whole shillings")
    .min(-2_147_483_647, "is too large")
    .max(2_147_483_647, "is too large"),
});
const causeInput = z.object({
  cause: z.enum(["charge", "missing"], "choose what caused it"),
  note: optionalLine(200),
});

const invalid = (fields: Record<string, string>) =>
  new BadRequestException(apiError("VALIDATION_FAILED", "Check the highlighted fields.", fields));
const noAccount = () => new NotFoundException(apiError("NOT_FOUND", "There is no such account."));
const businessOf = (staff: Principal): string => {
  if (staff.businessId === null) {
    throw new NotFoundException(apiError("NOT_FOUND", "Cash and loans are a business's own."));
  }
  return staff.businessId;
};
/** "−TSh 3,000", "TSh 3,000". */
const signed = (n: number) => (n < 0 ? `−${tsh(-n)}` : tsh(n));
/**
 * Cash and loans (business-books.md): where the whole business's money is, what moved it, money added
 * and taken out, and loans; each account's own page with its statement checks. Every figure is worked
 * out from the records (ADR-0021).
 */
@Injectable()
export class MoneyService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditLog,
    private readonly issues: IssuesService,
    private readonly expenses: ExpensesService,
  ) {}

  async view(staff: Principal, now = new Date()): Promise<MoneyView> {
    const businessId = businessOf(staff);
    const today = businessDayOf(now);
    const month = monthKey(today);
    const [{ accounts }, held, moves, lines, closed, unnamed] = await Promise.all([
      accountsOf(this.db, businessId, now),
      cashHeld(this.db, businessId),
      this.db.moneyMove.findMany({
        where: { businessId },
        orderBy: [{ on: "desc" }, { createdAt: "desc" }],
      }),
      this.expenses.linesFor(staff, now),
      closedMonths(this.db, businessId),
      this.db.billPayment.findMany({
        where: { businessId, ...UNNAMED },
        select: {
          id: true,
          amountTsh: true,
          receivedOn: true,
          allocations: { select: { invoice: { select: { number: true } } } },
        },
        orderBy: [{ receivedOn: "asc" }, { createdAt: "asc" }],
      }),
    ]);
    const records = await flowRecords(this.db, businessId, closed);
    // A payment whose account isn't named left one of them, though no balance says which yet.
    const inAccountsTsh =
      accounts.reduce((s, a) => s + a.balanceTsh, 0) - unnamed.reduce((s, p) => s + p.amountTsh, 0);
    const inHandsTsh = [...held.values()].reduce((s, h) => s + h.heldTsh, 0);
    // The owner's own money paying a cost, with who paid it.
    const ownMoney = lines.flatMap((l) =>
      l.paidFrom?.kind === "own_money" ? [{ ...l, who: l.paidFrom.who }] : [],
    );
    const flowOf = cashFlowOf(lines, records);
    const since = booksBegin(
      accounts.map((a) => a.openingOn),
      lines,
      records,
      month,
    );
    const months = monthsBetween(since, month);

    // Runway: trading costs a month over the last three whole months, against what sales brought.
    const burnMonths = months.filter((m) => m < month).slice(-3);
    const recent = burnMonths.map(flowOf);
    const burnTsh =
      recent.length === 0
        ? 0
        : Math.round(recent.reduce((s, f) => s + f.costsTsh, 0) / recent.length);
    const trend = recent.reduce((s, f) => s + f.salesTsh - f.costsTsh, 0);
    const cashToday = inAccountsTsh + inHandsTsh;
    const runwayMonths =
      trend >= 0 || recent.length === 0
        ? null
        : Math.max(0, Math.floor(cashToday / (-trend / recent.length)));

    const loans: Loan[] = moves
      .filter((mv) => mv.kind === "loan")
      .map((l) => {
        const repaidTsh = moves
          .filter((mv) => mv.loanId === l.id)
          .reduce((s, mv) => s + mv.amountTsh, 0);
        return {
          id: l.id,
          lender: l.counterparty,
          note: l.note,
          on: dateOf(l.on),
          amountTsh: l.amountTsh,
          repaidTsh,
          owedTsh: l.amountTsh - repaidTsh,
        };
      });
    const added: MoneyAdded[] = [
      ...moves.map(
        (mv): MoneyAdded => ({
          id: mv.id,
          on: dateOf(mv.on),
          kind: mv.kind,
          what: MOVE_KIND[mv.kind].name,
          who: mv.counterparty,
          note: mv.note,
          amountTsh: MOVE_KIND[mv.kind].sign * mv.amountTsh,
        }),
      ),
      ...ownMoney.map(
        (l): MoneyAdded => ({
          id: l.id,
          on: l.on,
          kind: "own_money",
          what: "Own money put in",
          who: l.who ?? "Someone who left",
          note: `For ${l.what}`,
          amountTsh: l.amountTsh,
        }),
      ),
    ].sort((a, b) => b.on.localeCompare(a.on));
    const addedNetTsh =
      moves
        .filter((mv) => mv.kind === "capital" || mv.kind === "drawings")
        .reduce((s, mv) => s + MOVE_KIND[mv.kind].sign * mv.amountTsh, 0) +
      ownMoney.reduce((s, l) => s + l.amountTsh, 0);

    return {
      accounts,
      inAccountsTsh,
      inHandsTsh,
      cashTodayTsh: cashToday,
      addedNetTsh,
      loansOwedTsh: loans.reduce((s, l) => s + l.owedTsh, 0),
      burnTsh,
      burnMonths,
      runwayMonths,
      month,
      cashFlow: flowOf(month),
      since,
      cashFlowSince: sumFlows(months.map(flowOf)),
      added,
      loans,
      unnamed: unnamed.map((p) => ({
        paymentId: p.id,
        invoices: p.allocations.map((a) => a.invoice.number).sort(),
        amountTsh: p.amountTsh,
        receivedOn: dateOf(p.receivedOn),
      })),
      canMove: allows(staff.role, "money_account.move"),
      canTransfer: allows(staff.role, "money_account.transfer"),
      canCheck: allows(staff.role, "money_account.check"),
      canName: allows(staff.role, "bill.claim"),
    };
  }

  async page(staff: Principal, accountId: string, now = new Date()): Promise<MoneyAccountPage> {
    const businessId = businessOf(staff);
    const { accounts, lines } = await accountsOf(this.db, businessId, now);
    const account = accounts.find((a) => a.id === accountId);
    if (!account) throw noAccount();
    const checks = await this.db.statementCheck.findMany({
      where: { businessId, accountId },
      orderBy: { createdAt: "desc" },
      include: { checkedBy: { select: { user: { select: { name: true } } } } },
    });
    let run = account.openingTsh;
    const moves = lines
      .filter((l) => l.accountId === accountId && l.on >= account.openingOn)
      .map((l) => {
        run += l.amountTsh;
        return { on: l.on, what: l.what, amountTsh: l.amountTsh, balanceTsh: run };
      })
      .reverse();
    return {
      account,
      moves: [
        ...moves,
        {
          on: account.openingOn,
          what: "Opening balance",
          amountTsh: 0,
          balanceTsh: account.openingTsh,
        },
      ],
      checks: checks.map((c): StatementCheckRecord => {
        // A difference still waiting is today's: the books may have moved since the check, and its
        // cause books what is left of it. One explained keeps what it was.
        const booksTsh =
          c.cause === null ? balanceOn(account, lines, dateOf(c.statementOn)) : c.booksTsh;
        return {
          id: c.id,
          statementOn: dateOf(c.statementOn),
          statementTsh: c.statementTsh,
          booksTsh,
          differenceTsh: c.statementTsh - booksTsh,
          cause:
            c.cause === null
              ? null
              : c.cause === "missing"
                ? c.note
                : c.statementTsh < c.booksTsh
                  ? "Charges, recorded as a cost"
                  : "Money in, now recorded",
          by: c.checkedBy?.user.name ?? null,
          at: c.createdAt.toISOString(),
        };
      }),
      canCheck: allows(staff.role, "money_account.check"),
    };
  }

  /** Add money (own money put in, a loan) or take it out (drawings, a loan's repayment). */
  async move(staff: Principal, body: unknown, now = new Date()): Promise<void> {
    const input = parseInput(moveInput, body);
    const businessId = businessOf(staff);
    const today = businessDayOf(now);
    await this.db.$transaction(async (tx) => {
      await lockBusiness(tx, businessId);
      const { accounts, lines } = await accountsOf(tx, businessId, now);
      const account = accounts.find((a) => a.id === input.accountId);
      if (!account) throw invalid({ accountId: "choose one of the business's accounts" });
      const out = MOVE_KIND[input.kind].sign < 0;
      let counterparty = input.counterparty;
      if (input.kind === "repayment") {
        // A repayment pays one loan, never more than is owed on it.
        const loan =
          input.loanId === null
            ? null
            : await tx.moneyMove.findFirst({
                where: { id: input.loanId, businessId, kind: "loan" },
                include: { repayments: { select: { amountTsh: true } } },
              });
        if (!loan) throw invalid({ loanId: "choose the loan it repays" });
        const owed = loan.amountTsh - loan.repayments.reduce((s, r) => s + r.amountTsh, 0);
        if (input.amountTsh > owed) {
          throw invalid({ amountTsh: `is more than is owed on it: ${tsh(owed)}` });
        }
        counterparty = loan.counterparty;
      } else if (input.loanId !== null) {
        throw invalid({ loanId: "only a repayment pays a loan" });
      }
      if (counterparty === "") {
        throw invalid({ counterparty: out ? "say who it went to" : "say where it came from" });
      }
      if (out) {
        const balance = balanceOn(account, lines, today);
        if (input.amountTsh > balance) {
          throw invalid({ amountTsh: `is more than ${account.name} holds: ${tsh(balance)}` });
        }
      }
      const day = new Date(`${today}T00:00:00Z`);
      const move = await tx.moneyMove.create({
        data: {
          businessId,
          kind: input.kind,
          counterparty,
          accountId: account.id,
          amountTsh: input.amountTsh,
          on: day,
          bookedOn: day,
          note: input.note,
          loanId: input.kind === "repayment" ? input.loanId : null,
          recordedById: staff.membershipId,
        },
      });
      await this.audit.record(
        staff,
        {
          action: "money_account.move",
          businessId,
          venueId: null,
          target: { type: "money_move", id: move.id },
          change: {
            before: {},
            after: {
              kind: MOVE_KIND[input.kind].name,
              amount: tsh(input.amountTsh),
              account: account.name,
            },
          },
        },
        tx,
      );
    });
  }

  /** Move money from one account to another: nothing earned or spent. */
  async transfer(staff: Principal, body: unknown, now = new Date()): Promise<void> {
    const input = parseInput(transferInput, body);
    const businessId = businessOf(staff);
    const today = businessDayOf(now);
    if (input.fromId === input.toId) throw invalid({ toId: "choose two different accounts" });
    await this.db.$transaction(async (tx) => {
      await lockBusiness(tx, businessId);
      const { accounts, lines } = await accountsOf(tx, businessId, now);
      const from = accounts.find((a) => a.id === input.fromId);
      const to = accounts.find((a) => a.id === input.toId);
      if (!from) throw invalid({ fromId: "choose one of the business's accounts" });
      if (!to) throw invalid({ toId: "choose one of the business's accounts" });
      const balance = balanceOn(from, lines, today);
      if (input.amountTsh > balance) {
        throw invalid({ amountTsh: `is more than ${from.name} holds: ${tsh(balance)}` });
      }
      const moved = await tx.accountTransfer.create({
        data: {
          businessId,
          fromId: from.id,
          toId: to.id,
          amountTsh: input.amountTsh,
          on: new Date(`${today}T00:00:00Z`),
          recordedById: staff.membershipId,
        },
      });
      await this.audit.record(
        staff,
        {
          action: "money_account.transfer",
          businessId,
          venueId: null,
          target: { type: "account_transfer", id: moved.id },
          change: {
            before: {},
            after: { from: from.name, to: to.name, amount: tsh(input.amountTsh) },
          },
        },
        tx,
      );
    });
  }

  /**
   * Check an account against its statement: the statement's closing balance against the books' balance
   * on its day. A difference is an issue for the owner and the accountant until its cause is recorded.
   */
  async check(
    staff: Principal,
    accountId: string,
    body: unknown,
    now = new Date(),
  ): Promise<StatementCheckRecord> {
    const input = parseInput(checkInput, body);
    const businessId = businessOf(staff);
    if (input.statementOn > businessDayOf(now)) {
      throw invalid({ statementOn: "can't be in the future" });
    }
    return this.db.$transaction(async (tx) => {
      await lockBusiness(tx, businessId);
      const { accounts, lines } = await accountsOf(tx, businessId, now);
      const account = accounts.find((a) => a.id === accountId);
      if (!account) throw noAccount();
      if (input.statementOn < account.openingOn) {
        throw invalid({ statementOn: "is before the account's opening balance" });
      }
      // One difference at a time: the next check would count the same one again.
      const unexplained = await tx.statementCheck.findMany({
        where: { accountId, cause: null },
        select: { statementTsh: true, booksTsh: true },
      });
      if (unexplained.some((c) => c.statementTsh !== c.booksTsh)) {
        throw new ConflictException(
          apiError(
            "CONFLICT",
            "A difference on this account waits for its cause: record it first.",
          ),
        );
      }
      const booksTsh = balanceOn(account, lines, input.statementOn);
      const made = await tx.statementCheck.create({
        data: {
          businessId,
          accountId,
          statementOn: new Date(`${input.statementOn}T00:00:00Z`),
          statementTsh: input.statementTsh,
          booksTsh,
          checkedById: staff.membershipId,
        },
      });
      const differenceTsh = input.statementTsh - booksTsh;
      if (differenceTsh !== 0) {
        await this.issues.open(
          {
            scope: "business",
            businessId,
            kind: "statement_difference",
            key: `statement:${made.id}`,
            venueId: null,
            routerId: null,
            holderId: null,
            cause: null,
          },
          tx,
        );
      }
      await this.audit.record(
        staff,
        {
          action: "money_account.check",
          businessId,
          venueId: null,
          target: { type: "statement_check", id: made.id },
          change: {
            before: {},
            after: {
              account: account.name,
              statementTo: input.statementOn,
              result: differenceTsh === 0 ? "agrees" : `${signed(differenceTsh)} difference`,
            },
          },
        },
        tx,
      );
      return {
        id: made.id,
        statementOn: input.statementOn,
        statementTsh: input.statementTsh,
        booksTsh,
        differenceTsh,
        cause: null,
        by: (
          await tx.membership.findUniqueOrThrow({
            where: { id: staff.membershipId },
            select: { user: { select: { name: true } } },
          })
        ).user.name,
        at: made.createdAt.toISOString(),
      };
    });
  }

  /**
   * Record what caused a statement's difference: charges the account took (a cost from it, on the
   * statement's day) or money in never recorded (found), or a record missing from the books, in words.
   */
  async explain(staff: Principal, checkId: string, body: unknown, now = new Date()): Promise<void> {
    const input = parseInput(causeInput, body);
    const businessId = businessOf(staff);
    if (input.cause === "missing" && input.note === null) {
      throw invalid({ note: "say what is missing" });
    }
    await this.db.$transaction(async (tx) => {
      await lockBusiness(tx, businessId);
      const c = await tx.statementCheck.findFirst({
        where: { id: checkId, businessId },
        include: { account: { select: { name: true } } },
      });
      if (!c || c.cause !== null || c.statementTsh === c.booksTsh) {
        throw new NotFoundException(
          apiError("NOT_FOUND", "There is no such difference waiting for its cause."),
        );
      }
      // What the cause books is the difference as the books stand now, not when it was found.
      const day = dateOf(c.statementOn);
      const { accounts, lines } = await accountsOf(tx, businessId, now);
      const account = accounts.find((a) => a.id === c.accountId);
      if (!account) throw noAccount();
      const differenceTsh = c.statementTsh - balanceOn(account, lines, day);
      const closed = await closedMonths(tx, businessId);
      if (input.cause === "charge" && differenceTsh === 0) {
        throw new ConflictException(
          apiError(
            "CONFLICT",
            "The books now agree with this statement: record it as a missing record, saying what was added.",
          ),
        );
      }
      let expenseId: string | null = null;
      let moveId: string | null = null;
      if (input.cause === "charge" && differenceTsh < 0) {
        const cost = await tx.expense.create({
          data: {
            businessId,
            venueId: null,
            what: `Charges on ${c.account.name}, to ${longDay(day)}`,
            category: "general",
            amountTsh: -differenceTsh,
            on: c.statementOn,
            bookedOn: new Date(`${bookOn(closed, day, businessDayOf(now))}T00:00:00Z`),
            paid: "business",
            accountId: c.accountId,
            recordedById: staff.membershipId,
          },
        });
        expenseId = cost.id;
      } else if (input.cause === "charge") {
        const found = await tx.moneyMove.create({
          data: {
            businessId,
            kind: "found",
            counterparty: "Not recorded before",
            accountId: c.accountId,
            amountTsh: differenceTsh,
            on: c.statementOn,
            bookedOn: new Date(`${bookOn(closed, day, businessDayOf(now))}T00:00:00Z`),
            note: `Found checking the statement to ${longDay(day)}`,
            recordedById: staff.membershipId,
          },
        });
        moveId = found.id;
      }
      const explained = await tx.statementCheck.updateMany({
        where: { id: c.id, cause: null },
        data: {
          cause: input.cause,
          note: input.cause === "missing" ? input.note : null,
          expenseId,
          moveId,
          causedById: staff.membershipId,
          causedAt: now,
        },
      });
      if (explained.count === 0) {
        throw new ConflictException(apiError("CONFLICT", "Its cause was recorded meanwhile."));
      }
      await this.issues.resolve(
        { scope: "business", businessId },
        `statement:${c.id}`,
        { reason: "explained" },
        tx,
      );
      await this.audit.record(
        staff,
        {
          action: "money_account.explain",
          businessId,
          venueId: null,
          target: { type: "statement_check", id: c.id },
          change: {
            before: { difference: signed(differenceTsh) },
            after: {
              cause:
                input.cause === "missing"
                  ? "A missing record"
                  : differenceTsh < 0
                    ? "Charges, recorded as a cost"
                    : "Money in, now recorded",
            },
          },
        },
        tx,
      );
    });
  }
}
