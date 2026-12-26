"use client";

import type { CashView, PaymentsReceived, RevenueSource, TodaySummary } from "@hashinet/types";
import { useState } from "react";
import { Button, CopyText, Figs, Head, Panel, Pill, Table } from "@/components/ui/ui";
import { api } from "@/lib/api";
import { monthName, when } from "@/lib/dates";
import { LoadFailed, useLoad } from "@/lib/load";
import { tsh } from "@/lib/money";
import { useCan, useSession } from "@/lib/session";
import { useVenues } from "@/lib/venues";
import { counted } from "@/lib/words";

const METHOD: Record<RevenueSource, string> = {
  cash: "Cash",
  mobile_money: "Mobile money",
  card: "Card",
};

/** "November 2026", from "2026-11". */

/** Finance › Sales (prototype `payments`): what guests paid this business in a month, and refunds. */
export default function PaymentsPage() {
  const { me } = useSession();
  const { all, shown, filter } = useVenues();
  const [month, setMonth] = useState<string | null>(null);
  const [more, setMore] = useState<PaymentsReceived["payments"]>([]);
  const [next, setNext] = useState<string | null>(null);
  const venueId = filter === "all" ? null : filter;
  const path = (before: string | null) => {
    const q = new URLSearchParams();
    if (month) q.set("month", month);
    if (venueId) q.set("venueId", venueId);
    if (before) q.set("before", before);
    return `/api/payments/received?${q}`;
  };
  const list = useLoad("payments", async () => {
    const page = await api.get<PaymentsReceived>(path(null));
    setMore([]);
    setNext(page.nextBefore);
    return page;
  }, [me.active.id, month, venueId]);

  const today = useLoad(
    "today",
    () => api.get<TodaySummary>(`/api/analytics/today${venueId ? `?venueId=${venueId}` : ""}`),
    [me.active.id, venueId],
  );
  const data = list.data;
  const label = data ? monthName(data.month) : "";
  const current = data?.current ?? true;
  const scope = shown.length === 1 ? shown[0]?.name : "All venues";
  const rows = data ? [...data.payments, ...more] : [];
  const showsVenue = all.length > 1;
  const sells = useCan()("sale.record");
  // The cash in the reader's hands, across days, until they hand it over.
  const cash = useLoad("cash", () => api.get<CashView>("/api/cash"), [me.active.id]);

  return (
    <>
      <Head
        title="Sales"
        sub={`${label ? `${label} · ` : ""}what guests paid${data ? ` · ${counted(data.count, data.count, "payment")}` : ""} · ${scope}`}
      />
      {list.error ? <LoadFailed error={list.error} retry={list.reload} /> : null}
      {data ? (
        <>
          <Figs
            items={[
              ["Received", tsh(data.totalTsh), `${label}${current ? " so far" : ""}`],
              [
                "Today",
                tsh(today.data?.takingsTsh ?? 0),
                `${today.data?.sold ?? 0} ${today.data?.sold === 1 ? "voucher" : "vouchers"} so far${
                  Number(today.data?.refundsTsh ?? 0) > 0
                    ? `, ${tsh(today.data?.refundsTsh ?? 0)} refunded`
                    : ""
                }`,
              ],
              // Only whoever sells holds cash to hand over; the accountant never does.
              ...(sells
                ? [
                    ["Your cash", tsh(cash.data?.me?.heldTsh ?? 0), "to hand over"] satisfies [
                      string,
                      string,
                      string,
                    ],
                  ]
                : []),
            ]}
          />
          {data.months.length > 1 ? (
            <section className="panel">
              <form className="audit-filters" onSubmit={(e) => e.preventDefault()}>
                <div className="field">
                  <label htmlFor="pay-month">Month</label>
                  <select
                    id="pay-month"
                    className="input"
                    value={data.month}
                    onChange={(e) => setMonth(e.target.value)}
                  >
                    {data.months.map((m) => (
                      <option key={m} value={m}>
                        {monthName(m)}
                      </option>
                    ))}
                  </select>
                </div>
              </form>
            </section>
          ) : null}
          <Panel>
            {rows.length ? (
              <Table
                cols={[
                  ["Time"],
                  ["Package"],
                  ["Paid by"],
                  ["Sold by"],
                  ["Amount", true],
                  ["Status"],
                  ...(showsVenue ? ([["Venue"]] as [string][]) : []),
                ]}
                rows={rows.map((p) => ({
                  key: p.id,
                  cells: [
                    <span className="nowrap" key="t">
                      {when(p.occurredAt)}
                    </span>,
                    p.packageName ?? "A package since removed",
                    <span key="m">
                      {METHOD[p.source]}
                      <div className="sub">
                        {p.reference ? (
                          <CopyText text={p.reference} />
                        ) : p.paidTo ? (
                          `At the counter, to ${p.paidTo.through} ${p.paidTo.number}`
                        ) : (
                          "At the counter"
                        )}
                      </div>
                    </span>,
                    p.by ?? "Bought online",
                    tsh(p.amountTsh),
                    p.kind === "refund" ? (
                      <Pill key="s" kind="neutral">
                        Refunded
                      </Pill>
                    ) : (
                      <Pill key="s" kind="ok">
                        Paid
                      </Pill>
                    ),
                    ...(showsVenue ? [p.venueName ?? ""] : []),
                  ],
                }))}
              />
            ) : (
              <p className="muted empty">No payments yet. Each sale shows here as it is made.</p>
            )}
            {next ? (
              <div className="actions" style={{ marginTop: 12 }}>
                <Button
                  onClick={async () => {
                    const page = await api.get<PaymentsReceived>(path(next));
                    setMore((m) => [...m, ...page.payments]);
                    setNext(page.nextBefore);
                  }}
                >
                  Load more
                </Button>
              </div>
            ) : null}
          </Panel>
        </>
      ) : null}
    </>
  );
}
