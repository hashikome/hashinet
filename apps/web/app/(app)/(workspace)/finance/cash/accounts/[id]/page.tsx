"use client";

import type { MoneyAccountPage, StatementCheckRecord } from "@hashinet/types";
import Link from "next/link";
import { use, useState } from "react";
import { ACCOUNT_KIND_NAME } from "@/components/books/money-accounts";
import { CheckStatement, RecordCause } from "@/components/books/money-dialogs";
import { Attention, Button, Figs, Head, Panel, Pill, Table, useToast } from "@/components/ui/ui";
import { api } from "@/lib/api";
import { calendarDay, shortDate, when } from "@/lib/dates";
import { LoadFailed, useLoad } from "@/lib/load";
import { tsh } from "@/lib/money";
import { useSession } from "@/lib/session";

const day = (d: string) => shortDate(calendarDay(d));

/**
 * An account's own page (prototype `moneyAccountPage`): its balance, its movements with the running
 * balance, and its statement checks; a difference waits here until its cause is recorded.
 */
export default function MoneyAccountRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { me } = useSession();
  const toast = useToast();
  const [checking, setChecking] = useState(false);
  const [explaining, setExplaining] = useState<StatementCheckRecord | null>(null);
  const page = useLoad(
    "money-account",
    () => api.get<MoneyAccountPage>(`/api/money/accounts/${id}`),
    [id, me.active.id],
  );
  const crumb = (
    <>
      <Link href="/finance/cash">Cash and loans</Link> /
    </>
  );
  if (page.error) {
    return (
      <>
        <Head title="Account" sub="" crumb={crumb} />
        <LoadFailed error={page.error} retry={page.reload} />
      </>
    );
  }
  if (!page.data) return <Head title="Account" sub="" crumb={crumb} />;
  const { account, moves, checks, canCheck } = page.data;
  const waiting = checks.filter((c) => c.differenceTsh !== 0 && c.cause === null);
  return (
    <>
      <Head
        title={account.name}
        sub={[ACCOUNT_KIND_NAME[account.kind], account.provider, account.number]
          .filter(Boolean)
          .join(" · ")}
        crumb={crumb}
        actions={
          canCheck ? (
            <Button kind="primary" onClick={() => setChecking(true)}>
              Check against statement
            </Button>
          ) : null
        }
      />
      <Figs
        items={[
          [
            "Balance today",
            tsh(account.balanceTsh),
            `Opening ${tsh(account.openingTsh)} on ${day(account.openingOn)}`,
          ],
        ]}
      />
      <p className="muted">
        {account.checkedTo
          ? `Checked against its statement to ${day(account.checkedTo)}.`
          : "Not checked against a statement yet."}{" "}
        Lands here:{" "}
        {account.waysLanding.length ? account.waysLanding.join(", ") : "No way to be paid"}.
      </p>
      {waiting.map((c) => (
        <Attention
          key={c.id}
          bad
          title={`${tsh(c.differenceTsh)} difference on the statement to ${day(c.statementOn)}`}
          action={
            canCheck ? (
              <Button kind="primary" onClick={() => setExplaining(c)}>
                Record the cause
              </Button>
            ) : null
          }
        >
          The statement says {tsh(c.statementTsh)}; HashiNet has {tsh(c.booksTsh)}. Record what
          caused it.
        </Attention>
      ))}
      <Panel title="Movements">
        <Table
          cols={[["Date"], ["What"], ["Amount", true], ["Balance", true]]}
          rows={moves.map((m, i) => ({
            key: `${m.on}-${i}`,
            cells: [
              <span className="nowrap" key="d">
                {day(m.on)}
              </span>,
              m.what,
              m.amountTsh === 0 ? (
                ""
              ) : (
                <span className="num nowrap" key="a">
                  {tsh(m.amountTsh)}
                </span>
              ),
              <span className="num nowrap" key="b">
                {tsh(m.balanceTsh)}
              </span>,
            ],
          }))}
        />
      </Panel>
      <Panel title="Statement checks">
        {checks.length ? (
          <Table
            cols={[
              ["Statement to"],
              ["Statement says", true],
              ["Your books say", true],
              ["Result"],
              ["Checked by"],
            ]}
            rows={checks.map((c) => ({
              key: c.id,
              cells: [
                <span className="nowrap" key="d">
                  {day(c.statementOn)}
                </span>,
                tsh(c.statementTsh),
                tsh(c.booksTsh),
                c.differenceTsh === 0 ? (
                  <Pill key="r" kind="ok">
                    Agrees
                  </Pill>
                ) : c.cause ? (
                  <span key="r">
                    <Pill kind="ok">Explained</Pill>
                    <div className="sub">{c.cause}</div>
                  </span>
                ) : (
                  <Pill key="r" kind="bad">
                    {`${tsh(c.differenceTsh)} to explain`}
                  </Pill>
                ),
                <span key="b">
                  {c.by ?? "Someone who left"}
                  <div className="sub">{when(c.at)}</div>
                </span>,
              ],
            }))}
          />
        ) : (
          <p className="muted empty">
            Not checked yet. Check it against the statement at each month's end, before closing the
            month.
          </p>
        )}
      </Panel>
      {checking ? (
        <CheckStatement
          account={account}
          onClose={() => setChecking(false)}
          onDone={(made) => {
            setChecking(false);
            toast(
              made.differenceTsh === 0
                ? `Agrees. ${account.name} is checked to ${day(made.statementOn)}.`
                : `${tsh(made.differenceTsh)} difference: it stays an issue until its cause is recorded.`,
            );
            void page.reload();
          }}
        />
      ) : null}
      {explaining ? (
        <RecordCause
          account={account}
          check={explaining}
          onClose={() => setExplaining(null)}
          onDone={() => {
            setExplaining(null);
            void page.reload();
          }}
        />
      ) : null}
    </>
  );
}
