"use client";

import type { PlatformFinancialView, PlatformMonth } from "@hashinet/types";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { amt } from "@/components/books/cash-flow";
import { Figs, Head, Panel, Pill, Table } from "@/components/ui/ui";
import { api } from "@/lib/api";
import { COST_KIND_NAME, fullDay, INVOICE_KIND_NAME, invoiceWhat } from "@/lib/billing";
import { monthName } from "@/lib/dates";
import { LoadFailed, useLoad } from "@/lib/load";
import { tsh } from "@/lib/money";
import { ProfitBars, short, signed } from "./financial";

export type PlatformFinancialTab = "overview" | "pl" | "businesses" | "cashflow";
export const PLATFORM_TABS: PlatformFinancialTab[] = ["overview", "pl", "businesses", "cashflow"];
const TAB_NAME: Record<PlatformFinancialTab, string> = {
  overview: "Overview",
  pl: "Profit and loss",
  businesses: "Businesses",
  cashflow: "Cash flow",
};
const total = (x: ReactNode) => <span className="stmt-total">{x}</span>;

/**
 * Reports › Financial for HashiNet's admin and managers (prototype `pfinancial`): HashiNet's own
 * accounts, from its invoices, credit notes, payments and costs. Every figure is the API's; nothing
 * is entered here, and no business's own books are shown.
 */
