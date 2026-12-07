"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useState } from "react";
import { newPasswordProblem, PASSWORD_HINT, saveAndSignIn } from "@/lib/passwords";

/**
 * Choosing a password with a reset link's one-time token, then signing in
 * with it (ADR-0018). Someone with an authenticator app confirms it's them next, on the sign-in page,
 * so setting a password never skips it.
 */
export function ChoosePassword({
  token,
  email,
  title,
  lead,
}: {
  token: string;
  email: string;
  title: string;
  lead: ReactNode;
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
    const done = await saveAndSignIn(token, email, password, saved, () => setSaved(true));
    if ("to" in done) return router.replace(done.to);
    setError(done.problem);
    setBusy(false);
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
    </>
  );
}
