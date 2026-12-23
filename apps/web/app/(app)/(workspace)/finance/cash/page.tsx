"use client";

import type {
  CashHolder,
  CashView,
  CostToApprove,
  HandoverToCount,
  Loan,
  MoneyView,
  UnnamedPayment,
} from "@hashinet/types";
import { CATEGORY_NAME } from "@hashinet/types";
import Link from "next/link";
import { useState } from "react";
import { CountCash, DeclineCost, HandOver } from "@/components/books/cash-dialogs";
import { amt, CashFlow } from "@/components/books/cash-flow";
import { CashNotices } from "@/components/books/cash-notices";
import { NamePaymentAccount } from "@/components/books/expense-dialogs";
import { MoveBetween, MoveMoney } from "@/components/books/money-dialogs";
import { Button, Figs, Head, Panel, Table, useToast } from "@/components/ui/ui";
import { api, messageOf } from "@/lib/api";
import { calendarDay, clock, monthName, shortDate } from "@/lib/dates";
import { LoadFailed, useLoad } from "@/lib/load";
import { tsh } from "@/lib/money";
import { useCan, useSession } from "@/lib/session";
import { useVenues } from "@/lib/venues";
import { firstName } from "@/lib/words";

type Open =
  | { kind: "hand" }
  | { kind: "count"; handover: HandoverToCount; forName: string | null }
  | { kind: "decline"; cost: CostToApprove }
  | { kind: "move"; direction: "in" | "out"; repaying: Loan | null }
  | { kind: "transfer" }
  | { kind: "name"; payment: UnnamedPayment }
  | null;

const day = (d: string) => shortDate(calendarDay(d));
/** "August" from "2026-08". */
const monthOnly = (m: string) => monthName(m).split(" ")[0] ?? m;

/**
 * Finance › Cash (prototype `cash`, `venueCash`): the cash in people's hands, what waits to be counted or
 * approved, and today's movements. A venue manager sees their venues' people; the whole business's
 * keepers see everyone. Cash stays with whoever took it until it is handed over and counted.
 */
