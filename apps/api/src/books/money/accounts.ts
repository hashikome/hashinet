import type { MoneyAccount } from "@hashinet/types";
import type { PrismaService } from "../../core/database/prisma.service.js";
import { businessDayOf, dateOf } from "../../core/time/business-day.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { balanceOn, type LedgerLine, ledger, type Opening } from "./ledger.js";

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
 * day it is checked to; and the ledger they were worked out from. A check counts while the books on its
 * day still say what the statement said (a charge or money found, once recorded, makes them), or while
 * its cause is a missing record said in words: a record dated on or before it later unchecks it.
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
    db.statementCheck.findMany({
      where: { businessId },
      select: { accountId: true, statementOn: true, statementTsh: true, cause: true },
    }),
  ]);
  const today = businessDayOf(now);
  const checkedTo = (account: Opening): string | null =>
    checked
      .filter((c) => c.accountId === account.id)
      .map((c) => ({ ...c, on: dateOf(c.statementOn) }))
      .filter((c) => c.cause === "missing" || balanceOn(account, lines, c.on) === c.statementTsh)
      .map((c) => c.on)
      .sort()
      .at(-1) ?? null;
  return {
    lines,
    accounts: rows.map((a): MoneyAccount => {
      const openingOn = dateOf(a.openingOn);
      const opening = { id: a.id, openingTsh: a.openingTsh, openingOn };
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
        balanceTsh: balanceOn(opening, lines, today),
        checkedTo: checkedTo(opening),
      };
    }),
  };
}
