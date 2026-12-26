"use client";

import {
  type MembershipRole,
  type TeamList,
  type TeamMember,
  type TeamRemoval,
  VENUE_ROLES,
  type VenueRecord,
} from "@hashinet/types";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { type FormEvent, useState } from "react";
import { useStepUp } from "@/components/people/confirm-its-you";
import { InvitationRows } from "@/components/people/invitation-rows";
import { PersonRow } from "@/components/people/person-row";
import { Dialog } from "@/components/ui/dialog";
import { Button, CopyText, Field, Head, Panel, useToast } from "@/components/ui/ui";
import { api, messageOf } from "@/lib/api";
import { longDate, shortDate } from "@/lib/dates";
import { LoadFailed, useLoad } from "@/lib/load";
import { tsh } from "@/lib/money";
import { ROLE_DOES, ROLE_NAME } from "@/lib/nav";
import { matchesSearch } from "@/lib/search";
import { useCan, useSession } from "@/lib/session";
import { useSubmit } from "@/lib/submit";
import { useVenues } from "@/lib/venues";

const isVenueRole = (role: MembershipRole) => (VENUE_ROLES as readonly string[]).includes(role);

type Ask = { kind: "role" | "remove"; person: TeamMember } | { kind: "invite" } | null;

/** Each scope's roles, for the Role filter: what this team can hold, never only what today's rows hold. */
const SCOPE_ROLES: Record<"platform" | "business", MembershipRole[]> = {
  platform: ["admin", "manager", "operator"],
  business: ["owner", "business_manager", "accountant", "venue_manager", "venue_operator"],
};

/**
 * Status starts on Active: a team's page is for the people who work there, with the invitations waiting
 * under them. Invitations shows only those; Everyone shows every person and invitation.
 */
type Status = "active" | "leaving" | "deactivated" | "invitations" | "all";
const STATUS_NAME: Record<Status, string> = {
  active: "Active",
  leaving: "Leaving",
  deactivated: "Deactivated",
  invitations: "Invitations",
  all: "Everyone",
};
/** A row's state, said once on it; Active needs no mark. */
const STATE_MARK: Record<TeamMember["state"], string | null> = {
  active: null,
  leaving: "Leaving",
  deactivated: "Deactivated",
  removed: null,
};
/** Its Status field in the open row, in plain words. */
const STATE_SAID: Record<TeamMember["state"], string> = {
  active: "Active",
  leaving: "Leaving HashiNet: their account is deleted 30 days after they left, unless they cancel",
  deactivated: "Deactivated by HashiNet's team",
  removed: "Removed",
};

/** The filters, kept in the page's address so a reload or a shared link keeps them. */
function useFilters() {
  const params = useSearchParams();
  const [f, setF] = useState({
    q: params.get("q") ?? "",
    role: params.get("role") ?? "",
    venue: params.get("venue") ?? "",
    status: (params.get("status") as Status | null) ?? "active",
  });
  const set = (next: Partial<typeof f>) => {
    const all = { ...f, ...next };
    setF(all);
    const q = new URLSearchParams();
    if (all.q) q.set("q", all.q);
    if (all.role) q.set("role", all.role);
    if (all.venue) q.set("venue", all.venue);
    if (all.status !== "active") q.set("status", all.status);
    window.history.replaceState(null, "", q.size ? `?${q}` : window.location.pathname);
  };
  const filtered = f.q !== "" || f.role !== "" || f.venue !== "" || f.status !== "active";
  const clear = () => set({ q: "", role: "", venue: "", status: "active" });
  return { f, set, filtered, clear };
}

/**
 * A workspace's team (prototype `team`): HashiNet's, or a business's with each venue role's venues.
 * Nobody gives, changes or removes a role at or above their own; the API says whom the reader may
 * manage, and a venue manager reaches only their own venues' people.
 */
