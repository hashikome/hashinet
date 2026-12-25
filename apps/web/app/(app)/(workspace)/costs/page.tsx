"use client";

import { PLATFORM_COST_KINDS, type PlatformCostKind, type PlatformCostList } from "@hashinet/types";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button, Field, Head, Table } from "@/components/ui/ui";
import { api } from "@/lib/api";
import { COST_KIND_NAME } from "@/lib/billing";
import { calendarDay, monthName, shortDate, todayIso, writtenDay } from "@/lib/dates";
import { LoadFailed, useLoad } from "@/lib/load";
import { tsh } from "@/lib/money";
import { useCan, useSession } from "@/lib/session";
import { useSubmit } from "@/lib/submit";

const count = (n: number) => `${n} ${n === 1 ? "cost" : "costs"}`;

/** The filters, kept in the page's address so a reload or a shared link keeps them. */
function useFilters() {
  const params = useSearchParams();
  const [f, setF] = useState({
    q: params.get("q") ?? "",
    month: params.get("month") ?? "",
    kind: params.get("kind") ?? "",
  });
  const set = (next: Partial<typeof f>) => {
    const all = { ...f, ...next };
    setF(all);
    const q = new URLSearchParams(Object.entries(all).filter(([, v]) => v !== ""));
    window.history.replaceState(null, "", q.size ? `?${q}` : window.location.pathname);
  };
  const filtered = f.q !== "" || f.month !== "" || f.kind !== "";
  return { f, set, filtered, clear: () => set({ q: "", month: "", kind: "" }) };
}

/**
 * Costs (prototype `pcosts`): what running HashiNet costs, kept apart from every business's books.
 * Its admin and managers record them; a cost is recorded once and never changed. Filtered from one
 * row as the business's Expenses, the count and total under the heading.
 */
export default function CostsPage() {
  const { me } = useSession();
  const can = useCan();
  const [adding, setAdding] = useState(false);
  const { f, set, filtered, clear } = useFilters();
  const query = new URLSearchParams(f).toString();
  const list = useLoad("costs", () => api.get<PlatformCostList>(`/api/costs?${query}`), [
    me.active.id,
    query,
  ]);
  const data = list.data;
  const costs = data?.costs ?? [];
  const said = data
    ? ` · ${filtered ? `${costs.length} of ${count(data.recorded)}` : count(data.recorded)} · ${tsh(data.totalTsh)}`
    : "";
  return (
    <>
      <Head
        title="Costs"
        sub={`What running HashiNet costs, never a business's${said}`}
        actions={
          can("cost.add") ? (
            <Button kind="primary" icon="plus" onClick={() => setAdding(true)}>
              Add a cost
            </Button>
          ) : null
        }
      />
      {list.error ? <LoadFailed error={list.error} retry={list.reload} /> : null}
      {data?.recorded ? (
        <section className="panel">
          <form className="audit-filters" onSubmit={(e) => e.preventDefault()}>
            <div className="field grow">
              <label htmlFor="pc-q">Search</label>
              <input
                id="pc-q"
                className="input"
                type="search"
                placeholder="Server and database"
                value={f.q}
                onChange={(e) => set({ q: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="pc-month">Month</label>
              <select
                id="pc-month"
                className="input"
                value={f.month}
                onChange={(e) => set({ month: e.target.value })}
              >
                <option value="">All months</option>
                {data.months.map((m) => (
                  <option key={m} value={m}>
                    {monthName(m)}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="pc-kind">Kind</label>
              <select
                id="pc-kind"
                className="input"
                value={f.kind}
                onChange={(e) => set({ kind: e.target.value })}
              >
                <option value="">All kinds</option>
                {PLATFORM_COST_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {COST_KIND_NAME[k]}
                  </option>
                ))}
              </select>
            </div>
            {filtered ? (
              <div className="audit-buttons">
                <Button onClick={clear}>Clear filters</Button>
              </div>
            ) : null}
          </form>
        </section>
      ) : null}
      {data ? (
        <section className="panel">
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
                  COST_KIND_NAME[c.kind],
                  c.recordedBy ?? "—",
                  tsh(c.amountTsh),
                ],
              }))}
              total={[<b key="t">Total</b>, "", "", "", <b key="a">{tsh(data.totalTsh)}</b>]}
            />
          ) : data.recorded ? (
            <div className="empty">
              <p className="muted">No costs match these filters.</p>
              <Button onClick={clear}>Clear filters</Button>
            </div>
          ) : (
            <p className="muted empty">No costs yet.</p>
          )}
        </section>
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
                {COST_KIND_NAME[k]}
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
