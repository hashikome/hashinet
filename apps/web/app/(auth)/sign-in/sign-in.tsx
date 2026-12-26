"use client";

import type { SignInAnswer } from "@hashinet/types";
import { useSearchParams } from "next/navigation";
import { type FormEvent, useState } from "react";
import { AuthFrame, SUPPORT_EMAIL } from "@/components/people/auth-frame";
import { KEY_ICON } from "@/components/people/key-icon";
import { ShownPassword } from "@/components/people/shown-password";
import { Icon } from "@/components/ui/icons";
import { OtpBoxes, otpComplete } from "@/components/ui/ui";
import { api } from "@/lib/api";
import { calendarDay, longDate } from "@/lib/dates";
import { cancelled, passkeyAssertion, passkeyOptionsOf, passkeysSupported } from "@/lib/passkeys";
import { newPasswordProblem, PASSWORD_HINT } from "@/lib/passwords";
import {
  AUTH_SUPPORT,
  CALLBACK_PROBLEMS,
  finish,
  refusalOf,
  signInStep,
  startAgain,
} from "@/lib/sign-in";

type Screen =
  | "email"
  | "method"
  | "password"
  | "sent"
  | "totp"
  | "confirm-email"
  | "change-password";

/**
 * Sign-in through auth's sign-in service (ADR-0019): an email, then a passkey or a password; someone
 * with an authenticator app gives its code after the password; a lost phone means a passkey, or
 * support (no recovery codes). A forgotten password is reset by an emailed link. There is no
 * sign-up: everyone arrives by invitation. No step says whether an address has an account. Each
 * screen is one of auth's steps; at `done` the browser goes to HashiNet's callback.
 */
