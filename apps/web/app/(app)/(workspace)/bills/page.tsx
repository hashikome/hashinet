"use client";

import type { BillingAccount } from "@hashinet/types";
import { InvoicesPanel, percent } from "@/components/platform/billing";
import { Attention, Head, Panel, Table } from "@/components/ui/ui";
import { api } from "@/lib/api";
import { fullDay, METHOD_NAME, owedText, owedTitle } from "@/lib/billing";
import { LoadFailed, useLoad } from "@/lib/load";
import { tsh } from "@/lib/money";
import { useSession } from "@/lib/session";

/**
 * Finance › Bills to pay (prototype `ownerBilling`): what the business owes, HashiNet's invoices among
 * them: its terms, what is due and its invoices, each a PDF that says how to pay. For whoever keeps the
 * whole business's books.
 */
export default function BillsPage() {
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
      <Panel title={`${percent(a.terms.rateBp)} of each venue's sales`}>
        <p className="muted">
          At least {tsh(a.terms.minimumTsh)} a month per venue, and {percent(a.terms.lowerRateBp)}{" "}
          on sales above {tsh(a.terms.lowerRateAboveTsh)} a month.
        </p>
      </Panel>
      <InvoicesPanel
        invoices={a.invoices}
        ownerName={a.owner?.name ?? null}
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

/** A bill's state over a period: an invoice's, and two more for a period with nothing invoiced. */
