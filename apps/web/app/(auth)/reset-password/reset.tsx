"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { AuthFrame } from "@/components/people/auth-frame";
import { ShownPassword } from "@/components/people/shown-password";
import { OtpBoxes, otpComplete } from "@/components/ui/ui";
import { newPasswordProblem, PASSWORD_HINT } from "@/lib/passwords";
import { finish, linkRefused, refusalOf, resetFor, signInStep } from "@/lib/sign-in";

/**
 * The page a reset link opens (prototype `reset`): its token is in the query, as auth's sign-in
 * service writes it, read once and then taken out of the address bar. Saving the password signs the
 * person in ("Set password"); someone with an authenticator app gives its code first. The page
 * first asks which address the link is for, so the person sees it and a password manager saves the
 * new password under it; a link that is wrong or used up says so before anything is typed.
 */
export function ResetPassword() {
  const [token, setToken] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  const [unchecked, setUnchecked] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [totp, setTotp] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // Read once: the token then leaves the address bar, so it isn't kept in history or shared by
  // mistake (and React may run this effect twice in development).
  const read = useRef<string | null | false>(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on arrival
  useEffect(() => {
    if (read.current === false) {
      read.current = new URLSearchParams(window.location.search).get("token");
      window.history.replaceState(null, "", window.location.pathname);
    }
    check();
  }, []);

  function check() {
    const found = read.current;
    if (!found) return setBroken(true);
    setUnchecked("");
    resetFor(found)
      .then((address) => {
        setToken(found);
        setEmail(address);
      })
      .catch((err: unknown) => (linkRefused(err) ? setBroken(true) : setUnchecked(refusalOf(err))));
  }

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
      } else setError("Saving stopped partway. Ask for a new link from the sign-in page.");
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
  if (unchecked) {
    return (
      <AuthFrame>
        <h1>Your link can&apos;t be checked</h1>
        <p className="lead">{unchecked}</p>
        <button className="btn primary big" type="button" onClick={check}>
          Try again
        </button>
      </AuthFrame>
    );
  }
  if (token === null || email === null) return <AuthFrame>{null}</AuthFrame>;
  if (totp) {
    return (
      <AuthFrame>
        <h1>Enter your authenticator code</h1>
        <Who email={email} />
        <p className="lead">
          Your password is set. The 6-digit code your authenticator app shows for HashiNet.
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
      <h1>Choose a password</h1>
      <Who email={email} />
      <form className="form" noValidate onSubmit={submit}>
        <input type="hidden" name="username" autoComplete="username" value={email} readOnly />
        <div className="field">
          <label htmlFor="npw">Password</label>
          <ShownPassword
            id="npw"
            value={password}
            onChange={setPassword}
            invalid={error !== ""}
            describedBy={error ? "npw-hint npw-error" : "npw-hint"}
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
          Set password
        </button>
      </form>
    </AuthFrame>
  );
}

/** Who the link is for: the address on its own line, then Not you? to sign in as someone else. */
function Who({ email }: { email: string }) {
  return (
    <p className="auth-who">
      <b>{email}</b>
      <a className="link" href="/sign-in">
        Not you?
      </a>
    </p>
  );
}
