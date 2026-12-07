"use client";

import { type FormEvent, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/ui";
import { ApiRequestError, api, messageOf } from "@/lib/api";
import { newPasswordProblem, PASSWORD_HINT, setPasswordRefusal } from "@/lib/passwords";

/**
 * Changing the password (ADR-0018, 3): the current one, then the new. The API signs out every other
 * session, keeps this one as it was, and emails the person that it changed.
 */
export function ChangePassword({
  email,
  onClose,
  onChanged,
}: {
  email: string;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [errors, setErrors] = useState<{ current: string; next: string; form: string }>({
    current: "",
    next: "",
    form: "",
  });
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const found = {
      current: current ? "" : "Enter your current password.",
      next: newPasswordProblem(next) ?? "",
      form: "",
    };
    setErrors(found);
    if (found.current || found.next) return;
    setBusy(true);
    try {
      await api.post("/api/auth/change-password", { currentPassword: current, newPassword: next });
      await onChanged();
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === "INVALID_PASSWORD") {
        setErrors({ ...found, current: "That isn't your current password." });
      } else if (err instanceof ApiRequestError && err.code.startsWith("PASSWORD_TOO_")) {
        setErrors({ ...found, next: setPasswordRefusal(err) });
      } else setErrors({ ...found, form: messageOf(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog label="Change your password" onClose={onClose}>
      <h2>Change your password</h2>
      <form className="form" noValidate onSubmit={submit}>
        {/* The address goes with the password, so a password manager files them together. */}
        <input type="email" autoComplete="username" value={email} readOnly hidden />
        <div className="field">
          <label htmlFor="cpw">Current password</label>
          <input
            id="cpw"
            className="input"
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            aria-invalid={errors.current ? true : undefined}
            aria-describedby={errors.current ? "cpw-error" : undefined}
          />
          {errors.current ? (
            <div className="hint danger" id="cpw-error" role="alert">
              {errors.current}
            </div>
          ) : null}
        </div>
        <div className="field">
          <label htmlFor="npw">New password</label>
          <input
            id="npw"
            className="input"
            type="password"
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            aria-invalid={errors.next ? true : undefined}
            aria-describedby={errors.next ? "npw-hint npw-error" : "npw-hint"}
          />
          <div className="hint" id="npw-hint">
            {PASSWORD_HINT}
          </div>
          {errors.next ? (
            <div className="hint danger" id="npw-error" role="alert">
              {errors.next}
            </div>
          ) : null}
        </div>
        <p className="muted">
          Your other devices are signed out, and we email you that it changed.
        </p>
        {errors.form ? (
          <p className="danger" role="alert">
            {errors.form}
          </p>
        ) : null}
        <div className="dialog-actions">
          <Button kind="primary" type="submit" busy={busy}>
            Change password
          </Button>
          <Button data-cancel onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
