"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useState } from "react";
import { api } from "@/lib/api";
import { addPasskey, cancelled, passkeysSupported } from "@/lib/passkeys";
import {
  newPasswordProblem,
  PASSWORD_HINT,
  passwordRefusal,
  setPassword,
  setPasswordRefusal,
  signInWithPassword,
} from "@/lib/passwords";

/**
 * How an invited person will sign in, the end of every invitation (ADR-0018, 5): Create a passkey
 * first, or Use a password instead, which opens the password field in place. The invitation's link
 * proved the address, so its one-time token either signs the browser in to create the passkey, or
 * sets the first password; each withdraws the other.
 *
 * `token` gives that token: accepting first where acceptance happens on this screen (a team's
 * invitation, with its name above), null when the person already signs in, and false when it
 * couldn't (the caller shows why).
 */
export function ChooseSignIn({
  title,
  lead,
  email,
  children,
  submitWords,
  token,
}: {
  title: string;
  lead: ReactNode;
  email: string;
  /** Fields above the choice, if any. */
  children: ReactNode;
  /** The password path's button: "Save and sign in", or "Join the team". */
  submitWords: string;
  token: () => Promise<string | null | false>;
}) {
  const router = useRouter();
  const [usePassword, setUsePassword] = useState(!passkeysSupported());
  const [password, setValue] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // The passkey path's session, once made: a cancelled prompt tries again without the token.
  const [signedIn, setSignedIn] = useState(false);
  const [saved, setSaved] = useState(false);

  async function createPasskey() {
    const t = signedIn ? "" : await token();
    if (t === false || t === null) return;
    if (!signedIn) {
      await api.post("/api/auth/invitation/sign-in", { token: t });
      setSignedIn(true);
    }
    await addPasskey();
    router.replace("/");
  }

  async function choosePassword() {
    const problem = newPasswordProblem(password);
    if (problem !== null) return setError(problem);
    const t = saved ? "" : await token();
    if (t === false || t === null) return;
    try {
      // Once saved, a failed sign-in never asks to save it again: the token is spent.
      if (!saved) {
        await setPassword(t, password);
        setSaved(true);
      }
    } catch (err) {
      return setError(setPasswordRefusal(err));
    }
    try {
      const result = await signInWithPassword(email, password);
      router.replace(result.twoFactorRedirect ? "/sign-in?confirm=1" : "/");
    } catch (err) {
      setError(`Your password is saved. ${passwordRefusal(err)}`);
    }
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
          : setPasswordRefusal(err),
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
        <input type="email" autoComplete="username" value={email} readOnly hidden />
        {usePassword ? (
          <>
            <div className="field">
              <label htmlFor="ipw">{saved ? "Your new password" : "Choose a password"}</label>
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
                {PASSWORD_HINT} You can add a passkey later in Account and security.
              </div>
              {error ? (
                <div className="hint danger" id="ipw-error" role="alert">
                  {error}
                </div>
              ) : null}
            </div>
            <button className="btn primary big" type="submit" disabled={busy}>
              {saved ? "Sign in" : submitWords}
            </button>
          </>
        ) : (
          <>
            <button className="btn primary big" type="submit" disabled={busy}>
              {busy ? "Waiting for your device…" : "Create a passkey"}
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
