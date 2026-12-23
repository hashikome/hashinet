"use client";

import type { BillingAccount, IssueDetail, IssueMoved, VenueOnboarding } from "@hashinet/types";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, use, useState } from "react";
import { NamePaymentAccount } from "@/components/books/expense-dialogs";
import { Attention, Button, Field, Head, Panel, Pill, Table, useToast } from "@/components/ui/ui";
import { ApiRequestError, api, messageOf } from "@/lib/api";
import { owedText, owedTitle, pausedByBill, pausedText } from "@/lib/billing";
import { when } from "@/lib/dates";
import {
  actorOf,
  cashText,
  eventText,
  FOR_READER,
  issueTitle,
  issueWhere,
  sellingText,
  setupDay,
} from "@/lib/issues";
import { LoadFailed, useLoad } from "@/lib/load";
import { useCan, useSession } from "@/lib/session";
import { HandDialog, TakeDialog } from "./issue-dialogs";
import { Agreed, PackageSteps, SetupSteps } from "./onboarding-steps";
import { RouterSetupSteps, RouterSteps } from "./router-steps";

/**
 * An issue's page (prototype `issue`, `setupIssue`, `resolvedIssue`): who is responsible and the
 * steps to Claim, Hand to, Release or Take over; what to do now; and its history, in order. A
 * resolved issue keeps its page, read-only.
 */
