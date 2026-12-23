"use client";

import type {
  MoneyAccount,
  MoneyAccountList,
  PaymentWay,
  PaymentWayKind,
  PaymentWayList,
  PaymentWayRecord,
  VenuePaymentWay,
} from "@hashinet/types";
import Link from "next/link";
import { useState } from "react";
import { api, messageOf } from "@/lib/api";
import { shortDate } from "@/lib/dates";
import { LoadFailed, useLoad, useRefreshAll } from "@/lib/load";
import { useCan } from "@/lib/session";
import { useSubmit } from "@/lib/submit";
import { Dialog, StepDialog } from "../ui/dialog";
import { Button, Field, Panel, Pill, Table, useToast } from "../ui/ui";

const KINDS: [PaymentWayKind, string][] = [
  ["lipa_namba", "Lipa namba"],
  ["mobile_number", "A mobile money wallet"],
  ["bank_account", "A bank account"],
];
const KIND_NAME = Object.fromEntries(KINDS) as Record<PaymentWayKind, string>;
/** A mobile number or a bank account is itself one of the accounts, of this kind. */
const ACCOUNT_KIND = {
  mobile_number: "mobile_money_wallet",
  bank_account: "bank_account",
} as const;
const ACCOUNTS = "/finance/accounts";

/** One way to pay, as whoever sells reads it out at the counter. */
export function PayCard({ way }: { way: Pick<PaymentWay, "through" | "number" | "name"> }) {
  return (
    <div className="pay-to">
      <span className="lbl">Pay to · {way.through || "…"}</span>
      <b>{way.number || "…"}</b>
      <small>{way.name || "…"}</small>
    </div>
  );
}

/** What a way is, under its name in the table, unless its name already says it. */
function subOf(w: PaymentWayRecord): string | null {
  if (w.kind === "lipa_namba") return w.label === null ? null : w.through;
  return w.label === null ? KIND_NAME[w.kind] : `${KIND_NAME[w.kind]} · ${w.through}`;
}

/** How the business's people know a way: its label, or what it is and its number. */
const nameOf = (w: PaymentWay) => w.label ?? `${w.through} ${w.number}`;
/** A way in a list of choices: label, what it is, number and name. */
const choiceOf = (w: PaymentWay) =>
  `${w.label ? `${w.label}: ` : ""}${w.through} ${w.number} · ${w.name}`;

/** A business's ways to pay; `enabled` false reads none, for a reader who only sees their venue's. */
const useWays = (enabled = true) =>
  useLoad(
    "payment-ways",
    () => (enabled ? api.get<PaymentWayList>("/api/payment-ways") : Promise.resolve({ ways: [] })),
    [enabled],
  );

/** The way whoever sells at a venue reads out: the one loader for the venue page and Sell. */
export const paymentWayAt = (venueId: string) =>
  api.get<VenuePaymentWay>(`/api/venues/${venueId}/payment-way`);

/**
 * Finance › Accounts' ways to be paid (prototype `paymentDetails`): a table with where each is used and
 * the account it lands in. The owner adds and changes them in two steps; the default can't be removed,
 * and removing another, after a confirmation, moves its venues to the default.
 */
