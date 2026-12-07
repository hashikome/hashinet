"use client";

import { useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/ui";
import { api, messageOf } from "@/lib/api";

type Lost = "authenticator" | "everything";

/**
 * Support's step for someone who can't get back in (prototype `teamDialog` reset, ADR-0018): HashiNet's
 * admin or a manager, once they've confirmed by phone that it's the person, removes the authenticator
 * app, or every way in (passkeys, app and password), and a link to set a new password is emailed. The
 * API decides who may be reset.
 */
export function ResetSignInDialog({
  person,
  onClose,
  onDone,
}: {
  person: { membershipId: string; name: string; email: string };
  onClose: () => void;
  onDone: (said: string) => void;
}) {
  const first = person.name.split(" ")[0] ?? person.name;
  const [lost, setLost] = useState<Lost>("authenticator");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function reset() {
    setBusy(true);
    setError("");
    try {
      await api.post(`/api/team/${person.membershipId}/sign-in-reset`, { lost });
      onDone(
        lost === "everything"
          ? `${first}'s sign-in is reset. A link to set a new password is on its way to ${person.email}.`
          : `${first}'s authenticator app is removed. They set up a new one when they next sign in.`,
      );
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  }

  const choice = (value: Lost, title: string, what: string) => (
    <label className="check">
      <input
        type="radio"
        name="lost"
        value={value}
        checked={lost === value}
        onChange={() => setLost(value)}
      />{" "}
      <span>
        <b>{title}</b> · {what}
      </span>
    </label>
  );

  return (
    <Dialog label={`Reset ${first}'s sign-in`} alert onClose={onClose}>
      <h2>Reset {first}&apos;s sign-in</h2>
      <p className="muted">
        Only once you&apos;ve confirmed it&apos;s {first}, by calling the number HashiNet has for
        them. They&apos;re signed out everywhere, and it&apos;s recorded in the audit log.
      </p>
      <div className="form">
        <div>
          <span className="lbl">What {first} lost</span>
          {choice(
            "authenticator",
            "The authenticator app",
            `it's removed; ${first} signs in with their password and sets up a new one`,
          )}
          {choice(
            "everything",
            "Every way in",
            `their passkeys, authenticator app and password are removed, and a link to set a new password goes to ${person.email}`,
          )}
        </div>
      </div>
      {error ? (
        <p className="danger" role="alert">
          {error}
        </p>
      ) : null}
      <div className="dialog-actions">
        <Button kind="danger" busy={busy} onClick={() => void reset()}>
          Reset sign-in
        </Button>
        <Button data-cancel onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Dialog>
  );
}
