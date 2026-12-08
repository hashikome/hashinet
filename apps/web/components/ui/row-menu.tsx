"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";

export interface RowMenuItem {
  label: string;
  onSelect: () => void;
  /** Something that can't be taken back: red, after a rule. */
  danger?: boolean;
}

/**
 * One Actions button for a row (prototype `rowMenu`): its menu opens under the button, right-aligned
 * over what follows, the dangerous items last after a rule. Escape or a click elsewhere closes it.
 */
export function RowMenu({ label, items }: { label: string; items: RowMenuItem[] }) {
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
  const keep = items.filter((i) => !i.danger);
  const danger = items.filter((i) => i.danger);
  const item = (i: RowMenuItem) => (
    <button
      key={i.label}
      className={`menu-item${i.danger ? " danger" : ""}`}
      type="button"
      role="menuitem"
      onClick={() => {
        setOpen(false);
        i.onSelect();
      }}
    >
      {i.label}
    </button>
  );
  return (
    <div className="row-menu" ref={root}>
      <button
        className="btn secondary"
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen(!open)}
      >
        <span>Actions</span>
        <Icon name="chevron" size={14} />
      </button>
      {open ? (
        <div className="menu" role="menu">
          {keep.map(item)}
          {keep.length && danger.length ? <hr /> : null}
          {danger.map(item)}
        </div>
      ) : null}
    </div>
  );
}
