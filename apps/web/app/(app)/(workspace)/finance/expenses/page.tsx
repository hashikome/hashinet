"use client";

import type { ExpenseLine, ExpenseList } from "@hashinet/types";
import { CATEGORY_NAME } from "@hashinet/types";
import Link from "next/link";
import { useState } from "react";
import {
  AddExpense,
  CorrectExpense,
  PayBill,
  VoidExpense,
} from "@/components/books/expense-dialogs";
import { RowMenu } from "@/components/ui/row-menu";
import { Button, Figs, Head, Panel, Pill, Table } from "@/components/ui/ui";
import { api } from "@/lib/api";
import { GROUP_NAME, paidFromText, STATUS } from "@/lib/books";
import { calendarDay, monthName, shortDate } from "@/lib/dates";
import { LoadFailed, useLoad } from "@/lib/load";
import { tsh } from "@/lib/money";
import { useCan, useSession } from "@/lib/session";
import { useVenues } from "@/lib/venues";
import { counted } from "@/lib/words";

type Open = { kind: "add" } | { kind: "correct" | "void" | "pay"; line: ExpenseLine } | null;
const STATUSES: [string, string][] = [
  ["paid", "Paid"],
  ["due", "Due"],
  ["overdue", "Overdue"],
  ["credited", "Credited"],
  ["void", "Void"],
  ["investment", "Investment"],
];
const day = (on: string) => shortDate(calendarDay(on));

/**
 * Finance › Expenses (prototype `expenses`): what the business spends, HashiNet's invoices among them by
 * themselves; each entered one is corrected or voided with a reason, never deleted. A venue manager keeps
 * their venues'.
 */
