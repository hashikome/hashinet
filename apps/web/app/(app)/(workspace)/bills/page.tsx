"use client";

import type { BillingAccount, ExpenseLine, ExpenseList, HashiNetPayTo } from "@hashinet/types";
import { useState } from "react";
import { PayBill } from "@/components/books/expense-dialogs";
import { InvoicesPanel, percent } from "@/components/platform/billing";
import { Attention, Button, CopyText, Head, Panel, Pill, Table } from "@/components/ui/ui";
import { api } from "@/lib/api";
import { fullDay, METHOD_NAME, owedText, owedTitle } from "@/lib/billing";
import { paidTsh, STATUS } from "@/lib/books";
import { calendarDay, shortDate } from "@/lib/dates";
import { LoadFailed, useLoad } from "@/lib/load";
import { tsh } from "@/lib/money";
import { useCan, useSession } from "@/lib/session";

/**
 * Finance › Bills to pay (prototype `ownerBilling`): what the business owes, HashiNet's invoices among
 * them: its terms, what is due, its suppliers' bills and its invoices, each a PDF that says how to pay.
 * A venue manager sees their venues' bills alone (prototype `venueBills`).
 */
export default function BillsPage() {
  const can = useCan();
  return can("billing.read") ? <WholeBills /> : <VenueBills />;
}

function WholeBills() {
  const { me } = useSession();
  const load = useLoad("billing-account", () => api.get<BillingAccount>("/api/billing/account"), [
    me.active.id,
  ]);
  const head = (
    <Head title="Bills to pay" sub="What the business owes, HashiNet's invoices among them" />
  );
  if (load.error) {
    return (
      <>
        {head}
        <LoadFailed error={load.error} retry={load.reload} />
      </>
    );
  }
  const a = load.data;
  if (!a) return head;
  const last = a.payments[0] ?? null;
  return (
    <>
      {head}
      {a.owed.length ? (
        <Attention bad={a.overdueTsh > 0} title={owedTitle(a)}>
          {owedText(a)}
        </Attention>
      ) : (
        // With nothing owed the page says so, and what was last paid.
        <Panel title="Nothing due">
          <p className="muted">
            {last
              ? `Your last payment: ${tsh(last.amountTsh)} on ${fullDay(last.receivedOn)}, for ${last.invoices.join(", ")}.`
              : "No invoices to pay yet."}
          </p>
        </Panel>
      )}
      <SupplierBills title="Other bills" empty={null} />
      {a.owed.length ? <HowToPay payTo={a.payTo} /> : null}
      <Panel title={`${percent(a.terms.rateBp)} of each venue's sales`}>
        <p className="muted">
          At least {tsh(a.terms.minimumTsh)} a month per venue, and {percent(a.terms.lowerRateBp)}{" "}
          on sales above {tsh(a.terms.lowerRateAboveTsh)} a month.
        </p>
      </Panel>
      <InvoicesPanel
        invoices={a.invoices}
        ownerName={a.owner?.name ?? null}
        claims={a.claims}
        payments={a.payments}
        onChanged={load.reload}
      />
      {a.payments.length ? (
        <Panel title="Payments to HashiNet">
          <Table
            cols={[["Date"], ["For"], ["How"], ["Amount", true]]}
            rows={a.payments.map((m) => ({
              key: m.id,
              cells: [
                fullDay(m.receivedOn),
                m.invoices.join(", "),
                `${METHOD_NAME[m.method]}${m.reference ? ` · ${m.reference}` : ""}`,
                tsh(m.amountTsh),
              ],
            }))}
          />
        </Panel>
      ) : null}
    </>
  );
}

/** Where to pay HashiNet, while anything is due (prototype `ownerBilling`): each detail set, to copy. */
function HowToPay({ payTo }: { payTo: HashiNetPayTo }) {
  const details: [string, string | null][] = [
    ["Mobile money business number", payTo.mobileMoney],
    ["Name it shows", payTo.mobileMoneyName],
    ["Bank", payTo.bankName],
    ["Branch", payTo.bankBranch],
    ["Bank account number", payTo.bankAccount],
    ["SWIFT", payTo.bankSwift],
    ["Account name", payTo.accountName],
  ];
  return (
    <Panel title="How to pay HashiNet">
      <ul className="rows">
        {details.map(([label, value]) =>
          value ? (
            <li key={label}>
              <span className="muted">{label}</span>
              <span className="num">
                <CopyText text={value} />
              </span>
            </li>
          ) : null,
        )}
        <li>
          <span className="muted">Reference</span>
          <span>the invoice number</span>
        </li>
      </ul>
    </Panel>
  );
}

function VenueBills() {
  return (
    <>
      <Head title="Bills to pay" sub="What your venues owe" />
      <SupplierBills title="Bills" empty="Nothing owed for your venues." />
      <p className="muted small">HashiNet's invoices are the owner's, in their Bills to pay.</p>
    </>
  );
}

const day = (on: string) => shortDate(calendarDay(on));

/**
 * The bills owed to suppliers, and the business's own people paid back, oldest due first: each paid in
 * parts or all at once. With `empty` null, the panel is left out while nothing is owed.
 */
function SupplierBills({ title, empty }: { title: string; empty: string | null }) {
  const { me } = useSession();
  const list = useLoad("expenses-owed", () => api.get<ExpenseList>("/api/expenses?owed=true"), [
    me.active.id,
  ]);
  const [paying, setPaying] = useState<ExpenseLine | null>(null);
  if (list.error) return <LoadFailed error={list.error} retry={list.reload} />;
  const bills = list.data?.lines;
  if (!bills || (!bills.length && empty === null)) return null;
  return (
    <Panel title={`${title} · ${bills.length}`}>
      {bills.length ? (
        <Table
          cols={[["Bill"], ["Due"], ["Amount", true], ["Status"], [""]]}
          rows={bills.map((e) => {
            const [label, kind] = STATUS[e.status];
            return {
              key: e.id,
              cells: [
                <span key="b">
                  <span className="name">{e.what}</span>
                  <div className="sub">
                    {e.owedTo}
                    {e.invoiceNo ? ` · ${e.invoiceNo}` : ""}
                  </div>
                </span>,
                <span className="nowrap" key="d">
                  {e.dueOn ? day(e.dueOn) : <span className="muted">—</span>}
                </span>,
                <span key="a">
                  <span className="nowrap">{tsh(e.leftTsh)}</span>
                  {paidTsh(e) ? <div className="sub nowrap">of {tsh(e.amountTsh)}</div> : null}
                </span>,
                <Pill kind={kind} key="s">
                  {label}
                </Pill>,
                <Button key="p" onClick={() => setPaying(e)}>
                  Record payment
                </Button>,
              ],
            };
          })}
        />
      ) : (
        <p className="muted">{empty}</p>
      )}
      {paying ? (
        <PayBill
          bill={paying}
          onClose={() => setPaying(null)}
          onDone={() => {
            setPaying(null);
            void list.reload();
          }}
        />
      ) : null}
    </Panel>
  );
}
