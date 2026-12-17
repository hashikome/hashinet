"use client";

import {
  type IssueDetail,
  ONBOARDING_LINE_DESCRIBED,
  ONBOARDING_LINE_KINDS,
  ONBOARDING_PLANS,
  ONBOARDING_STARTING_LINES,
  type OnboardingLineKind,
  type OnboardingPlan,
  ROUTER_MODELS,
  type VenueOnboarding,
} from "@hashinet/types";
import { useState } from "react";
import { RecordPayment } from "@/components/platform/record-payment";
import { Icon } from "@/components/ui/icons";
import { Button, Field } from "@/components/ui/ui";
import { api } from "@/lib/api";
import { todayIso, writtenDay } from "@/lib/dates";
import { LINE_NAME, PLAN, setupDay } from "@/lib/issues";
import { tsh } from "@/lib/money";
import { ROLE_NAME } from "@/lib/nav";
import { useSubmit } from "@/lib/submit";

interface Draft {
  kind: OnboardingLineKind;
  description: string;
  amount: string;
}

/** What each line's Details asks for; whether it is required is the shared rule. */
const DETAILS_HINT: Record<OnboardingLineKind, string> = {
  onboarding_fee: "Travel and a day's work",
  mikrotik_router: "Model",
  isp_router: "Its model",
  internet_line: "Its speed",
  other: "Say what it is",
};

const draftOf = (kinds: OnboardingLineKind[], keep: Draft[]): Draft[] =>
  kinds.map((kind) => keep.find((d) => d.kind === kind) ?? { kind, description: "", amount: "" });