export default function ExpensesPage() {
  const { me } = useSession();
  const can = useCan();
  const { all, shown, filter } = useVenues();
  const whole = me.active.venueIds === null;
  const [month, setMonth] = useState("");
  const [venue, setVenue] = useState("");
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Open>(null);
  // The menu's venue sets the page's; the page's own Venue filter narrows across several.
  const inView = filter === "all" ? venue : filter;
  const query = new URLSearchParams({ month, venue: inView, status, q }).toString();
  const list = useLoad("expenses", () => api.get<ExpenseList>(`/api/expenses?${query}`), [
    me.active.id,
    query,
  ]);
  const done = () => {
    setOpen(null);
    void list.reload();
  };
  const scope = shown.length === 1 ? shown[0]?.name : whole ? "The whole business" : "Your venues";
  // A column and a filter by the reader's scope, never by what the rows happen to hold.
  const venues = filter === "all" && all.length > 1;
  const head = (
    <Head
      title="Expenses"
      sub={`What ${me.active.business?.name ?? "the business"} spends${list.data ? ` · ${counted(list.data.lines.length, list.data.lines.length, "expense")}` : ""} · ${scope}`}
      actions={
        can("expense.record") ? (
          <Button kind="primary" icon="plus" onClick={() => setOpen({ kind: "add" })}>
            Add an expense
          </Button>
        ) : null
      }
    />
  );
  const data = list.data;
  const shownMonth = data ? monthName(data.month) : "";
  const f = data?.figures;
  return (
    <>
      {head}
      {list.error ? <LoadFailed error={list.error} retry={list.reload} /> : null}
      {data && f ? (
        <>
          <Figs
            items={[
              [
                `Costs in ${shownMonth}`,
                tsh(f.costsTsh),
                // HashiNet's fees are the whole business's: a venue manager's costs never hold them.
                // A credit from HashiNet after a month closed can leave its fees below nothing.
                can("billing.read")
                  ? f.hashinetFeesTsh < 0
                    ? `after ${tsh(-f.hashinetFeesTsh)} credited by HashiNet`
                    : `${tsh(f.hashinetFeesTsh)} of them HashiNet's fees`
                  : "at your venues",
              ],
              [
                "Owed now",
                tsh(f.owedTsh),
                f.owedBills
                  ? `${f.owedBills} ${f.owedBills === 1 ? "bill" : "bills"}, ${f.overdueBills} overdue`
                  : "nothing owed",
              ],
              ["Invested", tsh(f.investedTsh), "equipment and setups, outside profit"],
            ]}
          />
          <section className="panel">
            <form className="audit-filters" onSubmit={(e) => e.preventDefault()}>
              <div className="field grow">
                <label htmlFor="exp-q">Search</label>
                <input
                  id="exp-q"
                  className="input"
                  type="search"
                  placeholder="Fibre internet"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="exp-month">Month</label>
                <select
                  id="exp-month"
                  className="input"
                  value={month}
                  onChange={(e) => setMonth(e.target.value)}
                >
                  <option value="">All months</option>
                  {data.months.map((m) => (
                    <option key={m} value={m}>
                      {monthName(m)}
                    </option>
                  ))}
                </select>
              </div>
              {venues ? (
                <div className="field">
                  <label htmlFor="exp-venue">Venue</label>
                  <select
                    id="exp-venue"
                    className="input"
                    value={venue}
                    onChange={(e) => setVenue(e.target.value)}
                  >
                    <option value="">All venues</option>
                    {all.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                    {whole ? <option value="business">The whole business</option> : null}
                  </select>
                </div>
              ) : null}
              <div className="field">
                <label htmlFor="exp-status">Status</label>
                <select
                  id="exp-status"
                  className="input"
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                >
                  <option value="">Any</option>
                  {STATUSES.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </div>
            </form>
          </section>
          <Panel>
            {data.lines.length ? (
              <Table
                cols={[
                  ["Date"],
                  ["What"],
                  ["Category"],
                  ...(venues ? ([["Venue"]] as [string][]) : []),
                  ["Amount", true],
                  ["Paid"],
                  [""],
                ]}
                rows={data.lines.map((e) => ({
                  key: e.id,
                  cells: [
                    <span className="nowrap" key="d">
                      {day(e.bookedOn)}
                    </span>,
                    <span key="w">
                      <span className="name">
                        {e.what}
                        {e.recordedLate ? " (recorded late)" : ""}
                      </span>
                      {e.recordedLate ? <div className="sub">Dated {day(e.on)}</div> : null}
                      {e.invoiceNo && !e.hashinet ? <div className="sub">{e.invoiceNo}</div> : null}
                      {e.corrected ? <div className="sub">Corrected: {e.corrected}</div> : null}
                    </span>,
                    <span key="c">
                      {CATEGORY_NAME[e.category]}
                      <div className="sub">{GROUP_NAME[e.group]}</div>
                    </span>,
                    ...(venues
                      ? [
                          e.venue ? (
                            e.venue.name
                          ) : (
                            <span className="muted" key="v">
                              The whole business
                            </span>
                          ),
                        ]
                      : []),
                    <span className="nowrap" key="a">
                      {tsh(e.amountTsh)}
                    </span>,
                    <PaidCell line={e} key="p" />,
                    <LineAction line={e} whole={whole} open={setOpen} key="x" />,
                  ],
                }))}
              />
            ) : (
              <p className="muted empty">
                {month || venue || status || q
                  ? "Nothing matches these filters."
                  : "No expenses yet. Add what the business spends: its rent, its internet, its staff."}
              </p>
            )}
          </Panel>
        </>
      ) : null}
      {open?.kind === "add" ? <AddExpense onClose={() => setOpen(null)} onDone={done} /> : null}
      {open?.kind === "correct" ? (
        <CorrectExpense expense={open.line} onClose={() => setOpen(null)} onDone={done} />
      ) : null}
      {open?.kind === "void" ? (
        <VoidExpense expense={open.line} onClose={() => setOpen(null)} onDone={done} />
      ) : null}
      {open?.kind === "pay" ? (
        <PayBill bill={open.line} onClose={() => setOpen(null)} onDone={done} />
      ) : null}
    </>
  );
}

/** Paid, and how; or a bill's status, who is owed and when. */
function PaidCell({ line: e }: { line: ExpenseLine }) {
  const [label, kind] = STATUS[e.status];
  return (
    <span>
      <Pill kind={kind}>{label}</Pill>
      <div className="sub nowrap">
        {e.status === "paid"
          ? paidFromText(e)
          : e.status === "void" || e.status === "credited"
            ? e.owedTo
            : `${e.owedTo ?? ""}${e.dueOn ? `, due ${day(e.dueOn)}` : ""}`}
      </div>
    </span>
  );
}

/** An entered expense is corrected or voided; HashiNet's are paid from Bills to pay. */
function LineAction({
  line: e,
  whole,
  open,
}: {
  line: ExpenseLine;
  whole: boolean;
  open: (o: Open) => void;
}) {
  if (e.hashinet) {
    return whole ? (
      <Link className="link" href="/bills">
        Bills to pay
      </Link>
    ) : (
      <span className="muted small">HashiNet's</span>
    );
  }
  const items = [
    ...(e.leftTsh > 0
      ? [{ label: "Record payment", onSelect: () => open({ kind: "pay", line: e }), danger: false }]
      : []),
    // What a handover or a statement stands on isn't corrected or voided; a closed month's is, in the
    // open month.
    ...(e.fixable
      ? [{ label: "Correct", onSelect: () => open({ kind: "correct", line: e }), danger: false }]
      : []),
    // Paid on, a bill is corrected, never voided.
    ...(e.voidable
      ? [{ label: "Void", onSelect: () => open({ kind: "void", line: e }), danger: true }]
      : []),
  ];
  return items.length ? <RowMenu label={`Actions for ${e.what}`} items={items} /> : null;
}
