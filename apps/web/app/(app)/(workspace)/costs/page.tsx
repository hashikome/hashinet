"use client";

import { PLATFORM_COST_KINDS, type PlatformCostKind, type PlatformCostList } from "@hashinet/types";
import { useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button, Field, Head, Panel, Table } from "@/components/ui/ui";
import { api } from "@/lib/api";
import { calendarDay, shortDate, todayIso, writtenDay } from "@/lib/dates";
import { LoadFailed, useLoad } from "@/lib/load";
import { tsh } from "@/lib/money";
import { useCan, useSession } from "@/lib/session";
import { useSubmit } from "@/lib/submit";

const KIND_NAME: Record<PlatformCostKind, string> = {
  hosting: "Hosting",
  sms: "SMS",
  mobile_money_charges: "Mobile-money charges",
  email_delivery: "Email delivery",
  routers_in_stock: "Routers held in stock",
  other: "Other",
};
const count = (n: number) => `${n} ${n === 1 ? "cost" : "costs"}`;

/**
 * Costs (prototype `pcosts`): what running HashiNet costs, kept apart from every business's books.
 * Its admin and managers record them; a cost is recorded once and never changed.
 */
export default function CostsPage() {
  const { me } = useSession();
  const can = useCan();
  const [adding, setAdding] = useState(false);
  const list = useLoad("costs", () => api.get<PlatformCostList>("/api/costs"), [me.active.id]);
  const costs = list.data?.costs ?? [];
  return (
    <>
      <Head
        title="Costs"
        sub="What running HashiNet costs: hosting, texts, payment charges, email. Only the platform's, never a business's."
        actions={
          can("cost.add") ? (
            <Button kind="primary" icon="plus" onClick={() => setAdding(true)}>
              Add a cost
            </Button>
          ) : null
        }
      />
      {list.error ? <LoadFailed error={list.error} retry={list.reload} /> : null}
      {list.data ? (
        <Panel title={count(costs.length)}>
          {costs.length ? (
            <Table
              label="Costs"
              cols={[["Date"], ["What"], ["Kind"], ["Recorded by"], ["Amount", true]]}
              rows={costs.map((c) => ({
                key: c.id,
                cells: [
                  <span key="on" className="nowrap">
                    {shortDate(calendarDay(c.on))}
                  </span>,
                  <div key="what" className="name">
                    {c.what}
                  </div>,
                  KIND_NAME[c.kind],
                  c.recordedBy ?? <span className="muted">No longer on the team</span>,
                  tsh(c.amountTsh),
                ],
              }))}
              total={[<b key="t">Total</b>, "", "", "", <b key="a">{tsh(list.data.totalTsh)}</b>]}
            />
          ) : (
            <p className="muted empty">No costs yet.</p>
          )}
        </Panel>
      ) : null}
      {adding ? (
        <AddCost
          onClose={() => setAdding(false)}
          onDone={() => {
            setAdding(false);
            void list.reload();
          }}
        />
      ) : null}
    </>
  );
}

/** Add a cost (prototype `pcostDialog`). */
function AddCost({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { busy, errors, missing, check, clear, run } = useSubmit();
  const [what, setWhat] = useState("");
  const [kind, setKind] = useState<PlatformCostKind | "">("");
  const [amount, setAmount] = useState("");
  const [on, setOn] = useState(todayIso());
  const n = Number(amount) || 0;
  return (
    <Dialog label="Add a cost" onClose={onClose}>
      <h2>Add a cost</h2>
      <p className="muted">A cost of running HashiNet, kept apart from every business's books.</p>
      <form
        className="form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            !check([
              ["pcw", what.trim() ? null : "Say what it was for."],
              ["pcc", kind ? null : "Choose a kind."],
              ["pca", n > 0 ? null : "Enter the amount, like 210,000."],
            ])
          )
            return;
          const sent = await run(
            () => api.post("/api/costs", { what, kind, amountTsh: n, on }),
            `${tsh(n)} added to Costs.`,
          );
          if (sent) onDone();
        }}
      >
        <Field label="What" id="pcw" error={missing.pcw ?? errors.what}>
          <input
            id="pcw"
            className="input"
            placeholder="Server and database, November"
            value={what}
            onChange={(e) => {
              setWhat(e.target.value);
              clear("pcw");
            }}
          />
        </Field>
        <Field label="Kind" id="pcc" error={missing.pcc ?? errors.kind}>
          <select
            id="pcc"
            className="input"
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as PlatformCostKind);
              clear("pcc");
            }}
          >
            <option value="" disabled>
              Choose a kind
            </option>
            {PLATFORM_COST_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_NAME[k]}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="Amount (TSh)"
          id="pca"
          error={missing.pca ?? (errors.amountTsh ? `The amount ${errors.amountTsh}.` : undefined)}
        >
          <input
            id="pca"
            className="input num"
            inputMode="numeric"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value.replace(/\D/g, ""));
              clear("pca");
            }}
          />
        </Field>
        <Field
          label="Date"
          id="pcd"
          error={errors.on ? `The date ${errors.on}.` : undefined}
          hint={writtenDay(on)}
        >
          <input
            id="pcd"
            className="input"
            type="date"
            max={todayIso()}
            value={on}
            onChange={(e) => setOn(e.target.value)}
          />
        </Field>
        <div className="dialog-actions">
          <Button kind="primary" type="submit" busy={busy}>
            Add cost
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}
