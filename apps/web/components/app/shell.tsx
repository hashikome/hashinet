"use client";

import type { IssueCount, Me, VenueRecord } from "@hashinet/types";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { api, messageOf } from "@/lib/api";
import { homeOf, type NavEntry, navOf, ROLE_NAME } from "@/lib/nav";
import { centredPage } from "@/lib/page-width";
import { useCan, useSession } from "@/lib/session";
import { useVenues } from "@/lib/venues";
import { SellProvider, useSell } from "../sales/sell";
import { BusinessMark } from "../ui/business-mark";
import { Icon, type IconName, Mark } from "../ui/icons";
import { useToast } from "../ui/ui";

/** HashiNet's own spaces, the person's in every workspace: Help, and Account and security. */
export type Space = "Help" | "Account";
const SPACE_HREF: Record<Space, string> = { Help: "/help", Account: "/account" };

/** The brand at the top of the menu: the business, the platform, or one of HashiNet's spaces. */
function Brand({ me, space, size = 30 }: { me: Me; space?: Space; size?: number }) {
  if (space) {
    return (
      <Link className="brand" href={SPACE_HREF[space]} aria-label={space}>
        <Mark size={size} />
        <span className="platform-tag">{space}</span>
      </Link>
    );
  }
  const business = me.active.business;
  if (!business) {
    return (
      <Link className="brand" href={homeOf(me)} aria-label="HashiNet platform, home">
        <Mark size={size} />
        <span className="platform-tag">Platform</span>
      </Link>
    );
  }
  return (
    <Link className="brand" href={homeOf(me)} aria-label={`${business.name}, overview`}>
      <BusinessMark
        name={business.name}
        logoUrl={business.logoUrl}
        size={size === 30 ? 28 : size}
      />
      <span className={`brand-name${business.name.length > 12 ? " long" : ""}`}>
        {business.name}
      </span>
    </Link>
  );
}

/** The person, their workspaces (switching is audited), their spaces, and signing out. */
function AccountMenu({ me }: { me: Me }) {
  const { switchTo, signOut } = useSession();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent ? e.key === "Escape" : !root.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  const initials = me.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");
  return (
    <div className="foot" ref={root}>
      {open ? (
        <div className="menu" role="menu">
          <div className="menu-label">Workspaces</div>
          {me.memberships.map((m) => {
            const here = m.id === me.active.id;
            return (
              <button
                key={m.id}
                className="ws"
                type="button"
                role="menuitemradio"
                aria-checked={here}
                onClick={() => {
                  setOpen(false);
                  if (!here) switchTo(m.id).catch((e) => toast(messageOf(e)));
                }}
              >
                {m.business ? (
                  <BusinessMark name={m.business.name} logoUrl={m.business.logoUrl} size={32} />
                ) : (
                  <Mark size={32} />
                )}
                <span className="t">
                  <b>{m.business?.name ?? "HashiNet platform"}</b>
                  <small>{ROLE_NAME[m.role]}</small>
                </span>
                {here ? <Icon name="check" /> : null}
              </button>
            );
          })}
          <hr />
          <Link
            className="menu-item"
            role="menuitem"
            href="/account"
            onClick={() => setOpen(false)}
          >
            Account and security
          </Link>
          <Link className="menu-item" role="menuitem" href="/help" onClick={() => setOpen(false)}>
            Help
          </Link>
          <button
            className="menu-item"
            role="menuitem"
            type="button"
            onClick={() => void signOut()}
          >
            Sign out
          </button>
        </div>
      ) : null}
      <button
        className="acct"
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="avatar">{initials}</span>
        <span>
          <span>
            <b>{me.name}</b>
          </span>
          <span className="sub">{ROLE_NAME[me.active.role]}</span>
        </span>
        <Icon name="updown" size={14} />
      </button>
      {me.active.scope === "business" ? (
        <div className="credit">
          <Mark size={14} />
          <span>Runs on HashiNet</span>
        </div>
      ) : null}
    </div>
  );
}

