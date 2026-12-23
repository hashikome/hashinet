"use client";

import type { Loan, MoneyAccount, StatementCheckRecord } from "@hashinet/types";
import { useState } from "react";
import { api } from "@/lib/api";
import { calendarDay, lastMonthEnd, shortDate, todayIso } from "@/lib/dates";
import { tsh } from "@/lib/money";
import { useSubmit } from "@/lib/submit";
import { Dialog, DialogClose } from "../ui/dialog";
import { Button, Field } from "../ui/ui";
import { ACCOUNT_KIND_NAME } from "./money-accounts";

/** Whole shillings as typed: "6,000" or "6000"; `any` allows 0 and below (a statement's balance). */
const shillings = (typed: string, any = false): number | null => {
  const s = typed.replace(/[\s,]/g, "");
  if (any) return /^-?\d+$/.test(s) ? Number(s) : null;
  return /^\d+$/.test(s) && Number(s) > 0 ? Number(s) : null;
};
const said = (what: string, word: string | undefined) => (word ? `${what} ${word}.` : undefined);
const day = (d: string) => shortDate(calendarDay(d));
/** An account as a choice: its name, kind and balance. */
const choice = (a: MoneyAccount) =>
  `${a.name} · ${ACCOUNT_KIND_NAME[a.kind]} · ${tsh(a.balanceTsh)}`;
/** The bank account first, as the prototype chooses it; else the first account. */
const bankOf = (accounts: MoneyAccount[]) =>
  (accounts.find((a) => a.kind === "bank_account") ?? accounts[0])?.id ?? "";

const MOVE_IN = [
  ["capital", "Own money put in"],
  ["loan", "Loan received"],
] as const;
const MOVE_OUT = [
  ["drawings", "Drawings"],
  ["repayment", "Loan repayment"],
] as const;

/**
 * Add money or Take money out (prototype `moneyMoveDialog`): money that isn't a sale or a cost. A loan's
 * repayment names the loan it pays (Record a repayment opens it chosen).
 */
