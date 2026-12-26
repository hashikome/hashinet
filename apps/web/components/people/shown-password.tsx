"use client";

import { useState } from "react";

/**
 * A new password's field with Show beside it, so the password is typed once and never asked twice
 * (auth's Choose a password).
 */
export function ShownPassword({
  id,
  value,
  onChange,
  invalid,
  describedBy,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  invalid: boolean;
  describedBy: string;
}) {
  const [shown, setShown] = useState(false);
  return (
    <div className="pw-show">
      <input
        id={id}
        className="input big"
        type={shown ? "text" : "password"}
        autoComplete="new-password"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={invalid}
        aria-describedby={describedBy}
      />
      <button
        className="btn secondary big"
        type="button"
        aria-pressed={shown}
        onClick={() => setShown(!shown)}
      >
        {shown ? "Hide" : "Show"}
      </button>
    </div>
  );
}
