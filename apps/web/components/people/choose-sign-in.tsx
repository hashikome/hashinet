"use client";

import type { SignInAnswer } from "@hashinet/types";
import Link from "next/link";
import { type FormEvent, type ReactNode, useState } from "react";
import { KEY_ICON } from "@/components/people/key-icon";
import { cancelled, passkeyCreation, passkeyOptionsOf, passkeysSupported } from "@/lib/passkeys";
import { newPasswordProblem, PASSWORD_HINT } from "@/lib/passwords";
import { finish, refusalOf, signInStep, startAgain } from "@/lib/sign-in";

const STOPPED = "Setting up stopped partway. Open the link in your email again.";

/**
 * How an invited person will sign in, the end of every invitation (ADR-0019): Create a passkey first,
 * or Use a password, which opens the password field in place. `accept` hands the link and
 * the answers above to the API, once for a set-up, which opens it at auth; the way in is then set up
 * there, which makes the account, and the browser goes on to HashiNet's callback, which applies the
 * answers. It answers false when it couldn't (the caller shows why).
 */
export function ChooseSignIn({
  title,
  lead,
  email,
  children,
  submitWords,
  filled,
  accept,
  closed,
}: {
  title: string;
  lead: ReactNode;
  /** The address, for the password manager. */
  email: string;
  /** Fields above the choice, if any. */
  children: ReactNode;
  /** The password path's button: "Save and sign in", or "Join the team". */
  submitWords: string;
  /** Whether the fields above are filled in; the caller says what is missing. */
  filled: () => boolean;
  accept: () => Promise<boolean>;
  /** Takes a refusal that ends the invitation, to show its own page; false for any other. */
  closed: (error: unknown) => boolean;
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
    finished(await signInStep("setup/passkey/finish", { credential }));
  }

  async function choosePassword() {
    if (!(await ready())) return;
    finished(await signInStep("setup/password", { password }));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const problem = usePassword ? newPasswordProblem(password) : null;
    setError(problem ?? "");
    if (!filled() || problem !== null) return;
    setBusy(true);
    try {
      if (usePassword) await choosePassword();
      else await createPasskey();
    } catch (err) {
      if (closed(err)) return;
      if (cancelled(err)) {
        setError("The passkey wasn't created. Try again, or use a password.");
      } else if (startAgain(err)) {
        // The link opens again until a way in is set up, so the next try starts a new set-up.
        setAccepted(false);
        setError("That took too long, so it was stopped. Try again.");
      } else setError(refusalOf(err));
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
        <input type="email" autoComplete="username" value={email} readOnly hidden />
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
            <Terms />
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
              Use a password
            </button>
            {error ? (
              <div className="hint danger" role="alert">
                {error}
              </div>
            ) : null}
            <Terms />
          </>
        )}
      </form>
    </>
  );
}

/** Agreeing goes with the button that creates the account, never on the sign-in. */
function Terms() {
  return (
    <p className="auth-terms">
      By continuing, you agree to the <Link href="/terms">Terms</Link> and confirm you have read the{" "}
      <Link href="/privacy">Privacy notice</Link>.
    </p>
  );
}
