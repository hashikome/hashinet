"use client";

import type { AccountInvitation, AccountList, AccountRecord } from "@hashinet/types";
import Link from "next/link";
import { useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icons";
import { Button, Head, Panel, Pill, useToast } from "@/components/ui/ui";
import { api, messageOf } from "@/lib/api";
import { when } from "@/lib/dates";
import { LoadFailed, useLoad } from "@/lib/load";
import { ROLE_NAME } from "@/lib/nav";
import { matchesSearch } from "@/lib/search";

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

/** Where someone works, in a row's line: HashiNet's team first, then each business. */
const placesOf = (a: AccountRecord) =>
  [...(a.team ? ["HashiNet's team"] : []), ...a.businesses.map((b) => b.business)].join(", ");

/**
 * Accounts (prototype `accounts`): everyone who signs in to HashiNet, for its admin and managers to
 * find a person and see where they work and how they sign in. Each opens in place, its address in
 * the URL. A search also shows a waiting invitation to that address. The one action is HashiNet's
 * own, Sign out of HashiNet; changing the account is auth's console's.
 */
export function Accounts({ opened }: { opened: string | null }) {
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [ask, setAsk] = useState<AccountRecord | null>(null);
  const list = useLoad("accounts", () => api.get<AccountList>("/api/accounts"), []);
  const all = list.data?.accounts ?? [];
  const accounts = all.filter((a) => matchesSearch(search, a.name, a.email, placesOf(a)));
  const invitations = search.trim()
    ? (list.data?.invitations ?? []).filter((i) => matchesSearch(search, i.email))
    : [];

  const signOut = async (a: AccountRecord) => {
    try {
      await api.post(`/api/accounts/${a.id}/sign-out`, {});
      setAsk(null);
      toast(`${a.name} is signed out of HashiNet.`);
    } catch (e) {
      toast(messageOf(e));
    }
  };

  return (
    <>
      <Head
        title="Accounts"
        sub={
          list.data
            ? `Everyone who signs in to HashiNet · ${all.length} ${all.length === 1 ? "account" : "accounts"}`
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
            </form>
          </section>
          <Panel title={`${accounts.length} ${accounts.length === 1 ? "account" : "accounts"}`}>
            {accounts.length || invitations.length ? (
              <ul className="rows acct-rows">
                {accounts.map((a) => (
                  <AccountRow key={a.id} a={a} open={opened === a.id} onSignOut={setAsk} />
                ))}
                {invitations.map((i) => (
                  <InvitationRow key={i.id} i={i} />
                ))}
              </ul>
            ) : (
              <p className="muted empty">Nobody matches this search.</p>
            )}
          </Panel>
        </>
      ) : null}
      {ask ? (
        <Dialog label={`Sign ${ask.name} out of HashiNet`} alert onClose={() => setAsk(null)}>
          <h2>Sign {ask.name} out of HashiNet</h2>
          <p className="muted">
            Every HashiNet session of {ask.name.split(" ")[0]}&apos;s ends now, on every device.
            They can sign in again; their account and other products are untouched. It&apos;s in the
            audit log.
          </p>
          <div className="dialog-actions">
            <Button kind="danger" onClick={() => signOut(ask)}>
              Sign out of HashiNet
            </Button>
            <Button data-cancel onClick={() => setAsk(null)}>
              Cancel
            </Button>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}

function AccountRow({
  a,
  open,
  onSignOut,
}: {
  a: AccountRecord;
  open: boolean;
  onSignOut: (a: AccountRecord) => void;
}) {
  // Someone is listed only after their first sign-in; an empty time is one from before it was kept.
  const last = a.lastActiveAt ? `last active ${when(a.lastActiveAt)}` : "no sign-in recorded";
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
          <p className="acct-tags">
            <Pill kind="ok">Active</Pill>
            {a.team ? <span className="acct-tag">{ROLE_NAME[a.team]}</span> : null}
            {a.businesses.map((b) => (
              <span className="acct-tag" key={b.businessId}>
                {ROLE_NAME[b.role]}
              </span>
            ))}
          </p>
          <div className="acct-cols">
            <section>
              <h3>Account</h3>
              <dl className="acct-facts">
                <Fact label="Name">{a.name}</Fact>
                <Fact label="Email">{a.email}</Fact>
                <Fact label="Last active">
                  {a.lastActiveAt ? when(a.lastActiveAt) : "No sign-in recorded"}
                </Fact>
                <Fact label="Audit log">
                  <Link href={`/audit?about=${a.id}`}>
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
                <Fact label="Signs in with">{waysIn(a)}</Fact>
                <Fact label="Passkeys">{a.passkeys ? String(a.passkeys) : "None"}</Fact>
                <Fact label="Password">{a.password ? "Set" : "Not yet"}</Fact>
                <Fact label="Authenticator app">{a.authenticator ? "On" : "Off"}</Fact>
              </dl>
            </section>
          </div>
          <div className="acct-actions">
            <h3>Actions</h3>
            {a.mayBeSignedOut ? (
              <div className="actions">
                <Button onClick={() => onSignOut(a)}>Sign out of HashiNet</Button>
              </div>
            ) : null}
            <p className="muted">
              Resetting a sign-in, changing an email, deactivating or deleting changes the account
              itself, for every product: that&apos;s done in auth&apos;s console.
            </p>
          </div>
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

/** A waiting or lapsed invitation to an address with no account yet: where it's acted on. */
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
            Invited {to} · {i.state === "waiting" ? expiresIn(i.expiresAt) : "lapsed"} · {where}
          </span>
        </span>
      </div>
    </li>
  );
}
