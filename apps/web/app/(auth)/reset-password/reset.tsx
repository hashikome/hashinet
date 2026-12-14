"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { AuthFrame } from "@/components/people/auth-frame";
import { OtpBoxes, otpComplete } from "@/components/ui/ui";
import { newPasswordProblem, PASSWORD_HINT } from "@/lib/passwords";
import { finish, refusalOf, signInStep } from "@/lib/sign-in";

/**
 * The page a reset link opens (prototype `reset`): its token is in the query, as auth's sign-in
 * service writes it, read once and then taken out of the address bar. Saving the password signs the
 * person in ("Save and sign in"); someone with an authenticator app gives its code first.
 */
export function ResetPassword() {
  const [token, setToken] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [totp, setTotp] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // Read once: the token then leaves the address bar, so it isn't kept in history or shared by
  // mistake (and React may run this effect twice in development).
  const read = useRef<string | null | false>(false);
  useEffect(() => {
    if (read.current === false) {
      read.current = new URLSearchParams(window.location.search).get("token");
      window.history.replaceState(null, "", window.location.pathname);
    }
    if (read.current) setToken(read.current);
    else setBroken(true);
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (totp) {
      if (!otpComplete(code)) return setError("Enter all 6 digits.");
    } else {
      const problem = newPasswordProblem(password);
      if (problem !== null) return setError(problem);
    }
    setBusy(true);
    try {
      const answer = totp
        ? await signInStep("totp", { code })
        : await signInStep("reset/complete", { token, password });
      if (finish(answer)) return;
      if (answer.step === "totp") {
        setTotp(true);
        setCode("");
      }
    } catch (err) {
      setError(refusalOf(err));
    } finally {
      setBusy(false);
    }
  }

  if (broken) {
    return (
      <AuthFrame>
        <h1>This link can&apos;t be used</h1>
        <p className="lead">
          Open the link from the email again, or ask for a new one from the sign-in page.
        </p>
        <a className="btn primary big" href="/sign-in">
          Sign in
        </a>
      </AuthFrame>
    );
  }
  if (token === null) return <AuthFrame>{null}</AuthFrame>;
  if (totp) {
    return (
      <AuthFrame>
        <h1>Confirm it&apos;s you</h1>
        <p className="lead">
          Your password is saved. Enter the 6-digit code your authenticator app shows for HashiNet.
        </p>
        <form className="form" noValidate onSubmit={submit}>
          <OtpBoxes
            label="Code from your authenticator app"
            hiddenLabel
            value={code}
            onChange={setCode}
            error={error}
          />
          <button className="btn primary big" type="submit" disabled={busy}>
            Sign in
          </button>
        </form>
      </AuthFrame>
    );
  }
  return (
    <AuthFrame>
      <h1>Choose a new password</h1>
      <form className="form" noValidate onSubmit={submit}>
        <div className="field">
          <label htmlFor="npw">New password</label>
          <input
            id="npw"
            className="input big"
            type="password"
            autoComplete="new-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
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
          Save and sign in
        </button>
      </form>
    </AuthFrame>
  );
}
