"use client";

import {
  CATEGORY_NAME,
  type CostGroup,
  type FinancialAttention,
  type FinancialView,
  type ProfitFigures,
} from "@hashinet/types";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";
import { amt, CashFlow } from "@/components/books/cash-flow";
import { LineChart } from "@/components/ui/chart";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Button,
  Figs,
  Head,
  Panel,
  Pill,
  type PillKind,
  Table,
  useToast,
} from "@/components/ui/ui";
import { api, messageOf } from "@/lib/api";
import { calendarDay, monthName, shortDate } from "@/lib/dates";
import { LoadFailed, useLoad } from "@/lib/load";
import { tsh } from "@/lib/money";
import { useCan, useSession } from "@/lib/session";
import { useVenues } from "@/lib/venues";

export type FinancialTab = "overview" | "pl" | "venues" | "cashflow" | "owns";
const TAB_NAME: Record<FinancialTab, string> = {
  overview: "Overview",
  pl: "Profit and loss",
  venues: "Venues",
  cashflow: "Cash flow",
  owns: "Owns and owes",
};
/** A signed amount in words: a minus for a loss. */
export const signed = (n: number) => (n < 0 ? `−${tsh(-n)}` : tsh(n));
export const short = (m: string) => monthName(m).slice(0, 3);

const andList = (words: string[]) =>
  new Intl.ListFormat("en-GB", { style: "long", type: "conjunction" }).format(words);
/** "August and September 2026", or each with its year when they span two. */
const monthsWords = (months: string[]) =>
  new Set(months.map((m) => m.slice(0, 4))).size === 1
    ? `${andList(months.map((m) => monthName(m).split(" ")[0] ?? m))} ${months[0]?.slice(0, 4) ?? ""}`
    : andList(months.map(monthName));

/** What Reopen asks first: every later closed month reopens with it. */
function reopenWords(reopens: string[]): { title: string; what: string } {
  const later = reopens.slice(1);
  const one = later.length === 1;
  return {
    title: `Reopen ${monthsWords(reopens)}?`,
    what: later.length
      ? `${andList(later.map((m) => monthName(m).split(" ")[0] ?? m))} ${one ? "is" : "are"} closed too: ${one ? "it reopens" : "they reopen"} with it, and you close ${one ? "it" : "them"} again when ${one ? "it is" : "they are"} ready.`
      : "Changes dated in it count in it again, and you close it again when it is ready.",
  };
}
/** A bar's figure where columns are narrow: in thousands, "251k". */
const thousands = (n: number) =>
  n === 0 ? "0" : `${n < 0 ? "−" : ""}${Math.round(Math.abs(n) / 1000)}k`;
const day = (d: string) => shortDate(calendarDay(d));

/**
 * Reports › Financial (prototype `profit`): accounts for running the business, not tax accounts. Each
 * figure is the API's; a venue manager reads their venues' Overview, Profit and loss and Venues, and
 * whoever keeps the whole business's books also its cash flow, what it owns and owes, and its months.
 */
