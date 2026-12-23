import type { PrismaService } from "../../core/database/prisma.service.js";
import type { MoneyMoveKind, Prisma } from "../../generated/prisma/client.js";

type Db = PrismaService | Prisma.TransactionClient;

/** One movement through one of the business's accounts, on its business day. */
export interface LedgerLine {
  accountId: string;
  /** The business day it moved, YYYY-MM-DD. */
  on: string;
  what: string;
  /** Into the account positive, out of it negative. */
  amountTsh: number;
}

/** How each kind of money added or taken out reads, and which way it moves. */
export const MOVE_KIND: Record<MoneyMoveKind, { name: string; sign: 1 | -1 }> = {
  capital: { name: "Own money put in", sign: 1 },
  loan: { name: "Loan received", sign: 1 },
  found: { name: "Money in found on a statement", sign: 1 },
  drawings: { name: "Drawings", sign: -1 },
  repayment: { name: "Loan repayment", sign: -1 },
};

type Row = {
  account_id: string;
  on: string;
  kind:
    | "sales"
    | "refunds"
    | "expense"
    | "bill_payment"
    | "hashinet"
    | "banked"
    | "move"
    | "transfer_out"
    | "transfer_in";
  label: string | null;
  other: string | null;
  amount: number;
};

/**
 * Every movement through the business's accounts, as the records say it (ADR-0021: nothing stores a
 * balance): sales paid into an account, day by day and venue by venue, and refunds paid back from it;
 * expenses paid from it at once, and payments on bills; HashiNet's invoices paid from it once HashiNet
 * confirmed them; cash paid in, as counted; money added and taken out; and transfers between accounts.
 * A cash sale names no account: its cash is in someone's hands until it is paid in.
 */
export async function ledger(db: Db, businessId: string): Promise<LedgerLine[]> {
  const rows = await db.$queryRaw<Row[]>`
    WITH accounts AS (SELECT id FROM money_accounts WHERE business_id = ${businessId}::uuid)
    SELECT p.account_id, to_char((p.paid_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date, 'YYYY-MM-DD') AS on,
           'sales' AS kind, v.name AS label, NULL AS other, SUM(p.amount_tsh)::int AS amount
    FROM payments p LEFT JOIN venues v ON v.id = p.venue_id
    WHERE p.account_id IN (SELECT id FROM accounts) AND p.status = 'paid' AND p.paid_at IS NOT NULL
    GROUP BY 1, 2, 4
    UNION ALL
    SELECT p.account_id, to_char((r.created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date, 'YYYY-MM-DD'),
           'refunds', v.name, NULL, -SUM(r.amount_tsh)::int
    FROM refunds r JOIN payments p ON p.id = r.payment_id LEFT JOIN venues v ON v.id = r.venue_id
    WHERE p.account_id IN (SELECT id FROM accounts) AND r.method = 'mobile_money'
    GROUP BY 1, 2, 4
    UNION ALL
    SELECT e.account_id, to_char(e.on, 'YYYY-MM-DD'), 'expense', e.what, NULL, -e.amount_tsh
    FROM expenses e
    WHERE e.business_id = ${businessId}::uuid AND e.paid = 'business' AND e.voided_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM expenses c WHERE c.corrects_id = e.id)
    UNION ALL
    SELECT ep.account_id, to_char(ep.on, 'YYYY-MM-DD'), 'bill_payment', e.what, e.owed_to, -ep.amount_tsh
    FROM expense_payments ep JOIN expenses e ON e.id = ep.expense_id
    WHERE e.business_id = ${businessId}::uuid
    UNION ALL
    SELECT bp.account_id, to_char(bp.received_on, 'YYYY-MM-DD'), 'hashinet',
           (SELECT string_agg(i.number, ', ' ORDER BY i.number) FROM bill_allocations ba
            JOIN invoices i ON i.id = ba.invoice_id WHERE ba.payment_id = bp.id),
           NULL, -bp.amount_tsh
    FROM bill_payments bp
    WHERE bp.business_id = ${businessId}::uuid AND bp.account_id IS NOT NULL
    UNION ALL
    SELECT h.account_id, to_char(h.on, 'YYYY-MM-DD'), 'banked', u.name, NULL, h.got_tsh
    FROM cash_handovers h JOIN memberships m ON m.id = h.from_id JOIN users u ON u.id = m.user_id
    WHERE h.business_id = ${businessId}::uuid AND h.account_id IS NOT NULL AND h.got_tsh IS NOT NULL
    UNION ALL
    SELECT mm.account_id, to_char(mm.on, 'YYYY-MM-DD'), 'move', mm.kind::text, mm.counterparty,
           CASE WHEN mm.kind IN ('drawings', 'repayment') THEN -mm.amount_tsh ELSE mm.amount_tsh END
    FROM money_moves mm WHERE mm.business_id = ${businessId}::uuid
    UNION ALL
    SELECT t.from_id, to_char(t.on, 'YYYY-MM-DD'), 'transfer_out', a.name, NULL, -t.amount_tsh
    FROM account_transfers t JOIN money_accounts a ON a.id = t.to_id
    WHERE t.business_id = ${businessId}::uuid
    UNION ALL
    SELECT t.to_id, to_char(t.on, 'YYYY-MM-DD'), 'transfer_in', a.name, NULL, t.amount_tsh
    FROM account_transfers t JOIN money_accounts a ON a.id = t.from_id
    WHERE t.business_id = ${businessId}::uuid`;
  return rows
    .map((r) => ({ accountId: r.account_id, on: r.on, what: wordOf(r), amountTsh: r.amount }))
    .sort((a, b) => a.on.localeCompare(b.on));
}

function wordOf(r: Row): string {
  // Every kind but a venue's sales and refunds reads its words from a column the query joins as set.
  const said = (x: string | null) => {
    if (x === null) throw new Error(`A ledger line (${r.kind}) was read without its words.`);
    return x;
  };
  switch (r.kind) {
    case "sales":
      return r.label ? `Sales at ${r.label}` : "Sales";
    case "refunds":
      return r.label ? `Refunds by mobile money at ${r.label}` : "Refunds by mobile money";
    case "expense":
      return said(r.label);
    case "bill_payment":
      return `${said(r.label)}, paid to ${said(r.other)}`;
    case "hashinet":
      return `HashiNet's invoice ${said(r.label)}`;
    case "banked":
      return `Cash paid in by ${said(r.label)}`;
    case "move":
      return `${MOVE_KIND[said(r.label) as MoneyMoveKind].name}, ${said(r.other)}`;
    case "transfer_out":
      return `Moved to ${said(r.label)}`;
    case "transfer_in":
      return `Moved from ${said(r.label)}`;
  }
}

/** An account as the balance needs it: its opening balance and the day it stood. */
export interface Opening {
  id: string;
  openingTsh: number;
  /** YYYY-MM-DD. */
  openingOn: string;
}

/**
 * An account's balance at the end of a business day: its opening balance, if it stood by then, and
 * what moved through it since that day. A movement before the opening day is already in it.
 */
export function balanceOn(account: Opening, lines: LedgerLine[], day: string): number {
  if (day < account.openingOn) return 0;
  return (
    account.openingTsh +
    lines
      .filter((l) => l.accountId === account.id && l.on >= account.openingOn && l.on <= day)
      .reduce((sum, l) => sum + l.amountTsh, 0)
  );
}