export function MoveMoney({
  direction,
  accounts,
  loans,
  repaying,
  onClose,
  onDone,
}: {
  direction: "in" | "out";
  accounts: MoneyAccount[];
  loans: Loan[];
  repaying: Loan | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const { busy, errors, missing, check, clear, run } = useSubmit();
  const kinds = direction === "in" ? MOVE_IN : MOVE_OUT;
  const open = loans.filter((l) => l.owedTsh > 0);
  const [kind, setKind] = useState<string>(repaying ? "repayment" : kinds[0][0]);
  const [who, setWho] = useState("");
  const [loanId, setLoanId] = useState(repaying?.id ?? open[0]?.id ?? "");
  const [accountId, setAccountId] = useState(bankOf(accounts));
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const repayment = kind === "repayment";
  const title = direction === "in" ? "Add money" : "Take money out";
  const account = accounts.find((a) => a.id === accountId) ?? null;
  return (
    <Dialog label={title} onClose={onClose}>
      <DialogClose onClose={onClose} />
      <h2>{title}</h2>
      <p className="muted">
        {direction === "in"
          ? "Money that isn't a sale: your own money put in, or a loan."
          : "Money that isn't a cost: drawings for yourself, or paying back a loan."}{" "}
        It moves cash; it isn't income or a cost.
      </p>
      <form
        className="form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          const amountTsh = shillings(amount);
          if (
            !check([
              [
                "mw",
                repayment
                  ? loanId
                    ? null
                    : "Choose the loan it repays."
                  : who.trim()
                    ? null
                    : direction === "in"
                      ? "Say where it came from."
                      : "Say who it went to.",
              ],
              [
                "ma",
                amountTsh === null ? "Enter the amount in whole shillings, like 85,000." : null,
              ],
            ]) ||
            amountTsh === null
          )
            return;
          const name = kinds.find(([k]) => k === kind)?.[1] ?? "";
          const sent = await run(
            () =>
              api.post("/api/money/moves", {
                kind,
                counterparty: repayment ? "" : who,
                accountId,
                amountTsh,
                note,
                loanId: repayment ? loanId : null,
              }),
            `${name}: ${tsh(amountTsh)}, ${direction === "in" ? "into" : "from"} ${account?.name ?? "the account"}.`,
          );
          if (sent) onDone();
        }}
      >
        <Field label="What" id="mk">
          <select
            id="mk"
            className="input"
            value={kind}
            onChange={(e) => {
              clear("mw");
              setKind(e.target.value);
            }}
          >
            {kinds.map(([k, label]) => (
              <option key={k} value={k} disabled={k === "repayment" && open.length === 0}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        {repayment ? (
          <Field label="Loan" id="mw" error={missing.mw ?? said("The loan", errors.loanId)}>
            <select
              id="mw"
              className="input"
              value={loanId}
              onChange={(e) => {
                clear("mw");
                setLoanId(e.target.value);
              }}
            >
              {open.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.lender} · {tsh(l.owedTsh)} owed
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <Field
            label={direction === "in" ? "From" : "To"}
            id="mw"
            error={missing.mw ?? said("It", errors.counterparty)}
          >
            <input
              id="mw"
              className="input"
              placeholder={direction === "in" ? "CRDB Bank, or your name" : "Your name"}
              value={who}
              onChange={(e) => {
                clear("mw");
                setWho(e.target.value);
              }}
            />
          </Field>
        )}
        <Field
          label={direction === "in" ? "Into" : "From"}
          id="mc"
          error={said("The account", errors.accountId)}
        >
          <select
            id="mc"
            className="input"
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {choice(a)}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="Amount (TSh)"
          id="ma"
          error={missing.ma ?? said("The amount", errors.amountTsh)}
        >
          <input
            id="ma"
            className="input num"
            inputMode="numeric"
            value={amount}
            onChange={(e) => {
              clear("ma");
              setAmount(e.target.value);
            }}
          />
        </Field>
        <Field label="Note (optional)" id="mn" error={said("The note", errors.note)}>
          <input id="mn" className="input" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <div className="dialog-actions">
          <Button kind="primary" type="submit" busy={busy}>
            {title}
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Move between accounts (prototype `transferDialog`): from a till to the bank, or back. */
export function MoveBetween({
  accounts,
  onClose,
  onDone,
}: {
  accounts: MoneyAccount[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { busy, errors, missing, check, clear, run } = useSubmit();
  const bank = bankOf(accounts);
  const [fromId, setFromId] = useState(accounts.find((a) => a.id !== bank)?.id ?? bank);
  const [toId, setToId] = useState(bank);
  const [amount, setAmount] = useState("");
  const from = accounts.find((a) => a.id === fromId) ?? null;
  const to = accounts.find((a) => a.id === toId) ?? null;
  return (
    <Dialog label="Move between accounts" onClose={onClose}>
      <DialogClose onClose={onClose} />
      <h2>Move between accounts</h2>
      <p className="muted">From a till to the bank, or back. Nothing earned or spent.</p>
      <form
        className="form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          const amountTsh = shillings(amount);
          if (
            !check([
              ["tt", fromId === toId ? "Choose two different accounts." : null],
              [
                "ta",
                amountTsh === null ? "Enter the amount in whole shillings, like 85,000." : null,
              ],
            ]) ||
            amountTsh === null
          )
            return;
          const sent = await run(
            () => api.post("/api/money/transfers", { fromId, toId, amountTsh }),
            `${tsh(amountTsh)} moved from ${from?.name ?? ""} to ${to?.name ?? ""}.`,
          );
          if (sent) onDone();
        }}
      >
        <Field label="From" id="tf" error={said("The account", errors.fromId)}>
          <select
            id="tf"
            className="input"
            value={fromId}
            onChange={(e) => {
              clear("tt");
              setFromId(e.target.value);
            }}
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {choice(a)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="To" id="tt" error={missing.tt ?? said("The account", errors.toId)}>
          <select
            id="tt"
            className="input"
            value={toId}
            onChange={(e) => {
              clear("tt");
              setToId(e.target.value);
            }}
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {choice(a)}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="Amount (TSh)"
          id="ta"
          error={missing.ta ?? said("The amount", errors.amountTsh)}
        >
          <input
            id="ta"
            className="input num"
            inputMode="numeric"
            value={amount}
            onChange={(e) => {
              clear("ta");
              setAmount(e.target.value);
            }}
          />
        </Field>
        <div className="dialog-actions">
          <Button kind="primary" type="submit" busy={busy}>
            Move it
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Check against statement (prototype `checkDialog`): its last day and the closing balance on it. */
export function CheckStatement({
  account,
  onClose,
  onDone,
}: {
  account: MoneyAccount;
  onClose: () => void;
  onDone: (made: StatementCheckRecord) => void;
}) {
  const { busy, errors, missing, check, clear, run } = useSubmit();
  // A month's statement ends on its last day, as the bank sends it.
  const [on, setOn] = useState(lastMonthEnd());
  const [balance, setBalance] = useState("");
  return (
    <Dialog label="Check against statement" onClose={onClose}>
      <DialogClose onClose={onClose} />
      <h2>Check {account.name}</h2>
      <p className="muted">
        From the {account.kind === "bank_account" ? "bank statement" : "statement"}: its last date
        and the closing balance on it.
      </p>
      <form
        className="form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          const statementTsh = shillings(balance, true);
          if (
            !check([
              ["cd", on ? null : "Enter the statement's date."],
              [
                "cb",
                statementTsh === null
                  ? "Enter the statement's closing balance in whole shillings."
                  : null,
              ],
            ]) ||
            statementTsh === null
          )
            return;
          let made: StatementCheckRecord | null = null;
          const sent = await run(async () => {
            made = await api.post<StatementCheckRecord>(
              `/api/money/accounts/${account.id}/checks`,
              { statementOn: on, statementTsh },
            );
          }, null);
          if (sent && made) onDone(made);
        }}
      >
        <Field
          label="Statement to"
          id="cd"
          error={missing.cd ?? said("The date", errors.statementOn)}
        >
          <input
            id="cd"
            className="input"
            type="date"
            max={todayIso()}
            value={on}
            onChange={(e) => {
              clear("cd");
              setOn(e.target.value);
            }}
          />
        </Field>
        <Field
          label="Closing balance (TSh)"
          id="cb"
          error={missing.cb ?? said("The balance", errors.statementTsh)}
        >
          <input
            id="cb"
            className="input num"
            inputMode="numeric"
            value={balance}
            onChange={(e) => {
              clear("cb");
              setBalance(e.target.value);
            }}
          />
        </Field>
        <div className="dialog-actions">
          <Button kind="primary" type="submit" busy={busy}>
            Check
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Record the cause (prototype `causeDialog`): charges the account took, or a missing record. */
export function RecordCause({
  account,
  check: c,
  onClose,
  onDone,
}: {
  account: MoneyAccount;
  check: StatementCheckRecord;
  onClose: () => void;
  onDone: () => void;
}) {
  const { busy, errors, missing, check, clear, run } = useSubmit();
  const [how, setHow] = useState<"charge" | "missing" | "">("");
  const [note, setNote] = useState("");
  const less = c.differenceTsh < 0;
  return (
    <Dialog label="Record the cause" onClose={onClose}>
      <DialogClose onClose={onClose} />
      <h2>
        {tsh(c.differenceTsh)} on {account.name}
      </h2>
      <p className="muted">
        The statement to {day(c.statementOn)} says {tsh(c.statementTsh)}; your books say{" "}
        {tsh(c.booksTsh)}.
      </p>
      <form
        className="form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            !check([
              ["ch", how ? null : "Choose what caused it."],
              ["cn", how === "missing" && !note.trim() ? "Say what is missing." : null],
            ])
          )
            return;
          const sent = await run(
            () => api.post(`/api/money/checks/${c.id}/cause`, { cause: how, note }),
            `Explained. ${account.name} is checked to ${day(c.statementOn)}.`,
          );
          if (sent) onDone();
        }}
      >
        <Field label="What caused it" id="ch" error={missing.ch ?? said("The cause", errors.cause)}>
          <div className="segs" id="ch">
            {(
              [
                ["charge", less ? "Charges the account took" : "Money in not recorded"],
                ["missing", "A missing record"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={`seg${how === k ? " on" : ""}`}
                aria-pressed={how === k}
                onClick={() => {
                  clear("ch");
                  setHow(k);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </Field>
        {how === "charge" ? (
          <p className="muted small">
            {less
              ? `Records ${tsh(-c.differenceTsh)} of charges as a cost paid from ${account.name} on ${day(c.statementOn)}.`
              : `Records ${tsh(c.differenceTsh)} paid in to ${account.name} on ${day(c.statementOn)}.`}
          </p>
        ) : null}
        {how === "missing" ? (
          <Field label="What is missing" id="cn" error={missing.cn ?? said("It", errors.note)}>
            <input
              id="cn"
              className="input"
              placeholder="A transfer to the café till not recorded"
              value={note}
              onChange={(e) => {
                clear("cn");
                setNote(e.target.value);
              }}
            />
          </Field>
        ) : null}
        <div className="dialog-actions">
          <Button kind="primary" type="submit" busy={busy}>
            Record
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}
