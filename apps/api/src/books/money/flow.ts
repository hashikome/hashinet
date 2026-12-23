import type { CashFlowFigures, ExpenseLine } from "@hashinet/types";
import type { PrismaService } from "../../core/database/prisma.service.js";
import { dateOf } from "../../core/time/business-day.js";
import type { MoneyMoveKind, Prisma } from "../../generated/prisma/client.js";
import { bookedFor, monthKey } from "../months/closed.js";
import { MOVE_KIND } from "./ledger.js";

type Db = PrismaService | Prisma.TransactionClient;

/** What a business's cash flow is worked out from, beside its expense lines. */
export interface FlowRecords {
  /** Money added and taken out, each by the day it is booked. */
  moves: { kind: MoneyMoveKind; amountTsh: number; bookedOn: string }[];
  /** What guests paid each month, less what was refunded that month (YYYY-MM). */
  sales: Map<string, number>;
  /** What was paid on HashiNet's invoices, by the day it is booked; `setUp`: a router's setup. */
  toHashiNet: { amountTsh: number; bookedOn: string; setUp: boolean }[];
}

export async function flowRecords(
  db: Db,
  businessId: string,
  closed: Map<string, Date>,
): Promise<FlowRecords> {
  const [moves, sales, paid] = await Promise.all([
    db.moneyMove.findMany({
      where: { businessId },
      select: { kind: true, amountTsh: true, bookedOn: true },
    }),
    db.$queryRaw<{ month: string; amount: number }[]>`
      SELECT month, SUM(amount)::int AS amount FROM (
        SELECT to_char((p.paid_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date, 'YYYY-MM') AS month,
               p.amount_tsh AS amount
        FROM payments p JOIN venues v ON v.id = p.venue_id
        WHERE v.business_id = ${businessId}::uuid AND p.status = 'paid' AND p.paid_at IS NOT NULL
        UNION ALL
        SELECT to_char((r.created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date, 'YYYY-MM'),
               -r.amount_tsh
        FROM refunds r JOIN payments p ON p.id = r.payment_id JOIN venues v ON v.id = p.venue_id
        WHERE v.business_id = ${businessId}::uuid
      ) s GROUP BY month`,
    // HashiNet's invoices by what was paid on them, on the day it arrived, as the ledger takes it.
    db.billAllocation.findMany({
      where: { payment: { businessId } },
      select: {
        amountTsh: true,
        payment: { select: { receivedOn: true, createdAt: true } },
        invoice: { select: { kind: true } },
      },
    }),
  ]);
  return {
    moves: moves.map((m) => ({ ...m, bookedOn: dateOf(m.bookedOn) })),
    sales: new Map(sales.map((r) => [r.month, r.amount])),
    toHashiNet: paid.map((a) => ({
      amountTsh: a.amountTsh,
      bookedOn: bookedFor(closed, dateOf(a.payment.receivedOn), a.payment.createdAt),
      setUp: a.invoice.kind === "onboarding",
    })),
  };
}

/**
 * A month's cash flow (YYYY-MM), each record by the day it is booked: sales taken less refunds; costs as
 * they were paid (a bill by its payments, HashiNet's invoices by what was paid on them); investment;
 * money added less money taken out, the owner's own money paying a cost among it.
 */
export function cashFlowOf(lines: ExpenseLine[], records: FlowRecords) {
  // A bill pays only through its payments, each line its own share of them; anything else was paid
  // when it is booked.
  const paidIn = (l: ExpenseLine, m: string) =>
    l.owedTo !== null
      ? l.payments.filter((p) => monthKey(p.bookedOn) === m).reduce((s, p) => s + p.amountTsh, 0)
      : l.status === "paid" && monthKey(l.bookedOn) === m
        ? l.amountTsh
        : 0;
  const own = lines.filter((l) => !l.hashinet);
  const ownMoney = lines.filter((l) => l.paidFrom?.kind === "own_money");
  const toHashiNet = (m: string, setUp: boolean) =>
    records.toHashiNet
      .filter((a) => a.setUp === setUp && monthKey(a.bookedOn) === m)
      .reduce((s, a) => s + a.amountTsh, 0);
  return (m: string): CashFlowFigures => {
    const costsTsh =
      own.filter((l) => l.group !== "investment").reduce((s, l) => s + paidIn(l, m), 0) +
      toHashiNet(m, false);
    const investedTsh =
      own.filter((l) => l.group === "investment").reduce((s, l) => s + paidIn(l, m), 0) +
      toHashiNet(m, true);
    const addedTsh =
      records.moves
        .filter((mv) => monthKey(mv.bookedOn) === m)
        .reduce((s, mv) => s + MOVE_KIND[mv.kind].sign * mv.amountTsh, 0) +
      ownMoney.filter((l) => monthKey(l.bookedOn) === m).reduce((s, l) => s + l.amountTsh, 0);
    const salesTsh = records.sales.get(m) ?? 0;
    return {
      salesTsh,
      costsTsh,
      investedTsh,
      addedTsh,
      tradingTsh: salesTsh - costsTsh,
      changeTsh: salesTsh - costsTsh - investedTsh + addedTsh,
    };
  };
}

export const sumFlows = (all: CashFlowFigures[]): CashFlowFigures => ({
  salesTsh: all.reduce((s, f) => s + f.salesTsh, 0),
  costsTsh: all.reduce((s, f) => s + f.costsTsh, 0),
  tradingTsh: all.reduce((s, f) => s + f.tradingTsh, 0),
  investedTsh: all.reduce((s, f) => s + f.investedTsh, 0),
  addedTsh: all.reduce((s, f) => s + f.addedTsh, 0),
  changeTsh: all.reduce((s, f) => s + f.changeTsh, 0),
});

/** The months from one to another, both included, YYYY-MM. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number) as [number, number];
  for (let at = from; at <= to; ) {
    out.push(at);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    at = `${y}-${String(m).padStart(2, "0")}`;
  }
  return out;
}

/** The month the books begin: the first account's opening, or the first record before it. */
export function booksBegin(
  openings: string[],
  lines: ExpenseLine[],
  records: FlowRecords,
  month: string,
): string {
  return (
    [
      ...openings.map(monthKey),
      ...records.sales.keys(),
      ...lines.map((l) => monthKey(l.bookedOn)),
    ].sort()[0] ?? month
  );
}
