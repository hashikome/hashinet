"use client";

import { type ReactNode, useSyncExternalStore } from "react";
import { Icon } from "@/components/ui/icons";
import { CopyText, Pill } from "@/components/ui/ui";

/** Where a person's line and their actions fit on one line, so the row stays flat. */
const FLAT = "(min-width: 1024px)";

const subscribe = (change: () => void) => {
  const list = matchMedia(FLAT);
  list.addEventListener("change", change);
  return () => list.removeEventListener("change", change);
};

/** Whether rows stay flat at this width; the server draws them flat, as a computer shows them. */
export const useFlatRows = () =>
  useSyncExternalStore(
    subscribe,
    () => matchMedia(FLAT).matches,
    () => true,
  );

/**
 * One person in a people list (design-taste: "a people list is rows, never a table"): an initial, the
 * name, one quiet line under it (the role first, then the email), and its state marked once. Flat, with `aside` and the actions at
 * the right, where they fit on one line; elsewhere the row is a button that opens its details as label
 * beside value, then the actions. The list keeps one open at a time.
 */
export function PersonRow({
  id,
  name,
  role,
  email,
  mark,
  aside,
  facts,
  actions,
  flat,
  open,
  onToggle,
}: {
  id: string;
  name: string;
  /** The role, with where it works; the line's first part. */
  role: string;
  email: string;
  /** The row's state, marked once on it (Leaving, Deactivated); null for someone active. */
  mark: string | null;
  /** What a flat row shows beside its actions, such as when they last worked. */
  aside: string;
  /** The open row's details beyond the role and email. */
  facts: [string, ReactNode][];
  actions: ReactNode;
  flat: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const initial = (
    <span className="avatar" aria-hidden="true">
      {name.charAt(0).toUpperCase() || "?"}
    </span>
  );
  if (flat) {
    return (
      <li className="person-row">
        <div className="person-head">
          {initial}
          <span className="person-who">
            <b>{name}</b>
            <span className="sub">
              {role} · <CopyText text={email} />
            </span>
          </span>
          {mark ? <Pill>{mark}</Pill> : null}
          <span className="person-aside muted">{aside}</span>
          {actions}
        </div>
      </li>
    );
  }
  const details = `person-${id}`;
  return (
    <li className={`person-row${open ? " open" : ""}`}>
      <button
        type="button"
        className="person-head"
        aria-expanded={open}
        aria-controls={details}
        onClick={onToggle}
      >
        {initial}
        <span className="person-who">
          <b>{name}</b>
          <span className="sub">
            {role} · {email}
          </span>
        </span>
        {mark ? <Pill>{mark}</Pill> : null}
        <Icon name="chevron" size={16} />
      </button>
      {open ? (
        <div className="person-open" id={details}>
          <dl className="person-facts">
            <div>
              <dt>Role</dt>
              <dd>{role}</dd>
            </div>
            <div>
              <dt>Email</dt>
              <dd>
                <CopyText text={email} />
              </dd>
            </div>
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {actions}
        </div>
      ) : null}
    </li>
  );
}