export default function CashPage() {
  const { me } = useSession();
  const can = useCan();
  const toast = useToast();
  const { shown, all } = useVenues();
  const whole = me.active.venueIds === null;
  const [open, setOpen] = useState<Open>(null);
  const [acting, setActing] = useState("");
  const books = can("money_account.read");
  const cash = useLoad(
    "cash",
    async () => ({
      cash: await api.get<CashView>("/api/cash"),
      money: books ? await api.get<MoneyView>("/api/money") : null,
    }),
    [me.active.id, books],
  );
  const done = () => {
    setOpen(null);
    void cash.reload();
  };
  /** A one-click action on a row: approve, recover, write off. */
  const act = async (key: string, send: () => Promise<unknown>, said: string) => {
    setActing(key);
    try {
      await send();
      toast(said);
      void cash.reload();
    } catch (e) {
      toast(messageOf(e));
    } finally {
      setActing("");
    }
  };
  const data = cash.data?.cash ?? null;
  const money = cash.data?.money ?? null;
  const mine = data?.me ?? null;
  const scope = whole
    ? "The whole business"
    : shown.length === 1 && all.length > 1
      ? (shown[0]?.name ?? "Your venues")
      : "Your venues";
  const handOver =
    mine && mine.freeTsh > 0 && data?.targets.length ? (
      <Button kind="primary" onClick={() => setOpen({ kind: "hand" })}>
        Hand over cash
      </Button>
    ) : null;
  const moneyActions = money ? (
    <>
      {money.canTransfer && money.accounts.length > 1 ? (
        <Button onClick={() => setOpen({ kind: "transfer" })}>Move between accounts</Button>
      ) : null}
      {money.canMove && money.accounts.length ? (
        <>
          <Button onClick={() => setOpen({ kind: "move", direction: "out", repaying: null })}>
            Take money out
          </Button>
          <Button
            kind="primary"
            onClick={() => setOpen({ kind: "move", direction: "in", repaying: null })}
          >
            Add money
          </Button>
        </>
      ) : null}
    </>
  ) : null;
  const head = books ? (
    <Head
      title="Cash and loans"
      sub="The business's accounts, the cash in people's hands, and loans."
      actions={moneyActions}
    />
  ) : (
    <Head title="Cash" sub={`The cash in your people's hands · ${scope}`} actions={handOver} />
  );
  if (cash.error) {
    return (
      <>
        {head}
        <LoadFailed error={cash.error} retry={cash.reload} />
      </>
    );
  }
  if (!data) return head;
  const people = data.people ?? [];
  const inHands = people.reduce((n, p) => n + p.heldTsh, 0);
  /** Where one person's cash stands, and what the reader can do about it from here. */
  const stateOf = (p: CashHolder): [string, React.ReactNode] => {
    if (p.state === "handed_out") {
      const counting = data.toCount.find((h) => h.fromId === p.membershipId);
      return [
        `Handed to ${firstName(p.handedTo ?? "")}, not counted yet`,
        counting ? (
          <button
            key="count"
            className="link"
            type="button"
            onClick={() => setOpen({ kind: "count", handover: counting, forName: null })}
          >
            Count it
          </button>
        ) : p.countFor && p.handedTo ? (
          <button
            key="count"
            className="link"
            type="button"
            onClick={() =>
              p.countFor &&
              setOpen({
                kind: "count",
                forName: p.handedTo,
                handover: {
                  id: p.countFor.handoverId,
                  fromId: p.membershipId,
                  from: p.name,
                  amountTsh: p.countFor.amountTsh,
                  at: "",
                },
              })
            }
          >
            Count it for {firstName(p.handedTo)}
          </button>
        ) : null,
      ];
    }
    if (p.state === "short" && p.short) {
      const short = p.short;
      return [
        `${tsh(short.shortTsh)} short in a handover`,
        data.canSettle ? (
          <span className="actions" key="settle">
            <button
              className="link"
              type="button"
              disabled={acting === short.handoverId}
              onClick={() =>
                act(
                  short.handoverId,
                  () =>
                    api.post(`/api/cash/handovers/${short.handoverId}/settle`, { how: "recover" }),
                  `${firstName(p.name)} holds ${tsh(short.shortTsh)} to bring: it shows as cash to hand over.`,
                )
              }
            >
              Recover
            </button>{" "}
            <button
              className="link danger"
              type="button"
              disabled={acting === short.handoverId}
              onClick={() =>
                act(
                  short.handoverId,
                  () =>
                    api.post(`/api/cash/handovers/${short.handoverId}/settle`, {
                      how: "write_off",
                    }),
                  `${tsh(short.shortTsh)} written off as lost.`,
                )
              }
            >
              Write off
            </button>
          </span>
        ) : (
          <span className="muted small" key="settle">
            for the owner to settle
          </span>
        ),
      ];
    }
    return [
      "From cash sales",
      p.membershipId === mine?.membershipId && p.freeTsh > 0 && data.targets.length ? (
        <button key="hand" className="link" type="button" onClick={() => setOpen({ kind: "hand" })}>
          Hand over
        </button>
      ) : null,
    ];
  };
  return (
    <>
      {head}
      <CashNotices notices={data.notices} onDismissed={() => void cash.reload()} />
      {money ? (
        <Figs
          items={[
            [
              "Cash today",
              tsh(money.cashTodayTsh),
              `${tsh(money.inAccountsTsh)} in the business's accounts, ${tsh(money.inHandsTsh)} in people's hands`,
            ],
            [
              "Money added, net",
              tsh(money.addedNetTsh),
              money.addedNetTsh < 0
                ? "Taken out: drawings were more than own money put in"
                : "Own money put in, less drawings",
            ],
            [
              "Loans owed",
              tsh(money.loansOwedTsh),
              money.loansOwedTsh ? "Still being repaid" : "No loans",
            ],
            [
              "Runway",
              money.runwayMonths === null ? "Not shrinking" : `${money.runwayMonths} months`,
              money.burnMonths.length
                ? `Trading costs took ${tsh(money.burnTsh)} a month, average of ${monthOnly(money.burnMonths[0] ?? "")} to ${monthOnly(money.burnMonths.at(-1) ?? "")}`
                : "No whole month of trading yet",
            ],
          ]}
        />
      ) : (
        <Figs
          items={[
            ["In people's hands", tsh(inHands), "until handed over or paid into an account"],
            ...(mine
              ? [
                  ["You hold", tsh(mine.heldTsh), "to hand over or bank"] satisfies [
                    string,
                    string,
                    string,
                  ],
                ]
              : []),
          ]}
        />
      )}
      {data.toCount.length ? (
        <Panel title="Waiting for you to count">
          <Table
            cols={[["From"], ["When"], ["Amount", true], [""]]}
            rows={data.toCount.map((h) => ({
              key: h.id,
              cells: [
                h.from,
                <span className="nowrap" key="t">
                  Today, {clock(h.at)}
                </span>,
                tsh(h.amountTsh),
                <Button
                  key="c"
                  kind="primary"
                  onClick={() => setOpen({ kind: "count", handover: h, forName: null })}
                >
                  Count it
                </Button>,
              ],
            }))}
          />
        </Panel>
      ) : null}
      {data.toApprove?.length ? (
        <Panel title="Costs to approve">
          <Table
            cols={[["Who"], ["For"], ["Amount", true], [""]]}
            rows={data.toApprove.map((e) => ({
              key: e.id,
              cells: [
                e.from,
                <div key="f">
                  {e.what}
                  <div className="sub">
                    {CATEGORY_NAME[e.category]} ·{" "}
                    {e.receipt ? (
                      <a
                        className="link"
                        href={api.href(e.receipt)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        See the receipt
                      </a>
                    ) : (
                      "no receipt"
                    )}
                  </div>
                </div>,
                tsh(e.amountTsh),
                <span key="a" className="actions row-actions">
                  <Button onClick={() => setOpen({ kind: "decline", cost: e })}>Decline</Button>
                  <Button
                    kind="primary"
                    busy={acting === e.id}
                    onClick={() =>
                      act(
                        e.id,
                        () => api.post(`/api/cash/costs/${e.id}/approve`),
                        `Approved: ${firstName(e.from)} pays ${tsh(e.amountTsh)} from their cash.`,
                      )
                    }
                  >
                    Approve
                  </Button>
                </span>,
              ],
            }))}
          />
        </Panel>
      ) : null}
      <Panel title="Where the cash is">
        {money ? (
          <Table
            cols={[["Place"], ["What lands here"], ["Amount", true], [""]]}
            rows={[
              ...money.accounts.map((a) => ({
                key: a.id,
                cells: [
                  <span key="a">
                    <Link className="link" href={`/finance/cash/accounts/${a.id}`}>
                      <b>{a.name}</b>
                    </Link>
                    <div className="sub">
                      {[a.provider, a.number].filter(Boolean).join(" · ")}
                      {a.checkedTo ? ` · checked to ${day(a.checkedTo)}` : ""}
                    </div>
                  </span>,
                  a.waysLanding.length ? a.waysLanding.join(", ") : "No way to be paid",
                  amt(a.balanceTsh),
                  "",
                ],
              })),
              // It left one of the accounts above; until it is named, no balance says which.
              ...money.unnamed.map((u) => ({
                key: u.paymentId,
                cells: [
                  <span key="u">
                    <b>Paid to HashiNet, account not named</b>
                    <div className="sub">
                      {u.invoices.join(", ")} · {day(u.receivedOn)}
                    </div>
                  </span>,
                  "Out of one of the accounts above",
                  amt(-u.amountTsh),
                  money.canName ? (
                    <button
                      key="n"
                      type="button"
                      className="link"
                      onClick={() => setOpen({ kind: "name", payment: u })}
                    >
                      Name the account
                    </button>
                  ) : (
                    ""
                  ),
                ],
              })),
              ...people.map((p) => {
                const [state, action] = stateOf(p);
                return {
                  key: p.membershipId,
                  cells: [<b key="n">{p.name}</b>, state, amt(p.heldTsh), action],
                };
              }),
            ]}
            total={["Total", "", tsh(money.cashTodayTsh), ""]}
          />
        ) : people.length ? (
          <Table
            cols={[["Who"], ["State"], ["Amount", true], [""]]}
            rows={people.map((p) => {
              const [state, action] = stateOf(p);
              return {
                key: p.membershipId,
                cells: [<b key="n">{p.name}</b>, state, tsh(p.heldTsh), action],
              };
            })}
          />
        ) : (
          <p className="muted empty">
            {whole ? "Nobody holds cash." : "Nobody holds cash from your venues."}
          </p>
        )}
        {money ? (
          <p className="muted small">
            Cash stays with whoever took it until it is handed over or paid into an account.{" "}
            <Link className="link" href="/finance/accounts">
              Accounts and ways to be paid
            </Link>
          </p>
        ) : null}
      </Panel>
      {money ? (
        <CashFlow
          month={money.cashFlow}
          since={money.cashFlowSince}
          monthLabel={`${monthName(money.month)}, to date`}
          sinceLabel={`Since ${monthName(money.since)}`}
        />
      ) : null}
      <Panel title="Movements today">
        {data.movements?.length ? (
          <Table
            cols={[["When"], ["What"], ["Who"], ["Amount", true]]}
            rows={data.movements.map((m, i) => ({
              key: `${m.at}-${i}`,
              cells: [
                <span className="nowrap" key="w">
                  Today, {clock(m.at)}
                </span>,
                m.what,
                m.who,
                <span className="nowrap" key="a">
                  {m.kind === "handover" || m.kind === "banked"
                    ? tsh(-m.amountTsh)
                    : m.amountTsh < 0
                      ? `−${tsh(-m.amountTsh)}`
                      : tsh(m.amountTsh)}
                </span>,
              ],
            }))}
          />
        ) : (
          <p className="muted empty">No cash moved yet today.</p>
        )}
      </Panel>
      {money ? (
        <Panel title="Money added and taken out">
          {money.added.length ? (
            <Table
              cols={[["Date"], ["What"], ["Who"], ["Amount", true]]}
              rows={money.added.map((a) => ({
                key: a.id,
                cells: [
                  <span className="nowrap" key="d">
                    {day(a.on)}
                  </span>,
                  a.what,
                  <span key="w">
                    {a.who}
                    {a.note ? <div className="sub">{a.note}</div> : null}
                  </span>,
                  amt(a.amountTsh),
                ],
              }))}
            />
          ) : (
            <p className="muted empty">Nothing added or taken out.</p>
          )}
        </Panel>
      ) : null}
      {money?.loans.length ? (
        <Panel title="Loans">
          <Table
            cols={[
              ["Lender"],
              ["Received"],
              ["Amount", true],
              ["Repaid", true],
              ["Owed", true],
              [""],
            ]}
            rows={money.loans.map((l) => ({
              key: l.id,
              cells: [
                <span key="l">
                  <b>{l.lender}</b>
                  {l.note ? <div className="sub">{l.note}</div> : null}
                </span>,
                <span className="nowrap" key="d">
                  {day(l.on)}
                </span>,
                amt(l.amountTsh),
                amt(l.repaidTsh),
                amt(l.owedTsh),
                money.canMove && l.owedTsh > 0 ? (
                  <button
                    key="r"
                    className="link"
                    type="button"
                    onClick={() => setOpen({ kind: "move", direction: "out", repaying: l })}
                  >
                    Record a repayment
                  </button>
                ) : (
                  ""
                ),
              ],
            }))}
          />
        </Panel>
      ) : null}
      {open?.kind === "hand" && mine ? (
        <HandOver me={mine} targets={data.targets} onClose={() => setOpen(null)} onDone={done} />
      ) : null}
      {open?.kind === "move" && money ? (
        <MoveMoney
          direction={open.direction}
          accounts={money.accounts}
          loans={money.loans}
          repaying={open.repaying}
          onClose={() => setOpen(null)}
          onDone={done}
        />
      ) : null}
      {open?.kind === "transfer" && money ? (
        <MoveBetween accounts={money.accounts} onClose={() => setOpen(null)} onDone={done} />
      ) : null}
      {open?.kind === "count" ? (
        <CountCash
          handover={open.handover}
          forName={open.forName}
          onClose={() => setOpen(null)}
          onDone={done}
        />
      ) : null}
      {open?.kind === "decline" ? (
        <DeclineCost cost={open.cost} onClose={() => setOpen(null)} onDone={done} />
      ) : null}
      {open?.kind === "name" ? (
        <NamePaymentAccount payment={open.payment} onClose={() => setOpen(null)} onDone={done} />
      ) : null}
    </>
  );
}