export function ConfirmForm({ o, reload }: { o: VenueOnboarding; reload: () => Promise<void> }) {
  const { busy, errors, setErrors, run } = useSubmit();
  const [plan, setPlan] = useState<OnboardingPlan>(
    o.agreed?.plan ?? o.preference?.plan ?? "install",
  );
  const [lines, setLines] = useState<Draft[]>(
    o.agreed
      ? o.agreed.lines.map((l) => ({
          kind: l.kind,
          description: l.description ?? "",
          amount: l.amountTsh === null ? "" : String(l.amountTsh),
        }))
      : draftOf(ONBOARDING_STARTING_LINES[plan], []),
  );
  const [note, setNote] = useState(o.agreed?.note ?? "");
  const total = lines.reduce((n, l) => n + (Number(l.amount) || 0), 0);
  const set = (n: number, patch: Partial<Draft>) =>
    setLines((all) => all.map((l, i) => (i === n ? { ...l, ...patch } : l)));
  return (
    <form
      className="form"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        // An empty amount is a question left open, not "free": the form asks for 0.
        const blank = lines.findIndex((l) => l.amount.trim() === "");
        if (blank >= 0) {
          setErrors({ [`lines.${blank}.amountTsh`]: "is required: enter 0 if it is free" });
          return;
        }
        const sent = await run(
          () =>
            api.post(`/api/venues/${o.venue.id}/onboarding/confirm`, {
              plan,
              lines: lines.map((l) => ({
                kind: l.kind,
                description: l.description.trim() || null,
                amountTsh: Number(l.amount),
              })),
              note: note.trim() || null,
            }),
          `${PLAN[plan].name} confirmed: ${total ? tsh(total) : "nothing to charge"}.`,
        );
        if (sent) await reload();
      }}
    >
      <div className="pkg-pick" role="radiogroup" aria-label="Package">
        {ONBOARDING_PLANS.map((p) => (
          <label className="pkg" key={p}>
            <input
              type="radio"
              name="plan"
              value={p}
              checked={plan === p}
              onChange={() => {
                setPlan(p);
                setLines((all) => draftOf(ONBOARDING_STARTING_LINES[p], all));
              }}
            />
            <span>
              <b>{PLAN[p].name}</b>
              <span className="sub">{PLAN[p].text}</span>
            </span>
          </label>
        ))}
      </div>
      {/* One line editor (walkthrough findings 7 and 10): headings once, each line a row in the same
          columns with × at its end, the total under Amount; the router's details are its model. */}
      <div className="lines">
        <div className="line line-head" aria-hidden="true">
          <span>Item</span>
          <span>Details</span>
          <span className="num">Amount (TSh)</span>
          <span />
        </div>
        {lines.map((l, n) => {
          const err = (k: string) => errors[`lines.${n}.${k}`];
          const problem = err("description")
            ? `The details ${err("description")}.`
            : err("amountTsh")
              ? `The amount ${err("amountTsh")}.`
              : null;
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: lines are edited in place
            <div className="line-wrap" key={n}>
              <div className="line">
                <div>
                  {l.kind === "onboarding_fee" ? (
                    // Every package has its one onboarding fee: it stays, and stays a fee.
                    <span className="line-fixed">{LINE_NAME.onboarding_fee}</span>
                  ) : (
                    <select
                      className="input"
                      aria-label="Item"
                      value={l.kind}
                      onChange={(e) =>
                        set(n, { kind: e.target.value as OnboardingLineKind, description: "" })
                      }
                    >
                      {ONBOARDING_LINE_KINDS.filter((k) => k !== "onboarding_fee").map((k) => (
                        <option key={k} value={k}>
                          {LINE_NAME[k]}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div>
                  {l.kind === "mikrotik_router" ? (
                    <select
                      className="input"
                      aria-label="Router model"
                      aria-invalid={err("description") ? true : undefined}
                      value={l.description}
                      onChange={(e) => set(n, { description: e.target.value })}
                    >
                      <option value="">Model</option>
                      {ROUTER_MODELS.map((m) => (
                        <option key={m}>{m}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      className="input"
                      aria-label={
                        ONBOARDING_LINE_DESCRIBED.includes(l.kind)
                          ? "Details"
                          : "Details (optional)"
                      }
                      aria-invalid={err("description") ? true : undefined}
                      placeholder={DETAILS_HINT[l.kind]}
                      maxLength={160}
                      value={l.description}
                      onChange={(e) => set(n, { description: e.target.value })}
                    />
                  )}
                </div>
                <div>
                  <input
                    className="input num"
                    aria-label="Amount in TSh"
                    aria-invalid={err("amountTsh") ? true : undefined}
                    inputMode="numeric"
                    value={l.amount}
                    onChange={(e) => set(n, { amount: e.target.value.replace(/\D/g, "") })}
                  />
                </div>
                <div>
                  {l.kind !== "onboarding_fee" ? (
                    <button
                      className="line-remove"
                      type="button"
                      aria-label={`Remove ${LINE_NAME[l.kind]}`}
                      onClick={() => setLines((all) => all.filter((_, i) => i !== n))}
                    >
                      <Icon name="close" size={14} />
                    </button>
                  ) : null}
                </div>
              </div>
              {problem ? <div className="hint danger">{problem}</div> : null}
            </div>
          );
        })}
        {errors.lines ? <div className="hint danger">The package {errors.lines}.</div> : null}
        <div className="line line-total">
          <div>
            <Button
              onClick={() =>
                setLines((all) => [...all, { kind: "other", description: "", amount: "" }])
              }
            >
              Add a line
            </Button>
          </div>
          <div className="num muted">Total</div>
          <div className="num">
            <b>{tsh(total)}</b>
          </div>
          <div />
        </div>
      </div>
      <Field
        label="Notes from the call (optional)"
        id="pn"
        hint="The venue, the guests at peak, where the line comes in"
      >
        <textarea
          id="pn"
          className="input"
          rows={2}
          maxLength={1000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
      <div className="actions">
        <Button kind="primary" type="submit" busy={busy}>
          Confirm package
        </Button>
      </div>
    </form>
  );
}

/** Records what came in on the package's invoice, in the shared dialog. */
export function PayButton({ o, reload }: { o: VenueOnboarding; reload: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const invoice = o.invoice;
  if (!invoice) return null;
  return (
    <>
      <div className="actions">
        <Button kind="primary" onClick={() => setOpen(true)}>
          Record payment
        </Button>
      </div>
      {open ? (
        <RecordPayment
          businessId={o.business.id}
          invoiceId={invoice.id}
          owedTsh={invoice.dueTsh}
          says={`${o.business.name} owes ${tsh(invoice.dueTsh)} for ${o.business.name === o.venue.name ? "its" : `${o.venue.name}'s`} onboarding, invoice ${invoice.number}. The setup is scheduled once it is paid.`}
          onClose={() => setOpen(false)}
          onDone={() => {
            setOpen(false);
            void reload();
          }}
        />
      ) : null}
    </>
  );
}

/** Reopens the package form while nothing is paid. */
export function ChangeLink({ o, reload }: { o: VenueOnboarding; reload: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  if (open) return <ConfirmForm o={o} reload={reload} />;
  return (
    <div>
      <button className="link" type="button" onClick={() => setOpen(true)}>
        Change the package
      </button>
    </div>
  );
}

export function ScheduleForm({
  o,
  goesTo,
  reload,
}: {
  o: VenueOnboarding;
  goesTo: IssueDetail["goesTo"];
  reload: () => Promise<void>;
}) {
  const { busy, errors, missing, check, clear, run } = useSubmit();
  const [date, setDate] = useState(o.setupDate ?? "");
  const [goes, setGoes] = useState("");
  return (
    <form
      className="form"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        if (!check([["sd", date ? null : "Choose the setup date."]])) return;
        const sent = await run(
          () =>
            api.post(`/api/venues/${o.venue.id}/onboarding/schedule`, {
              date,
              goesId: goes || null,
            }),
          `Setup scheduled for ${setupDay(date)}. It is in Issues for the team.`,
        );
        if (sent) await reload();
      }}
    >
      <div className="row-fields">
        <Field
          label="Setup date"
          id="sd"
          error={missing.sd ?? (errors.date ? `The date ${errors.date}.` : undefined)}
          hint={writtenDay(date)}
        >
          <input
            id="sd"
            className="input"
            type="date"
            min={todayIso()}
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              clear("sd");
            }}
          />
        </Field>
        <Field label="Who goes" id="sw" hint="They see the setup in their Issues">
          <select id="sw" className="input" value={goes} onChange={(e) => setGoes(e.target.value)}>
            <option value="">Anyone on the team</option>
            {goesTo.map((m) => (
              <option key={m.membershipId} value={m.membershipId}>
                {m.name}, {ROLE_NAME[m.role].toLowerCase()}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="actions">
        <Button kind="primary" type="submit" busy={busy}>
          Schedule setup
        </Button>
      </div>
    </form>
  );
}
