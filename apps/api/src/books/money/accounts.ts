import type { MoneyAccount } from "@hashinet/types";
import type { PrismaService } from "../../core/database/prisma.service.js";
import { businessDayOf, dateOf } from "../../core/time/business-day.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { balanceOn, type LedgerLine, ledger } from "./ledger.js";

type Db = PrismaService | Prisma.TransactionClient;

/** How a way is known to the business's people: its label, or what it is. */
const wayName = (w: {
  label: string | null;
  kind: string;
  provider: string | null;
  number: string | null;
}) =>
  w.label ??
  (w.kind === "lipa_namba"
    ? `${w.provider ? `${w.provider} ` : ""}Lipa namba ${w.number ?? ""}`.trim()
    : w.kind === "bank_account"
      ? "Bank transfer"
      : "Mobile money");

/**
 * A business's accounts, oldest first, each with its balance at the end of today and the last statement
 * day it agrees with or was explained to; and the ledger they were worked out from.
 */
export async function accountsOf(
  db: Db,
  businessId: string,
  now: Date,
): Promise<{ accounts: MoneyAccount[]; lines: LedgerLine[] }> {
  const [rows, lines, checked] = await Promise.all([
    db.moneyAccount.findMany({
      where: { businessId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      include: { ways: { select: { label: true, kind: true, provider: true, number: true } } },
    }),
    ledger(db, businessId),
    db.$queryRaw<{ account_id: string; on: string }[]>`
      SELECT account_id, to_char(MAX(statement_on), 'YYYY-MM-DD') AS on FROM statement_checks
      WHERE business_id = ${businessId}::uuid AND (statement_tsh = books_tsh OR cause IS NOT NULL)
      GROUP BY account_id`,
  ]);
  const today = businessDayOf(now);
  return {
    lines,
    accounts: rows.map((a): MoneyAccount => {
      const openingOn = dateOf(a.openingOn);
      return {
        id: a.id,
        name: a.name,
        kind: a.kind,
        provider: a.provider,
        number: a.number,
        holder: a.holder,
        branch: a.branch,
        openingTsh: a.openingTsh,
        openingOn,
        waysLanding: a.ways.map(wayName),
        balanceTsh: balanceOn({ id: a.id, openingTsh: a.openingTsh, openingOn }, lines, today),
        checkedTo: checked.find((c) => c.account_id === a.id)?.on ?? null,
      };
    }),
  };
}
