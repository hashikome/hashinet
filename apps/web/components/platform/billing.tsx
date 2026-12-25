"use client";

import type {
  BillClaimRecord,
  BillingProfile,
  BillPaymentRecord,
  FeeTerms,
  InvoiceRecord,
  UnnamedPayment,
} from "@hashinet/types";
import { useState } from "react";
import { api, messageOf } from "@/lib/api";
import { fullDay, invoiceWhat, STATE } from "@/lib/billing";
import { longDate } from "@/lib/dates";
import { tsh } from "@/lib/money";
import { matchesSearch } from "@/lib/search";
import { useCan } from "@/lib/session";
import { ClaimPaid, NamePaymentAccount } from "../books/expense-dialogs";
import { Dialog } from "../ui/dialog";
import { RowMenu } from "../ui/row-menu";
import { Button, CopyText, Panel, Pill, Table, useToast } from "../ui/ui";
import { IssueCreditNote, VoidInvoice } from "./invoice-corrections";
import { RecordPayment } from "./record-payment";

/** "5%", "2.5%". */
export const percent = (bp: number) => `${bp / 100}%`;

/** A business's terms in a sentence (prototype `FEE_NOTE`). */
export function feeNote(t: FeeTerms): string {
  return `Fees are ${percent(t.rateBp)} of each voucher's sale price, ${percent(t.lowerRateBp)} on a venue's monthly sales above ${tsh(t.lowerRateAboveTsh)}, with a minimum of ${tsh(t.minimumTsh)} a month per serving venue. A payment settles the oldest bill first.`;
}

/** An invoice's state, with what came in or was credited (prototype `statusOf`). */
function InvoiceStatus({ invoice }: { invoice: InvoiceRecord }) {
  const [label, kind] = STATE[invoice.state];
  const owing = invoice.dueTsh > 0;
  return (
    <>
      <Pill kind={kind}>{label}</Pill>
      {owing && invoice.paidTsh > 0 ? (
        <div className="sub nowrap">{tsh(invoice.paidTsh)} paid</div>
      ) : null}
      {invoice.creditedTsh > 0 && invoice.state !== "credited" ? (
        <div className="sub">{tsh(invoice.creditedTsh)} credited</div>
      ) : null}
    </>
  );
}