export function SignIn() {
  const params = useSearchParams();
  const next = params.get("next");
  const invite = params.get("invite");
  const [screen, setScreen] = useState<Screen>("email");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState(CALLBACK_PROBLEMS[params.get("problem") ?? ""] ?? "");
  const [refusedPage, setRefusedPage] = useState(true);
  const [busy, setBusy] = useState(false);

  const go = (to: Screen) => {
    setError("");
    setCode("");
    setScreen(to);
  };

  /** Shows the screen for auth's next step, or goes on to HashiNet's callback at `done`. */
  async function follow(answer: SignInAnswer) {
    if (finish(answer)) return;
    if (answer.step === "totp") go("totp");
    else if (answer.step === "confirm-email") {
      // The address isn't confirmed yet: auth emails the code as the screen opens, and a refused
      // send is shown there.
      go("confirm-email");
      await signInStep("email/send-code");
    } else if (answer.step === "change-password") go("change-password");
    else if (answer.step === "choose") go("method");
    else {
      go("email");
      setError("Signing in stopped partway. Enter your email to start again.");
    }
  }

  /** Runs one step; a refusal is shown, and an attempt that ran out starts again at the email. */
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      if (startAgain(e)) {
        go("email");
        setError("That took too long, so it was stopped. Enter your email to start again.");
      } else if (!cancelled(e)) setError(refusalOf(e));
    } finally {
      setBusy(false);
    }
  }

  /** A new attempt for the address, at auth's first step for it. */
  const startFor = async (address: string) => {
    await signInStep("start", { next: safeNext(next), invite });
    await follow(await signInStep("identify", { email: address }));
  };

  const begin = (e: FormEvent) => {
    e.preventDefault();
    const address = email.trim().toLowerCase();
    setEmail(address);
    void run(() => startFor(address));
  };

  const byPasskey = () =>
    run(async () => {
      const options = passkeyOptionsOf(await signInStep("passkey/begin"));
      try {
        await follow(
          await signInStep("passkey/finish", { credential: await passkeyAssertion(options) }),
        );
      } catch (e) {
        if (cancelled(e)) {
          setError("No passkey for this email on this device. Use your password.");
          return;
        }
        throw e;
      }
    });

  const submitPassword = (e: FormEvent) => {
    e.preventDefault();
    if (!password) return setError("Enter your password.");
    void run(async () => {
      const answer = await signInStep("password", { password });
      setPassword("");
      await follow(answer);
    });
  };

  const submitTotp = (e: FormEvent) => {
    e.preventDefault();
    if (!otpComplete(code)) return setError("Enter all 6 digits.");
    void run(async () => await follow(await signInStep("totp", { code })));
  };

  const sendEmailCode = () =>
    run(async () => {
      await signInStep("email/send-code");
    });

  const submitEmailCode = (e: FormEvent) => {
    e.preventDefault();
    if (!otpComplete(code)) return setError("Enter all 6 digits.");
    void run(async () => await follow(await signInStep("email/confirm", { code })));
  };

  const submitNewPassword = (e: FormEvent) => {
    e.preventDefault();
    const problem = newPasswordProblem(password);
    if (problem !== null) return setError(problem);
    void run(async () => await follow(await signInStep("password/change", { password })));
  };

  /** Asks for a reset link; the answer is the same whether or not the address has an account. */
  const sendReset = () =>
    run(async () => {
      await api.post<{ expiresIn: number }>("/api/auth/reset/request", { email });
      setScreen("sent");
    });

  if (screen === "method") {
    return (
      <AuthFrame>
        <h1>Choose how to sign in</h1>
        <SigningInAs email={email} onChange={() => go("email")} />
        <p className="lead">
          No passkey on this device? Use your password, then your authenticator app if you have one.
        </p>
        {passkeysSupported() ? (
          <button className="btn primary big" type="button" onClick={byPasskey} disabled={busy}>
            {KEY_ICON}
            <span>Use your passkey</span>
          </button>
        ) : null}
        <button
          className={`btn ${passkeysSupported() ? "secondary" : "primary"} big`}
          type="button"
          onClick={() => go("password")}
          disabled={busy}
        >
          <span>Use your password</span>
        </button>
        {error ? (
          <p className="danger" role="alert">
            {error}
          </p>
        ) : null}
      </AuthFrame>
    );
  }

  if (screen === "password") {
    return (
      <AuthFrame>
        <Back onClick={() => go("method")} />
        <h1>Enter your password</h1>
        <SigningInAs email={email} onChange={() => go("email")} />
        <form className="form" noValidate onSubmit={submitPassword}>
          <div className="field">
            <label htmlFor="pw">Password</label>
            {/* The address goes with the password, so a password manager files them together. */}
            <input type="email" autoComplete="username" value={email} readOnly hidden />
            <input
              id="pw"
              className="input big"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "pw-error" : undefined}
            />
            {error ? (
              <div className="hint danger" id="pw-error" role="alert">
                {error}
              </div>
            ) : null}
            {/* Forgot already knows the email: the link is sent on the press. */}
            <button
              className="link auth-forgot"
              type="button"
              onClick={() => void sendReset()}
              disabled={busy}
            >
              Forgot password?
            </button>
          </div>
          <button className="btn primary big" type="submit" disabled={busy}>
            Sign in
          </button>
        </form>
      </AuthFrame>
    );
  }

  if (screen === "sent") {
    return (
      <AuthFrame>
        <Back onClick={() => go("password")} />
        <h1>Check your email</h1>
        <SigningInAs email={email} onChange={() => go("email")} />
        <p className="lead">
          If this email has a HashiNet account, a link to choose a password is on its way. It works
          for one hour.
        </p>
        <button
          className="btn secondary big"
          type="button"
          onClick={() => void sendReset()}
          disabled={busy}
        >
          Send it again
        </button>
        {error ? (
          <p className="danger" role="alert">
            {error}
          </p>
        ) : null}
        <p className="auth-terms auth-rule">
          No email? Check your spam folder.{" "}
          <button className="link" type="button" onClick={() => go("email")}>
            Back to sign in
          </button>
        </p>
      </AuthFrame>
    );
  }

  if (screen === "totp") {
    return (
      <AuthFrame>
        <h1>Enter your authenticator code</h1>
        <SigningInAs email={email} onChange={() => go("email")} />
        <p className="lead">The 6-digit code your authenticator app shows for HashiNet.</p>
        <form className="form" noValidate onSubmit={submitTotp}>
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
        <p className="auth-terms auth-rule">
          Lost your phone?{" "}
          <a className="link" href={AUTH_SUPPORT}>
            Contact support
          </a>
        </p>
      </AuthFrame>
    );
  }

  if (screen === "confirm-email") {
    return (
      <AuthFrame>
        <h1>Confirm your email</h1>
        <SigningInAs email={email} onChange={() => go("email")} />
        <p className="lead">
          We emailed a 6-digit code to this address, to make sure it&apos;s yours.
        </p>
        <form className="form" noValidate onSubmit={submitEmailCode}>
          <OtpBoxes
            label="Code from the email"
            hiddenLabel
            value={code}
            onChange={setCode}
            error={error}
          />
          <button className="btn primary big" type="submit" disabled={busy}>
            Continue
          </button>
        </form>
        <p className="auth-terms auth-rule">
          No email?{" "}
          <button
            className="link"
            type="button"
            onClick={() => void sendEmailCode()}
            disabled={busy}
          >
            Send another code
          </button>
        </p>
      </AuthFrame>
    );
  }

  if (screen === "change-password") {
    return (
      <AuthFrame>
        <h1>Choose a password</h1>
        <SigningInAs email={email} onChange={() => go("email")} />
        <p className="lead">Your password must be changed before you go on.</p>
        <form className="form" noValidate onSubmit={submitNewPassword}>
          <input type="email" autoComplete="username" value={email} readOnly hidden />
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

  // A deactivated or removed account is refused after its checks pass: a page of its own, not a form.
  const problem = params.get("problem");
  if (refusedPage && (problem === "deactivated" || problem === "removed")) {
    const on = params.get("on");
    return (
      <AuthFrame>
        <h1>You can&apos;t sign in to HashiNet</h1>
        <p className="lead">
          {problem === "deactivated"
            ? "HashiNet's team has deactivated your account. If you think that's a mistake, contact support."
            : on && /^\d{4}-\d{2}-\d{2}$/.test(on)
              ? `This account isn't on a HashiNet team any more, and it's deleted on ${longDate(calendarDay(on))}. To keep it, ask whoever invited you to invite you again before then.`
              : // Removed with no day left: the account is already deleted, so an invitation can't keep it.
                "This account isn't on a HashiNet team any more, and it has been deleted. If you think that's a mistake, contact support."}
        </p>
        <a
          className="btn primary big"
          href={`mailto:${SUPPORT_EMAIL}?subject=Help%20with%20HashiNet`}
        >
          Contact support
        </a>
        <p className="auth-terms auth-rule">
          <button className="link" type="button" onClick={() => setRefusedPage(false)}>
            Back to sign in
          </button>
        </p>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame>
      <h1>Sign in to HashiNet</h1>
      {invite ? <p className="lead">Sign in to accept your invitation.</p> : null}
      <form className="form" onSubmit={begin}>
        <div className="field">
          <label htmlFor="email">Email</label>
          <input
            id="email"
            className="input big"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-describedby={error ? "email-hint email-error" : "email-hint"}
          />
          <div className="hint" id="email-hint">
            The email you were invited with
          </div>
          {error ? (
            <div className="hint danger" id="email-error" role="alert">
              {error}
            </div>
          ) : null}
        </div>
        <button className="btn primary big" type="submit" disabled={busy}>
          Continue
        </button>
      </form>
      <details className="auth-help">
        <summary>Need help signing in?</summary>
        <p>
          <b>Use the email you were invited with.</b> There&apos;s no sign-up: HashiNet, or the
          owner of your business, adds you and sends an invitation.
        </p>
        <p>
          <b>Forgot your password?</b> Choose Use your password, then Forgot password? The link
          expires in one hour.
        </p>
        <p>
          <b>Lost your phone with the authenticator app?</b> Sign in with your passkey, and remove
          the app in Settings. No passkey?{" "}
          <a className="link" href={AUTH_SUPPORT}>
            Contact support
          </a>
          .
        </p>
        <p>
          <b>Lost every way in, or a new email?</b> Contact HashiNet&apos;s support.
        </p>
        <p>
          <a className="link" href={`mailto:${SUPPORT_EMAIL}?subject=Help%20signing%20in`}>
            Contact support
          </a>
        </p>
      </details>
    </AuthFrame>
  );
}

/** Back one step, only where Not you? doesn't reach: steps two or more in. */
function Back({ onClick }: { onClick: () => void }) {
  return (
    <button className="icon-back auth-back" type="button" aria-label="Back" onClick={onClick}>
      <Icon name="back" size={18} />
    </button>
  );
}

/** Every step after the email says who: the address on its own line, then Not you? back to the email. */
function SigningInAs({ email, onChange }: { email: string; onChange: () => void }) {
  return (
    <p className="auth-who">
      <b>{email}</b>
      <button className="link" type="button" onClick={onChange}>
        Not you?
      </button>
    </p>
  );
}

/**
 * Only a page on this site, so a crafted link can't send someone elsewhere after signing in. The
 * value is resolved as the browser would ("/\\evil.example" is another site), then its origin
 * compared; the API checks it again.
 */
function safeNext(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw, window.location.origin);
    if (url.origin !== window.location.origin) return null;
    // "/.//evil.example" resolves to the path "//evil.example", which a browser reads as another
    // site: the path keeps one leading slash.
    return `${url.pathname.replace(/^[/\\]+/, "/")}${url.search}`;
  } catch {
    return null;
  }
}
