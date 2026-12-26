"use client";

import type {
  AccountInvitation,
  AccountList,
  AccountRecord,
  VerifyCheck,
  VerifyState,
} from "@hashinet/types";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useStepUp } from "@/components/people/confirm-its-you";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icons";
import { Button, ButtonLink, Field, Head, Panel, useToast } from "@/components/ui/ui";
import { ApiRequestError, api, messageOf } from "@/lib/api";
import { longDate, shortDate, when } from "@/lib/dates";
import { LoadFailed, useLoad } from "@/lib/load";
import { ROLE_NAME } from "@/lib/nav";
import { matchesSearch } from "@/lib/search";
import { useSession } from "@/lib/session";

/** "Password · 2 passkeys · Authenticator": how someone signs in, as auth last said. */
const waysIn = (a: AccountRecord) =>
  [
    a.password ? "password" : "",
    a.passkeys ? "passkey" : "",
    a.authenticator ? "authenticator app" : "",
  ]
    .filter(Boolean)
    .join(", ")
    .replace(/^./, (c) => c.toUpperCase()) || "Not set up yet";

/** "expires in 7 days", "expires within a day": how long an invitation's link still works. */
function expiresIn(at: string): string {
  const days = Math.ceil((new Date(at).getTime() - Date.now()) / 86_400_000);
  return days <= 1 ? "expires within a day" : `expires in ${days} days`;
}

const first = (a: AccountRecord) => a.name.split(" ")[0] ?? a.name;

/** An account's state, as its row's line says it (ADR-0020). */
const STATE: Record<AccountRecord["state"], string> = {
  active: "Active",
  leaving: "Leaving",
  deactivated: "Deactivated",
  removed: "Removed",
};

/** Its Status field for a state other than active: since when, by whom, and the day it's deleted. */
function stateSaid(a: AccountRecord): string | null {
  const since = a.stateSince ? longDate(a.stateSince) : "";
  const on = a.deletesAt ? longDate(a.deletesAt) : "";
  if (a.state === "leaving")
    return `${first(a)} left on ${since}. They can cancel by signing in before ${on}.`;
  if (a.state === "removed")
    return `Removed from ${a.stateFrom ?? "their team"}${a.stateBy ? ` by ${a.stateBy}` : ""} on ${since}, their last role. Their account is deleted on ${on} unless they accept an invitation before then.`;
  if (a.state === "deactivated")
    return `Deactivated by ${a.stateBy ?? "HashiNet's team"} on ${since}. Their details are deleted on ${on}; what they recorded keeps their name.`;
  return null;
}

/** "Last check today: 1 of 3 matched. 2 checks left today." */
function lastCheck(v: VerifyState): string {
  if (v.last === null) return "";
  const day = longDate(v.last.at) === longDate(new Date()) ? "today" : longDate(v.last.at);
  const left =
    v.left > 0 ? `${v.left} check${v.left === 1 ? "" : "s"} left today.` : "No checks left today.";
  return `Last check ${day}: ${v.last.matched} of 3 matched. ${left}`;
}

type Open =
  | { kind: "sign-out"; a: AccountRecord }
  | { kind: "deactivate"; a: AccountRecord }
  | { kind: "reactivate"; a: AccountRecord }
  | { kind: "verify"; a: AccountRecord; state: VerifyState }
  | { kind: "refused"; title: string; why: string };

/** Where someone works, in a row's line: HashiNet's team first, then each business. */
const placesOf = (a: AccountRecord) =>
  [...(a.team ? ["HashiNet's team"] : []), ...a.businesses.map((b) => b.business)].join(", ");

/**
 * Accounts (prototype `accounts`): everyone who signs in to HashiNet, for its admin and managers to
 * find a person and see where they work and how they sign in. Each opens in place, its address in
 * the URL. A search also shows a waiting invitation to that address. HashiNet's own actions are here:
 * Sign out, Verify identity, and for the admin Deactivate and Reactivate (ADR-0020); changing
 * the account itself is the sign-in service's.
 */
/** Status starts on Everyone: Accounts is for finding any account. */
type Status = "active" | "leaving" | "deactivated" | "removed" | "new";
const STATUSES: [Status, string][] = [
  ["active", "Active"],
  ["leaving", "Leaving"],
  ["deactivated", "Deactivated"],
  ["removed", "Removed"],
  ["new", "Not signed in yet"],
];
const statusOf = (a: AccountRecord): Status =>
  a.state === "active" && a.lastActiveAt === null ? "new" : a.state;