export default function TeamPage() {
  const { me } = useSession();
  const can = useCan();
  const toast = useToast();
  const [ask, setAsk] = useState<Ask>(null);
  const [removing, setRemoving] = useState(false);
  const { guard, overlay } = useStepUp();
  const { f, set, filtered, clear } = useFilters();
  // One person open at a time.
  const [opened, setOpened] = useState<string | null>(null);
  const team = useLoad("team", () => api.get<TeamList>("/api/team"), [me.active.id]);
  const { all: venues } = useVenues();
  const business = me.active.scope === "business";
  const who = business
    ? `the people who run ${me.active.business?.name ?? "the business"}`
    : "the people who run HashiNet";
  const venuesOf = (ids: string[]) =>
    ids.length === 0
      ? "Every venue"
      : ids
          .map((id) => venues.find((v) => v.id === id)?.name ?? "A venue since removed")
          .join(", ");
  const mayInvite = can("team.manage") && (team.data?.assignable.length ?? 0) > 0;
  const all = team.data?.members ?? [];
  const atVenue = (ids: string[]) => !f.venue || ids.length === 0 || ids.includes(f.venue);
  const members =
    f.status === "invitations"
      ? []
      : all.filter(
          (m) =>
            matchesSearch(f.q, m.name, m.email) &&
            (!f.role || m.role === f.role) &&
            atVenue(m.venueIds) &&
            (f.status === "all" || m.state === f.status),
        );
  const allInvitations = team.data?.invitations ?? [];
  const invitations = ["active", "invitations", "all"].includes(f.status)
    ? allInvitations.filter(
        (i) => matchesSearch(f.q, i.email) && (!f.role || i.role === f.role) && atVenue(i.venueIds),
      )
    : [];
  const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
  const invitationsSaid = allInvitations.length
    ? ` · ${allInvitations.length} ${allInvitations.length === 1 ? "invitation" : "invitations"}`
    : "";
  const count = team.data
    ? ` · ${filtered && f.status !== "invitations" ? `${members.length} of ${people(all.length)}` : people(all.length)}${invitationsSaid}`
    : "";
  const act = async (what: () => Promise<unknown>, done: string) => {
    try {
      await what();
      await team.reload();
      toast(done);
    } catch (e) {
      toast(messageOf(e));
    }
  };

  return (
    <>
      <Head
        title={business ? "People" : "Team"}
        sub={`${who[0]?.toUpperCase()}${who.slice(1)}${count}`}
        actions={
          mayInvite ? (
            <Button kind="primary" icon="plus" onClick={() => setAsk({ kind: "invite" })}>
              Invite someone
            </Button>
          ) : null
        }
      />
      {team.error ? <LoadFailed error={team.error} retry={team.reload} /> : null}
      {team.data ? (
        <>
          <section className="panel">
            <form className="audit-filters" onSubmit={(e) => e.preventDefault()}>
              <div className="field grow">
                <label htmlFor="tq">Search</label>
                <input
                  id="tq"
                  className="input"
                  type="search"
                  placeholder="Name or email"
                  value={f.q}
                  onChange={(e) => set({ q: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="tr-f">Role</label>
                <select
                  id="tr-f"
                  className="input"
                  value={f.role}
                  onChange={(e) => set({ role: e.target.value })}
                >
                  <option value="">All roles</option>
                  {SCOPE_ROLES[business ? "business" : "platform"].map((r) => (
                    <option key={r} value={r}>
                      {ROLE_NAME[r]}
                    </option>
                  ))}
                </select>
              </div>
              {business && venues.length > 1 ? (
                <div className="field">
                  <label htmlFor="tv">Venue</label>
                  <select
                    id="tv"
                    className="input"
                    value={f.venue}
                    onChange={(e) => set({ venue: e.target.value })}
                  >
                    <option value="">All venues</option>
                    {venues.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
              <div className="field">
                <label htmlFor="ts">Status</label>
                <select
                  id="ts"
                  className="input"
                  value={f.status}
                  onChange={(e) => set({ status: e.target.value as Status })}
                >
                  {(Object.keys(STATUS_NAME) as Status[]).map((k) => (
                    <option key={k} value={k}>
                      {STATUS_NAME[k]}
                    </option>
                  ))}
                </select>
              </div>
              {filtered ? (
                <div className="audit-buttons">
                  <Button className="ghost" onClick={clear}>
                    Clear filters
                  </Button>
                </div>
              ) : null}
            </form>
          </section>
          {members.length ? (
            <section className="panel">
              <ul className="rows person-rows">
                {members.map((m) => {
                  const self = m.membershipId === me.active.id;
                  const roleLine = `${ROLE_NAME[m.role]}${business && isVenueRole(m.role) ? ` at ${venuesOf(m.venueIds)}` : ""}`;
                  const mayManage = !self && m.manageable && can("team.manage");
                  return (
                    <PersonRow
                      key={m.membershipId}
                      id={m.membershipId}
                      initial={m.name.charAt(0)}
                      name={self ? `${m.name} (you)` : m.name}
                      line={`${roleLine} · ${m.email}`}
                      mark={STATE_MARK[m.state]}
                      aside={null}
                      columns={[
                        {
                          title: "Account",
                          facts: [
                            ["Name", m.name],
                            ["Email", <CopyText key="e" text={m.email} />],
                            ["Role", `${ROLE_NAME[m.role]} since ${shortDate(m.roleSince)}`],
                            ["Status", STATE_SAID[m.state]],
                            [
                              "Audit log",
                              <Link
                                key="a"
                                className="link"
                                href={`/audit?q=${encodeURIComponent(m.name)}`}
                              >
                                What they did
                              </Link>,
                            ],
                          ],
                        },
                        {
                          title: business
                            ? `At ${me.active.business?.name ?? "the business"}`
                            : "On HashiNet's team",
                          facts: [
                            ...(business
                              ? ([["Venues", venuesOf(m.venueIds)]] as [string, string][])
                              : []),
                            ...(m.invitedBy && m.invitedOn
                              ? ([
                                  ["Invited by", `${m.invitedBy}, on ${shortDate(m.invitedOn)}`],
                                ] as [string, string][])
                              : []),
                            ["Last active", m.lastUsedAt ? shortDate(m.lastUsedAt) : "Not yet"],
                          ],
                        },
                      ]}
                      actions={
                        mayManage ? (
                          <div className="actions row-actions person-acts">
                            {(team.data?.assignable.length ?? 0) > 1 ? (
                              <Button onClick={() => setAsk({ kind: "role", person: m })}>
                                Change role
                              </Button>
                            ) : null}
                            <Button
                              kind="danger"
                              onClick={() => setAsk({ kind: "remove", person: m })}
                            >
                              Remove
                            </Button>
                          </div>
                        ) : null
                      }
                      open={opened === m.membershipId}
                      onToggle={() => setOpened(opened === m.membershipId ? null : m.membershipId)}
                    />
                  );
                })}
              </ul>
            </section>
          ) : null}
          {invitations.length ? (
            <Panel title="Invitations">
              <InvitationRows
                invitations={invitations}
                roleOf={(inv) =>
                  `${ROLE_NAME[inv.role]}${business && inv.venueIds.length ? ` at ${venuesOf(inv.venueIds)}` : ""}`
                }
                doesOf={(inv) => ROLE_DOES[inv.role]}
                base="/api/team/invitations"
                mayAct={can("team.manage")}
                act={act}
              />
            </Panel>
          ) : null}
          {!members.length && !invitations.length ? (
            <section className="panel">
              <p className="muted empty">Nothing matches these filters.</p>
            </section>
          ) : null}
        </>
      ) : null}
      {ask?.kind === "invite" && team.data ? (
        <InviteDialog
          team={business ? (me.active.business?.name ?? "the business") : "HashiNet"}
          venues={venues}
          roles={team.data.assignable}
          onClose={() => setAsk(null)}
          onSent={team.reload}
        />
      ) : null}
      {ask?.kind === "role" && team.data ? (
        <RoleDialog
          person={ask.person}
          venues={venues}
          roles={team.data.assignable}
          onClose={() => setAsk(null)}
          onSave={async (role, venueIds) => {
            const person = ask.person;
            // It acts on their access, so Confirm it's you opens on top when the API asks for it.
            await guard(
              async () => {
                await api.put(`/api/team/${person.membershipId}`, { role, venueIds });
                setAsk(null);
                await team.reload();
                toast(
                  `${person.name} is ${/^[aeio]/i.test(ROLE_NAME[role]) ? "an" : "a"} ${ROLE_NAME[role].toLowerCase()} now.`,
                );
              },
              (e) => toast(messageOf(e)),
            );
          }}
        />
      ) : null}
      {ask?.kind === "remove" ? (
        <Dialog label={`Remove ${ask.person.name}`} alert onClose={() => setAsk(null)}>
          <h2>Remove {ask.person.name}</h2>
          <p className="muted">
            {ask.person.name.split(" ")[0]} loses access to{" "}
            {business ? (me.active.business?.name ?? "the business") : "HashiNet's team"} straight
            away. What they did stays in the audit log.
          </p>
          {ask.person.uncounted.map((h) => (
            <p key={h.handoverId} className="callout">
              {tsh(h.amountTsh)} handed to {ask.person.name.split(" ")[0]} isn't counted yet: it
              goes back to {h.from.split(" ")[0]} unless a manager counts it for{" "}
              {ask.person.name.split(" ")[0]} first, in Finance › Cash.
            </p>
          ))}
          <div className="dialog-actions">
            <Button
              kind="danger"
              busy={removing}
              onClick={async () => {
                const person = ask.person;
                setRemoving(true);
                // It shuts them out, so Confirm it's you opens on top when the API asks for it.
                await guard(
                  async () => {
                    const r = await api.delete<TeamRemoval>(`/api/team/${person.membershipId}`);
                    setAsk(null);
                    await team.reload();
                    toast(
                      r.deletesAt
                        ? `${person.name} is removed. Their account is deleted on ${longDate(r.deletesAt)} unless they accept an invitation before then.`
                        : `${person.name} is removed.`,
                    );
                  },
                  (e) => toast(messageOf(e)),
                );
                setRemoving(false);
              }}
            >
              Remove
            </Button>
            <Button data-cancel onClick={() => setAsk(null)}>
              Cancel
            </Button>
          </div>
        </Dialog>
      ) : null}
      {overlay}
    </>
  );
}

/** The venues a venue role works at: at least one, from those the reader reaches. */
function VenuePicker({
  venues,
  value,
  onChange,
  error,
}: {
  venues: VenueRecord[];
  value: string[];
  onChange: (ids: string[]) => void;
  error: string | null;
}) {
  return (
    <fieldset className="field" aria-labelledby="vp-l">
      <span className="lbl" id="vp-l">
        Venues
      </span>
      {venues.map((v, i) => (
        <label className="check" key={v.id}>
          <input
            id={`vp-${i}`}
            type="checkbox"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "vp-error" : undefined}
            checked={value.includes(v.id)}
            onChange={(e) =>
              onChange(e.target.checked ? [...value, v.id] : value.filter((id) => id !== v.id))
            }
          />{" "}
          <span>{v.name}</span>
        </label>
      ))}
      {error ? (
        <span className="hint danger" id="vp-error">
          {error}
        </span>
      ) : (
        <span className="hint">They work only at the venues you choose</span>
      )}
    </fieldset>
  );
}

const NO_VENUE = "Choose at least one venue.";

/** A venue role starts at the reader's one venue, when there is only one. */
const startingVenues = (venues: VenueRecord[]) =>
  venues.length === 1 && venues[0] ? [venues[0].id] : [];

function RoleDialog({
  person,
  venues,
  roles,
  onClose,
  onSave,
}: {
  person: TeamMember;
  venues: VenueRecord[];
  roles: MembershipRole[];
  onClose: () => void;
  onSave: (role: MembershipRole, venueIds: string[]) => void;
}) {
  const [role, setRole] = useState(person.role);
  const [chosen, setChosen] = useState(
    person.venueIds.length ? person.venueIds : startingVenues(venues),
  );
  const venueIds = isVenueRole(role) ? chosen : [];
  const same =
    role === person.role &&
    venueIds.length === person.venueIds.length &&
    venueIds.every((v) => person.venueIds.includes(v));
  const first = person.name.split(" ")[0] ?? person.name;
  const { missing, check, clear } = useSubmit();
  return (
    <Dialog label={`Change ${first}'s role`} onClose={onClose}>
      <h2>Change {first}&apos;s role</h2>
      <p className="muted">It takes effect straight away.</p>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!check([["vp-0", isVenueRole(role) && venueIds.length === 0 ? NO_VENUE : null]]))
            return;
          // Nothing changed is nothing to save: the dialog just closes.
          if (same) onClose();
          else onSave(role, venueIds);
        }}
      >
        {/* The roles as choices, each saying what it does, the current one checked: never a dropdown. */}
        <fieldset className="role-choices">
          <legend>Role</legend>
          {roles.map((r) => (
            <label className="check" key={r}>
              <input
                type="radio"
                name="tr"
                value={r}
                checked={role === r}
                onChange={() => {
                  setRole(r);
                  clear("vp-0");
                }}
              />{" "}
              <span>
                <b>{ROLE_NAME[r]}</b>
                <span className="sub">{ROLE_DOES[r]}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {isVenueRole(role) ? (
          <VenuePicker
            venues={venues}
            value={chosen}
            onChange={(ids) => {
              setChosen(ids);
              clear("vp-0");
            }}
            error={missing["vp-0"] ?? null}
          />
        ) : null}
        <div className="dialog-actions">
          <Button kind="primary" type="submit">
            Change role
          </Button>
          <Button data-cancel onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function InviteDialog({
  team,
  venues,
  roles,
  onClose,
  onSent,
}: {
  team: string;
  venues: VenueRecord[];
  roles: MembershipRole[];
  onClose: () => void;
  onSent: () => Promise<void>;
}) {
  const { busy, errors, missing, check, clear, run } = useSubmit();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<MembershipRole>(roles[roles.length - 1] ?? "operator");
  const [chosen, setChosen] = useState(startingVenues(venues));
  const venueIds = isVenueRole(role) ? chosen : [];
  async function send(e: FormEvent) {
    e.preventDefault();
    if (
      !check([
        ["ie", email.trim() ? null : "Enter their email."],
        ["vp-0", isVenueRole(role) && venueIds.length === 0 ? NO_VENUE : null],
      ])
    )
      return;
    const sent = await run(
      () => api.post("/api/team/invitations", { email, role, venueIds }),
      `Invitation sent to ${email.trim().toLowerCase()}.`,
    );
    if (sent) {
      await onSent();
      onClose();
    }
  }
  return (
    <Dialog label="Invite someone" onClose={onClose}>
      <h2>Invite someone to {team}&apos;s team</h2>
      <p className="muted">
        They open the invitation, give their name and choose a password
        {role === "venue_operator" ? "." : " and protect their sign-in before they start."}
      </p>
      <form className="form" onSubmit={send} noValidate>
        <Field
          label="Their email"
          id="ie"
          error={missing.ie ?? (errors.email ? `The email ${errors.email}.` : undefined)}
          hint="The link works for this address only, for 7 days"
        >
          <input
            id="ie"
            className="input"
            type="email"
            autoComplete="off"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              clear("ie");
            }}
          />
        </Field>
        <Field label="Role" id="ir" hint={ROLE_DOES[role]}>
          <select
            id="ir"
            className="input"
            value={role}
            onChange={(e) => {
              setRole(e.target.value as MembershipRole);
              clear("vp-0");
            }}
          >
            {roles.map((r) => (
              <option key={r} value={r}>
                {ROLE_NAME[r]}
              </option>
            ))}
          </select>
        </Field>
        {isVenueRole(role) ? (
          <VenuePicker
            venues={venues}
            value={chosen}
            onChange={(ids) => {
              setChosen(ids);
              clear("vp-0");
            }}
            error={missing["vp-0"] ?? (errors.venueIds ? `The venues ${errors.venueIds}.` : null)}
          />
        ) : null}
        <div className="dialog-actions">
          <Button kind="primary" type="submit" busy={busy}>
            Send invitation
          </Button>
          <Button data-cancel onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
