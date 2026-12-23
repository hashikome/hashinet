import type { CashFlowFigures } from "@hashinet/types";
import type { ReactNode } from "react";
import { Panel, Table } from "@/components/ui/ui";
import { tsh } from "@/lib/money";

/** An amount in a statement: a dash for nothing, the sign before the currency. */
export const amt = (n: number) =>
  n === 0 ? <span className="muted">–</span> : <span className="num nowrap">{tsh(n)}</span>;

/**
 * Cash flow (prototype `cashFlowPanel`), on Cash and loans and on Reports › Financial: a month and since
 * the books began, by trading, investment, and money added and taken out.
 */
export function CashFlow({
  month,
  since,
  monthLabel,
  sinceLabel,
}: {
  month: CashFlowFigures;
  since: CashFlowFigures;
  monthLabel: string;
  sinceLabel: string;
}) {
  const row = (key: string, label: ReactNode, x: number, y: number) => ({
    key,
    cells: [label, amt(x), amt(y)],
  });
  return (
    <Panel title="Cash flow">
      <Table
        cols={[[""], [monthLabel, true], [sinceLabel, true]]}
        rows={[
          row("trading", <b key="t">Trading</b>, month.tradingTsh, since.tradingTsh),
          row(
            "sales",
            <span key="s" className="stmt-line">
              Sales in
            </span>,
            month.salesTsh,
            since.salesTsh,
          ),
          row(
            "costs",
            <span key="c" className="stmt-line">
              Costs paid
            </span>,
            -month.costsTsh,
            -since.costsTsh,
          ),
          row(
            "invested",
            <b key="i">Investment: routers and equipment</b>,
            -month.investedTsh,
            -since.investedTsh,
          ),
          row("added", <b key="a">Money added and taken out</b>, month.addedTsh, since.addedTsh),
        ]}
        total={["Change in cash", amt(month.changeTsh), amt(since.changeTsh)]}
      />
      <p className="muted small">A month can make a profit and still be short of cash.</p>
    </Panel>
  );
}
