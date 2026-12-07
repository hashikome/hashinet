"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";
import { AuthFrame, SUPPORT_EMAIL } from "@/components/people/auth-frame";
import { OtpBoxes, otpComplete } from "@/components/ui/ui";
import { api, messageOf } from "@/lib/api";
import { cancelled, cancelPasskeyWait, passkeysSupported, signInWithPasskey } from "@/lib/passkeys";
import { passwordRefusal, signInWithPassword } from "@/lib/passwords";

type Step = "email" | "method" | "password" | "forgot" | "sent" | "totp" | "recover";

const KEY_ICON = (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.6}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <circle cx="8" cy="15" r="4" />
    <path d="M10.8 12.2L20 3M16 7l3 3M14 9l2 2" />
  </svg>
);

/**
 * Sign-in (ADR-0018, ADR-0011 9): an email, then a passkey or a password; someone with an
 * authenticator app gives its code after the password, or a recovery code instead. A forgotten
 * password is reset by an emailed link (`/reset-password`). There is no sign-up: everyone arrives by
 * invitation. No step says whether an address has an account.
 */
export function SignIn() {
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get("next");
  // A password just set with a link signed in up to the authenticator: its code comes next.
  const [step, setStep] = useState<Step>(params.get("confirm") === "1" ? "totp" : "email");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const done = () => router.replace(safeNext(next));

  // A passkey offered in the email field's suggestions signs in straight away.
  useEffect(() => {
    if (step !== "email" || !passkeysSupported()) return;
    let live = true;
    PublicKeyCredential.isConditionalMediationAvailable?.()
      .then((available) => (available && live ? signInWithPasskey({ autofill: true }) : null))
      .then((signed) => {
        if (signed !== null && live) router.replace(safeNext(next));
      })
      .catch(() => undefined);
    return () => {
      live = false;
      cancelPasskeyWait();
    };
  }, [step, router, next]);

  const go = (to: Step) => {
    setError("");
    setStep(to);
  };

  /** Asks for a reset link; the answer is the same whether or not the address has an account. */
  async function sendReset() {
    setBusy(true);
    setError("");
    try {
      await api.post("/api/auth/request-password-reset", { email });
      go("sent");
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function signInByPasskey() {
    setBusy(true);
    setError("");
    try {
      cancelPasskeyWait();
      await signInWithPasskey();
      done();
    } catch (e) {
      if (!cancelled(e)) {
        setError("No passkey for this email on this device. Use your password instead.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function submitPassword(e: FormEvent) {
    e.preventDefault();
    if (!password) return setError("Enter your password.");
    setBusy(true);
    setError("");
    try {
      const result = await signInWithPassword(email, password);
      setPassword("");
      if (result.twoFactorRedirect) {
        setCode("");
        go("totp");
      } else done();
    } catch (err) {
      setError(passwordRefusal(err));
    } finally {
      setBusy(false);
    }
  }

  async function submitTotp(e: FormEvent) {
    e.preventDefault();
    if (!otpComplete(code)) return setError("Enter all 6 digits.");
    setBusy(true);
    setError("");
    try {
      await api.post("/api/auth/two-factor/verify-totp", { code });
      done();
    } catch {
      setError("That code didn't work. Enter the one your app shows now.");
    } finally {
      setBusy(false);
    }
  }

  async function submitRecovery(e: FormEvent) {
    e.preventDefault();
    if (recovery.trim().length < 8) return setError("Enter one of your recovery codes.");
    setBusy(true);
    setError("");
    try {
      await api.post("/api/auth/two-factor/verify-backup-code", { code: recovery.trim() });
      done();
    } catch {
      setError("That recovery code didn't work. Each one works once.");
    } finally {
      setBusy(false);
    }
  }

  if (step === "method") {
    return (
      <AuthFrame>
        <h1>Choose how to sign in</h1>
        <SigningInAs email={email} onChange={() => go("email")} />
        {passkeysSupported() ? (
          <button
            className="btn primary big"
            type="button"
            onClick={signInByPasskey}
            disabled={busy}
          >
            {KEY_ICON}
            <span>Use a passkey</span>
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
        <p className="auth-terms auth-rule">
          No passkey on this device? Use your password, then your authenticator app or a recovery
          code.
        </p>
      </AuthFrame>
    );
  }

  if (step === "password") {
    return (
      <AuthFrame>
        <h1>Enter your password</h1>
        <SigningInAs email={email} onChange={() => go("email")} />
        <form className="form" noValidate onSubmit={submitPassword}>
          <div className="field">
            <div className="label-row">
              <label htmlFor="pw">Password</label>
              <button className="link" type="button" onClick={() => go("forgot")}>
                Forgot your password?
              </button>
            </div>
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
          </div>
          <button className="btn primary big" type="submit" disabled={busy}>
            Sign in
          </button>
        </form>
      </AuthFrame>
    );
  }

  if (step === "forgot") {
    return (
      <AuthFrame>
        <h1>Reset your password</h1>
        <p className="lead">
          We&apos;ll email a link to <b>{email}</b>. It works once, for one hour.
        </p>
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            void sendReset();
          }}
        >
          <button className="btn primary big" type="submit" disabled={busy}>
            Email me a link
          </button>
          {error ? (
            <p className="danger" role="alert">
              {error}
            </p>
          ) : null}
        </form>
        <p className="auth-terms auth-rule">
          <button className="link" type="button" onClick={() => go("password")}>
            Back to your password
          </button>
        </p>
      </AuthFrame>
    );
  }

  if (step === "sent") {
    return (
      <AuthFrame>
        <h1>Check your email</h1>
        <p className="lead">
          If <b>{email}</b> has a HashiNet account, a link to reset its password is on its way. It
          works for one hour.
        </p>
        <p className="auth-terms auth-rule">
          No email? Check your spam folder, or{" "}
          <button className="link" type="button" onClick={() => void sendReset()} disabled={busy}>
            send another
          </button>
          .
        </p>
        {error ? (
          <p className="danger" role="alert">
            {error}
          </p>
        ) : null}
        <p className="auth-terms">
          <button className="link" type="button" onClick={() => go("email")}>
            Back to sign in
          </button>
        </p>
      </AuthFrame>
    );
  }

  if (step === "totp") {
    return (
      <AuthFrame>
        <h1>Confirm it&apos;s you</h1>
        <p className="lead">Enter the 6-digit code your authenticator app shows for HashiNet.</p>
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
          <button className="link" type="button" onClick={() => go("recover")}>
            Use a recovery code
          </button>
          .
        </p>
      </AuthFrame>
    );
  }

  if (step === "recover") {
    return (
      <AuthFrame>
        <h1>Use a recovery code</h1>
        <p className="lead">
          Enter one of the codes you saved when you set up your authenticator app. It works once.
        </p>
        <form className="form" noValidate onSubmit={submitRecovery}>
          <div className="field">
            <label htmlFor="rc">Recovery code</label>
            <input
              id="rc"
              className="input big mono"
              autoComplete="off"
              spellCheck={false}
              value={recovery}
              onChange={(e) => setRecovery(e.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "rc-error" : undefined}
            />
            {error ? (
              <div className="hint danger" id="rc-error" role="alert">
                {error}
              </div>
            ) : null}
          </div>
          <button className="btn primary big" type="submit" disabled={busy}>
            Sign in
          </button>
        </form>
        <p className="auth-terms auth-rule">
          No codes either?{" "}
          <a className="link" href={`mailto:${SUPPORT_EMAIL}?subject=Help%20signing%20in`}>
            Contact support
          </a>{" "}
          to reset your sign-in once they&apos;ve confirmed it&apos;s you.
        </p>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame>
      <h1>Sign in to HashiNet</h1>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          setEmail((v) => v.trim().toLowerCase());
          go("method");
        }}
      >
        <div className="field">
          <label htmlFor="email">Email</label>
          <input
            id="email"
            className="input big"
            type="email"
            autoComplete="username webauthn"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-describedby="email-hint"
          />
          <div className="hint" id="email-hint">
            The email you were invited with
          </div>
        </div>
        <button className="btn primary big" type="submit">
          Continue
        </button>
      </form>
      <p className="auth-terms">
        By continuing, you agree to our <Link href="/terms">Terms of service</Link> and confirm you
        have read the <Link href="/privacy">Privacy notice</Link>.
      </p>
      <details className="auth-help">
        <summary>Need help signing in?</summary>
        <p>
          <b>Use the email you were invited with.</b> There&apos;s no sign-up: HashiNet, or the
          owner of your business, adds you and sends an invitation.
        </p>
        <p>
          <b>Forgot your password?</b> Choose Use your password, then Forgot your password? A link
          comes from hashinet@notify.hashikome.com and works for one hour.
        </p>
        <p>
          <b>New email, or lost your phone?</b> Use a recovery code, or contact HashiNet&apos;s
          support to reset your sign-in once they&apos;ve confirmed it&apos;s you.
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

function SigningInAs({ email, onChange }: { email: string; onChange: () => void }) {
  return (
    <p className="lead">
      Signing in as <b>{email}</b>.{" "}
      <button className="link" type="button" onClick={onChange}>
        Change
      </button>
    </p>
  );
}

/**
 * Only a page on this site, so a crafted link can't send someone elsewhere after signing in. The
 * value is resolved as the browser would ("/\\evil.example" is another site), then its origin compared.
 */
function safeNext(raw: string | null): string {
  if (!raw) return "/";
  try {
    const url = new URL(raw, window.location.origin);
    if (url.origin !== window.location.origin) return "/";
    // "/.//evil.example" resolves to the path "//evil.example", which a browser reads as another
    // site: the path keeps one leading slash.
    return `${url.pathname.replace(/^[/\\]+/, "/")}${url.search}${url.hash}`;
  } catch {
    return "/";
  }
}