/** Open issues in the workspace, for the count beside Issues; asked again on each page. */
function useOpenIssues(me: Me): number {
  const path = usePathname();
  const [count, setCount] = useState(0);
  const reads = me.active.capabilities.includes("issue.read");
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked again on each page
  useEffect(() => {
    if (!reads) return;
    let live = true;
    api
      .get<IssueCount>("/api/issues/count")
      .then((l) => live && setCount(l.openCount))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [reads, me.active.id, path]);
  return reads ? count : 0;
}

function NavList({
  entries,
  label,
  openIssues,
}: {
  entries: NavEntry[];
  label: string;
  openIssues: number;
}) {
  const path = usePathname();
  // A space's first link is its own root, so it is on only there.
  // A link is on for its own page, and for a page under it that no more specific link in the menu claims.
  const hrefs = entries.flatMap((e) =>
    "href" in e ? [e.href] : "links" in e ? e.links.map((l) => l.href) : [],
  );
  const isOn = (href: string) =>
    path === href ||
    (path.startsWith(`${href}/`) &&
      !hrefs.some((h) => h.length > href.length && (path === h || path.startsWith(`${h}/`))));
  const current = entries.find((e) => "links" in e && e.links.some((l) => isOn(l.href)));
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const shown = openGroup ?? (current && "links" in current ? current.label : "");
  return (
    <nav className="nav" aria-label={label}>
      {entries.map((entry) => {
        if ("heading" in entry) {
          return (
            <div className="nav-group" key={`h-${entry.heading}`}>
              {entry.heading}
            </div>
          );
        }
        if ("links" in entry) {
          const open = entry.label === shown;
          return (
            <div key={entry.label}>
              <button
                type="button"
                className={`has-sub${open ? " open" : ""}${!open && entry === current ? " here" : ""}`}
                aria-expanded={open}
                onClick={() => setOpenGroup(open ? "" : entry.label)}
              >
                <Icon name={entry.icon} />
                <span>{entry.label}</span>
                <Icon name="chevron" size={14} />
              </button>
              {open ? (
                <div className="subnav">
                  {entry.links.map((l) => (
                    <Link
                      key={l.href}
                      href={l.href}
                      className={isOn(l.href) ? "on" : ""}
                      aria-current={isOn(l.href) ? "page" : undefined}
                    >
                      {l.label}
                    </Link>
                  ))}
                </div>
              ) : null}
            </div>
          );
        }
        const on = isOn(entry.href);
        return (
          <Link
            key={entry.href}
            href={entry.href}
            className={on ? "on" : ""}
            aria-current={on ? "page" : undefined}
          >
            {entry.icon ? <Icon name={entry.icon} /> : null}
            <span>{entry.label}</span>
            {entry.href === "/issues" && openIssues > 0 ? (
              <span className="count">
                {openIssues}
                <span className="sr-only"> open</span>
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * The frame every signed-in page stands on (prototype app.js): a menu column with the brand, the
 * venue filter, the menu and the account menu; on a phone a top bar opens it.
 */
export function Shell({
  me,
  venues = [],
  space,
  nav,
  children,
}: {
  me: Me;
  venues?: VenueRecord[];
  /** Help and Account and security stand on the same frame, as HashiNet's own. */
  space?: Space;
  /** A space's own menu, in place of the workspace's. */
  nav?: NavEntry[];
  children: ReactNode;
}) {
  const path = usePathname();
  const [side, setSide] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: closes on every path change
  useEffect(() => setSide(false), [path]);
  const entries = nav ?? navOf(me, venues);
  const openIssues = useOpenIssues(me);
  const { filter, setFilter, shown, businesses, business, setBusiness } = useVenues();
  // On a phone, anyone in a business working at one serving venue has its pages and Sell under the
  // thumb (DESIGN.md): an operator always, an owner or manager once their view is one venue. The
  // accountant reaches none of those pages, so keeps the menu.
  const counter = useCan()("session.read");
  const tabbed =
    !space &&
    me.active.scope === "business" &&
    counter &&
    (me.active.role === "venue_operator" ||
      (shown.length === 1 && shown[0]?.selling.state !== "not-set-up"));
  return (
    <SellProvider>
      <div
        className={`app${space ? " help-app" : ""}${space === "Account" ? " acct-page" : ""}${side ? " open" : ""}${tabbed ? " tabbed" : ""}`}
      >
        <aside className="side">
          <Brand me={me} space={space} />
          {!space && me.active.scope === "business" && venues.length > 0 ? (
            <div className="switcher">
              <select
                aria-label="Filter by venue"
                value={venues.length > 1 ? filter : venues[0]?.id}
                onChange={(e) => setFilter(e.target.value)}
              >
                {venues.length > 1 ? <option value="all">All venues</option> : null}
                {venues.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
              <Icon name="chev" size={14} />
            </div>
          ) : null}
          {!space && me.active.scope === "platform" && businesses.length > 1 ? (
            // The platform's business picker (walkthrough finding 39): the key pages follow it.
            <div className="switcher">
              <select
                aria-label="Filter by business"
                value={business}
                onChange={(e) => setBusiness(e.target.value)}
              >
                <option value="all">All businesses</option>
                {businesses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
              <Icon name="chev" size={14} />
            </div>
          ) : null}
          <NavList
            entries={entries}
            openIssues={space ? 0 : openIssues}
            label={space === "Account" ? "Account and security" : (space ?? "Main")}
          />
          <AccountMenu me={me} />
        </aside>
        {/* A tap outside the open menu closes it. */}
        {side ? (
          <button
            type="button"
            className="side-scrim"
            aria-label="Close menu"
            onClick={() => setSide(false)}
          />
        ) : null}
        <div>
          <div className="topbar">
            <button
              type="button"
              aria-label="Open menu"
              aria-expanded={side}
              onClick={() => setSide(true)}
            >
              <Icon name="menu" size={20} />
            </button>
            <Brand me={me} space={space} size={24} />
          </div>
          <main className={`canvas${centredPage(path) ? " centred" : ""}`} id="main">
            {children}
          </main>
        </div>
        {tabbed ? <TabBar me={me} path={path} /> : null}
      </div>
    </SellProvider>
  );
}

/** The phone's tabs: the venue's day, its sessions, Sell, its vouchers and its devices. */
function TabBar({ me, path }: { me: Me; path: string }) {
  const sell = useSell();
  const tab = (href: string, icon: IconName, label: string) => (
    <Link href={href} {...(path === href ? { "aria-current": "page" as const } : {})}>
      <Icon name={icon} size={20} />
      <span>{label}</span>
    </Link>
  );
  return (
    <nav className="tabbar" aria-label="Main">
      {tab("/overview", "overview", me.active.role === "venue_operator" ? "Today" : "Overview")}
      {tab("/sessions", "sessions", "Sessions")}
      {sell.can ? (
        <button
          className={`tab-sell${sell.paused ? " paused" : ""}`}
          type="button"
          {...(sell.paused
            ? { "aria-disabled": "true", "aria-label": "Sell, paused: no router is serving guests" }
            : {})}
          onClick={sell.open}
        >
          <Icon name="plus" size={20} />
          <span>Sell</span>
        </button>
      ) : null}
      {tab("/vouchers", "vouchers", "Vouchers")}
      {tab("/devices", "devices", "Devices")}
    </nav>
  );
}
