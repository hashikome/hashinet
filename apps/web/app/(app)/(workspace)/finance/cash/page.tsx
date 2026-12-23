"use client";

import type { CashHolder, CashView, HandoverToCount } from "@hashinet/types";
import { useState } from "react";
import { CountCash, HandOver } from "@/components/books/cash-dialogs";
import { Button, Figs, Head, Panel, Table, useToast } from "@/components/ui/ui";
import { api, messageOf } from "@/lib/api";
import { CATEGORY_NAME } from "@/lib/books";
import { clock } from "@/lib/dates";
import { LoadFailed, useLoad } from "@/lib/load";
import { tsh } from "@/lib/money";
import { useCan, useSession } from "@/lib/session";
import { useVenues } from "@/lib/venues";

type Open = { kind: "hand" } | { kind: "count"; handover: HandoverToCount } | null;
const first = (name: string) => name.split(" ")[0] ?? name;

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
  const cash = useLoad("cash", () => api.get<CashView>("/api/cash"), [me.active.id]);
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
  const data = cash.data;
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
  const books = can("money_account.read");
  const head = books ? (
    <Head
      title="Cash and loans"
      sub="The business's accounts, the cash in people's hands, and loans."
      actions={handOver}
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
        `Handed to ${first(p.handedTo ?? "")}, not counted yet`,
        counting ? (
          <button
            key="count"
            className="link"
            type="button"
            onClick={() => setOpen({ kind: "count", handover: counting })}
          >
            Count it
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
                  `${first(p.name)} holds ${tsh(short.shortTsh)} to bring: it shows as cash to hand over.`,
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
                  onClick={() => setOpen({ kind: "count", handover: h })}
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
                <Button
                  key="a"
                  kind="primary"
                  busy={acting === e.id}
                  onClick={() =>
                    act(
                      e.id,
                      () => api.post(`/api/cash/costs/${e.id}/approve`),
                      `Approved: ${first(e.from)} pays ${tsh(e.amountTsh)} from their cash.`,
                    )
                  }
                >
                  Approve
                </Button>,
              ],
            }))}
          />
        </Panel>
      ) : null}
      <Panel title="Where the cash is">
        {people.length ? (
          <Table
            cols={[["Who"], ["State"], ["Amount", true], [""]]}
            rows={people.map((p) => {
              const [state, action] = stateOf(p);
              return {
                key: p.membershipId,
                cells: [<b key="n">{p.name}</b>, state, tsh(p.heldTsh), action],
              };
            })}
            {...(books ? { total: ["Total", "", tsh(inHands), ""] } : {})}
          />
        ) : (
          <p className="muted empty">
            {whole ? "Nobody holds cash." : "Nobody holds cash from your venues."}
          </p>
        )}
        {books ? (
          <p className="muted small">
            Cash stays with whoever took it until it is handed over or paid into an account.
          </p>
        ) : null}
      </Panel>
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
      {open?.kind === "hand" && mine ? (
        <HandOver me={mine} targets={data.targets} onClose={() => setOpen(null)} onDone={done} />
      ) : null}
      {open?.kind === "count" ? (
        <CountCash handover={open.handover} onClose={() => setOpen(null)} onDone={done} />
      ) : null}
    </>
  );
}