export function PlatformFinancial({
  tab,
  month,
}: {
  tab: PlatformFinancialTab;
  month: string | null;
}) {
  const router = useRouter();
  const query = month ? `?month=${month}` : "";
  const report = useLoad(
    "platform-financial",
    () => api.get<PlatformFinancialView>(`/api/platform/financial${query}`),
    [query],
  );
  const v = report.data;
  const href = (t: PlatformFinancialTab, m = v?.month ?? month) =>
    `/reports/financial?${new URLSearchParams({ ...(t === "overview" ? {} : { tab: t }), ...(m ? { month: m } : {}) })}`;
  const label = (m: string) => `${monthName(m)}${v && m === v.current ? ", to date" : ""}`;
  const head = (
    <Head
      title="Financial"
      sub="HashiNet's own accounts, from its invoices, payments and costs."
      actions={
        v ? (
          <form className="inline-filter" onSubmit={(e) => e.preventDefault()}>
            <label className="sr-only" htmlFor="pfin-month">
              Period
            </label>
            <select
              id="pfin-month"
              className="input"
              value={v.month}
              onChange={(e) => router.replace(href(tab, e.target.value))}
            >
              {v.months.map((m) => (
                <option key={m} value={m}>
                  {label(m)}
                </option>
              ))}
            </select>
          </form>
        ) : null
      }
    />
  );
  if (report.error) {
    return (
      <>
        {head}
        <LoadFailed error={report.error} retry={report.reload} />
      </>
    );
  }
  if (!v) return head;

  const p = v.figures;
  const q = v.before;
  const was = (get: (x: PlatformMonth) => number) =>
    q ? `${monthName(q.month)}: ${signed(get(q))}` : "the first month billed";
  const strip = (
    <Figs
      items={[
        ["Billed, net", tsh(p.netTsh), was((x) => x.netTsh)],
        ["Costs", tsh(p.costsTsh), `${p.costCount} recorded in Costs`],
        ["Profit or loss", signed(p.profitTsh), was((x) => x.profitTsh)],
        [
          "Owed to HashiNet now",
          tsh(v.owedNowTsh),
          v.overdueNowTsh ? `${tsh(v.overdueNowTsh)} of it overdue` : "nothing overdue",
        ],
      ]}
    />
  );

  let body: ReactNode;
  if (tab === "overview") {
    const went: [string, number][] = [
      ["Costs of running HashiNet", p.costsTsh],
      ["Kept as profit", p.profitTsh],
    ];
    const rows = [
      ...(p.profitTsh < 0
        ? [
            {
              key: "loss",
              tag: "Loss",
              text: `${tsh(-p.profitTsh)} lost in ${label(v.month)}${p.feeToDate ? ": the month's costs against its fees so far" : ""}.`,
              to: href("pl"),
            },
          ]
        : []),
      ...v.overdue.map((o) => ({
        key: `${o.businessId}-${o.kind}-${o.period ?? ""}-${o.venueName ?? ""}-${o.dueOn}`,
        tag: "Overdue",
        text: `${o.business} owes ${tsh(o.amountTsh)} for ${invoiceWhat(o)}, due ${fullDay(o.dueOn)}.`,
        to: `/billing/${o.businessId}`,
      })),
    ];
    body = (
      <>
        <Panel title="Needs attention">
          {rows.length ? (
            <ul className="rows">
              {rows.map((r) => (
                <li key={r.key}>
                  <span className="att-row">
                    <Pill kind="bad">{r.tag}</Pill>
                    <span>{r.text}</span>
                  </span>
                  <Link className="link open-link" href={r.to}>
                    Open
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">Nothing needs a look: no loss, nothing overdue.</p>
          )}
        </Panel>
        <div className="two">
          <Panel title="Profit or loss by month">
            <ProfitBars months={v.byMonth} chosen={v.month} current={v.current} />
          </Panel>
          <Panel title={`Where ${monthName(v.month).split(" ")[0]}'s billing went`}>
            <Table
              cols={[["Of every TSh 100 billed, net"], ["TSh", true]]}
              rows={went.map(([what, n]) => ({
                key: what,
                cells: [what, p.netTsh ? String(Math.round((n / p.netTsh) * 100)) : "–"],
              }))}
            />
          </Panel>
        </div>
      </>
    );
  } else if (tab === "pl") {
    const cells = (name: ReactNode, a: number, b: number | null) =>
      q ? [name, amt(a), amt(b ?? 0)] : [name, amt(a)];
    const sum = (key: string, name: string, a: number, b: number | null) => ({
      key,
      cells: cells(total(name), a, b).map((c, i) => (i === 0 ? c : total(c))),
    });
    const headRow = (key: string, name: string) => ({
      key,
      cells: [
        <span key="h" className="stmt-head">
          {name}
        </span>,
        "",
        ...(q ? [""] : []),
      ],
    });
    const before = <K extends string>(list: { kind: K; amountTsh: number }[] | undefined, k: K) =>
      list?.find((x) => x.kind === k)?.amountTsh ?? 0;
    const rows = [
      headRow("billed", "Billed"),
      ...p.billed.map((b) => ({
        key: b.kind,
        cells: cells(
          <Link className="link" href="/billing">
            {INVOICE_KIND_NAME[b.kind]}
          </Link>,
          b.amountTsh,
          q ? before(q.billed, b.kind) : null,
        ),
      })),
      ...(p.creditsTsh || q?.creditsTsh
        ? [
            {
              key: "credits",
              cells: cells("Credit notes", -p.creditsTsh, q ? -q.creditsTsh : null),
            },
          ]
        : []),
      sum("net", "Billed, net", p.netTsh, q?.netTsh ?? null),
      headRow("costs", "Costs"),
      ...p.costs.map((c) => ({
        key: c.kind,
        cells: cells(
          <Link className="link" href="/costs">
            {COST_KIND_NAME[c.kind]}
          </Link>,
          -c.amountTsh,
          q ? -before(q.costs, c.kind) : null,
        ),
      })),
    ];
    body = (
      <>
        <Panel title={`Profit and loss, ${label(v.month)}`}>
          <Table
            cols={
              q
                ? [[""], [short(p.month), true], [short(q.month), true]]
                : [[""], [short(p.month), true]]
            }
            rows={rows}
            total={cells("Profit or loss", p.profitTsh, q?.profitTsh ?? null)}
          />
        </Panel>
        <p className="muted small">
          A month&apos;s fees count in the month they are for
          {p.feeToDate
            ? ` (${monthName(p.month).split(" ")[0]}'s so far, before its invoice goes out on the 1st)`
            : ""}
          ; a one-off charge in the month it is billed; a credit note and a cost in the month they
          are dated.
        </p>
      </>
    );
  } else if (tab === "businesses") {
    body = (
      <>
        <Panel title={`Business by business, ${label(v.month)}`}>
          <Table
            cols={[
              ["Business"],
              ["Billed, net", true],
              ["Paid in the month", true],
              ["Owed now", true],
            ]}
            rows={v.businesses.map((b) => ({
              key: b.businessId,
              cells: [
                <Link key="n" className="link" href={`/billing/${b.businessId}`}>
                  <b>{b.name}</b>
                </Link>,
                amt(b.netTsh),
                amt(b.paidTsh),
                <div key="o">
                  {amt(b.owedTsh)}
                  {b.overdueTsh ? <div className="sub">{tsh(b.overdueTsh)} overdue</div> : null}
                </div>,
              ],
            }))}
            total={["HashiNet", amt(p.netTsh), amt(p.receivedTsh), amt(v.owedNowTsh)]}
          />
        </Panel>
        <p className="muted small">
          Only what HashiNet billed and was paid; a business&apos;s own sales and books are its own.
        </p>
      </>
    );
  } else {
    const { month: inMonth, sinceFigures: since } = v.cashFlow;
    const row = (key: string, name: string, a: number, b: number) => ({
      key,
      cells: [
        <span key="l" className="stmt-line">
          {name}
        </span>,
        amt(a),
        amt(b),
      ],
    });
    body = (
      <Panel title="Cash flow">
        <Table
          cols={[[""], [label(v.month), true], [`Since ${monthName(v.cashFlow.since)}`, true]]}
          rows={[
            row("in", "Paid by businesses", inMonth.receivedTsh, since.receivedTsh),
            row("costs", "Costs paid", -inMonth.costsTsh, -since.costsTsh),
          ]}
          total={["Change in cash", amt(inMonth.changeTsh), amt(since.changeTsh)]}
        />
        <p className="muted small">
          What arrived, by the day HashiNet recorded it, less its costs. Billed is not paid:{" "}
          {tsh(v.owedNowTsh)} is still owed.
        </p>
      </Panel>
    );
  }

  return (
    <>
      {head}
      <nav className="tabs fin-tabs" aria-label="Financial">
        {PLATFORM_TABS.map((t) => (
          <Link
            key={t}
            href={href(t)}
            className={t === tab ? "on" : undefined}
            aria-current={t === tab ? "page" : undefined}
          >
            {TAB_NAME[t]}
          </Link>
        ))}
      </nav>
      {tab === "cashflow" ? null : strip}
      {body}
    </>
  );
}
