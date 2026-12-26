"use client";

import type { ReactNode } from "react";
import { Icon } from "@/components/ui/icons";
import { Pill } from "@/components/ui/ui";

/** A section of an opened row: a plain heading over label and value. */
export type FactColumn = { title: string; facts: [string, ReactNode][] };

/**
 * One person in a people list (design-taste: "a people list is rows, never a table"): an initial, the
 * name and one quiet line, its state marked once. The whole row opens, at every width: the account on
 * the left, their place here on the right, then the actions flat under both, with no heading and no rule.
 * The list keeps one open at a time.
 */
export function PersonRow({
  id,
  initial,
  name,
  line,
  mark,
  aside,
  columns,
  actions,
  open,
  onToggle,
}: {
  id: string;
  /** What the round mark shows: the name's first letter, or an address's. */
  initial: string;
  name: string;
  /** The one quiet line under the name. */
  line: string;
  /** The row's state, marked once on it (Leaving, Deactivated); null when it needs no mark. */
  mark: string | null;
  /** What sits at the row's right before the chevron, such as when an invitation expires. */
  aside: ReactNode;
  columns: FactColumn[];
  actions: ReactNode;
  open: boolean;
  onToggle: () => void;
}) {
  const details = `row-${id}`;
  return (
    <li className={`person-row${open ? " open" : ""}`}>
      <button
        type="button"
        className="person-head"
        aria-expanded={open}
        aria-controls={details}
        onClick={onToggle}
      >
        <span className="avatar" aria-hidden="true">
          {initial.toUpperCase() || "?"}
        </span>
        <span className="person-who">
          <b>{name}</b>
          <span className="sub">{line}</span>
        </span>
        {mark ? <Pill>{mark}</Pill> : null}
        {aside}
        <Icon name="chevron" size={16} />
      </button>
      {open ? (
        <div className="person-open" id={details}>
          <div className="person-cols">
            {columns.map((c) => (
              <section key={c.title}>
                {c.title ? <h3>{c.title}</h3> : null}
                <dl className="person-facts">
                  {c.facts.map(([label, value]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
          {actions}
        </div>
      ) : null}
    </li>
  );
}
