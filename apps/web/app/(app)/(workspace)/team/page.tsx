"use client";

import {
  type MembershipRole,
  type TeamList,
  type TeamMember,
  type TeamRemoval,
  VENUE_ROLES,
  type VenueRecord,
} from "@hashinet/types";
import { type FormEvent, useState } from "react";
import { useStepUp } from "@/components/people/confirm-its-you";
import { InvitationRows } from "@/components/people/invitation-rows";
import { PersonRow, useFlatRows } from "@/components/people/person-row";
import { Dialog } from "@/components/ui/dialog";
import { Button, Field, Head, Panel, useToast } from "@/components/ui/ui";
import { api, messageOf } from "@/lib/api";
import { longDate, shortDate, when } from "@/lib/dates";
import { LoadFailed, useLoad } from "@/lib/load";
import { tsh } from "@/lib/money";
import { ROLE_NAME } from "@/lib/nav";
import { matchesSearch } from "@/lib/search";
import { useCan, useSession } from "@/lib/session";
import { useSubmit } from "@/lib/submit";
import { useVenues } from "@/lib/venues";

const isVenueRole = (role: MembershipRole) => (VENUE_ROLES as readonly string[]).includes(role);

/** What each role does, said under the role's choice. */
const ROLE_HINT: Record<MembershipRole, string> = {
  admin: "Runs HashiNet",
  manager: "Runs businesses' onboarding and routers",
  operator: "Installs routers at the setups handed to them",
  owner: "Owns the business",
  business_manager: "Runs every venue: its team, packages and payments",
  accountant:
    "Keeps the books: sales, expenses, cash and reports, every venue; changes nothing else",
  venue_manager: "Runs the venues you choose: their team and their day",
  venue_operator: "Sells at the counter of the venues you choose",
};

type Ask = { kind: "role" | "remove"; person: TeamMember } | { kind: "invite" } | null;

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
  const [search, setSearch] = useState("");
  // One person open at a time, where rows open instead of staying flat.
  const [opened, setOpened] = useState<string | null>(null);
  const flat = useFlatRows();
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
  const members = (team.data?.members ?? []).filter((m) =>
    matchesSearch(search, m.name, m.email, ROLE_NAME[m.role]),
  );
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
        sub={
          team.data
            ? `${who[0]?.toUpperCase()}${who.slice(1)} · ${team.data.members.length} ${team.data.members.length === 1 ? "person" : "people"}`
            : `${who[0]?.toUpperCase()}${who.slice(1)}`
        }
        actions={
          mayInvite ? (
            <Button kind="primary" icon="plus" onClick={() => setAsk({ kind: "invite" })}>
              Invite someone
            </Button>
          ) : null
        }
      />
      {team.error ? <LoadFailed error={team.error} retry={team.reload} /> : null}
      {team.data?.invitations.length ? (
        <Panel title={`Invited, not joined yet · ${team.data.invitations.length}`}>
          <InvitationRows
            invitations={team.data.invitations}
            roleOf={(inv) =>
              `${ROLE_NAME[inv.role]}${business && inv.venueIds.length ? ` at ${venuesOf(inv.venueIds)}` : ""}`
            }
            base="/api/team/invitations"
            mayAct={can("team.manage")}
            act={act}
          />
        </Panel>
      ) : null}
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
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </form>
          </section>
          <Panel title={`${members.length} ${members.length === 1 ? "person" : "people"}`}>
            {members.length ? (
              <ul className="rows person-rows">
                {members.map((m) => {
                  const roleLine = `${ROLE_NAME[m.role]}${business && isVenueRole(m.role) ? ` at ${venuesOf(m.venueIds)}` : ""}`;
                  const worked = m.lastUsedAt
                    ? `Last worked here ${when(m.lastUsedAt)}`
                    : `Joined ${shortDate(m.joinedAt)}`;
                  return (
                    <PersonRow
                      key={m.membershipId}
                      id={m.membershipId}
                      name={m.name}
                      role={
                        m.state === "leaving" || m.state === "deactivated"
                          ? `${roleLine} · ${m.state === "leaving" ? "Leaving" : "Deactivated"}`
                          : roleLine
                      }
                      email={m.email}
                      aside={worked}
                      facts={[
                        ...(business
                          ? ([["Venues", venuesOf(m.venueIds)]] as [string, string][])
                          : []),
                        [
                          m.lastUsedAt ? "Last worked here" : "Joined",
                          m.lastUsedAt ? when(m.lastUsedAt) : shortDate(m.joinedAt),
                        ],
                      ]}
                      actions={
                        m.membershipId === me.active.id ? (
                          <span className="muted person-you">You</span>
                        ) : m.manageable && can("team.manage") ? (
                          <div className="actions row-actions">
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
                      flat={flat}
                      open={opened === m.membershipId}
                      onToggle={() => setOpened(opened === m.membershipId ? null : m.membershipId)}
                    />
                  );
                })}
              </ul>
            ) : (
              <p className="muted empty">Nobody matches this search.</p>
            )}
          </Panel>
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
          onSave={(role, venueIds) =>
            act(
              () => api.put(`/api/team/${ask.person.membershipId}`, { role, venueIds }),
              `${ask.person.name} is ${/^[aeio]/i.test(ROLE_NAME[role]) ? "an" : "a"} ${ROLE_NAME[role].toLowerCase()} now.`,
            ).then(() => setAsk(null))
          }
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
      <p className="muted">It takes effect the next time they open HashiNet.</p>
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
        <Field label="Role" id="tr" hint={ROLE_HINT[role]}>
          <select
            id="tr"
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
        <Field label="Role" id="ir" hint={ROLE_HINT[role]}>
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