export default function IssuePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { me } = useSession();
  const can = useCan();
  const [naming, setNaming] = useState(false);
  const data = useLoad("issue", async () => {
    const detail = await api.get<IssueDetail>(`/api/issues/${id}`);
    // Only a venue's package and setup issues follow its onboarding.
    const onboards = detail.issue.kind === "venue_package" || detail.issue.kind === "venue_setup";
    const venueId = onboards ? detail.issue.venue?.id : null;
    const onboarding = venueId
      ? await api.get<VenueOnboarding>(`/api/venues/${venueId}/onboarding`)
      : null;
    // A bill's issue says what is owed, from the owner's account.
    const account =
      detail.issue.kind === "bill_due" && detail.issue.status === "open"
        ? await api.get<BillingAccount>("/api/billing/account")
        : null;
    return { detail, onboarding, account };
  }, [id, me.active.id]);
  const crumb = (
    <>
      <Link href="/issues">Issues</Link> /
    </>
  );
  if (data.error) {
    return (
      <>
        <Head title="Issue" sub="" crumb={crumb} />
        <LoadFailed error={data.error} retry={data.reload} />
      </>
    );
  }
  if (!data.data) return <Head title="Issue" sub="" crumb={crumb} />;
  const { detail, onboarding, account } = data.data;
  const { issue } = detail;
  const open = issue.status === "open";
  const sub = (
    <>
      {/* Its venue opens on its router for whoever reads it; a supplier's bill only names it. */}
      {issue.venue ? (
        issue.kind !== "supplier_bill_due" && can("router.read") ? (
          <Link className="link" href={`/venues/${issue.venue.id}/router`}>
            {issueWhere(issue)}
          </Link>
        ) : (
          issueWhere(issue)
        )
      ) : null}
      {` · opened ${when(issue.openedAt)}`}
      {issue.resolvedAt ? ` · resolved ${when(issue.resolvedAt)}` : ""}
    </>
  );
  // Someone else holds it: their steps are theirs until it is taken over, except recording a
  // payment, which the admin and managers do whoever is responsible (ADR-0013, 2).
  const lockedBy = open && issue.holder && !issue.mine ? issue.holder.name : null;
  const lock = lockedBy ? (
    <p className="muted">
      {lockedBy} is responsible for this issue.{" "}
      {issue.canTakeOver
        ? "Take over to do this step."
        : "Ask them to release it or hand it to you."}
    </p>
  ) : null;

  return (
    <>
      <Head
        title={account && !pausedByBill(account) ? owedTitle(account) : issueTitle(issue)}
        sub={
          account
            ? pausedByBill(account)
              ? pausedText(account)
              : owedText(account)
            : issue.kind === "selling_paused" && open
              ? sellingText(issue)
              : issue.bill
                ? `${issue.bill.what}${issue.bill.invoiceNo ? `, invoice ${issue.bill.invoiceNo}` : ""}.`
                : open && cashText(issue)
                  ? cashText(issue)
                  : sub
        }
        crumb={crumb}
        actions={open && workable(issue) ? <Holder detail={detail} reload={data.reload} /> : null}
      />
      {account ? (
        <Panel title="What to do">
          <ul className="rows">
            <li>
              <div>
                <b>Pay what is due</b>
                <span className="sub">This closes once HashiNet records your payment.</span>
              </div>
              <Link className="btn primary" href="/bills">
                <span>Open Bills to pay</span>
              </Link>
            </li>
          </ul>
        </Panel>
      ) : null}
      {issue.kind === "supplier_bill_due" && open ? (
        // A supplier's bill reminds inside HashiNet only: the supplier hears nothing.
        <Panel title="What to do">
          <ul className="rows">
            <li>
              <div>
                <b>Pay it</b>
                <span className="sub">
                  Record the payment in Bills to pay, a part or all of it. This closes once it is
                  paid.
                </span>
              </div>
              <Link className="btn primary" href="/bills">
                <span>Open Bills to pay</span>
              </Link>
            </li>
          </ul>
        </Panel>
      ) : null}
      {open && issue.statement ? (
        <Panel title="What to do">
          <ul className="rows">
            <li>
              <div>
                <b>Record the cause</b>
                <span className="sub">
                  Charges the account took, money in not recorded, or a missing record. This closes
                  once it is recorded.
                </span>
              </div>
              <Link
                className="btn primary"
                href={`/finance/cash/accounts/${issue.statement.accountId}`}
              >
                <span>Open the account</span>
              </Link>
            </li>
          </ul>
        </Panel>
      ) : null}
      {open && issue.payment ? (
        <Panel title="What to do">
          <ul className="rows">
            <li>
              <div>
                <b>Name the account</b>
                <span className="sub">
                  The account the money left. This closes once it is named.
                </span>
              </div>
              <Button kind="primary" onClick={() => setNaming(true)}>
                Name the account
              </Button>
            </li>
          </ul>
        </Panel>
      ) : null}
      {naming && issue.payment ? (
        <NamePaymentAccount
          payment={issue.payment}
          onClose={() => setNaming(false)}
          onDone={() => {
            setNaming(false);
            void data.reload();
          }}
        />
      ) : null}
      {open && CASH_STEP[issue.kind] ? (
        // Counting, settling and approving are done where the cash is, beside everyone else's.
        <Panel title="What to do">
          <ul className="rows">
            <li>
              <div>
                <b>{CASH_STEP[issue.kind]?.[0]}</b>
                <span className="sub">{CASH_STEP[issue.kind]?.[1]}</span>
              </div>
              <Link className="btn primary" href="/finance/cash">
                <span>Open Cash</span>
              </Link>
            </li>
          </ul>
        </Panel>
      ) : null}
      {issue.kind === "selling_paused" && open ? (
        <Panel title="What to do">
          <ul className="rows">
            <li>
              <div>
                <b>The owner pays it</b>
                <span className="sub">
                  This closes once HashiNet records the payment. Until then, tell guests who ask
                  that vouchers already sold keep working.
                </span>
              </div>
            </li>
          </ul>
        </Panel>
      ) : null}
      {issue.kind === "router_offline" && open ? <RouterSteps detail={detail} lock={lock} /> : null}
      {issue.kind === "router_setup" && open ? (
        <RouterSetupSteps detail={detail} lock={lock} />
      ) : null}
      {issue.kind === "venue_package" && onboarding && open ? (
        <PackageSteps onboarding={onboarding} detail={detail} lock={lock} reload={data.reload} />
      ) : null}
      {issue.kind === "venue_setup" && onboarding && open ? (
        <SetupSteps onboarding={onboarding} detail={detail} lock={lock} reload={data.reload} />
      ) : null}
      {onboarding?.issueId && onboarding.issueId !== issue.id ? (
        <Attention
          title="Its setup is next"
          action={
            <Link className="btn primary" href={`/issues/${onboarding.issueId}`}>
              <span>Open issue</span>
            </Link>
          }
        >
          {onboarding.setupDate ? `On ${setupDay(onboarding.setupDate)}. ` : ""}
          The setup is its own issue, for whoever goes.
        </Attention>
      ) : null}
      {onboarding?.agreed && (!open || issue.kind === "venue_setup") ? (
        <Agreed onboarding={onboarding} />
      ) : null}
      <History detail={detail} reload={data.reload} />
    </>
  );
}

/** Someone can be responsible for it: it has a holder, or the API offers a step to take it. */
const workable = (i: IssueDetail["issue"]) =>
  !FOR_READER.includes(i.kind) &&
  (i.holder !== null || i.canClaim || i.canRelease || i.canTakeOver || i.canNote);