export function PaymentWays({ edit }: { edit: boolean }) {
  const ways = useWays();
  const [open, setOpen] = useState<PaymentWayRecord | "new" | null>(null);
  const [removing, setRemoving] = useState<PaymentWayRecord | null>(null);
  const list = ways.data?.ways ?? [];
  const lands = useCan()("money_account.read");
  // A way saved or removed changes what Accounts lists as landing in each account too.
  const refreshAll = useRefreshAll();
  const changed = async () => refreshAll();
  const add = edit ? (
    <Button kind={list.length ? "secondary" : "primary"} icon="plus" onClick={() => setOpen("new")}>
      {list.length ? "Add a way" : "Add a way to be paid"}
    </Button>
  ) : null;
  return (
    <Panel title={`Ways to be paid · ${list.length}`} right={ways.data ? add : null}>
      {ways.error ? <LoadFailed error={ways.error} retry={ways.reload} /> : null}
      {ways.data ? (
        list.length ? (
          <>
            <p className="muted panel-lead">
              Venues use the default unless they choose another on their page. The default
              can&apos;t be removed: make another the default first.
            </p>
            <Table
              cols={[
                ["Way to be paid"],
                ["Number and name"],
                ["Used at"],
                // Where each lands, for whoever reads the business's accounts (by scope).
                ...(lands ? ([["Lands in"]] as [string][]) : []),
                ["Added"],
                ...(edit ? ([[""]] as [string][]) : []),
              ]}
              rows={list.map((w) => ({
                key: w.id,
                cells: [
                  <span key="w">
                    <span className="name">{w.label ?? w.through}</span>
                    {w.isDefault ? (
                      <>
                        {" "}
                        <Pill>Default</Pill>
                      </>
                    ) : null}
                    {/* What it is, unless its name already says so. */}
                    {subOf(w) ? <div className="sub">{subOf(w)}</div> : null}
                  </span>,
                  <span key="n">
                    <span className="num nowrap">{w.number}</span>
                    <div className="sub">
                      {w.name}
                      {w.branch ? ` · ${w.branch}` : ""}
                    </div>
                  </span>,
                  w.venues.length ? (
                    w.venues.map((v) => v.name).join(", ")
                  ) : (
                    <span className="muted" key="u">
                      No venue
                    </span>
                  ),
                  ...(lands ? [w.account?.name ?? ""] : []),
                  <span key="a">
                    <span className="nowrap">{shortDate(w.addedAt)}</span>
                    {w.addedBy ? <div className="sub">{w.addedBy}</div> : null}
                  </span>,
                  ...(edit
                    ? [
                        <div className="actions row-actions" key="x">
                          <Button onClick={() => setOpen(w)}>Change</Button>
                          {w.isDefault ? null : (
                            <Button kind="danger" onClick={() => setRemoving(w)}>
                              Remove
                            </Button>
                          )}
                        </div>,
                      ]
                    : []),
                ],
              }))}
            />
          </>
        ) : (
          <p>No ways to be paid yet. Until you add one, sales are cash only.</p>
        )
      ) : null}
      {open !== null ? (
        <WayDialog
          way={open === "new" ? null : open}
          first={list.length === 0}
          onClose={() => setOpen(null)}
          onSaved={changed}
        />
      ) : null}
      {removing ? (
        <RemoveDialog
          way={removing}
          fallback={list.find((w) => w.isDefault) ?? null}
          onClose={() => setRemoving(null)}
          onSaved={changed}
        />
      ) : null}
    </Panel>
  );
}

interface Draft {
  kind: PaymentWayKind;
  provider: string;
  number: string;
  name: string;
  label: string;
  accountId: string;
  makeDefault: boolean;
}

/** What whoever sells reads out for a draft: a Lipa namba's own details, or its account's. */
function readOut(
  d: Draft,
  account: MoneyAccount | null,
): Pick<PaymentWay, "through" | "number" | "name"> {
  if (d.kind === "lipa_namba") {
    const p = d.provider.trim();
    return {
      through: p ? `${p} Lipa namba` : "Lipa namba",
      number: d.number.trim(),
      name: d.name.trim(),
    };
  }
  return {
    through: account?.provider ?? "",
    number: account?.number ?? "",
    name: account?.holder ?? "",
  };
}

/**
 * Adding or changing a way, in two steps (the steps rule): its kind, what that kind
 * needs and the account it lands in; then what whoever sells reads out, to check before saving. A
 * Lipa namba (a till) lands in any account; a mobile money wallet or a bank account is one of the
 * accounts of that kind.
 */