export function Accounts({ opened }: { opened: string | null }) {
  const toast = useToast();
  // The filters start from the page's address, so a reload or a shared link keeps them.
  const params = useSearchParams();
  const [search, setSearch] = useState(params.get("q") ?? "");
  const [status, setStatus] = useState<Status | "">(
    STATUSES.find(([k]) => k === params.get("status"))?.[0] ?? "",
  );
  useEffect(() => {
    const kept = new URLSearchParams(
      Object.entries({ q: search.trim(), status }).filter(([, v]) => v !== ""),
    );
    window.history.replaceState(
      null,
      "",
      kept.size ? `${window.location.pathname}?${kept}` : window.location.pathname,
    );
  }, [search, status]);
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => setOpen(null);
  const list = useLoad("accounts", () => api.get<AccountList>("/api/accounts"), []);
  const all = list.data?.accounts ?? [];
  const accounts = all.filter(
    (a) =>
      (!status || statusOf(a) === status) && matchesSearch(search, a.name, a.email, placesOf(a)),
  );
  const invitations =
    search.trim() && !status
      ? (list.data?.invitations ?? []).filter((i) => matchesSearch(search, i.email))
      : [];
  const filtered = search.trim() !== "" || status !== "";

  const signOut = async (a: AccountRecord) => {
    try {
      await api.post(`/api/accounts/${a.id}/sign-out`, {});
      close();
      toast(`${a.name} is signed out.`);
    } catch (e) {
      toast(messageOf(e));
    }
  };

  /** Verify identity opens only when it can check; why not is said when it's pressed. */
  const startVerify = async (a: AccountRecord) => {
    try {
      const state = await api.get<VerifyState>(`/api/accounts/${a.id}/verify`);
      setOpen(
        state.open
          ? { kind: "verify", a, state }
          : { kind: "refused", title: "Verify identity", why: state.why ?? "" },
      );
    } catch (e) {
      toast(messageOf(e));
    }
  };

  const act = (a: AccountRecord, kind: "deactivate" | "reactivate" | "verify" | "sign-out") => {
    if (kind === "verify") return void startVerify(a);
    if (kind === "deactivate" && a.deactivateRefused)
      return setOpen({ kind: "refused", title: `Deactivate ${a.name}`, why: a.deactivateRefused });
    setOpen({ kind, a });
  };

  /** After a change, the list again; what to say once it's back. */
  const done = async (say: (list: AccountList) => string) => {
    close();
    const next = await api.get<AccountList>("/api/accounts");
    list.set(next);
    toast(say(next));
  };

  return (
    <>
      <Head
        title="Accounts"
        sub={
          list.data
            ? `Everyone who signs in to HashiNet · ${filtered ? `${accounts.length} of ` : ""}${all.length} ${all.length === 1 ? "account" : "accounts"}`
            : "Everyone who signs in to HashiNet"
        }
      />
      {list.error ? <LoadFailed error={list.error} retry={list.reload} /> : null}
      {list.data ? (
        <>
          <section className="panel">
            <form className="audit-filters" onSubmit={(e) => e.preventDefault()}>
              <div className="field grow">
                <label htmlFor="aq">Search</label>
                <input
                  id="aq"
                  className="input"
                  type="search"
                  placeholder="Name, email or business"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="as">Status</label>
                <select
                  id="as"
                  className="input"
                  value={status}
                  onChange={(e) =>
                    setStatus(STATUSES.find(([k]) => k === e.target.value)?.[0] ?? "")
                  }
                >
                  <option value="">Everyone</option>
                  {STATUSES.map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              {filtered ? (
                <div className="audit-buttons">
                  <Button
                    className="ghost"
                    onClick={() => {
                      setSearch("");
                      setStatus("");
                    }}
                  >
                    Clear filters
                  </Button>
                </div>
              ) : null}
            </form>
          </section>
          <section className="panel">
            {accounts.length || invitations.length ? (
              <ul className="rows acct-rows">
                {accounts.map((a) => (
                  <AccountRow key={a.id} a={a} open={opened === a.id} onAct={act} />
                ))}
                {invitations.map((i) => (
                  <InvitationRow key={i.id} i={i} />
                ))}
              </ul>
            ) : (
              <p className="muted empty">Nothing matches these filters.</p>
            )}
          </section>
        </>
      ) : null}
      {open?.kind === "sign-out" ? (
        <Dialog label={`Sign ${open.a.name.split(" ")[0]} out?`} alert onClose={close}>
          <h2>Sign {open.a.name.split(" ")[0]} out?</h2>
          <p className="muted">
            Every HashiNet session of {first(open.a)}&apos;s ends now, on every device. They can
            sign in again; their account and other products are untouched. It&apos;s in the audit
            log.
          </p>
          <div className="dialog-actions">
            <Button kind="danger" onClick={() => signOut(open.a)}>
              Sign out
            </Button>
            <Button data-cancel onClick={close}>
              Cancel
            </Button>
          </div>
        </Dialog>
      ) : null}
      {open?.kind === "refused" ? (
        <Dialog label={open.title} onClose={close}>
          <DialogClose onClose={close} />
          <h2>{open.title}</h2>
          <p className="muted">{open.why}</p>
          <div className="dialog-actions">
            <Button kind="primary" onClick={close}>
              Close
            </Button>
          </div>
        </Dialog>
      ) : null}
      {open?.kind === "deactivate" ? (
        <Deactivate
          a={open.a}
          onClose={close}
          onDone={() =>
            done((next) => {
              const now = next.accounts.find((x) => x.id === open.a.id);
              const on = now?.deletesAt
                ? ` Their details are deleted on ${longDate(now.deletesAt)}.`
                : "";
              return `${first(open.a)} is signed out and can't sign in.${on}`;
            })
          }
        />
      ) : null}
      {open?.kind === "reactivate" ? (
        <Reactivate
          a={open.a}
          onClose={close}
          onDone={() =>
            done((next) => {
              const now = next.accounts.find((x) => x.id === open.a.id);
              return now?.state === "removed" && now.deletesAt
                ? `${first(open.a)} is no longer deactivated, but has no role left: their account is deleted on ${longDate(now.deletesAt)} unless they accept an invitation before then.`
                : `${first(open.a)} can sign in again.`;
            })
          }
        />
      ) : null}
      {open?.kind === "verify" ? (
        <Verify
          a={open.a}
          state={open.state}
          onClose={close}
          onDone={(said) => {
            close();
            toast(said);
          }}
        />
      ) : null}
    </>
  );
}

function AccountRow({
  a,
  open,
  onAct,
}: {
  a: AccountRecord;
  open: boolean;
  onAct: (a: AccountRecord, kind: "deactivate" | "reactivate" | "verify" | "sign-out") => void;
}) {
  const { me } = useSession();
  // Someone is listed only after their first sign-in; an empty time is one from before it was kept.
  const last =
    a.state !== "active"
      ? STATE[a.state]
      : a.lastActiveAt
        ? `last active ${when(a.lastActiveAt)}`
        : "no sign-in recorded";
  const details = `account-${a.id}`;
  return (
    <li className={`acct-row${open ? " open" : ""}`}>
      <Link
        className="acct-head"
        href={open ? "/accounts" : `/accounts/${a.id}`}
        scroll={false}
        aria-expanded={open}
        aria-controls={details}
      >
        <span className="avatar" aria-hidden="true">
          {a.name.charAt(0).toUpperCase() || "?"}
        </span>
        <span>
          <b>{a.name}</b>
          <span className="sub">
            {a.email} · {placesOf(a)} · {last}
          </span>
        </span>
        <Icon name="chevron" size={16} />
      </Link>
      {open ? (
        <div className="acct-open" id={details}>
          <div className="acct-cols">
            <section>
              <h3>Account</h3>
              <dl className="acct-facts">
                <Fact label="Name">{a.name}</Fact>
                <Fact label="Email">
                  {a.email}
                  <span className="sub">Changed in the sign-in service</span>
                </Fact>
                <Fact label="Status">
                  {stateSaid(a) ?? "Active"}
                  {a.stateReason ? ` Reason: ${a.stateReason}` : ""}
                </Fact>
                <Fact label="Last active">
                  {a.lastActiveAt ? when(a.lastActiveAt) : "No sign-in recorded"}
                </Fact>
                <Fact label="Audit log">
                  <Link className="link" href={`/audit?about=${a.id}`}>
                    What HashiNet&apos;s team did to this account
                  </Link>
                </Fact>
              </dl>
            </section>
            <section>
              <h3>Memberships and sign-in</h3>
              <dl className="acct-facts">
                <Fact label="HashiNet's team">{a.team ? ROLE_NAME[a.team] : "None"}</Fact>
                <Fact label="Businesses">
                  {a.businesses.length
                    ? a.businesses.map((b) => (
                        <div key={b.businessId}>
                          {b.business} · {ROLE_NAME[b.role]}
                          {b.venues !== null ? ` (${b.venues.join(", ") || "no venues"})` : ""}
                        </div>
                      ))
                    : "None"}
                </Fact>
                <Fact label="Signs in with">
                  {waysIn(a)}
                  <span className="sub">Reset in the sign-in service</span>
                </Fact>
                <Fact label="Passkeys">{a.passkeys ? String(a.passkeys) : "None"}</Fact>
                <Fact label="Password">{a.password ? "Set" : "Not yet"}</Fact>
                <Fact label="Authenticator app">{a.authenticator ? "On" : "Off"}</Fact>
              </dl>
            </section>
          </div>
          <Actions a={a} admin={me.active.role === "admin"} self={a.id === me.id} onAct={onAct} />
        </div>
      ) : null}
    </li>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** A listed invitation to an address with no account yet: where it's acted on. */
function InvitationRow({ i }: { i: AccountInvitation }) {
  const to =
    i.scope === "platform"
      ? "to HashiNet's team"
      : i.business
        ? `to ${i.business}`
        : "to start a business";
  const where =
    i.scope === "business" && i.business ? `${i.business}'s to act on` : "on Businesses or Team";
  return (
    <li className="acct-row">
      <div className="acct-head">
        <span className="avatar" aria-hidden="true">
          {i.email.charAt(0).toUpperCase()}
        </span>
        <span>
          <b>{i.email}</b>
          <span className="sub">
            Invited {to} ·{" "}
            {i.state === "waiting" ? (
              expiresIn(i.expiresAt)
            ) : (
              <span className="danger">
                {i.state === "revoked" ? "Revoked" : "Expired"}{" "}
                {shortDate(i.revokedAt ?? i.expiresAt)}
              </span>
            )}{" "}
            · {where}
          </span>
        </span>
      </div>
    </li>
  );
}

/** The open row's actions, what its state means, and why an action isn't offered. */
function Actions({
  a,
  admin,
  self,
  onAct,
}: {
  a: AccountRecord;
  admin: boolean;
  self: boolean;
  onAct: (a: AccountRecord, kind: "deactivate" | "reactivate" | "verify" | "sign-out") => void;
}) {
  // A blocked action is still a button, and pressing it says why: never a line under the buttons.
  const [refused, setRefused] = useState<string | null>(null);
  const first = a.name.split(" ")[0] ?? a.name;
  if (self) {
    return (
      <div className="acct-actions">
        <div className="actions">
          <ButtonLink href="/account">Account and security</ButtonLink>
        </div>
      </div>
    );
  }
  const active = a.state === "active";
  const blocked = (why: string) => ({
    className: "paused",
    "aria-disabled": "true" as const,
    onClick: () => setRefused(why),
  });
  const deactivate = a.mayDeactivate || a.deactivateRefused !== null;
  return (
    <div className="acct-actions">
      <div className="actions">
        {a.mayBeSignedOut ? (
          <Button onClick={() => onAct(a, "sign-out")}>Sign out</Button>
        ) : active ? (
          <Button
            {...blocked(`Only someone above ${first} on HashiNet's team acts on this account.`)}
          >
            Sign out
          </Button>
        ) : null}
        {a.mayVerify ? <Button onClick={() => onAct(a, "verify")}>Verify identity</Button> : null}
        {deactivate ? (
          <Button kind="danger" onClick={() => onAct(a, "deactivate")}>
            Deactivate
          </Button>
        ) : !admin && active ? (
          <Button kind="danger" {...blocked("Only HashiNet's admin deactivates an account.")}>
            Deactivate
          </Button>
        ) : null}
        {a.mayReactivate ? (
          <Button kind="primary" onClick={() => onAct(a, "reactivate")}>
            Reactivate
          </Button>
        ) : null}
      </div>
      {refused ? (
        <Dialog label="Not yours to do" onClose={() => setRefused(null)}>
          <h2>Not yours to do</h2>
          <p>{refused}</p>
          <div className="dialog-actions">
            <Button kind="primary" onClick={() => setRefused(null)}>
              OK
            </Button>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}

/** Deactivate (admin only): signed out, refused at sign-in, deleted on its day unless reactivated. */
function Deactivate({
  a,
  onClose,
  onDone,
}: {
  a: AccountRecord;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const { me } = useSession();
  const { guard, overlay } = useStepUp();
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!reason.trim()) return setError("Say why: it's kept in the audit log.");
    setBusy(true);
    setError("");
    await guard(
      async () => {
        await api.post(`/api/accounts/${a.id}/deactivate`, { reason: reason.trim() });
        await onDone();
      },
      (e) => setError(messageOf(e)),
    );
    setBusy(false);
  };
  return (
    <>
      <Dialog label={`Deactivate ${a.name}`} onClose={onClose}>
        <DialogClose onClose={onClose} />
        <h2>Deactivate {a.name}</h2>
        <form
          className="form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <p className="muted">
            {a.name} is signed out and can&apos;t sign in; what they recorded stays, under their
            name. Unless an admin reactivates them, their details are deleted on{" "}
            {longDate(me.deletesIfNow)}.
            {/* The amounts are the business's books, which HashiNet's team never reads. */}
            {a.businesses.length > 0
              ? " Cash handed to them and not counted yet goes back to whoever gave it, who sees it in Finance › Cash."
              : ""}
          </p>
          <Field id="acc-why" label="Reason" hint="Kept in the audit log" error={error}>
            <input
              id="acc-why"
              className="input"
              autoComplete="off"
              placeholder="Left the business"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          <div className="dialog-actions">
            <Button kind="danger" type="submit" busy={busy}>
              Deactivate
            </Button>
            <Button data-cancel onClick={onClose}>
              Cancel
            </Button>
          </div>
        </form>
      </Dialog>
      {overlay}
    </>
  );
}

/** Reactivate: they sign in again with the same ways in and roles, and aren't deleted. */
function Reactivate({
  a,
  onClose,
  onDone,
}: {
  a: AccountRecord;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const toast = useToast();
  const { guard, overlay } = useStepUp();
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Dialog label={`Reactivate ${a.name}`} alert onClose={onClose}>
        <h2>Reactivate {a.name}?</h2>
        <p className="muted">
          {a.team || a.businesses.length
            ? `${first(a)} can sign in again, with the same ways in and roles as before, and isn't deleted.`
            : `${first(a)} has no role left, so they still can't sign in: their account is deleted on its day unless they accept an invitation before then.`}
        </p>
        <div className="dialog-actions">
          <Button
            kind="primary"
            busy={busy}
            onClick={async () => {
              setBusy(true);
              await guard(
                async () => {
                  await api.post(`/api/accounts/${a.id}/reactivate`, {});
                  await onDone();
                },
                (e) => toast(messageOf(e)),
              );
              setBusy(false);
            }}
          >
            Reactivate
          </Button>
          <Button data-cancel onClick={onClose}>
            Cancel
          </Button>
        </div>
      </Dialog>
      {overlay}
    </>
  );
}

/**
 * Verify identity (ADR-0020, 6): support types the three answers the person wrote, and sees only how many
 * matched, never what's on record. It changes nothing, so it asks no Confirm it's you.
 */
function Verify({
  a,
  state,
  onClose,
  onDone,
}: {
  a: AccountRecord;
  state: VerifyState;
  onClose: () => void;
  onDone: (said: string) => void;
}) {
  const [name, setName] = useState("");
  const [paid, setPaid] = useState("");
  const [digits, setDigits] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if ([name, paid, digits].filter((x) => x.trim()).length < 2)
      return setError("Type what they told you: at least two answers.");
    setBusy(true);
    setError("");
    try {
      const r = await api.post<VerifyCheck>(`/api/accounts/${a.id}/verify`, { name, paid, digits });
      onDone(
        `${r.matched} of 3 matched: ${
          r.matched >= r.needed
            ? "enough to reset their sign-in in the sign-in service"
            : "not enough to reset their sign-in"
        }.`,
      );
    } catch (e) {
      if (e instanceof ApiRequestError && e.code === "VERIFY_CLOSED") onDone(e.message);
      else setError(messageOf(e));
      setBusy(false);
    }
  };
  return (
    <Dialog label="Verify identity" onClose={onClose}>
      <DialogClose onClose={onClose} />
      <h2>Verify identity</h2>
      <form
        className="form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p className="muted">
          Is this {a.name}? Type what they wrote to support. You&apos;ll see only how many match,
          never what&apos;s on record; {state.needed === 2 ? "two" : state.needed} must.
        </p>
        {state.last ? <p className="muted small">{lastCheck(state)}</p> : null}
        <Field id="vi-name" label="Their business, or one of its venues" error={error}>
          <input
            id="vi-name"
            className="input"
            autoComplete="off"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field
          id="vi-paid"
          label="Their business's last payment to HashiNet"
          hint="Amount and date"
        >
          <input
            id="vi-paid"
            className="input"
            autoComplete="off"
            value={paid}
            onChange={(e) => setPaid(e.target.value)}
          />
        </Field>
        <Field id="vi-digits" label="Last 3 digits of the number it pays from">
          <input
            id="vi-digits"
            className="input"
            inputMode="numeric"
            autoComplete="off"
            value={digits}
            onChange={(e) => setDigits(e.target.value)}
          />
        </Field>
        <div className="dialog-actions">
          <Button kind="primary" type="submit" busy={busy}>
            Check the answers
          </Button>
          <Button data-cancel onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
