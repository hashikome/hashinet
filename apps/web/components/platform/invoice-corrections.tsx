"use client";

import type { InvoiceRecord } from "@hashinet/types";
import { useState } from "react";
import { api } from "@/lib/api";
import { invoiceWhat } from "@/lib/billing";
import { tsh } from "@/lib/money";
import { useSubmit } from "@/lib/submit";
import { Dialog } from "../ui/dialog";
import { Button, Field } from "../ui/ui";

/** Why, which the owner reads in their email and on the PDF (prototype `REASON`). */
function Reason({
  value,
  onChange,
  example,
  error,
}: {
  value: string;
  onChange: (v: string) => void;
  example: string;
  error: string | null;
}) {
  return (
    <Field
      label="Reason"
      id="cw"
      error={error ?? undefined}
      hint="Its owner reads this in their email and on the PDF."
    >
      <textarea
        id="cw"
        className="input"
        rows={3}
        maxLength={240}
        placeholder={example}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  );
}

const SAY_WHY = "Say why: its owner reads it.";
const reasonError = (api: string | undefined) => (api ? `The reason ${api}.` : null);

/**
 * Void a month's fees issued in error, with nothing paid or credited on it (prototype `voidDialog`,
 * ADR-0013, 6): it keeps its number, stays on Billing marked void, and nothing is owed on it.
 */
export function VoidInvoice({
  invoice,
  ownerName,
  onClose,
  onDone,
}: {
  invoice: InvoiceRecord;
  ownerName: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { busy, errors, missing, check, clear, run } = useSubmit();
  const [reason, setReason] = useState("");
  return (
    <Dialog label={`Void ${invoice.number}`} onClose={onClose}>
      <h2>Void {invoice.number}?</h2>
      <p className="muted">
        {invoiceWhat(invoice)} · {tsh(invoice.totalTsh)}, nothing paid. A void is for an invoice
        issued in error: it keeps its number, stays on Billing marked void, and nothing is owed on
        it. {ownerName} is emailed why. It can&apos;t be undone.
      </p>
      <form
        className="form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (!check([["cw", reason.trim() ? null : SAY_WHY]])) return;
          const sent = await run(
            () => api.post(`/api/billing/invoices/${invoice.id}/void`, { reason }),
            `${invoice.number} is void. ${ownerName} is emailed why.`,
          );
          if (sent) onDone();
        }}
      >
        <Reason
          value={reason}
          onChange={(v) => {
            setReason(v);
            clear("cw");
          }}
          example="Issued for test sales before the venue opened."
          error={missing.cw ?? reasonError(errors.reason)}
        />
        <div className="dialog-actions">
          <Button kind="danger" type="submit" busy={busy}>
            Void invoice
          </Button>
          <Button onClick={onClose} data-cancel>
            Keep it
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * Issue a credit note (prototype `creditDialog`, ADR-0013, 6): its own numbered document taking up
 * to what is still owed off one invoice. It never pays money back.
 */
export function IssueCreditNote({
  invoice,
  businessName,
  ownerName,
  onClose,
  onDone,
}: {
  invoice: InvoiceRecord;
  businessName: string;
  ownerName: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { busy, errors, missing, check, clear, run } = useSubmit();
  const [amount, setAmount] = useState(String(invoice.dueTsh));
  const [reason, setReason] = useState("");
  const n = Number(amount) || 0;
  return (
    <Dialog label="Issue a credit note" onClose={onClose}>
      <h2>Issue a credit note</h2>
      <p className="muted">
        {invoice.number}, {invoiceWhat(invoice)}: {tsh(invoice.dueTsh)} still owed
        {invoice.paidTsh ? ` after ${tsh(invoice.paidTsh)} paid` : ""}. The credit note is its own
        numbered document, takes the amount off what {businessName} owes, and {ownerName} is emailed
        it.
      </p>
      <form
        className="form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            !check([
              [
                "ca",
                n <= 0
                  ? "Enter the amount to credit."
                  : n > invoice.dueTsh
                    ? `Credit at most ${tsh(invoice.dueTsh)}, what is still owed.`
                    : null,
              ],
              ["cw", reason.trim() ? null : SAY_WHY],
            ])
          )
            return;
          const sent = await run(
            () =>
              api.post(`/api/billing/invoices/${invoice.id}/credit-notes`, {
                amountTsh: n,
                reason,
              }),
            n === invoice.dueTsh
              ? `${tsh(n)} credited. Nothing is left on ${invoice.number}.`
              : `${tsh(n)} credited. ${tsh(invoice.dueTsh - n)} still due on ${invoice.number}.`,
          );
          if (sent) onDone();
        }}
      >
        <Field
          label="Amount (TSh)"
          id="ca"
          error={missing.ca ?? (errors.amountTsh ? `The amount ${errors.amountTsh}.` : undefined)}
          hint={`Up to ${tsh(invoice.dueTsh)}, what is still owed. It never pays money back.`}
        >
          <input
            id="ca"
            className="input num"
            inputMode="numeric"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value.replace(/\D/g, ""));
              clear("ca");
            }}
          />
        </Field>
        <Reason
          value={reason}
          onChange={(v) => {
            setReason(v);
            clear("cw");
          }}
          example="A fault on HashiNet's side kept the venue from selling for a weekend."
          error={missing.cw ?? reasonError(errors.reason)}
        />
        <div className="dialog-actions">
          <Button kind="primary" type="submit" busy={busy}>
            Issue credit note
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}