function WayDialog({
  way,
  first,
  onClose,
  onSaved,
}: {
  way: PaymentWayRecord | null;
  first: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const accounts = useLoad(
    "money-accounts",
    () => api.get<MoneyAccountList>("/api/money-accounts"),
    [],
  );
  const [step, setStep] = useState<1 | 2>(1);
  const [d, setD] = useState<Draft>({
    kind: way?.kind ?? "lipa_namba",
    provider: way?.kind === "lipa_namba" ? (way.provider ?? "") : "",
    number: way?.kind === "lipa_namba" ? way.number : "",
    name: way?.kind === "lipa_namba" ? way.name : "",
    label: way?.label ?? "",
    accountId: way?.account?.id ?? "",
    makeDefault: false,
  });
  const { busy, errors, missing, check, clear, run } = useSubmit();
  // What the press found missing, else what the API said, under each field.
  const said = (key: string) => missing[`w-${key}`] ?? errors[key];
  const all = accounts.data?.accounts ?? [];
  const wanted = d.kind === "lipa_namba" ? null : ACCOUNT_KIND[d.kind];
  const choices = all.filter((a) => wanted === null || a.kind === wanted);
  // The account shown is the one chosen, or the first that fits.
  const accountId = choices.some((a) => a.id === d.accountId)
    ? d.accountId
    : (choices[0]?.id ?? "");
  const account = all.find((a) => a.id === accountId) ?? null;
  const set = (key: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement>) => {
    clear(`w-${key}`);
    setD({ ...d, [key]: e.target.value });
  };
  const input = (
    key: "provider" | "number" | "name" | "label",
    label: string,
    hint?: string,
    numeric = false,
  ) => (
    <Field label={label} id={`w-${key}`} hint={hint} error={said(key)}>
      <input
        id={`w-${key}`}
        className="input"
        type="text"
        inputMode={numeric ? "numeric" : undefined}
        autoComplete="off"
        value={d[key]}
        onChange={set(key)}
        aria-invalid={said(key) ? true : undefined}
      />
    </Field>
  );
  const title = way ? "Change this way to be paid" : "Add a way to be paid";
  const kindName = wanted === "bank_account" ? "bank account" : "mobile money wallet";
  const next = () => {
    // Every missing field is marked at once, and the first focused (the buttons-stay-live rule).
    const lipa = d.kind === "lipa_namba";
    const ok = check([
      ["w-provider", lipa && !d.provider.trim() ? "Say whose Lipa namba it is." : null],
      ["w-number", lipa && !d.number.trim() ? "Enter the Lipa namba." : null],
      ["w-name", lipa && !d.name.trim() ? "Enter the name it shows." : null],
      [
        "w-account",
        accountId
          ? null
          : wanted
            ? `Add the ${kindName} in Accounts first.`
            : "Add an account first.",
      ],
    ]);
    if (ok) setStep(2);
  };
  const save = async () => {
    const body = {
      kind: d.kind,
      accountId,
      label: d.label,
      makeDefault: d.makeDefault,
      ...(d.kind === "lipa_namba" ? { provider: d.provider, number: d.number, name: d.name } : {}),
    };
    const ok = await run(
      () =>
        way ? api.put(`/api/payment-ways/${way.id}`, body) : api.post("/api/payment-ways", body),
      "Saved. Venues using it show it from their next sale.",
    );
    if (ok) {
      await onSaved();
      onClose();
    } else {
      // What the API refused is marked on the first step's fields.
      setStep(1);
    }
  };
  if (step === 2) {
    return (
      <StepDialog title={title} step={{ at: 2, of: 2 }} back={() => setStep(1)} onClose={onClose}>
        <form
          className="form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <p className="muted small">Check what&apos;s read out</p>
          <p className="muted">
            Whoever sells reads this to the guest. It lands in{" "}
            {account?.name ?? "the account chosen"}.
          </p>
          <PayCard way={readOut(d, account)} />
          <div className="dialog-actions">
            <Button kind="primary" type="submit" busy={busy}>
              Save
            </Button>
            <Button onClick={onClose}>Cancel</Button>
          </div>
        </form>
      </StepDialog>
    );
  }
  return (
    <StepDialog title={title} step={{ at: 1, of: 2 }} onClose={onClose}>
      <form
        className="form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          next();
        }}
      >
        <fieldset className="field" aria-labelledby="w-kind">
          <span className="lbl" id="w-kind">
            Type
          </span>
          <div className="segs">
            {KINDS.map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={`seg${k === d.kind ? " on" : ""}`}
                aria-pressed={k === d.kind}
                onClick={() => {
                  clear("w-account");
                  setD({ ...d, kind: k });
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </fieldset>
        {d.kind === "lipa_namba" ? (
          <>
            {input("provider", "Provider", "Whose Lipa namba it is, a network or a bank")}
            {input("number", "Lipa namba", undefined, true)}
            {input("name", "Name it shows", "As a guest's phone shows it when they pay")}
          </>
        ) : null}
        {accounts.error ? <LoadFailed error={accounts.error} retry={accounts.reload} /> : null}
        {accounts.data && choices.length === 0 ? (
          <p
            className={said("account") ? "hint danger" : "muted small"}
            id="w-account"
            tabIndex={-1}
          >
            {wanted
              ? `Add the ${kindName} in Accounts first, then choose it here.`
              : "Add an account first, then choose it here."}
          </p>
        ) : null}
        {choices.length ? (
          <Field
            label={wanted ? "The account" : "Lands in"}
            id="w-account"
            error={said("account") ?? errors.accountId}
            hint={
              wanted
                ? "Guests pay to this account's number; its details come from Accounts."
                : "The account the till pays into. Several ways can land in one account."
            }
          >
            <select
              id="w-account"
              className="input"
              value={accountId}
              onChange={(e) => {
                clear("w-account");
                setD({ ...d, accountId: e.target.value });
              }}
            >
              {choices.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.number ? ` · ${a.provider ?? ""} ${a.number}` : ""}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        {input("label", "Label (optional)", "For you and your team, such as Lodge reception")}
        {first ? (
          <p className="muted small">
            Your first way is your default: venues with no choice of their own use it.
          </p>
        ) : way?.isDefault ? (
          <p className="muted small">
            This is your default: venues with no choice of their own use it.
          </p>
        ) : (
          <label className="check">
            <input
              type="checkbox"
              checked={d.makeDefault}
              onChange={(e) => setD({ ...d, makeDefault: e.target.checked })}
            />{" "}
            <span>Make it the default, for venues with no choice of their own</span>
          </label>
        )}
        <div className="dialog-actions">
          <Button kind="primary" type="submit">
            Continue
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </StepDialog>
  );
}

/** Removing a way says what changes at the counter: which venues read it out, and what instead. */
function RemoveDialog({
  way,
  fallback,
  onClose,
  onSaved,
}: {
  way: PaymentWayRecord;
  fallback: PaymentWayRecord | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const users = way.venues.map((v) => v.name);
  const at =
    users.length > 1 ? `${users.slice(0, -1).join(", ")} and ${users.at(-1)}` : (users[0] ?? "");
  const one = users.length === 1;
  return (
    <Dialog label={`Remove ${nameOf(way)}`} onClose={onClose} alert>
      <h2>Remove {nameOf(way)}?</h2>
      <p className="muted">
        {users.length && fallback
          ? `${at} ${one ? "uses" : "use"} it; ${one ? "it moves" : "they move"} to your default, ${nameOf(fallback)}, and whoever sells there reads that out instead.`
          : "No venue uses it, so nothing changes at the counter."}{" "}
        Sales already made keep it in their record.
      </p>
      <div className="dialog-actions">
        <Button
          kind="danger"
          busy={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await api.delete(`/api/payment-ways/${way.id}`);
              await onSaved();
              onClose();
              toast(
                users.length
                  ? `${nameOf(way)} removed. Venues that used it moved to your default.`
                  : `${nameOf(way)} removed.`,
              );
            } catch (e) {
              toast(messageOf(e));
              setBusy(false);
            }
          }}
        >
          Remove way to pay
        </Button>
        <Button data-cancel onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Dialog>
  );
}

/**
 * A venue's Payments (prototype `venueWay`): the one of its business's ways that whoever sells here
 * reads out. Its managers choose among them; with one way, or for others, it is stated.
 */
export function VenueWay({ venueId, choose }: { venueId: string; choose: boolean }) {
  const toast = useToast();
  const here = useLoad("venue-payment-way", () => paymentWayAt(venueId), [venueId]);
  // Only those who choose read the business's list.
  const ways = useWays(choose);
  const [busy, setBusy] = useState(false);
  const error = here.error ?? ways.error;
  // Only whoever reads the business's accounts is sent there; a venue manager is told who keeps them.
  const keptIn = useCan()("money_account.read") ? (
    <>
      Ways to pay are kept in{" "}
      <Link className="link" href={ACCOUNTS}>
        Finance › Accounts
      </Link>
      .
    </>
  ) : (
    "The owner keeps the ways to pay."
  );
  const body = (() => {
    if (!here.data || !ways.data) return null;
    const { way, choiceId } = here.data;
    const list = ways.data.ways;
    const fallback = list.find((w) => w.isDefault) ?? null;
    if (choose && list.length > 1 && fallback) {
      return (
        <div className="field venue-way">
          <label htmlFor="vw">Guests pay at this venue to</label>
          <select
            id="vw"
            className="input"
            value={choiceId ?? "default"}
            disabled={busy}
            onChange={async (e) => {
              const wayId = e.target.value === "default" ? null : e.target.value;
              setBusy(true);
              try {
                await api.put(`/api/venues/${venueId}/payment-way`, { wayId });
                await Promise.all([here.reload(), ways.reload()]);
                toast("Saved. Whoever sells here sees it from their next sale.");
              } catch (err) {
                toast(messageOf(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            <option value="default">The business&apos;s default: {choiceOf(fallback)}</option>
            {list
              .filter((w) => !w.isDefault)
              .map((w) => (
                <option key={w.id} value={w.id}>
                  {choiceOf(w)}
                </option>
              ))}
          </select>
          <div className="hint">Whoever sells here reads it out. {keptIn}</div>
        </div>
      );
    }
    return way ? (
      <p>
        Guests pay at this venue to <b>{choiceOf(way)}</b>.
      </p>
    ) : (
      <p>No ways to pay yet: sales here are cash only. {keptIn}</p>
    );
  })();
  return (
    <Panel title="Payments">
      {error ? (
        <LoadFailed
          error={error}
          retry={() => {
            void here.reload();
            void ways.reload();
          }}
        />
      ) : (
        body
      )}
    </Panel>
  );
}