/** What a cash issue's reader does, and what closes it. */
const CASH_STEP: Partial<Record<IssueDetail["issue"]["kind"], [string, string]>> = {
  cash_to_count: ["Count it", "Enter what you counted. This closes once you confirm."],
  cash_short: ["Recover it or write it off", "This closes once you decide."],
  cost_to_approve: ["Approve it", "Look at the receipt, then approve. This closes once approved."],
};

/** Responsible, and the steps that move the issue between people. */
function Holder({ detail, reload }: { detail: IssueDetail; reload: () => Promise<void> }) {
  const { issue } = detail;
  const toast = useToast();
  const router = useRouter();
  const can = useCan();
  const [dialog, setDialog] = useState<"hand" | "take" | null>(null);
  const [busy, setBusy] = useState(false);
  if (!can("issue.work")) return null;
  const act = async (path: string, body: unknown, done: string) => {
    setBusy(true);
    try {
      const moved = await api.post<IssueMoved | IssueDetail>(
        `/api/issues/${issue.id}/${path}`,
        body,
      );
      setDialog(null);
      toast(done);
      // Given away, an operator no longer sees it.
      if ("visible" in moved && !moved.visible) router.push("/issues");
      else await reload();
    } catch (e) {
      toast(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const stalled = issue.stalled ? <Pill kind="bad">Stalled: nothing done for a day</Pill> : null;
  let controls: ReactNode;
  if (issue.canClaim) {
    controls = (
      <Button busy={busy} onClick={() => act("claim", {}, "It's yours. Others see you're on it.")}>
        Claim
      </Button>
    );
  } else if (issue.canRelease) {
    controls = (
      <>
        {stalled}
        <span className="small muted">Responsible: you</span>
        {detail.handTo.length ? <Button onClick={() => setDialog("hand")}>Hand to</Button> : null}
        <Button
          busy={busy}
          onClick={() => act("release", {}, "Released. Anyone on the team can claim it.")}
        >
          Release
        </Button>
      </>
    );
  } else {
    controls = (
      <>
        {stalled}
        <span className="small muted">Responsible: {issue.holder?.name}</span>
        {issue.canTakeOver ? <Button onClick={() => setDialog("take")}>Take over</Button> : null}
      </>
    );
  }
  return (
    <>
      {controls}
      {dialog === "hand" ? (
        <HandDialog
          detail={detail}
          busy={busy}
          onClose={() => setDialog(null)}
          onSave={(to, note) =>
            act(
              "hand",
              { to, note: note || null },
              `Handed to ${detail.handTo.find((p) => p.membershipId === to)?.name}.`,
            )
          }
        />
      ) : null}
      {dialog === "take" && issue.holder ? (
        <TakeDialog
          holder={issue.holder.name}
          busy={busy}
          onClose={() => setDialog(null)}
          onSave={(reason) =>
            act("take-over", { reason }, `It's yours now. ${issue.holder?.name} sees your reason.`)
          }
        />
      ) : null}
    </>
  );
}

/** What happened, in order, and a note anyone working on it can add. */
function History({ detail, reload }: { detail: IssueDetail; reload: () => Promise<void> }) {
  const can = useCan();
  const toast = useToast();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [empty, setEmpty] = useState(false);
  const { issue } = detail;
  const mayNote = issue.canNote && can("issue.work");
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!note.trim()) {
      setEmpty(true);
      document.getElementById("in")?.focus();
      return;
    }
    setBusy(true);
    try {
      await api.post(`/api/issues/${issue.id}/note`, { note: note.trim() });
      setNote("");
      await reload();
    } catch (err) {
      toast(
        err instanceof ApiRequestError && err.details?.note
          ? `The note ${err.details.note}.`
          : messageOf(err),
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title="History">
      <Table
        cols={[["What"], ["Who"], ["When"]]}
        rows={detail.events.map((e, n) => ({
          key: String(n),
          cells: [
            eventText(e),
            actorOf(e),
            <span className="num nowrap" key="w">
              {when(e.at)}
            </span>,
          ],
        }))}
      />
      {mayNote ? (
        <form className="form note-form" onSubmit={add}>
          <Field
            label="Add a note"
            id="in"
            hint={
              issue.holder
                ? "Kept on this issue, with your name"
                : "Adding one makes you responsible"
            }
            error={empty ? "Write the note first." : undefined}
          >
            <input
              id="in"
              className="input"
              maxLength={500}
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                setEmpty(false);
              }}
            />
          </Field>
          <div className="form-save">
            <Button type="submit" busy={busy}>
              Add note
            </Button>
          </div>
        </form>
      ) : null}
    </Panel>
  );
}
