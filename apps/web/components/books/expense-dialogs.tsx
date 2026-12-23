"use client";

import {
  CATEGORY_NAME,
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
  type ExpenseLine,
  type ExpensePaid,
  type MoneyAccountChoices,
  type UnnamedPayment,
} from "@hashinet/types";
import { useState } from "react";
import { api } from "@/lib/api";
import { paidTsh } from "@/lib/books";
import { calendarDay, shortDate, todayIso, writtenDay } from "@/lib/dates";
import { LoadFailed, useLoad } from "@/lib/load";
import { tsh } from "@/lib/money";
import { useSession } from "@/lib/session";
import { useSubmit } from "@/lib/submit";
import { useVenues } from "@/lib/venues";
import { Dialog, DialogClose } from "../ui/dialog";
import { Button, Field } from "../ui/ui";

/** Whole shillings as typed: "85,000" or "85000"; anything else is null. */
const shillings = (typed: string): number | null => {
  const s = typed.replace(/[\s,]/g, "");
  return /^\d+$/.test(s) && Number(s) > 0 ? Number(s) : null;
};
/** The server's word on a field, said as a sentence: "The amount must be whole shillings." */
const said = (what: string, word: string | undefined) => (word ? `${what} ${word}.` : undefined);

/** The business's accounts, by name, to say where money left (prototype `accountSelect`). */
function AccountSelect({
  id,
  value,
  onChange,
  error,
}: {
  id: string;
  value: string;
  onChange: (id: string) => void;
  error: string | undefined;
}) {
  const choices = useLoad(
    "money-account-choices",
    () => api.get<MoneyAccountChoices>("/api/money-accounts/choices"),
    [],
  );
  if (choices.error) return <LoadFailed error={choices.error} retry={choices.reload} />;
  const accounts = choices.data?.accounts ?? [];
  return (
    <Field
      label="Paid from"
      id={id}
      error={error}
      hint={
        choices.data && !accounts.length ? "The owner adds the business's accounts first." : null
      }
    >
      <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="" disabled>
          Choose an account
        </option>
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** The venues an expense can be for: the reader's, and the whole business for whoever keeps all of it. */
function ForSelect({
  id,
  value,
  onChange,
  error,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  error: string | undefined;
}) {
  const { me } = useSession();
  const { all } = useVenues();
  const whole = me.active.venueIds === null;
  if (all.length < 2 && whole) return null;
  return (
    <Field label="For" id={id} error={error}>
      <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        {whole ? <option value="">The whole business</option> : null}
        {all.map((v) => (
          <option key={v.id} value={v.id}>
            {v.name}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** Where a new expense starts: the venue in view, or the whole business, or a venue manager's first. */
function useDefaultFor(): string {
  const { me } = useSession();
  const { all, filter } = useVenues();
  if (filter !== "all") return filter;
  if (me.active.venueIds === null) return all.length === 1 ? (all[0]?.id ?? "") : "";
  return all[0]?.id ?? "";
}

const PAID: [ExpensePaid, string, string][] = [
  ["business", "From the business", "From the business"],
  ["own_money", "With my own money", "I paid it myself"],
  ["owed", "Not yet: we owe it", "Not yet: we owe it"],
];

/** Add an expense (prototype `expenseDialog`). */
export function AddExpense({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { me } = useSession();
  const owner = me.active.role === "owner";
  const { busy, errors, missing, check, clear, run } = useSubmit();
  const [d, setD] = useState({
    what: "",
    category: "" as ExpenseCategory | "",
    venueId: useDefaultFor(),
    amount: "",
    on: todayIso(),
    paid: "business" as ExpensePaid,
    accountId: "",
    owedTo: "",
    invoiceNo: "",
    dueOn: "",
  });
  const set = (key: keyof typeof d, id: string) => (value: string) => {
    clear(id);
    setD((was) => ({ ...was, [key]: value }));
  };
  const input = (key: "what" | "owedTo" | "invoiceNo", id: string, label: string) => (
    <Field label={label} id={id} error={missing[id] ?? said("It", errors[key])}>
      <input
        id={id}
        className="input"
        value={d[key]}
        onChange={(e) => set(key, id)(e.target.value)}
      />
    </Field>
  );
  return (
    <Dialog label="Add an expense" onClose={onClose}>
      <DialogClose onClose={onClose} />
      <h2>Add an expense</h2>
      <form
        className="form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          const amountTsh = shillings(d.amount);
          if (
            !check([
              ["ew", d.what.trim() ? null : "Say what it was for."],
              ["ec", d.category ? null : "Choose a category."],
              [
                "ea",
                amountTsh === null ? "Enter the amount in whole shillings, like 85,000." : null,
              ],
              [
                "ef",
                d.paid === "business" && !d.accountId
                  ? "Choose the account it was paid from."
                  : null,
              ],
              ["eo", d.paid === "owed" && !d.owedTo.trim() ? "Say who it is owed to." : null],
            ])
          )
            return;
          const sent = await run(
            () =>
              api.post("/api/expenses", {
                what: d.what,
                category: d.category,
                venueId: d.venueId || null,
                amountTsh,
                on: d.on,
                paid: d.paid,
                accountId: d.paid === "business" ? d.accountId : null,
                owedTo: d.paid === "owed" ? d.owedTo : "",
                invoiceNo: d.paid === "owed" ? d.invoiceNo : "",
                dueOn: d.paid === "owed" && d.dueOn ? d.dueOn : null,
              }),
            `${tsh(amountTsh ?? 0)} added to ${d.category ? CATEGORY_NAME[d.category] : "the expenses"}.`,
          );
          if (sent) onDone();
        }}
      >
        {input("what", "ew", "What")}
        <Field
          label="Category"
          id="ec"
          error={missing.ec ?? said("The category", errors.category)}
          hint="Equipment is an investment: it stays out of profit."
        >
          <select
            id="ec"
            className="input"
            value={d.category}
            onChange={(e) => set("category", "ec")(e.target.value)}
          >
            <option value="" disabled>
              Choose a category
            </option>
            {EXPENSE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_NAME[c]}
              </option>
            ))}
          </select>
        </Field>
        <ForSelect
          id="ev"
          value={d.venueId}
          onChange={set("venueId", "ev")}
          error={said("The venue", errors.venueId)}
        />
        <Field
          label="Amount (TSh)"
          id="ea"
          error={missing.ea ?? said("The amount", errors.amountTsh)}
        >
          <input
            id="ea"
            className="input num"
            inputMode="numeric"
            value={d.amount}
            onChange={(e) => set("amount", "ea")(e.target.value)}
          />
        </Field>
        <Field label="Date" id="ed" error={said("The date", errors.on)} hint={writtenDay(d.on)}>
          <input
            id="ed"
            className="input"
            type="date"
            max={todayIso()}
            value={d.on}
            onChange={(e) => set("on", "ed")(e.target.value)}
          />
        </Field>
        <fieldset className="field" aria-labelledby="ep">
          <span className="lbl" id="ep">
            Paid
          </span>
          <div className="segs">
            {PAID.map(([k, mine, theirs]) => (
              <button
                key={k}
                type="button"
                className={`seg${k === d.paid ? " on" : ""}`}
                aria-pressed={k === d.paid}
                onClick={() => {
                  clear("ef");
                  clear("eo");
                  setD((was) => ({ ...was, paid: k }));
                }}
              >
                {owner ? mine : theirs}
              </button>
            ))}
          </div>
        </fieldset>
        {d.paid === "business" ? (
          <AccountSelect
            id="ef"
            value={d.accountId}
            onChange={set("accountId", "ef")}
            error={missing.ef ?? said("The account", errors.accountId)}
          />
        ) : null}
        {d.paid === "own_money" ? (
          <p className="muted small">
            {owner
              ? "It counts as money you put into the business, then paid out."
              : "The business owes it back to you: it shows in Bills to pay until it is."}
          </p>
        ) : null}
        {d.paid === "owed" ? (
          <>
            {input("owedTo", "eo", "Owed to")}
            {input("invoiceNo", "ei", "Their invoice number (optional)")}
            <Field label="Due" id="eu" error={said("The due date", errors.dueOn)}>
              <input
                id="eu"
                className="input"
                type="date"
                value={d.dueOn}
                onChange={(e) => set("dueOn", "eu")(e.target.value)}
              />
            </Field>
          </>
        ) : null}
        <div className="dialog-actions">
          <Button kind="primary" type="submit" busy={busy}>
            Add expense
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Correct an expense (prototype `fixDialog`): the old figures are cancelled, the new written; both kept. */
export function CorrectExpense({
  expense,
  onClose,
  onDone,
}: {
  expense: ExpenseLine;
  onClose: () => void;
  onDone: () => void;
}) {
  const { busy, errors, missing, check, clear, run } = useSubmit();
  const [d, setD] = useState({
    what: expense.what,
    category: expense.category as ExpenseCategory,
    venueId: expense.venue?.id ?? "",
    amount: expense.amountTsh.toLocaleString("en-GB"),
    reason: "",
  });
  const set = (key: keyof typeof d, id: string) => (value: string) => {
    clear(id);
    setD((was) => ({ ...was, [key]: value }));
  };
  const paid = paidTsh(expense);
  return (
    <Dialog label="Correct" onClose={onClose}>
      <DialogClose onClose={onClose} />
      <h2>Correct {expense.what}</h2>
      <p className="muted">
        The old figures are cancelled and the new ones written; the record keeps both.
      </p>
      <form
        className="form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          const amountTsh = shillings(d.amount);
          if (
            !check([
              ["xt", d.what.trim() ? null : "Say what it was for."],
              [
                "xa",
                amountTsh === null
                  ? "Enter the amount in whole shillings."
                  : amountTsh < paid
                    ? `${tsh(paid)} is already paid on it: enter that or more.`
                    : null,
              ],
              ["xw", d.reason.trim() ? null : "Say why."],
            ])
          )
            return;
          const sent = await run(
            () =>
              api.post(`/api/expenses/${expense.id}/correct`, {
                what: d.what,
                category: d.category,
                venueId: d.venueId || null,
                amountTsh,
                reason: d.reason,
              }),
            "Corrected; the record keeps the old figures.",
          );
          if (sent) onDone();
        }}
      >
        <Field label="What" id="xt" error={missing.xt ?? said("It", errors.what)}>
          <input
            id="xt"
            className="input"
            value={d.what}
            onChange={(e) => set("what", "xt")(e.target.value)}
          />
        </Field>
        <Field label="Category" id="xc" error={said("The category", errors.category)}>
          <select
            id="xc"
            className="input"
            value={d.category}
            onChange={(e) => set("category", "xc")(e.target.value)}
          >
            {EXPENSE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_NAME[c]}
              </option>
            ))}
          </select>
        </Field>
        <ForSelect
          id="xv"
          value={d.venueId}
          onChange={set("venueId", "xv")}
          error={said("The venue", errors.venueId)}
        />
        <Field
          label="Amount (TSh)"
          id="xa"
          error={missing.xa ?? said("The amount", errors.amountTsh)}
        >
          <input
            id="xa"
            className="input num"
            inputMode="numeric"
            value={d.amount}
            onChange={(e) => set("amount", "xa")(e.target.value)}
          />
        </Field>
        <Field
          label="Why"
          id="xw"
          error={missing.xw ?? said("The reason", errors.reason)}
          hint="For example, the receipt says 58,000."
        >
          <input
            id="xw"
            className="input"
            value={d.reason}
            onChange={(e) => set("reason", "xw")(e.target.value)}
          />
        </Field>
        <div className="dialog-actions">
          <Button kind="primary" type="submit" busy={busy}>
            Save
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Void an expense entered in error (prototype `fixDialog`, voiding): it leaves the books; the record stays. */
export function VoidExpense({
  expense,
  onClose,
  onDone,
}: {
  expense: ExpenseLine;
  onClose: () => void;
  onDone: () => void;
}) {
  const { busy, errors, missing, check, clear, run } = useSubmit();
  const [reason, setReason] = useState("");
  return (
    <Dialog label="Void" onClose={onClose} alert>
      <DialogClose onClose={onClose} />
      <h2>Void {expense.what}</h2>
      <p className="muted">
        Only for an expense entered in error: it leaves the books, and the record stays.
      </p>
      <form
        className="form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (!check([["xw", reason.trim() ? null : "Say why."]])) return;
          const sent = await run(
            () => api.post(`/api/expenses/${expense.id}/void`, { reason }),
            `${expense.what} is void.`,
          );
          if (sent) onDone();
        }}
      >
        <Field
          label="Why"
          id="xw"
          error={missing.xw ?? said("The reason", errors.reason)}
          hint="For example, entered twice."
        >
          <input
            id="xw"
            className="input"
            value={reason}
            onChange={(e) => {
              clear("xw");
              setReason(e.target.value);
            }}
          />
        </Field>
        <div className="dialog-actions">
          <Button kind="danger" type="submit" busy={busy}>
            Void
          </Button>
          <Button data-cancel onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * Record a payment on a bill (prototype `expensePayDialog`), as the platform's Record payment: the amount (a
 * part, or all of it), the day and a reference, from an account; nothing chosen for the person.
 */
export function PayBill({
  bill,
  onClose,
  onDone,
}: {
  bill: ExpenseLine;
  onClose: () => void;
  onDone: () => void;
}) {
  const { busy, errors, missing, check, clear, run } = useSubmit();
  const [d, setD] = useState({ amount: "", on: "", reference: "", accountId: "" });
  const set = (key: keyof typeof d, id: string) => (value: string) => {
    clear(id);
    setD((was) => ({ ...was, [key]: value }));
  };
  const paid = paidTsh(bill);
  const to = bill.owedTo ?? "the supplier";
  return (
    <Dialog label="Record a payment" onClose={onClose}>
      <DialogClose onClose={onClose} />
      <h2>Pay {to}</h2>
      <p className="muted">
        {bill.what}
        {bill.invoiceNo ? `, invoice ${bill.invoiceNo}` : ""}: {tsh(bill.leftTsh)} left
        {paid ? ` of ${tsh(bill.amountTsh)}` : ""}.
      </p>
      <form
        className="form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          const amountTsh = shillings(d.amount);
          if (
            !check([
              [
                "eam",
                amountTsh === null
                  ? "Enter how much was paid."
                  : amountTsh > bill.leftTsh
                    ? `${tsh(bill.leftTsh)} is left: record that or less.`
                    : null,
              ],
              ["edt", d.on ? null : "Enter the day it was paid."],
              ["epf", d.accountId ? null : "Choose the account it was paid from."],
            ])
          )
            return;
          const done = amountTsh === bill.leftTsh;
          const sent = await run(
            () =>
              api.post(`/api/expenses/${bill.id}/payments`, {
                amountTsh,
                on: d.on,
                reference: d.reference,
                accountId: d.accountId,
              }),
            done
              ? `${to}'s bill is paid.`
              : `${tsh(amountTsh ?? 0)} recorded; ${tsh(bill.leftTsh - (amountTsh ?? 0))} left to pay ${to}.`,
          );
          if (sent) onDone();
        }}
      >
        <Field
          label="Amount (TSh)"
          id="eam"
          error={missing.eam ?? said("The amount", errors.amountTsh)}
          hint={`All of it, or a part: up to ${tsh(bill.leftTsh)}`}
        >
          <input
            id="eam"
            className="input num"
            inputMode="numeric"
            value={d.amount}
            onChange={(e) => set("amount", "eam")(e.target.value)}
          />
        </Field>
        <Field label="Date paid" id="edt" error={missing.edt ?? said("The date", errors.on)}>
          <input
            id="edt"
            className="input"
            type="date"
            max={todayIso()}
            value={d.on}
            onChange={(e) => set("on", "edt")(e.target.value)}
          />
        </Field>
        <Field
          label="Reference (optional)"
          id="ere"
          error={said("The reference", errors.reference)}
          hint="The transfer or receipt number."
        >
          <input
            id="ere"
            className="input"
            value={d.reference}
            onChange={(e) => set("reference", "ere")(e.target.value)}
          />
        </Field>
        <AccountSelect
          id="epf"
          value={d.accountId}
          onChange={set("accountId", "epf")}
          error={missing.epf ?? said("The account", errors.accountId)}
        />
        <div className="dialog-actions">
          <Button kind="primary" type="submit" busy={busy}>
            Record payment
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * Which account paid (prototype `nameDialog`): a payment HashiNet recorded with no "I've paid"; the
 * business names the account it left, with the claim's own field.
 */
export function NamePaymentAccount({
  payment,
  onClose,
  onDone,
}: {
  payment: UnnamedPayment;
  onClose: () => void;
  onDone: () => void;
}) {
  const { busy, errors, missing, check, clear, run } = useSubmit();
  const [accountId, setAccountId] = useState("");
  const paid = payment.invoices.join(" and ");
  return (
    <Dialog label="Which account paid?" onClose={onClose}>
      <DialogClose onClose={onClose} />
      <h2>
        Which account paid <span className="nowrap">{paid}</span>?
      </h2>
      <p className="muted">
        HashiNet's team recorded {tsh(payment.amountTsh)} on{" "}
        {shortDate(calendarDay(payment.receivedOn))}
        {payment.reference ? `, reference ${payment.reference}` : ""}. Choose the account it was
        paid from.
      </p>
      <form
        className="form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (!check([["na", accountId ? null : "Choose the account it was paid from."]])) return;
          const sent = await run(
            () => api.post(`/api/billing/payments/${payment.paymentId}/account`, { accountId }),
            "Named: the books take it out of that account.",
          );
          if (sent) onDone();
        }}
      >
        <AccountSelect
          id="na"
          value={accountId}
          onChange={(id) => {
            clear("na");
            setAccountId(id);
          }}
          error={missing.na ?? said("The account", errors.accountId)}
        />
        <div className="dialog-actions">
          <Button kind="primary" type="submit" busy={busy}>
            Save
          </Button>
          <Button data-cancel onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * "I've paid" (prototype `claimDialog`): the business tells HashiNet it paid an invoice, from which
 * account and with what reference; HashiNet confirms it once the money arrives.
 */
export function ClaimPaid({
  invoice,
  onClose,
  onDone,
}: {
  invoice: { id: string; number: string; dueTsh: number };
  onClose: () => void;
  onDone: () => void;
}) {
  const { busy, errors, missing, check, clear, run } = useSubmit();
  const [d, setD] = useState({ amount: "", accountId: "", reference: "", paidOn: todayIso() });
  const set = (key: keyof typeof d, id: string) => (value: string) => {
    clear(id);
    setD((was) => ({ ...was, [key]: value }));
  };
  return (
    <Dialog label="I've paid" onClose={onClose}>
      <DialogClose onClose={onClose} />
      <h2>You paid {invoice.number}</h2>
      <p className="muted">
        {tsh(invoice.dueTsh)} is owed on it. HashiNet confirms the payment once it arrives.
      </p>
      <form
        className="form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          const amountTsh = shillings(d.amount);
          if (
            !check([
              [
                "ya",
                amountTsh === null
                  ? "Enter the amount paid in whole shillings."
                  : amountTsh > invoice.dueTsh
                    ? `${tsh(invoice.dueTsh)} is owed on it: enter that or less.`
                    : null,
              ],
              ["yf", d.accountId ? null : "Choose the account it was paid from."],
              ["yr", d.reference.trim() ? null : "Enter the payment's reference."],
            ])
          )
            return;
          const sent = await run(
            () =>
              api.post(`/api/billing/invoices/${invoice.id}/claims`, {
                amountTsh,
                accountId: d.accountId,
                reference: d.reference,
                paidOn: d.paidOn,
              }),
            `HashiNet is told: ${invoice.number} turns paid once it confirms the ${tsh(amountTsh ?? 0)}.`,
          );
          if (sent) onDone();
        }}
      >
        <Field
          label="Amount paid (TSh)"
          id="ya"
          error={missing.ya ?? said("The amount", errors.amountTsh)}
        >
          <input
            id="ya"
            className="input num"
            inputMode="numeric"
            value={d.amount}
            onChange={(e) => set("amount", "ya")(e.target.value)}
          />
        </Field>
        <AccountSelect
          id="yf"
          value={d.accountId}
          onChange={set("accountId", "yf")}
          error={missing.yf ?? said("The account", errors.accountId)}
        />
        <Field
          label="Reference"
          id="yr"
          error={missing.yr ?? said("The reference", errors.reference)}
          hint="From the bank or mobile money message."
        >
          <input
            id="yr"
            className="input"
            value={d.reference}
            onChange={(e) => set("reference", "yr")(e.target.value)}
          />
        </Field>
        <Field
          label="Date paid"
          id="yd"
          error={said("The date", errors.paidOn)}
          hint={writtenDay(d.paidOn)}
        >
          <input
            id="yd"
            className="input"
            type="date"
            max={todayIso()}
            value={d.paidOn}
            onChange={(e) => set("paidOn", "yd")(e.target.value)}
          />
        </Field>
        <div className="dialog-actions">
          <Button kind="primary" type="submit" busy={busy}>
            Tell HashiNet
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}
