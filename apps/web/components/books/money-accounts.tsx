"use client";

import { MONEY_ACCOUNT_KINDS, type MoneyAccountKind, type MoneyAccountList } from "@hashinet/types";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/api";
import { shortDate, todayIso, writtenDay } from "@/lib/dates";
import { LoadFailed, useLoad } from "@/lib/load";
import { tsh } from "@/lib/money";
import { useSubmit } from "@/lib/submit";
import { Dialog, DialogClose } from "../ui/dialog";
import { Button, Field, Panel, Table } from "../ui/ui";

export const ACCOUNT_KIND_NAME: Record<MoneyAccountKind, string> = {
  bank_account: "Bank account",
  mobile_money_wallet: "Mobile money wallet",
  payment_provider: "Payment provider",
  cash_box: "Cash box",
};

/**
 * Finance › Accounts' accounts (prototype `accountsPanel`): where the business's money sits, with its
 * opening balance and the ways to be paid that land in it. The owner adds them.
 */
export function MoneyAccounts({ edit }: { edit: boolean }) {
  const list = useLoad(
    "money-accounts",
    () => api.get<MoneyAccountList>("/api/money-accounts"),
    [],
  );
  const [adding, setAdding] = useState(false);
  const accounts = list.data?.accounts ?? [];
  return (
    <Panel
      title={list.data ? `Accounts · ${accounts.length}` : "Accounts"}
      right={
        edit && list.data ? (
          <Button kind="secondary" icon="plus" onClick={() => setAdding(true)}>
            Add an account
          </Button>
        ) : null
      }
    >
      {list.error ? <LoadFailed error={list.error} retry={list.reload} /> : null}
      {list.data ? (
        accounts.length ? (
          <Table
            cols={[
              ["Account"],
              ["Kind"],
              ["Opening balance", true],
              ["Ways landing here"],
              ["Balance today", true],
            ]}
            rows={accounts.map((a) => ({
              key: a.id,
              cells: [
                <span key="a">
                  <Link className="link name" href={`/finance/cash/accounts/${a.id}`}>
                    <b>{a.name}</b>
                  </Link>
                  {a.provider || a.number ? (
                    <div className="sub">{[a.provider, a.number].filter(Boolean).join(" · ")}</div>
                  ) : null}
                </span>,
                ACCOUNT_KIND_NAME[a.kind],
                <span key="o">
                  <span className="num nowrap">{tsh(a.openingTsh)}</span>
                  <div className="sub">{shortDate(a.openingOn)}</div>
                </span>,
                a.waysLanding.length ? (
                  a.waysLanding.join(", ")
                ) : (
                  <span key="w" className="muted">
                    No way to be paid
                  </span>
                ),
                <span key="b" className="num nowrap">
                  {tsh(a.balanceTsh)}
                </span>,
              ],
            }))}
          />
        ) : (
          <p className="muted">
            No accounts yet. Add where the business's money sits: its bank account, mobile money
            wallet or cash box.
          </p>
        )
      ) : null}
      {adding ? (
        <AddAccount
          onClose={() => setAdding(false)}
          onDone={() => {
            setAdding(false);
            void list.reload();
          }}
        />
      ) : null}
    </Panel>
  );
}

/** Add an account (prototype `accountAddDialog`). */
function AddAccount({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { busy, errors, missing, check, clear, run } = useSubmit();
  const [d, setD] = useState({
    name: "",
    kind: "bank_account" as MoneyAccountKind,
    provider: "",
    number: "",
    holder: "",
    branch: "",
    opening: "0",
    on: todayIso(),
  });
  // Guests pay to a bank account or a wallet, so its provider, number and name are needed.
  const paidTo = d.kind === "bank_account" || d.kind === "mobile_money_wallet";
  const edit =
    (key: keyof typeof d, id: string) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      clear(id);
      setD({ ...d, [key]: key === "opening" ? e.target.value.replace(/\D/g, "") : e.target.value });
    };
  const text = (
    key: "name" | "provider" | "number" | "holder" | "branch",
    id: string,
    label: string,
    hint: string | null = null,
    numeric = false,
  ) => (
    <Field label={label} id={id} error={missing[id] ?? errors[key]} hint={hint}>
      <input
        id={id}
        className="input"
        inputMode={numeric ? "numeric" : undefined}
        value={d[key]}
        onChange={edit(key, id)}
      />
    </Field>
  );
  return (
    <Dialog label="Add an account" onClose={onClose}>
      <DialogClose onClose={onClose} />
      <h2>Add an account</h2>
      <form
        className="form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          const needs = (v: string, say: string) => (paidTo && !v.trim() ? say : null);
          if (
            !check([
              ["an", d.name.trim() ? null : "Give the account a name."],
              ["ap", needs(d.provider, "Name the bank, network or provider.")],
              ["ar", needs(d.number, "Enter the account number, or the wallet's phone number.")],
              ["ah", needs(d.holder, "Enter the name it is held in.")],
            ])
          )
            return;
          const opening = Number(d.opening || "0");
          const sent = await run(
            () =>
              api.post("/api/money-accounts", {
                name: d.name,
                kind: d.kind,
                provider: d.provider,
                number: d.number,
                holder: d.holder,
                branch: d.kind === "bank_account" ? d.branch : "",
                openingTsh: opening,
                openingOn: d.on,
              }),
            `${d.name.trim()} added. Point a way to be paid at it below.`,
          );
          if (sent) onDone();
        }}
      >
        {text("name", "an", "Name")}
        <Field
          label="Kind"
          id="ak"
          error={errors.kind}
          hint="A payment provider holds what guests pay online until it pays out to your bank."
        >
          <select id="ak" className="input" value={d.kind} onChange={edit("kind", "ak")}>
            {MONEY_ACCOUNT_KINDS.map((k) => (
              <option key={k} value={k}>
                {ACCOUNT_KIND_NAME[k]}
              </option>
            ))}
          </select>
        </Field>
        {text(
          "provider",
          "ap",
          paidTo ? "Bank, network or provider" : "Bank, network or provider (optional)",
        )}
        {text(
          "number",
          "ar",
          paidTo ? "Number" : "Number (optional)",
          "The account number, or the wallet's phone number.",
          true,
        )}
        {text("holder", "ah", paidTo ? "In the name of" : "In the name of (optional)")}
        {d.kind === "bank_account" ? text("branch", "ab", "Branch (optional)") : null}
        <Field
          label="Opening balance (TSh)"
          id="ao"
          error={errors.openingTsh ? `The opening balance ${errors.openingTsh}.` : undefined}
        >
          <input
            id="ao"
            className="input num"
            inputMode="numeric"
            value={d.opening}
            onChange={edit("opening", "ao")}
          />
        </Field>
        <Field
          label="On"
          id="ad"
          error={errors.openingOn ? `The date ${errors.openingOn}.` : undefined}
          hint={writtenDay(d.on)}
        >
          <input
            id="ad"
            className="input"
            type="date"
            max={todayIso()}
            value={d.on}
            onChange={edit("on", "ad")}
          />
        </Field>
        <div className="dialog-actions">
          <Button kind="primary" type="submit" busy={busy}>
            Add account
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}
