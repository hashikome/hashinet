"use client";

import type { RouterCondition } from "@hashinet/types";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  cloneElement,
  createContext,
  isValidElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Icon, type IconName } from "./icons";

/* The prototype's building blocks (ui.js), as components with the same markup and classes. */

/** A page's title, its one-line purpose, and its actions at the right. */
export function Head({
  title,
  sub,
  actions,
  crumb,
}: {
  title: string;
  sub: ReactNode;
  actions?: ReactNode;
  crumb?: ReactNode;
}) {
  // The tab, history and screen readers name the page by its title (WCAG 2.4.2).
  useEffect(() => {
    document.title = `${title} · HashiNet`;
  }, [title]);
  return (
    <div className="head">
      <div>
        {crumb ? <div className="crumb">{crumb}</div> : null}
        <h1>{title}</h1>
        <p>{sub}</p>
      </div>
      <div className="actions">{actions}</div>
    </div>
  );
}

export function Panel({
  title,
  right,
  children,
  className = "",
  label,
}: {
  title?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
  label?: string;
}) {
  // A list's count is said once, under the page heading: a panel with no title has no head.
  return (
    <section className={`panel ${className}`.trim()} aria-label={label}>
      {title || right ? (
        <div className="panel-head">
          {title ? <h2>{title}</h2> : null}
          {right}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/** Something that needs the reader, with its action. */
export function Attention({
  title,
  children,
  action,
  bad = false,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
  bad?: boolean;
}) {
  return (
    <section className={`panel attention${bad ? " bad" : ""}`}>
      <div>
        <h2>{title}</h2>
        <p>{children}</p>
      </div>
      {action}
    </section>
  );
}

export type PillKind = "ok" | "wait" | "bad" | "neutral";

export function Pill({ kind = "neutral", children }: { kind?: PillKind; children: ReactNode }) {
  return <span className={`pill ${kind}`}>{children}</span>;
}

/** Three or two figures across: a label, the figure, and what it means. */
export function Figs({ items }: { items: [string, ReactNode, ReactNode][] }) {
  const size = items.length === 3 ? " three" : items.length === 2 ? " pair" : "";
  return (
    <section className={`figs${size}`}>
      {items.map(([label, value, note]) => (
        <div className="fig" key={label}>
          <small>{label}</small>
          <b>{value}</b>
          <span>{note}</span>
        </div>
      ))}
    </section>
  );
}

type ButtonKind = "primary" | "secondary" | "danger";

export function Button({
  kind = "secondary",
  icon,
  busy = false,
  children,
  className = "",
  type = "button",
  ...rest
}: {
  kind?: ButtonKind;
  icon?: IconName;
  busy?: boolean;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...rest}
      className={`btn ${kind} ${className}`.trim()}
      type={type === "submit" ? "submit" : "button"}
      disabled={busy || rest.disabled}
      aria-busy={busy || undefined}
    >
      {icon ? <Icon name={icon} size={15} /> : null}
      <span>{children}</span>
    </button>
  );
}

export function ButtonLink({
  href,
  kind = "secondary",
  icon,
  children,
}: {
  href: string;
  kind?: ButtonKind;
  icon?: IconName;
  children: ReactNode;
}) {
  return (
    <Link className={`btn ${kind}`} href={href}>
      {icon ? <Icon name={icon} size={15} /> : null}
      <span>{children}</span>
    </Link>
  );
}

/** What people copy (an email, a code, a reference) copies when clicked. It is information, not an action. */
export function CopyText({ text, label = text }: { text: string; label?: string }) {
  const toast = useToast();
  return (
    <button
      type="button"
      className="copy-text"
      title="Copy"
      onClick={() => {
        void navigator.clipboard?.writeText(text).catch(() => undefined);
        toast(`Copied ${label}`);
      }}
    >
      {label}
    </button>
  );
}

/** A labelled field with an optional hint and the API's message for it. */
export function Field({
  label,
  hint,
  error,
  id,
  children,
}: {
  label: string;
  hint?: ReactNode;
  error?: string;
  id: string;
  children: ReactNode;
}) {
  // A field with a message marks its input, so a screen reader reads the message with it.
  const input =
    error && isValidElement<{ "aria-invalid"?: boolean; "aria-describedby"?: string }>(children)
      ? cloneElement(children, { "aria-invalid": true, "aria-describedby": `${id}-error` })
      : children;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {input}
      {error ? (
        <div className="hint danger" id={`${id}-error`}>
          {error}
        </div>
      ) : hint ? (
        <div className="hint">{hint}</div>
      ) : null}
    </div>
  );
}

/** A column: its heading, and whether it holds a number (right-aligned). A blank heading holds the row's action. */
export type Column = [heading: string, numeric?: boolean];
export interface Row {
  key: string;
  cells: ReactNode[];
  /** Opens the row's page. */
  href?: string;
}

/**
 * A table that stacks on a phone: each cell carries its column's name. Its columns share the row's
 * width; a name and one value stay one line on a phone.
 */
export function Table({
  cols,
  rows,
  total,
  narrow = false,
  label,
}: {
  cols: Column[];
  rows: Row[];
  total?: ReactNode[];
  narrow?: boolean;
  label?: string;
}) {
  const few = !narrow && cols.filter(([c]) => c).length <= 4;
  const pair = cols.length === 2 && cols[1]?.[0];
  const cells = (row: ReactNode[]) =>
    row.map((cell, i) => {
      const [heading, numeric] = cols[i] ?? [""];
      const className = numeric ? "r num" : !heading && i === cols.length - 1 ? "act" : undefined;
      return (
        // biome-ignore lint/suspicious/noArrayIndexKey: cells are positional by column
        <td key={i} className={className} data-l={i && heading ? heading : undefined}>
          {i && heading ? <div className="cell">{cell}</div> : cell}
        </td>
      );
    });
  return (
    <table className={`stack${few ? " few" : ""}${pair ? " pair" : ""}`} aria-label={label}>
      <thead>
        <tr>
          {cols.map(([heading, numeric], i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: headings may repeat as blanks
            <th key={i} className={numeric ? "r" : undefined}>
              {heading}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) =>
          row.href ? (
            <LinkedRow key={row.key} row={row} cells={cells} />
          ) : (
            <tr key={row.key}>{cells(row.cells)}</tr>
          ),
        )}
      </tbody>
      {total ? (
        <tfoot>
          <tr className="total">{cells(total)}</tr>
        </tfoot>
      ) : null}
    </table>
  );
}

function LinkedRow({ row, cells }: { row: Row; cells: (row: ReactNode[]) => ReactNode[] }) {
  const router = useRouter();
  const go = () => {
    if (row.href) router.push(row.href);
  };
  // A whole row opens its page, by click or by Enter, as a link would.
  return (
    // biome-ignore lint/a11y/useSemanticElements: a table row cannot be an anchor
    <tr
      className="go"
      tabIndex={0}
      role="link"
      onClick={go}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          go();
        }
      }}
    >
      {cells(row.cells)}
    </tr>
  );
}

