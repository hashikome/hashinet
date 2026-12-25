"use client";

import type { BillClaimRecord, BillingAccount, InvoiceRecord } from "@hashinet/types";
import Link from "next/link";
import { use, useState } from "react";
import { BillActions, feeNote, InvoicesPanel } from "@/components/platform/billing";
import { Button, CopyText, Figs, Head, Panel, Table, useToast } from "@/components/ui/ui";
import { api, messageOf } from "@/lib/api";
import { fullDay, owesLine } from "@/lib/billing";
import { LoadFailed, useLoad } from "@/lib/load";
import { tsh } from "@/lib/money";
import { useCan } from "@/lib/session";

/**
 * A business's bill, as HashiNet's team sees it (prototype `bill`): who it is billed to, what it
 * has paid and owes, and its invoices; Record payment settles the oldest first.
 */
export default function BillPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const load = useLoad(
    "billing-account",
    () => api.get<BillingAccount>(`/api/billing/account?businessId=${businessId}`),
    [businessId],
  );
  const a = load.data;
  const crumb = (
    <div className="crumb">
      <Link href="/billing">Billing</Link> /
    </div>
  );
  if (load.error) {
    return (
      <>
        {crumb}
        <LoadFailed error={load.error} retry={load.reload} />
      </>
    );
  }
  if (!a) return crumb;
  return (
    <>
      {crumb}
      {/* No side card: a filter row sits above the table, so the money is said in figures under the
          heading and the table takes the width (prototype `bill`). */}
      <Head
        title={a.business.name}
        sub={
          <>
            {a.business.area}, {a.business.region}
            {a.owner ? (
              <>
                {" · Billed to "}
                {a.owner.name}, <CopyText text={a.owner.email} />
              </>
            ) : null}
            {" · "}
            <Link className="link" href={`/businesses/${a.business.id}`}>
              Open business
            </Link>
          </>
        }
        actions={
          <BillActions
            businessId={a.business.id}
            ownerName={a.owner?.name ?? null}
            ownerEmail={a.owner?.email ?? null}
            owedTsh={a.dueTsh}
            says={owesLine(a.business.name, a.owed)}
            owed={a.owed}
            onDone={load.reload}
          />
        }
      />
      <Figs
        items={[
          ["Billed", tsh(a.billedTsh), invoicesLine(a.invoices)],
          [
            "Paid",
            tsh(a.paidTsh),
            a.collectedBp === null
              ? "nothing billed"
              : `${Math.round(a.collectedBp / 100)}% collected`,
          ],
          ["Due now", tsh(a.dueTsh), dueLine(a.owed, "nothing owed")],
          [
            "Overdue now",
            tsh(a.overdueTsh),
            dueLine(
              a.owed.filter((i) => i.state === "overdue"),
              "none past its date",
            ),
          ],
        ]}
      />
      <ToldAsPaid claims={a.claims} businessName={a.business.name} onConfirmed={load.reload} />
      <InvoicesPanel
        invoices={a.invoices}
        ownerName={a.owner?.name ?? null}
        claims={null}
        payments={null}
        onChanged={load.reload}
      />
      <p className="muted small">{feeNote(a.terms)}</p>
    </>
  );
}

/** Under Billed: how many invoices it was billed on, not counting void ones. */
const invoicesLine = (invoices: InvoiceRecord[]) => {
  const n = invoices.filter((i) => i.state !== "void").length;
  return `${n} ${n === 1 ? "invoice" : "invoices"}`;
};

/** Under Due now and Overdue now: how many bills, and when the oldest fell due. */
const dueLine = (owed: InvoiceRecord[], none: string) => {
  const [oldest] = owed;
  if (!oldest) return none;
  return `${owed.length} ${owed.length === 1 ? "bill" : "bills"}, the oldest due by ${fullDay(oldest.dueOn)}`;
};

/**
 * What the business told HashiNet it paid, waiting for the money to arrive (prototype `bill`, "Told as
 * paid"): HashiNet's admin or a manager confirms it, which records the payment on its invoice.
 */
function ToldAsPaid({
  claims,
  businessName,
  onConfirmed,
}: {
  claims: BillClaimRecord[];
  businessName: string;
  onConfirmed: () => void;
}) {
  const can = useCan();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  if (!claims.length || !can("bill.confirm")) return null;
  const confirm = async (c: BillClaimRecord) => {
    setBusy(c.id);
    try {
      await api.post(`/api/billing/claims/${c.id}/confirm`, {});
      toast(`${tsh(c.amountTsh)} confirmed for ${businessName}.`);
      onConfirmed();
    } catch (e) {
      toast(messageOf(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Panel title="Told as paid">
      <Table
        cols={[["Invoice"], ["Paid from"], ["Reference"], ["Amount", true], [""]]}
        rows={claims.map((c) => ({
          key: c.id,
          cells: [
            <span key="i">
              <span className="name nowrap">{c.invoiceNumber}</span>
              <div className="sub">
                {fullDay(c.paidOn)}
                {c.by ? `, by ${c.by}` : ""}
              </div>
            </span>,
            c.from,
            c.reference,
            tsh(c.amountTsh),
            <span className="actions" key="a">
              <Button kind="primary" busy={busy === c.id} onClick={() => confirm(c)}>
                Confirm
              </Button>
            </span>,
          ],
        }))}
      />
    </Panel>
  );
}
