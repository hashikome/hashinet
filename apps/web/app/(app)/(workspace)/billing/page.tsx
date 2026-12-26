"use client";

import type { BillingOverview, BillingRow, BillState } from "@hashinet/types";
import { useState } from "react";
import { percent } from "@/components/platform/billing";
import { Figs, Head, Panel, Pill, type PillKind, Table } from "@/components/ui/ui";
import { api } from "@/lib/api";
import { fullDay, STATE as INVOICE_STATE } from "@/lib/billing";
import { monthName } from "@/lib/dates";
import { LoadFailed, useLoad } from "@/lib/load";
import { tsh } from "@/lib/money";
import { useVenues } from "@/lib/venues";
import { counted } from "@/lib/words";

/** Billing: what every business owes HashiNet, for HashiNet's admin and managers. */
export default function BillingPage() {
  return <PlatformBilling />;
}

/** A bill's state over a period: an invoice's, and two more for a period with nothing invoiced. */
const STATE: Record<BillState, [string, PillKind]> = {
  ...INVOICE_STATE,
  open: ["Open", "neutral"],
  no_fee: ["No fee", "neutral"],
};

type By = "Month" | "Quarter" | "Year" | "Custom";

/** The periods to pick from, newest first: each a label and its first and last month. */
function periods(by: By, months: string[]): [string, string, string][] {
  const newest = [...months].reverse();
  if (by === "Month") return newest.map((m) => [monthName(m), m, m]);
  const groups = new Map<string, string[]>();
  for (const m of months) {
    const [y, n] = m.split("-").map(Number) as [number, number];
    const key = by === "Year" ? String(y) : `Q${Math.ceil(n / 3)} ${y}`;
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  return [...groups.entries()]
    .reverse()
    .map(([label, list]) => [label, list[0] ?? "", list.at(-1) ?? ""]);
}

/**
 * Billing (prototype `billing`): every business's bill for a month, a quarter, a year or a range,
 * with what was paid and what is due. A row opens that business's bill, where Record payment and
 * Remind are: a row that opens a page holds no buttons.
 */
function PlatformBilling() {
  const [by, setBy] = useState<By>("Month");
  // Null until the reader picks: the API answers with the month in progress.
  const [range, setRange] = useState<[string, string] | null>(null);
  const [search, setSearch] = useState("");
  const [state, setState] = useState<BillState | "">("");
  // The menu's business picker narrows the rows and the figures to one business.
  const { business } = useVenues();
  const load = useLoad("billing-overview", () => {
    const q = new URLSearchParams();
    if (range) {
      q.set("from", range[0]);
      q.set("to", range[1]);
    }
    if (business !== "all") q.set("businessId", business);
    return api.get<BillingOverview>(`/api/billing/overview${q.size ? `?${q}` : ""}`);
  }, [range?.[0], range?.[1], business]);
  const o = load.data;
  const months = o?.months ?? [];
  const list = periods(by, months);
  const label =
    o === null
      ? ""
      : o.from === o.to
        ? monthName(o.from)
        : (list.find(([, f, t]) => f === o.from && t === o.to)?.[0] ??
          `${monthName(o.from)} to ${monthName(o.to)}`);
  const rows = (o?.rows ?? []).filter(
    (r) =>
      (!state || r.state === state) &&
      `${r.name} ${r.ownerName ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const t = o?.totals;
  const pick = (next: By) => {
    setBy(next);
    if (next === "Custom") return;
    const first = periods(next, months)[0];
    if (first) setRange([first[1], first[2]]);
  };
  const rate = (r: BillingRow) => {
    if (r.lowerRate) {
      return (
        <>
          <span className="num">{percent(r.rateBp)}</span>
          <div className="sub">lower rate above the threshold</div>
        </>
      );
    }
    return (
      <>
        <span className="num">{percent(r.rateBp)}</span>
        {r.minimum ? <div className="sub nowrap">Minimum</div> : null}
      </>
    );
  };
  return (
    <>
      <Head
        title="Billing"
        sub={`${label}${label ? " · " : ""}What each business owes HashiNet${o ? ` · ${counted(rows.length, o.rows.length, "business", "businesses")}` : ""}`}
      />
      {load.error ? <LoadFailed error={load.error} retry={load.reload} /> : null}
      {t ? (
        <Figs
          items={[
            [
              "Billed",
              tsh(t.billedTsh),
              // One-offs unpaid from earlier months ride on the period as a worklist: the figure says so.
              t.carriedTsh
                ? `with ${tsh(t.carriedTsh)} unpaid from earlier months`
                : `${t.venues} ${t.venues === 1 ? "venue" : "venues"} · ${tsh(t.salesTsh)} in sales`,
            ],
            [
              "Paid",
              tsh(t.paidTsh),
              t.collectedBp === null
                ? "nothing billed"
                : `${Math.round(t.collectedBp / 100)}% collected`,
            ],
            ["Due now", tsh(t.owedNowTsh), t.owedNowTsh ? "from any month" : "nothing owed"],
            [
              "Overdue now",
              tsh(t.overdueNowTsh),
              t.overdueNow.length ? t.overdueNow.join(", ") : "none past its date",
            ],
          ]}
        />
      ) : null}
      <section className="panel">
        <form className="audit-filters" onSubmit={(e) => e.preventDefault()}>
          <div className="field grow">
            <label htmlFor="bq">Search</label>
            <input
              id="bq"
              className="input"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="bb">By</label>
            <select
              id="bb"
              className="input"
              value={by}
              onChange={(e) => pick(e.target.value as By)}
            >
              {(["Month", "Quarter", "Year", "Custom"] as const).map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </div>
          {by === "Custom" && o ? (
            (["From", "To"] as const).map((which, n) => (
              <div className="field date-pair" key={which}>
                <label htmlFor={`b${which}`}>{which}</label>
                <select
                  id={`b${which}`}
                  className="input"
                  value={n === 0 ? o.from : o.to}
                  onChange={(e) => {
                    const next: [string, string] =
                      n === 0 ? [e.target.value, o.to] : [o.from, e.target.value];
                    setRange(next.toSorted() as [string, string]);
                  }}
                >
                  {months.map((m) => (
                    <option key={m} value={m}>
                      {monthName(m)}
                    </option>
                  ))}
                </select>
              </div>
            ))
          ) : (
            <div className="field">
              <label htmlFor="bp">{by}</label>
              <select
                id="bp"
                className="input"
                value={o ? `${o.from}|${o.to}` : ""}
                onChange={(e) => setRange(e.target.value.split("|") as [string, string])}
              >
                {list.map(([l, f, to]) => (
                  <option key={l} value={`${f}|${to}`}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="field">
            <label htmlFor="bs">Status</label>
            <select
              id="bs"
              className="input"
              value={state}
              onChange={(e) => setState(e.target.value as BillState | "")}
            >
              <option value="">All</option>
              {(Object.keys(STATE) as BillState[]).map((s) => (
                <option key={s} value={s}>
                  {STATE[s][0]}
                </option>
              ))}
            </select>
          </div>
        </form>
      </section>
      {o ? (
        <Panel>
          {rows.length ? (
            <Table
              cols={[
                ["Business"],
                ["Sales", true],
                ["Rate", true],
                ["Billed", true],
                ["Paid", true],
                ["Amount due", true],
                ["Status"],
              ]}
              rows={rows.map((r) => ({
                key: r.businessId,
                href: `/billing/${r.businessId}`,
                cells: [
                  <div key="b">
                    <div className="name">{r.name}</div>
                    <div className="sub">{r.ownerName ?? "No owner yet"}</div>
                  </div>,
                  <span className="nowrap" key="s">
                    {tsh(r.salesTsh)}
                  </span>,
                  <div key="r">{rate(r)}</div>,
                  <div key="f">
                    <span className="nowrap">{tsh(r.billedTsh)}</span>
                    {r.oneOffTsh ? (
                      <div className="sub nowrap">{tsh(r.oneOffTsh)} one-off</div>
                    ) : null}
                  </div>,
                  <span className="nowrap" key="p">
                    {tsh(r.paidTsh)}
                  </span>,
                  <span className="nowrap" key="d">
                    {tsh(r.dueTsh)}
                  </span>,
                  <div key="st">
                    <Pill kind={STATE[r.state][1]}>{STATE[r.state][0]}</Pill>
                    {r.state === "open" && o.invoicedOn ? (
                      <div className="sub">Billed on {fullDay(o.invoicedOn)}</div>
                    ) : r.monthsBilled > 1 && r.state !== "paid" ? (
                      <div className="sub">
                        {r.monthsPaid} of {r.monthsBilled} months paid
                      </div>
                    ) : null}
                    {/* Overdue from another month: the row says so, as the card does. */}
                    {r.overdueNowTsh > r.overdueTsh ? (
                      <div className="sub nowrap">{tsh(r.overdueNowTsh)} overdue now</div>
                    ) : null}
                  </div>,
                ],
              }))}
            />
          ) : (
            <p className="muted empty">Nothing matches these filters.</p>
          )}
        </Panel>
      ) : null}
      <p className="muted small">
        Fees are counted on each sold voucher&apos;s price, less refunds, with a minimum of{" "}
        {o ? tsh(o.minimumTsh) : "the minimum"} a month per serving venue. One-off charges are
        onboarding. A payment settles the oldest bill first.
      </p>
    </>
  );
}