/**
 * A six-digit code, drawn as six boxes but kept in one real input, so a password manager's autofill,
 * a pasted code and the phone's one-time-code suggestion all land whole, however they fill it. The
 * value is the digits typed so far.
 */
export function OtpBoxes({
  label,
  hiddenLabel = false,
  error,
  value,
  onChange,
}: {
  label: string;
  hiddenLabel?: boolean;
  error?: string;
  value: string;
  onChange: (digits: string) => void;
}) {
  const id = useId();
  const [focused, setFocused] = useState(false);
  const digits = value.replace(/\D/g, "").slice(0, 6);
  return (
    <fieldset className="otp-set">
      <legend className={hiddenLabel ? "sr" : undefined}>
        <label htmlFor={id}>{label}</label>
      </legend>
      <div className="otp-boxes">
        <input
          id={id}
          className="otp-input"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          value={digits}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          // No maxLength: a code pasted or filled as "064 522" would be cut before its last digit.
          onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData("text").replace(/\D/g, "");
            if (pasted === "") return;
            e.preventDefault();
            onChange(pasted.slice(0, 6));
          }}
        />
        {Array.from({ length: 6 }, (_, i) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: six fixed positions
            key={i}
            className={`otp-box${focused && i === Math.min(digits.length, 5) ? " now" : ""}`}
            aria-hidden="true"
          >
            {digits[i] ?? ""}
          </span>
        ))}
      </div>
      <div className="otp-error" id={`${id}-error`} role="alert">
        {error}
      </div>
    </fieldset>
  );
}

