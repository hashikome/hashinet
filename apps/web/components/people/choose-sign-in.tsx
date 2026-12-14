"use client";

import type { SignInAnswer } from "@hashinet/types";
import { type FormEvent, type ReactNode, useState } from "react";
import { KEY_ICON } from "@/components/people/key-icon";
import {
  cancelled,
  deviceName,
  passkeyCreation,
  passkeyOptionsOf,
  passkeysSupported,
} from "@/lib/passkeys";
import { newPasswordProblem, PASSWORD_HINT } from "@/lib/passwords";
import { finish, refusalOf, signInStep, startAgain } from "@/lib/sign-in";

/** The set-up ran out or went off its path: this invitation's link has done its part. */
const STOPPED =
  "Setting up stopped partway. Open the link in your email again, or ask whoever invited you for a new invitation.";

/**
 * How an invited person will sign in, the end of every invitation (ADR-0019): Create a passkey first,
 * or Use a password instead, which opens the password field in place. `accept` hands the link and
 * the answers above to the API, once, which asks auth to accept the invitation; the way in is then
 * set up through auth, and the browser goes on to HashiNet's callback, which applies the answers.
 * It answers false when it couldn't (the caller shows why).
 */
export function ChooseSignIn({
  title,
  lead,
  email,
  children,
  submitWords,
  accept,
}: {
  title: string;
  lead: ReactNode;
  /** The address, for the password manager; null where the page doesn't know it yet. */
  email: string | null;
  /** Fields above the choice, if any. */
  children: ReactNode;
  /** The password path's button: "Save and sign in", or "Join the team". */
  submitWords: string;
  accept: () => Promise<boolean>;
}) {
  const [usePassword, setUsePassword] = useState(!passkeysSupported());
  const [password, setValue] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Accepted once: a cancelled passkey prompt tries again on the same set-up.
  const [accepted, setAccepted] = useState(false);

  async function ready(): Promise<boolean> {
    if (accepted) return true;
    const ok = await accept();
    if (ok) setAccepted(true);
    return ok;
  }

  /** At `done`, on to HashiNet's callback; any other step means the set-up can't go on here. */
  function finished(answer: SignInAnswer) {
    if (!finish(answer)) setError(STOPPED);
  }

  async function createPasskey() {
    if (!(await ready())) return;
    const options = passkeyOptionsOf(await signInStep("setup/passkey/begin"));
    const credential = await passkeyCreation(options);
    finished(await signInStep("setup/passkey/finish", { credential, name: deviceName() }));
  }

  async function choosePassword() {
    const problem = newPasswordProblem(password);
    if (problem !== null) return setError(problem);
    if (!(await ready())) return;
    finished(await signInStep("setup/password", { password }));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (usePassword) await choosePassword();
      else await createPasskey();
    } catch (err) {
      setError(
        cancelled(err)
          ? "The passkey wasn't created. Try again, or use a password instead."
          : startAgain(err)
            ? STOPPED
            : refusalOf(err),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>{title}</h1>
      <p className="lead">{lead}</p>
      <form className="form" noValidate onSubmit={submit}>
        {children}
        {/* The address goes with the password, so a password manager files them together. */}
        {email ? (
          <input type="email" autoComplete="username" value={email} readOnly hidden />
        ) : null}
        {usePassword ? (
          <>
            <div className="field">
              <label htmlFor="ipw">Choose a password</label>
              <input
                id="ipw"
                className="input big"
                type="password"
                autoComplete="new-password"
                required
                value={password}
                onChange={(e) => setValue(e.target.value)}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "ipw-hint ipw-error" : "ipw-hint"}
              />
              <div className="hint" id="ipw-hint">
                {PASSWORD_HINT} You can add a passkey later in Settings.
              </div>
              {error ? (
                <div className="hint danger" id="ipw-error" role="alert">
                  {error}
                </div>
              ) : null}
            </div>
            <button className="btn primary big" type="submit" disabled={busy}>
              {submitWords}
            </button>
          </>
        ) : (
          <>
            <button className="btn primary big" type="submit" disabled={busy}>
              {busy ? (
                "Waiting for your device…"
              ) : (
                <>
                  {KEY_ICON}
                  <span>Create a passkey</span>
                </>
              )}
            </button>
            <button
              className="btn secondary big"
              type="button"
              disabled={busy}
              onClick={() => {
                setError("");
                setUsePassword(true);
                // The person just asked for the field: it opens with the cursor in it.
                requestAnimationFrame(() => document.getElementById("ipw")?.focus());
              }}
            >
              Use a password instead
            </button>
            {error ? (
              <div className="hint danger" role="alert">
                {error}
              </div>
            ) : null}
          </>
        )}
      </form>
    </>
  );
}