/** Saves a PDF the API makes, under its number. */
function useDownload() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const download = async (path: string, name: string) => {
    setBusy(true);
    try {
      await api.download(path, `${name}.pdf`);
    } catch (err) {
      toast(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return { busy, download };
}

/** Download PDF: an invoice or a credit note, as the API makes it. */
function DownloadPdf({ path, name }: { path: string; name: string }) {
  const { busy, download } = useDownload();
  return (
    <Button icon="download" busy={busy} onClick={() => download(path, name)}>
      Download PDF
    </Button>
  );
}

const invoicePdf = (i: InvoiceRecord) => `/api/billing/invoices/${i.id}/pdf`;

type Correction = { invoice: InvoiceRecord; kind: "credit" | "void" };

/**
 * An invoice still owed on, for HashiNet's admins and managers: its PDF and its corrections in one
 * Actions menu (prototype `invoicesPanel`, ADR-0013, 6). Only a month's fees with nothing paid or
 * credited may be voided, as the API says (`correctable`). The dialog opens from the panel, outside the table's cell.
 */
function InvoiceActions({
  invoice,
  correct,
}: {
  invoice: InvoiceRecord;
  correct: (c: Correction) => void;
}) {
  const { download } = useDownload();
  return (
    <RowMenu
      label={`Actions for ${invoice.number}`}
      items={[
        {
          label: "Download PDF",
          onSelect: () => download(invoicePdf(invoice), invoice.number),
          danger: false,
        },
        {
          label: "Issue a credit note",
          onSelect: () => correct({ invoice, kind: "credit" }),
          danger: false,
        },
        ...(invoice.correctable.void
          ? [
              {
                label: "Void invoice",
                onSelect: () => correct({ invoice, kind: "void" }),
                danger: true,
              },
            ]
          : []),
      ]}
    />
  );
}

/**
 * A business's invoices and credit notes, newest first (prototype `invoicesPanel`). Each is its PDF:
 * a row is not a link. HashiNet's admins and managers correct an invoice still owed on from its
 * Actions menu; every other row downloads its PDF.
 */
export function InvoicesPanel({
  invoices,
  ownerName,
  claims,
  payments,
  onChanged,
}: {
  invoices: InvoiceRecord[];
  ownerName: string | null;
  /** The business's own "I've paid" waiting for HashiNet; null on HashiNet's side. */
  claims: BillClaimRecord[] | null;
  /** Its payments to HashiNet, to name the account of one recorded with no "I've paid"; null on HashiNet's side. */
  payments: BillPaymentRecord[] | null;
  onChanged: () => void;
}) {
  const can = useCan();
  const [correcting, setCorrecting] = useState<Correction | null>(null);
  const [claiming, setClaiming] = useState<InvoiceRecord | null>(null);
  const [naming, setNaming] = useState<UnnamedPayment | null>(null);
  // A business pays from Bills to pay: "I've paid" tells HashiNet, which confirms it.
  const pays = claims !== null && can("bill.claim");
  // The account a payment HashiNet recorded left is the business's to name, on the invoice it paid.
  const unnamed = (i: InvoiceRecord): UnnamedPayment | null => {
    const p = payments?.find((x) => x.unnamed === true && x.invoices.includes(i.number));
    return p && pays
      ? {
          paymentId: p.id,
          invoices: p.invoices,
          amountTsh: p.amountTsh,
          receivedOn: p.receivedOn,
          reference: p.reference,
        }
      : null;
  };
  const told = (i: InvoiceRecord) => claims?.find((c) => c.invoiceNumber === i.number) ?? null;
  const payOwn = (i: InvoiceRecord) => {
    const claim = told(i);
    if (claim) {
      return (
        <span key="w">
          <Pill kind="wait">Waiting for HashiNet</Pill>
          <div className="sub nowrap">
            {tsh(claim.amountTsh)} on {fullDay(claim.paidOn)}
          </div>
        </span>
      );
    }
    return (
      <span className="actions" key="c">
        <Button kind="primary" onClick={() => setClaiming(i)}>
          I've paid
        </Button>
        <DownloadPdf path={invoicePdf(i)} name={i.number} />
      </span>
    );
  };
  const corrected = () => {
    setCorrecting(null);
    onChanged();
  };
  // A search and a status filter (walkthrough finding 31): a business's documents grow by a dozen a year.
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const notes = invoices.flatMap((i) => i.creditNotes);
  const invoiceRows = invoices.map((i) => ({
    at: i.issuedAt,
    status: STATE[i.state][0],
    text: [i.number, invoiceWhat(i)],
    key: i.id,
    cells: [
      <div key="n">
        <div className="name nowrap">{i.number}</div>
        <div className="sub">{invoiceWhat(i)}</div>
      </div>,
      <span className="nowrap" key="i">
        {longDate(i.issuedAt)}
      </span>,
      <span className="nowrap" key="d">
        {fullDay(i.dueOn)}
      </span>,
      <span className="nowrap" key="t">
        {tsh(i.totalTsh)}
      </span>,
      <InvoiceStatus invoice={i} key="s" />,
      can("billing.correct") && i.correctable.credit ? (
        <InvoiceActions invoice={i} correct={setCorrecting} key="a" />
      ) : unnamed(i) ? (
        <span className="actions" key="u">
          <Button kind="primary" onClick={() => setNaming(unnamed(i))}>
            Name the account
          </Button>
          <DownloadPdf path={invoicePdf(i)} name={i.number} />
        </span>
      ) : pays && i.dueTsh > 0 ? (
        payOwn(i)
      ) : (
        <DownloadPdf path={invoicePdf(i)} name={i.number} key="pdf" />
      ),
    ],
  }));
  const noteRows = notes.map((n) => ({
    at: n.issuedAt,
    status: "Credit note",
    text: [n.number, n.invoiceNumber],
    key: n.id,
    cells: [
      <div key="n">
        <div className="name nowrap">{n.number}</div>
        <div className="sub">
          Credit note for <span className="nowrap">{n.invoiceNumber}</span>
        </div>
      </div>,
      <span className="nowrap" key="i">
        {longDate(n.issuedAt)}
      </span>,
      "",
      <span className="nowrap" key="t">
        −{tsh(n.amountTsh)}
      </span>,
      <Pill kind="neutral" key="s">
        Credit note
      </Pill>,
      <DownloadPdf path={`/api/billing/credit-notes/${n.id}/pdf`} name={n.number} key="pdf" />,
    ],
  }));
  const every = [...invoiceRows, ...noteRows].sort((a, b) => b.at.localeCompare(a.at));
  const rows = every.filter(
    (r) => (!status || r.status === status) && matchesSearch(search, ...r.text),
  );
  const statuses = [...new Set(every.map((r) => r.status))];
  const title = notes.length ? "Invoices and credit notes" : "Invoices";
  const count =
    rows.length === every.length ? `${every.length}` : `${rows.length} of ${every.length}`;
  // The filters stand on the page ground above the panel, as on Expenses and the Audit log.
  return (
    <>
      {every.length ? (
        <form className="audit-filters" onSubmit={(e) => e.preventDefault()}>
          <div className="field grow">
            <label htmlFor="inv-q">Search</label>
            <input
              id="inv-q"
              className="input"
              type="search"
              placeholder="INV-2026-11-0004, or what it is for"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="inv-s">Status</label>
            <select
              id="inv-s"
              className="input"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">All statuses</option>
              {statuses.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </div>
        </form>
      ) : null}
      <Panel title={`${title} · ${count}`}>
        {rows.length ? (
          <Table
            cols={[["Invoice"], ["Issued date"], ["Due date"], ["Total", true], ["Status"], [""]]}
            rows={rows}
          />
        ) : every.length ? (
          <p className="muted empty">Nothing matches these filters.</p>
        ) : (
          <p className="muted">
            No invoices yet. The first is issued when a month with sales closes.
          </p>
        )}
        {naming ? (
          <NamePaymentAccount
            payment={naming}
            onClose={() => setNaming(null)}
            onDone={() => {
              setNaming(null);
              onChanged();
            }}
          />
        ) : null}
        {claiming ? (
          <ClaimPaid
            invoice={claiming}
            onClose={() => setClaiming(null)}
            onDone={() => {
              setClaiming(null);
              onChanged();
            }}
          />
        ) : null}
        {correcting?.kind === "credit" ? (
          <IssueCreditNote
            invoice={correcting.invoice}
            businessName={correcting.invoice.businessName}
            ownerName={ownerName ?? "Its owner"}
            onClose={() => setCorrecting(null)}
            onDone={corrected}
          />
        ) : null}
        {correcting?.kind === "void" ? (
          <VoidInvoice
            invoice={correcting.invoice}
            ownerName={ownerName ?? "Its owner"}
            onClose={() => setCorrecting(null)}
            onDone={corrected}
          />
        ) : null}
      </Panel>
    </>
  );
}

/**
 * Record payment and Remind, for HashiNet's admin and managers while something is owed. The
 * payment settles the oldest first, or the invoice chosen. On the business's bill, never in a list's
 * row, since a row that opens a page holds no buttons.
 */
export function BillActions({
  businessId,
  ownerName,
  ownerEmail,
  owedTsh,
  says,
  owed = [],
  onDone,
}: {
  businessId: string;
  ownerName: string | null;
  ownerEmail: string | null;
  owedTsh: number;
  /** What is owed, said once, at the top of the dialog. */
  says: string;
  /** Its open invoices, oldest first: with more than one, the payment says which it settles. */
  owed?: InvoiceRecord[];
  onDone: () => void;
}) {
  const can = useCan();
  const toast = useToast();
  const [paying, setPaying] = useState(false);
  const [reminding, setReminding] = useState(false);
  const [asking, setAsking] = useState(false);
  if (owedTsh <= 0) return null;
  const first = ownerName?.split(" ")[0] ?? "the owner";
  const remind = async () => {
    setReminding(true);
    try {
      await api.post("/api/billing/reminders", { businessId });
      setAsking(false);
      toast(`Reminder sent to ${ownerName ?? "the owner"}.`);
    } catch (e) {
      toast(messageOf(e));
    } finally {
      setReminding(false);
    }
  };
  return (
    <>
      {can("billing.record") ? (
        <Button onClick={() => setPaying(true)}>Record payment</Button>
      ) : null}
      {can("billing.remind") ? <Button onClick={() => setAsking(true)}>Remind</Button> : null}
      {asking ? (
        // Remind sends HashiNet's own reminder email, so it only asks first, saying who gets what.
        <Dialog label={`Remind ${first}`} onClose={() => setAsking(false)}>
          <h2>Remind {first}</h2>
          <p className="muted">
            {ownerName ?? "The owner"} gets HashiNet's reminder email
            {ownerEmail ? ` at ${ownerEmail}` : ""}. {says} It carries the invoice and how to pay,
            and it's kept in the Audit log.
          </p>
          <div className="dialog-actions">
            <Button kind="primary" busy={reminding} onClick={remind}>
              Send reminder
            </Button>
            <Button onClick={() => setAsking(false)}>Cancel</Button>
          </div>
        </Dialog>
      ) : null}
      {paying ? (
        <RecordPayment
          businessId={businessId}
          invoiceId={null}
          owed={owed}
          owedTsh={owedTsh}
          says={says}
          onClose={() => setPaying(false)}
          onDone={() => {
            setPaying(false);
            onDone();
          }}
        />
      ) : null}
    </>
  );
}