export const otpComplete = (value: string) => /^\d{6}$/.test(value);

/** A row of settings: what it is and its state on the left, its action on the right. */
export function SettingRow({
  title,
  sub,
  action,
  className,
}: {
  title: ReactNode;
  sub: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <li className={className}>
      <div>
        <b>{title}</b>
        <span className="sub">{sub}</span>
      </div>
      {action}
    </li>
  );
}

const ToastContext = createContext<(text: string) => void>(() => undefined);

/** A short confirmation at the foot of the screen, read out by screen readers. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [text, setText] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((next: string) => {
    setText(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setText(""), 2400);
  }, []);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="toast-slot" role="status" aria-live="polite">
        {text ? <div className="toast">{text}</div> : null}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

/** How each page says a router's or a business's condition (the API decides which it is). */
/**
 * A row of tabs that scrolls sideways instead of wrapping (Material's scrollable tabs, as Soko has them):
 * the current one (`current`, a selector) is brought into view when `key` changes, and `data-left` /
 * `data-right` say which edge has more, for its fade.
 */
function useScrollingRow<E extends HTMLElement>(current: string, key: string) {
  const ref = useRef<E>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new choice is brought into view again
  useLayoutEffect(() => {
    const row = ref.current;
    if (!row) return;
    const edges = () => {
      row.dataset.left = String(row.scrollLeft > 1);
      row.dataset.right = String(row.scrollLeft + row.clientWidth < row.scrollWidth - 1);
    };
    const on = row.querySelector(current);
    if (on && row.scrollWidth > row.clientWidth) {
      const r = on.getBoundingClientRect();
      const c = row.getBoundingClientRect();
      if (r.left < c.left || r.right > c.right) row.scrollLeft += r.left - c.left - 24;
    }
    edges();
    row.addEventListener("scroll", edges, { passive: true });
    const ro = new ResizeObserver(edges);
    ro.observe(row);
    return () => {
      row.removeEventListener("scroll", edges);
      ro.disconnect();
    };
  }, [key]);
  return ref;
}

/** A page's tabs as links (each its own address), scrolling sideways when too wide (`useScrollingRow`). */
export function LinkTabs({
  label,
  tabs,
  current,
  className = "",
}: {
  label: string;
  tabs: { key: string; href: string; name: string }[];
  current: string;
  className?: string;
}) {
  const ref = useScrollingRow<HTMLElement>('[aria-current="page"]', current);
  return (
    <nav ref={ref} className={`tabs ${className}`.trim()} aria-label={label}>
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          className={t.key === current ? "on" : undefined}
          aria-current={t.key === current ? "page" : undefined}
        >
          {t.name}
        </Link>
      ))}
    </nav>
  );
}

/** A list's tabs: on a phone the row scrolls sideways instead of wrapping (`useScrollingRow`). */
export function Tabs<K extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly K[];
  value: K;
  onChange: (k: K) => void;
}) {
  const ref = useScrollingRow<HTMLFieldSetElement>('[aria-pressed="true"]', value);
  return (
    <fieldset ref={ref} className="segs tabs">
      <legend className="sr-only">{label}</legend>
      {options.map((t) => (
        <button
          key={t}
          className={`seg${t === value ? " on" : ""}`}
          type="button"
          aria-pressed={t === value}
          onClick={() => onChange(t)}
        >
          {t}
        </button>
      ))}
    </fieldset>
  );
}

/** What a router that is down is doing, said after its name. */
export const DOWN: Record<RouterCondition, string> = {
  "setting-up": "is setting up",
  serving: "is serving",
  offline: "is offline",
  "no-internet": "has no internet",
  "needs-attention": "needs attention",
};

export const CONDITION: Record<RouterCondition, [string, PillKind]> = {
  "setting-up": ["Setting up", "wait"],
  serving: ["Serving", "ok"],
  offline: ["Offline", "bad"],
  "no-internet": ["No internet", "bad"],
  "needs-attention": ["Needs attention", "bad"],
};