export function Financial({ tab, month }: { tab: FinancialTab; month: string | null }) {
  const { me } = useSession();
  const can = useCan();
  const toast = useToast();
  const router = useRouter();
  const { filter, shown, all } = useVenues();
  const [acting, setActing] = useState("");
  const [reopening, setReopening] = useState<string[] | null>(null);
  const [exporting, setExporting] = useState(false);
  const whole = me.active.venueIds === null;
  const query = new URLSearchParams({
    ...(month ? { month } : {}),
    ...(filter === "all" ? {} : { venue: filter }),
  }).toString();
  const report = useLoad(
    "financial",
    () => api.get<FinancialView>(`/api/books/financial?${query}`),
    [me.active.id, query],
  );
  const v = report.data;
  const tabs: FinancialTab[] = whole
    ? ["overview", "pl", "venues", "cashflow", "owns"]
    : ["overview", "pl", "venues"];
  const open = tabs.includes(tab) ? tab : "overview";
  const href = (t: FinancialTab, m = v?.month ?? month) =>
    `/reports/financial?${new URLSearchParams({ ...(t === "overview" ? {} : { tab: t }), ...(m ? { month: m } : {}) })}`;
  const label = (m: string) => `${monthName(m)}${v && m === v.current ? ", to date" : ""}`;
  const scope =
    shown.length === 1 && (all.length > 1 || !whole)
      ? (shown[0]?.name ?? "Your venues")
      : whole
        ? "The whole business"
        : "Your venues";

  const exportPdf = async () => {
    if (!v) return;
    setExporting(true);
    try {
      await api.download(
        `/api/books/financial/statements?month=${v.month}`,
        `Statements ${v.month}.pdf`,
      );
    } catch (e) {
      toast(messageOf(e));
    } finally {
      setExporting(false);
    }
  };
  /** Close a month; reopening asks first (`reopening`). */
  const close = async (m: string) => {
    setActing(m);
    try {
      await api.post(`/api/books/months/${m}/close`, {});
      toast(`${monthName(m)} is closed: later changes are booked in the open month.`);
      void report.reload();
    } catch (e) {
      toast(messageOf(e));
    } finally {
      setActing("");
    }
  };

  const picker = v ? (
    <form className="inline-filter" onSubmit={(e) => e.preventDefault()}>
      <label className="sr-only" htmlFor="fin-month">
        Period
      </label>
      <select
        id="fin-month"
        className="input"
        value={v.month}
        onChange={(e) => router.replace(href(open, e.target.value))}
      >
        {v.months.map((m) => (
          <option key={m} value={m}>
            {label(m)}
          </option>
        ))}
      </select>
    </form>
  ) : null;
  const head = (
    <Head
      title="Financial"
      sub="Accounts for running the business, not tax accounts."
      crumb={scope}
      actions={
        <>
          {picker}
          {can("money_account.read") && v ? (
            <Button kind="primary" icon="download" busy={exporting} onClick={exportPdf}>
              Export for the bank
            </Button>
          ) : null}
        </>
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
  const was = (get: (x: ProfitFigures) => number) =>
    q ? `${monthName(q.month)}: ${signed(get(q))}` : "the first month in the books";
  const strip = (
    <Figs
      items={[
        ["Net sales", tsh(p.netTsh), was((x) => x.netTsh)],
        ["Gross profit", tsh(p.grossTsh), "after HashiNet's fees"],
        ["Net profit or loss", signed(p.profitTsh), was((x) => x.profitTsh)],
        [
          "Gross margin, share",
          p.netTsh ? `${Math.round((p.grossTsh / p.netTsh) * 100)}%` : "–",
          "of net sales",
        ],
      ]}
    />
  );

  let body: ReactNode = null;
  if (open === "overview") {
    const went: [string, number][] = [
      ["HashiNet's fees", p.directTsh],
      ["Internet, labour and the rest", p.overheadsTsh + p.financeTsh],
      ["Kept as profit", p.profitTsh],
    ];
    body = (
      <>
        <NeedsAttention items={v.attention} month={label(v.month)} />
        <div className="two">
          <Panel title="Profit or loss by month">
            <ProfitBars months={v.byMonth} chosen={v.month} current={v.current} />
          </Panel>
          <Panel title={`Where ${monthName(v.month).split(" ")[0]}'s money went`}>
            <Table
              cols={[["Of every TSh 100 of net sales"], ["TSh", true]]}
              rows={went.map(([what, n]) => ({
                key: what,
                cells: [what, String(p.netTsh ? Math.round((n / p.netTsh) * 100) : 0)],
              }))}
            />
          </Panel>
        </div>
        {v.closes ? (
          <Panel title="Months">
            <Table
              cols={[["Month"], ["State"], [""]]}
              rows={v.closes.map((c) => ({
                key: c.month,
                cells: [
                  <div key="m">
                    <b>{monthName(c.month)}</b>
                    {!c.closed && c.unchecked.length ? (
                      <div className="sub">Not checked to its end: {c.unchecked.join(", ")}</div>
                    ) : null}
                  </div>,
                  c.closed ? (
                    <Pill key="s" kind="ok">
                      Closed
                    </Pill>
                  ) : (
                    <Pill key="s" kind="wait">
                      Open
                    </Pill>
                  ),
                  c.closed ? (
                    v.canReopen ? (
                      <Button key="a" onClick={() => setReopening(c.reopens)}>
                        Reopen
                      </Button>
                    ) : null
                  ) : v.canClose ? (
                    <Button
                      key="a"
                      kind="primary"
                      busy={acting === c.month}
                      onClick={() => close(c.month)}
                    >
                      Close the month
                    </Button>
                  ) : null,
                ],
              }))}
            />
          </Panel>
        ) : null}
      </>
    );
  } else if (open === "pl") {
    body = <ProfitAndLoss p={p} q={q} label={label(v.month)} />;
  } else if (open === "venues") {
    const rows = v.venues.map((x) => ({
      key: x.id,
      cells: [<b key="n">{x.name}</b>, amt(x.salesTsh), amt(-x.costsTsh), amt(x.profitTsh)],
    }));
    if (v.sharedTsh) {
      rows.push({
        key: "shared",
        cells: [
          <span key="n" className="muted">
            Business-wide costs
          </span>,
          amt(0),
          amt(-v.sharedTsh),
          amt(-v.sharedTsh),
        ],
      });
    }
    const costs = p.directTsh + p.overheadsTsh + p.financeTsh;
    body = (
      <Panel title={`Venue by venue, ${label(v.month)}`}>
        <Table
          cols={[["Venue"], ["Sales", true], ["Costs", true], ["Profit or loss", true]]}
          rows={rows}
          total={
            v.sharedTsh === null
              ? undefined
              : ["The business", amt(p.netTsh), amt(-costs), amt(p.profitTsh)]
          }
        />
      </Panel>
    );
  } else if (open === "cashflow") {
    const flow = v.cashFlow;
    body = flow ? (
      <>
        <CashFlow
          month={flow.month}
          since={flow.sinceFigures}
          monthLabel={label(v.month)}
          sinceLabel={`Since ${monthName(flow.since)}`}
        />
        <Panel title="The account by month">
          <LineChart
            values={flow.monthEnds.map((m) => m.inAccountsTsh)}
            axis={flow.monthEnds.map((m) => ({
              key: m.month,
              label: short(m.month),
              past: true,
              complete: m.month !== v.current,
              running: m.month === v.current,
            }))}
            unit="month"
            name="Cash at month's end"
            format={tsh}
            label="The business's cash at each month's end"
          />
          <p className="muted small">
            Money is added and taken out in{" "}
            <Link className="link" href="/finance/cash">
              Cash and loans
            </Link>
            .
          </p>
        </Panel>
      </>
    ) : (
      <p className="muted">Cash flow is for the whole business: choose All venues.</p>
    );
  } else {
    const o = v.owns;
    body = o ? (
      <>
        <Figs
          items={[
            [
              "What the business is worth (estimate)",
              signed(o.worthTsh),
              "What it owns less what it owes, today",
            ],
            ["Owns", tsh(o.ownsTsh), "Cash and equipment"],
            ["Owes", tsh(o.owesTsh), "Unpaid bills and loans"],
          ]}
        />
        <div className="two">
          <Panel title="What the business owns, today">
            <Table
              cols={[["What"], ["Amount", true]]}
              rows={[
                {
                  key: "accounts",
                  cells: [
                    <div key="w">
                      <Link className="link" href="/finance/cash">
                        Cash in the business's accounts
                      </Link>
                      <div className="sub">{o.accounts.join(", ")}</div>
                    </div>,
                    amt(o.inAccountsTsh),
                  ],
                },
                {
                  key: "hands",
                  cells: [
                    <div key="w">
                      <Link className="link" href="/finance/cash">
                        Cash in people's hands
                      </Link>
                      <div className="sub">From cash sales, until handed over</div>
                    </div>,
                    amt(o.inHandsTsh),
                  ],
                },
                {
                  key: "gear",
                  cells: ["Routers, setups and equipment, at cost", amt(o.equipmentTsh)],
                },
              ]}
              total={["Total", amt(o.ownsTsh)]}
            />
          </Panel>
          <Panel title="What it owes, today">
            <Table
              cols={[["What"], ["Amount", true]]}
              rows={[
                {
                  key: "bills",
                  cells: [
                    <Link key="w" className="link" href="/bills">
                      Bills not yet paid
                    </Link>,
                    amt(o.billsTsh),
                  ],
                },
                {
                  key: "loans",
                  cells: [
                    <Link key="w" className="link" href="/finance/cash">
                      Loans
                    </Link>,
                    amt(o.loansTsh),
                  ],
                },
              ]}
              total={["Total", amt(o.owesTsh)]}
            />
          </Panel>
        </div>
        <p className="muted small">Equipment at cost; no depreciation yet.</p>
      </>
    ) : (
      <p className="muted">Owns and owes is for the whole business: choose All venues.</p>
    );
  }

  return (
    <>
      {head}
      <nav className="tabs fin-tabs" aria-label="Financial">
        {tabs.map((t) => (
          <Link
            key={t}
            href={href(t)}
            className={t === open ? "on" : undefined}
            aria-current={t === open ? "page" : undefined}
          >
            {TAB_NAME[t]}
          </Link>
        ))}
      </nav>
      {open === "owns" || open === "cashflow" ? null : strip}
      {body}
      {reopening?.[0] ? (
        <ConfirmDialog
          {...reopenWords(reopening)}
          kind="primary"
          confirm="Reopen"
          done={`${monthsWords(reopening)} ${reopening.length === 1 ? "is" : "are"} open again.`}
          send={() => api.post(`/api/books/months/${reopening[0]}/reopen`, {})}
          onClose={() => setReopening(null)}
          onDone={() => {
            setReopening(null);
            void report.reload();
          }}
        />
      ) : null}
    </>
  );
}

/** Needs attention (prototype `finAttention`): a loss, bills owed, cash still with people, costs to approve. */
function NeedsAttention({ items, month }: { items: FinancialAttention[]; month: string }) {
  const row = (a: FinancialAttention): [string, PillKind, string, string] => {
    if (a.kind === "loss") {
      return ["Loss", "bad", `${tsh(a.amountTsh)} lost in ${month}.`, "?tab=pl"];
    }
    if (a.kind === "owed") {
      const due = a.dueOn ? `, due ${day(a.dueOn)}` : "";
      return [
        a.overdue ? "Overdue" : "Owed",
        a.overdue ? "bad" : "wait",
        `${tsh(a.amountTsh)} owed to ${a.to} for ${a.what.split(" · ")[0]}${due}.`,
        "/bills",
      ];
    }
    if (a.kind === "cash") {
      return ["Cash", "wait", `${a.who} holds ${tsh(a.amountTsh)} to hand over.`, "/finance/cash"];
    }
    return [
      "Approve",
      "wait",
      `${a.who} asks to pay ${tsh(a.amountTsh)} from their cash: ${a.what}.`,
      "/finance/cash",
    ];
  };
  return (
    <Panel title="Needs attention">
      {items.length ? (
        <ul className="rows">
          {items.map((a) => {
            const [tag, kind, text, to] = row(a);
            return (
              <li key={`${a.kind}-${text}`}>
                <span className="att-row">
                  <Pill kind={kind}>{tag}</Pill>
                  <span>{text}</span>
                </span>
                <Link className="link open-link" href={to}>
                  Open
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="muted">Nothing needs a look: bills paid, cash handed over.</p>
      )}
    </Panel>
  );
}

/** Profit or loss by month as columns around zero: the chosen month marked, the month in progress "to date". */
export function ProfitBars({
  months,
  chosen,
  current,
}: {
  months: { month: string; profitTsh: number }[];
  chosen: string;
  current: string;
}) {
  const top = Math.max(...months.map((m) => Math.abs(m.profitTsh)), 1);
  return (
    <div className="pl-bars" role="img" aria-label="Profit or loss by month">
      {months.map(({ month, profitTsh }) => (
        <div key={month} className={`pl-col${month === chosen ? " on" : ""}`}>
          <span className="pl-val">
            <span className="full">{signed(profitTsh)}</span>
            <span className="short">{thousands(profitTsh)}</span>
          </span>
          <div className="pl-track">
            <span
              className={`pl-bar${profitTsh < 0 ? " neg" : ""}${month === current ? " so-far" : ""}`}
              style={{ height: `${Math.max(2, (Math.abs(profitTsh) / top) * 100)}%` }}
            />
          </div>
          <span className="pl-month">
            {short(month)}
            {month === current ? ", to date" : ""}
          </span>
        </div>
      ))}
    </div>
  );
}

/** The profit and loss, against the month before (prototype `profit`'s pl tab). */
function ProfitAndLoss({
  p,
  q,
  label,
}: {
  p: ProfitFigures;
  q: ProfitFigures | null;
  label: string;
}) {
  const of = (x: ProfitFigures | null, category: string) =>
    x?.costs.find((c) => c.category === category)?.amountTsh ?? 0;
  const cells = (name: ReactNode, a: number, b: number | null) =>
    q ? [name, amt(a), amt(b ?? 0)] : [name, amt(a)];
  const total = (key: string, name: string, a: number, b: number | null) => ({
    key,
    cells: cells(<span className="stmt-total">{name}</span>, a, b).map((c, i) =>
      i === 0 ? (
        c
      ) : (
        // biome-ignore lint/suspicious/noArrayIndexKey: cells are positional by column
        <span key={i} className="stmt-total">
          {c}
        </span>
      ),
    ),
  });
  const headRow = (key: string, name: string) => ({
    key,
    cells: q
      ? [
          <span key="h" className="stmt-head">
            {name}
          </span>,
          "",
          "",
        ]
      : [
          <span key="h" className="stmt-head">
            {name}
          </span>,
          "",
        ],
  });
  const group = (g: CostGroup) =>
    p.costs
      .filter((c) => c.group === g)
      .map((c) => ({
        key: c.category,
        cells: cells(
          <Link className="link" href="/finance/expenses">
            {CATEGORY_NAME[c.category]}
          </Link>,
          -c.amountTsh,
          q ? -of(q, c.category) : null,
        ),
      }));
  const rows = [
    {
      key: "sold",
      cells: cells(
        <Link className="link" href="/sales">
          Vouchers sold
        </Link>,
        p.salesTsh,
        q?.salesTsh ?? null,
      ),
    },
    ...(p.refundsTsh || q?.refundsTsh
      ? [{ key: "refunds", cells: cells("Refunds", -p.refundsTsh, q ? -q.refundsTsh : null) }]
      : []),
    total("net", "Net sales", p.netTsh, q?.netTsh ?? null),
    headRow("direct", "Direct costs"),
    ...group("direct"),
    total("gross", "Gross profit", p.grossTsh, q?.grossTsh ?? null),
    headRow("overheads", "Overheads"),
    ...group("overheads"),
    ...(p.financeTsh || q?.financeTsh
      ? [
          total("operating", "Operating profit", p.operatingTsh, q?.operatingTsh ?? null),
          headRow("finance", "Finance"),
          ...group("finance"),
        ]
      : []),
  ];
  return (
    <>
      <Panel title={`Profit and loss, ${label}`}>
        <Table
          cols={
            q
              ? [[""], [short(p.month), true], [short(q.month), true]]
              : [[""], [short(p.month), true]]
          }
          rows={rows}
          total={cells("Net profit or loss", p.profitTsh, q?.profitTsh ?? null)}
        />
      </Panel>
      <p className="muted small">
        Counted in the month each sale or cost is booked
        {p.feeToDate ? "; HashiNet's fees for the month in progress are its fee to date" : ""}.
      </p>
    </>
  );
}
