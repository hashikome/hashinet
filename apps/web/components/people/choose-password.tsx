"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useState } from "react";
import {
  newPasswordProblem,
  PASSWORD_HINT,
  passwordRefusal,
  setPassword,
  setPasswordRefusal,
  signInWithPassword,
} from "@/lib/passwords";

/**
 * Choosing a password with a one-time token (a reset link, or an accepted invitation), then signing in
 * with it (ADR-0018). Someone with an authenticator app confirms it's them next, on the sign-in page,
 * so setting a password never skips it.
 */
export function ChoosePassword({
  token,
  email,
  title,
  lead,
  after,
}: {
  token: string;
  email: string;
  title: string;
  lead: ReactNode;
  /** Small print under the form; null for none. */
  after: ReactNode | null;
}) {
  const router = useRouter();
  const [password, setValue] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const problem = newPasswordProblem(password);
    if (problem !== null) return setError(problem);
    setBusy(true);
    setError("");
    try {
      // Once saved, a failed sign-in never asks to save it again: the token is spent.
      if (!saved) {
        await setPassword(token, password);
        setSaved(true);
      }
    } catch (err) {
      setBusy(false);
      return setError(setPasswordRefusal(err));
    }
    try {
      const result = await signInWithPassword(email, password);
      router.replace(result.twoFactorRedirect ? "/sign-in?confirm=1" : "/");
    } catch (err) {
      setError(`Your password is saved. ${passwordRefusal(err)}`);
      setBusy(false);
    }
  }

  return (
    <>
      <h1>{title}</h1>
      <p className="lead">{lead}</p>
      <form className="form" noValidate onSubmit={submit}>
        {/* The address goes with the password, so a password manager files them together. */}
        <input type="email" autoComplete="username" value={email} readOnly hidden />
        <div className="field">
          <label htmlFor="npw">{saved ? "Your new password" : "New password"}</label>
          <input
            id="npw"
            className="input big"
            type="password"
            autoComplete="new-password"
            required
            value={password}
            onChange={(e) => setValue(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "npw-hint npw-error" : "npw-hint"}
          />
          <div className="hint" id="npw-hint">
            {PASSWORD_HINT}
          </div>
          {error ? (
            <div className="hint danger" id="npw-error" role="alert">
              {error}
            </div>
          ) : null}
        </div>
        <button className="btn primary big" type="submit" disabled={busy}>
          {saved ? "Sign in" : "Save and sign in"}
        </button>
      </form>
      {after === null ? null : <p className="auth-terms auth-rule">{after}</p>}
    </>
  );
}
