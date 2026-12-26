"use client";

import {
  AUDIT_KINDS,
  type AuditEntry,
  type AuditKind,
  type AuditList,
  auditKindOf,
  type BusinessList,
} from "@hashinet/types";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Icon } from "@/components/ui/icons";
import { Button, Head } from "@/components/ui/ui";
import { api } from "@/lib/api";
import {
  changeRows,
  didOf,
  goneOf,
  KIND_ICON,
  KIND_LABEL,
  refusedOf,
  targetOf,
  whoOf,
} from "@/lib/audit";
import { clock, longDate } from "@/lib/dates";
import { LoadFailed, useLoad } from "@/lib/load";
import { ROLE_NAME } from "@/lib/nav";
import { useSession } from "@/lib/session";
import { useVenues } from "@/lib/venues";

const PAGE = 50;
const ZONE = "Africa/Dar_es_Salaam";
type Range = "all" | "today" | "7" | "30" | "custom";
const RANGES: [Range, string][] = [
  ["all", "All time"],
  ["today", "Today"],
  ["7", "Last 7 days"],
  ["30", "Last 30 days"],
  ["custom", "Custom"],
];
const KINDS: AuditKind[] = [...(Object.keys(AUDIT_KINDS) as AuditKind[]), "other"];
const SIGNED_IN: Record<"password" | "authenticator" | "passkey", string> = {
  password: "Password alone",
  authenticator: "Password and authenticator app",
  passkey: "Passkey",
};

/** A business day (YYYY-MM-DD) in East Africa, `back` days before today. */
const dayAgo = (back: number) =>
  new Date(Date.now() - back * 86_400_000).toLocaleDateString("en-CA", { timeZone: ZONE });
const dayOf = (at: string) => new Date(at).toLocaleDateString("en-CA", { timeZone: ZONE });
const dayHeading = (day: string) =>
  day === dayAgo(0) ? "Today" : day === dayAgo(1) ? "Yesterday" : longDate(`${day}T12:00:00+03:00`);

/**
 * The Audit log (prototype `audit`), the same in every product, only its scope HashiNet's
 * (ADR-0012): days as headings, one sentence a row with an icon for its kind, refusals marked; a row
 * opens its details in place, the address following it (`/audit/<event id>`), and Escape closes it.
 */
export function AuditLog({
  opened,
  account,
}: {
  opened: string | null;
  /** One person's account, from Accounts (`?about=`): what was done to them. HashiNet's team only. */
  account: string | null;
}) {
  const { me } = useSession();
  const { all, business } = useVenues();
  const platform = me.active.scope === "platform";
  // The filters start from the page's address, so a reload or a shared link keeps them.
  const params = useSearchParams();
  const given = (name: string) => params.get(name) ?? "";
  const [search, setSearch] = useState(given("q"));
  const [typed, setTyped] = useState(given("q").trim());
  const [kind, setKind] = useState<AuditKind | "">(KINDS.find((k) => k === given("kind")) ?? "");
  const [range, setRange] = useState<Range>(
    RANGES.find(([r]) => r === given("when"))?.[0] ?? "all",
  );
  const [from, setFrom] = useState(given("from"));
  const [to, setTo] = useState(given("to"));
  // Starts on the menu's business, when the team has picked one (walkthrough finding 39).
  const [businessId, setBusinessId] = useState(
    given("business") || (business === "all" ? "" : business),
  );
  useEffect(() => setBusinessId(business === "all" ? "" : business), [business]);
  const [venueId, setVenueId] = useState(given("venue"));
  const [session, setSession] = useState(given("session"));
  const [about, setAbout] = useState(platform && account !== null ? account : "");
  const [open, setOpen] = useState<string | null>(opened);
  const [more, setMore] = useState<AuditEntry[]>([]);
  const [next, setNext] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setTyped(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  // The address follows the open event and the filters, without a page change.
  useEffect(() => {
    const at = open === null ? "/audit" : `/audit/${open}`;
    const kept = new URLSearchParams(
      Object.entries({
        q: typed,
        kind,
        when: range === "all" ? "" : range,
        from: range === "custom" ? from : "",
        to: range === "custom" ? to : "",
        business: businessId,
        venue: venueId,
        session,
        about,
      }).filter(([, v]) => v !== ""),
    );
    window.history.replaceState(null, "", kept.size ? `${at}?${kept}` : at);
  }, [open, typed, kind, range, from, to, businessId, venueId, session, about]);
  const filtered =
    typed !== "" ||
    kind !== "" ||
    range !== "all" ||
    businessId !== "" ||
    venueId !== "" ||
    session !== "" ||
    about !== "";
  const clear = () => {
    setSearch("");
    setTyped("");
    setKind("");
    setRange("all");
    setFrom("");
    setTo("");
    setBusinessId("");
    setVenueId("");
    setSession("");
    setAbout("");
  };
  useEffect(() => {
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(null);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, []);
  const since =
    range === "today" ? dayAgo(0) : range === "7" ? dayAgo(6) : range === "30" ? dayAgo(29) : "";
  const query = (before: string | null) => {
    const q = new URLSearchParams({ limit: String(PAGE) });
    if (typed) q.set("search", typed);
    if (kind) q.set("kind", kind);
    if (businessId) q.set("businessId", businessId);
    if (venueId) q.set("venueId", venueId);
    if (session) q.set("session", session);
    if (about) q.set("about", about);
    const start = range === "custom" ? from : since;
    if (start) q.set("from", start);
    if (range === "custom" && to) q.set("to", to);
    if (before) q.set("before", before);
    return `/api/audit?${q}`;
  };
  const list = useLoad("audit", async () => {
    const page = await api.get<AuditList>(query(null));
    setMore([]);
    setNext(page.nextBefore);
    return page.entries;
  }, [me.active.id, typed, kind, range, from, to, businessId, venueId, session, about]);
  const businesses = useLoad(
    "audit-businesses",
    async () => (platform ? (await api.get<BusinessList>("/api/businesses")).businesses : []),
    [me.active.id],
  );
  const entries = [...(list.data ?? []), ...more];
  const days = [...new Set(entries.map((e) => dayOf(e.createdAt)))];
  const venuesShown = all.filter((v) => !businessId || v.businessId === businessId);
  const place = all.length === 1 && all[0] ? all[0].name : me.active.business?.name;
  const where = platform
    ? "What HashiNet's team and HashiNet itself did, and what they were refused"
    : `Everything done in ${place ?? "your business"}, and what was refused`;

  return (
    <>
      <Head
        title="Audit log"
        sub={`${where}. Kept for good, never edited. Times in East Africa Time.`}
      />
      {/* One labelled row straight above the list, as every list (ntumie's Audit log): Search, Kind, When,
          then Business and Venue where they apply; Custom's dates on a row of their own; Clear filters once
          a filter is set, and only there. */}
      <section className="panel">
        <form className="audit-filters" onSubmit={(e) => e.preventDefault()}>
          <div className="field grow">
            <label htmlFor="aq">Search</label>
            <input
              id="aq"
              className="input"
              type="search"
              placeholder="Name, action or reason"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="ak">Kind</label>
            <select
              id="ak"
              className="input"
              value={kind}
              onChange={(e) => setKind(KINDS.find((k) => k === e.target.value) ?? "")}
            >
              <option value="">All actions</option>
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="ar">When</label>
            <select
              id="ar"
              className="input"
              value={range}
              onChange={(e) => setRange(RANGES.find(([r]) => r === e.target.value)?.[0] ?? "all")}
            >
              {RANGES.map(([r, label]) => (
                <option key={r} value={r}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          {platform && (businesses.data?.length ?? 0) > 1 ? (
            <div className="field">
              <label htmlFor="ab">Business</label>
              <select
                id="ab"
                className="input"
                value={businessId}
                onChange={(e) => {
                  setBusinessId(e.target.value);
                  setVenueId("");
                }}
              >
                <option value="">All businesses</option>
                {(businesses.data ?? []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {venuesShown.length > 1 ? (
            <div className="field">
              <label htmlFor="av">Venue</label>
              <select
                id="av"
                className="input"
                value={venueId}
                onChange={(e) => setVenueId(e.target.value)}
              >
                <option value="">All venues</option>
                {venuesShown.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {about ? <span className="au-chip">One account</span> : null}
          {session ? <span className="au-chip">One session</span> : null}
          {filtered ? (
            <div className="audit-buttons">
              <Button className="ghost" onClick={clear}>
                Clear filters
              </Button>
            </div>
          ) : null}
          {range === "custom" ? (
            <div className="au-dates">
              <div className="field">
                <label htmlFor="af">From</label>
                <input
                  id="af"
                  className="input"
                  type="date"
                  value={from}
                  max={dayAgo(0)}
                  onChange={(e) => setFrom(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="at">To</label>
                <input
                  id="at"
                  className="input"
                  type="date"
                  value={to}
                  max={dayAgo(0)}
                  onChange={(e) => setTo(e.target.value)}
                />
              </div>
            </div>
          ) : null}
        </form>
      </section>
      {list.error ? <LoadFailed error={list.error} retry={list.reload} /> : null}
      {list.data === null ? null : entries.length ? (
        <section className="panel au-panel">
          {days.map((day) => (
            <section className="au-day" key={day}>
              <h2 className="au-date-h">{dayHeading(day)}</h2>
              <ul className="au-list">
                {entries
                  .filter((e) => dayOf(e.createdAt) === day)
                  .map((e) => (
                    <Row
                      key={e.id}
                      e={e}
                      open={open === e.id}
                      onToggle={() => setOpen(open === e.id ? null : e.id)}
                      onSession={(s) => {
                        setSession(s);
                        setOpen(null);
                      }}
                    />
                  ))}
              </ul>
            </section>
          ))}
          {next ? (
            <div className="audit-more">
              <Button
                onClick={async () => {
                  const page = await api.get<AuditList>(query(next));
                  setMore((m) => [...m, ...page.entries]);
                  setNext(page.nextBefore);
                }}
              >
                Load more
              </Button>
            </div>
          ) : null}
        </section>
      ) : (
        <section className="panel">
          <p className="muted empty">Nothing matches these filters.</p>
        </section>
      )}
    </>
  );
}

/** One event: its sentence, and its details opened in place under it. */
function Row({
  e,
  open,
  onToggle,
  onSession,
}: {
  e: AuditEntry;
  open: boolean;
  onToggle: () => void;
  onSession: (session: string) => void;
}) {
  const refused = refusedOf(e.action) !== null || e.outcome === "denied";
  const failed = e.outcome === "failed";
  const kind = auditKindOf(e.action);
  const security = kind === "signin" || kind === "security";
  const details = `au-${e.id}`;
  return (
    <li
      className={`au-row${security || refused ? " sec" : ""}${refused || failed ? " denied" : ""}${open ? " on" : ""}`}
    >
      <button
        type="button"
        className="au-line"
        aria-expanded={open}
        aria-controls={details}
        onClick={onToggle}
      >
        <span className="au-ic" aria-hidden="true">
          <Icon name={refused || failed ? "close" : KIND_ICON[kind]} size={15} />
        </span>
        <span className="au-s">
          <b>{whoOf(e)}</b>
          {goneOf(e) ? <span className="who-gone">{goneOf(e)}</span> : null} {didOf(e)}
          {refused ? <span className="au-denied"> · denied</span> : null}
          <span className="au-target">
            {" · "}
            {refused || failed ? (e.reason ?? targetOf(e)) : targetOf(e)}
          </span>
        </span>
        <time className="au-t">{clock(e.createdAt)}</time>
        <Icon name="chevron" size={15} />
      </button>
      {open ? <Details e={e} id={details} refused={refused} onSession={onSession} /> : null}
    </li>
  );
}

function Details({
  e,
  id,
  refused,
  onSession,
}: {
  e: AuditEntry;
  id: string;
  refused: boolean;
  onSession: (session: string) => void;
}) {
  const bad = refused || e.outcome === "failed";
  const changes = changeRows(e);
  const fact = (label: string, value: React.ReactNode) => (
    <div key={label}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
  const utc = new Date(e.createdAt).toISOString().replace(".000Z", "Z");
  return (
    <section className="au-exp" id={id} aria-label="Details">
      <p className={`au-outcome ${bad ? "bad" : "ok"}`}>
        <Icon name={bad ? "close" : "check"} size={15} />
        {refused
          ? `Denied${e.reason ? `: ${e.reason}` : ""}`
          : e.outcome === "failed"
            ? `Failed${e.reason ? `: ${e.reason}` : ""}`
            : e.outcome === "no_change"
              ? "No change"
              : "Succeeded"}
      </p>
      <div className="au-cols">
        <div>
          <section className="au-sec">
            <h3>What happened</h3>
            <dl className="au-dl">
              {fact("Event ID", <code>{e.id}</code>)}
              {fact("Event", <code>{e.action}</code>)}
              {refused
                ? fact("Tried to", didOf(e).replace(/^tried to /, ""))
                : fact("On", targetOf(e))}
              {e.business ? fact("Business", e.business.name) : null}
              {e.venue ? fact("Venue", e.venue.name) : null}
            </dl>
          </section>
          {changes.length ? (
            <section className="au-sec">
              <h3>What changed</h3>
              <table className="au-changes">
                <thead>
                  <tr>
                    <th scope="col">Field</th>
                    <th scope="col">Before</th>
                    <th scope="col">After</th>
                  </tr>
                </thead>
                <tbody>
                  {changes.map(([field, before, after]) => (
                    <tr key={field}>
                      <td>{field}</td>
                      <td>{before}</td>
                      <td>{after}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : null}
        </div>
        <div>
          <section className="au-sec">
            <h3>Who</h3>
            <dl className="au-dl">
              {e.actor === null
                ? fact("By", "HashiNet, on its own")
                : e.actor.masked
                  ? [
                      fact("By", "HashiNet's team"),
                      fact("Why you see this", "It was done to your business"),
                    ]
                  : [
                      fact("Person", e.actor.name ?? "Someone"),
                      fact("Role", ROLE_NAME[e.actor.role]),
                      ...(e.actor.signedInWith
                        ? [fact("Signed in with", SIGNED_IN[e.actor.signedInWith])]
                        : []),
                    ]}
            </dl>
          </section>
          <section className="au-sec">
            <h3>When</h3>
            <dl className="au-dl">
              {fact(
                "Local time",
                `${dayHeading(dayOf(e.createdAt))}, ${clock(e.createdAt)} (Dar es Salaam, UTC+3)`,
              )}
              {fact("UTC", <code>{utc}</code>)}
            </dl>
          </section>
          {e.actor?.session ? (
            <section className="au-sec">
              <h3>Where from</h3>
              <dl className="au-dl">
                {fact(
                  "Session",
                  <>
                    <code>{e.actor.session}</code>
                    <span className="sub">
                      <button
                        type="button"
                        className="link"
                        onClick={() => {
                          if (e.actor?.session) onSession(e.actor.session);
                        }}
                      >
                        Show this session&apos;s events
                      </button>
                    </span>
                  </>,
                )}
              </dl>
            </section>
          ) : null}
        </div>
      </div>
    </section>
  );
}
