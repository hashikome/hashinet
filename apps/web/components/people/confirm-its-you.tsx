"use client";

import type { ConfirmWay, SignInAnswer } from "@hashinet/types";
import { createContext, type FormEvent, useContext, useEffect, useRef, useState } from "react";

/** On top of an action's dialog, the step offers Cancel beside its action (the prototype's step). */
const StepCancelContext = createContext<(() => void) | null>(null);
function StepCancel() {
  const cancel = useContext(StepCancelContext);
  return cancel ? (
    <Button data-cancel onClick={cancel}>
      Cancel
    </Button>
  ) : null;
}

import { Dialog, DialogClose } from "@/components/ui/dialog";
import { Button, OtpBoxes, otpComplete } from "@/components/ui/ui";
import { ApiRequestError, api } from "@/lib/api";
import { cancelled, passkeyAssertion, passkeyOptionsOf } from "@/lib/passkeys";
import { useSession } from "@/lib/session";
import { refusalOf } from "@/lib/sign-in";

const step = (path: string, body: unknown = {}) =>
  api.post<SignInAnswer>(`/api/me/sign-in/${path}`, body);

/** The API asks Confirm it's you again: the session's 10 minutes have passed. */
const confirmFirst = (e: unknown) => e instanceof ApiRequestError && e.code === "CONFIRM_REQUIRED";
/** Turning off the authenticator needs a passkey's Confirm it's you, whatever the sign-in proved. */
const needsPasskey = (e: unknown) => e instanceof ApiRequestError && e.code === "NEEDS_PASSKEY";

/**
 * Confirm it's you, as its own step: it offers what the service says the person holds, strongest first
 * (a passkey or the authenticator's code); someone with neither gives the password, then a code auth
 * emails. `passkeyOnly` is for turning off the authenticator, which only a passkey confirms.
 */
function ConfirmItsYou({
  email,
  passkeyOnly = false,
  notice = "",
  titled = true,
  autoStart = false,
  onConfirmed,
}: {
  email: string;
  passkeyOnly?: boolean;
  /** False inside a dialog whose own heading already says Confirm it's you. */
  titled?: boolean;
  /** Starts at once, on the way to confirm (on top of an action's dialog), with no step before it. */
  autoStart?: boolean;
  /** Why it's asked again, shown before it starts. */
  notice?: string;
  onConfirmed: () => void;
}) {
  const [answer, setAnswer] = useState<SignInAnswer | null>(null);
  const [how, setHow] = useState<ConfirmWay | null>(null);
  const [error, setError] = useState(notice);
  const [busy, setBusy] = useState(false);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      if (!cancelled(e)) setError(refusalOf(e));
    } finally {
      setBusy(false);
    }
  }
  const confirmed = (next: SignInAnswer) => {
    setAnswer(next);
    if (next.step === "confirmed") onConfirmed();
  };
  const start = () =>
    run(async () => {
      const started = await step("confirm/start");
      setAnswer(started);
      setHow(passkeyOnly ? "passkey" : (started.ways?.[0] ?? "password"));
    });
  const begun = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: it starts once, when it opens
  useEffect(() => {
    if (autoStart && !begun.current) {
      begun.current = true;
      void start();
    }
  }, []);

  return (
    <Confirm
      titled={titled}
      answer={answer}
      how={how}
      passkeyOnly={passkeyOnly}
      email={email}
      busy={busy}
      error={error}
      onStart={() => void start()}
      onHow={setHow}
      onPasskey={() =>
        run(async () => {
          const options = passkeyOptionsOf(await step("confirm/passkey/begin"));
          const credential = await passkeyAssertion(options);
          confirmed(await step("confirm/passkey/finish", { credential }));
        })
      }
      onCode={(code) =>
        run(async () => {
          const path = answer?.step === "email-code" ? "confirm/email/confirm" : "confirm/totp";
          confirmed(await step(path, { code }));
        })
      }
      onPassword={(password) =>
        run(async () => {
          const next = await step("confirm/password", { password });
          setHow(next.step === "totp" ? "totp" : "password");
          confirmed(next);
        })
      }
      onResend={() => run(async () => setAnswer(await step("confirm/email/send-code")))}
    />
  );
}

/**
 * Confirm it's you on top of an action's own dialog: the action
 * runs; when the API answers CONFIRM_REQUIRED, Confirm it's you opens above it, keeping what was typed,
 * and once confirmed the action runs again by itself. `guard` reports any other failure to `onError`.
 */
export function useStepUp() {
  const { me } = useSession();
  const [waiting, setWaiting] = useState<{
    work: () => Promise<void>;
    onError: (e: unknown) => void;
    passkeyOnly: boolean;
  } | null>(null);
  /** `passkeyOnly`: only a passkey confirms this action (turning off the authenticator). */
  const guard = async (
    work: () => Promise<void>,
    onError: (e: unknown) => void,
    passkeyOnly = false,
  ) => {
    try {
      await work();
    } catch (e) {
      if (confirmFirst(e) || needsPasskey(e)) {
        setWaiting({ work, onError, passkeyOnly: passkeyOnly || needsPasskey(e) });
      } else onError(e);
    }
  };
  const overlay = waiting ? (
    <StepCancelContext.Provider value={() => setWaiting(null)}>
      <Dialog label="Confirm it's you" className="acct-flow" onClose={() => setWaiting(null)}>
        <DialogClose onClose={() => setWaiting(null)} />
        <h2>Confirm it&apos;s you</h2>
        <ConfirmItsYou
          email={me.email}
          titled={false}
          autoStart
          passkeyOnly={waiting.passkeyOnly}
          onConfirmed={() => {
            const { work, onError, passkeyOnly } = waiting;
            setWaiting(null);
            void guard(work, onError, passkeyOnly);
          }}
        />
      </Dialog>
    </StepCancelContext.Provider>
  ) : null;
  return { guard, overlay };
}

/** Confirm it's you: the way offered first, and the others as links. */
function Confirm({
  titled,
  answer,
  how,
  passkeyOnly,
  email,
  busy,
  error,
  onStart,
  onHow,
  onPasskey,
  onCode,
  onPassword,
  onResend,
}: {
  titled: boolean;
  answer: SignInAnswer | null;
  how: ConfirmWay | null;
  passkeyOnly: boolean;
  email: string;
  busy: boolean;
  error: string;
  onStart: () => void;
  onHow: (way: ConfirmWay) => void;
  onPasskey: () => void;
  onCode: (code: string) => void;
  onPassword: (password: string) => void;
  onResend: () => void;
}) {
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  // On top of an action's dialog it starts by itself: nothing to show until it has, unless it failed.
  if (answer === null && !titled) {
    return error ? (
      <>
        <p className="danger" role="alert">
          {error}
        </p>
        <div className="dialog-actions">
          <Button kind="primary" busy={busy} onClick={onStart}>
            Try again
          </Button>
          <StepCancel />
        </div>
      </>
    ) : (
      <p className="muted">One moment…</p>
    );
  }
  if (answer === null) {
    return (
      <>
        {titled ? (
          <p className="acc-sub">
            <b>Confirm it&apos;s you</b>
          </p>
        ) : null}
        <p className="muted">This changes your account, so we check it&apos;s really you.</p>
        {error ? (
          <p className="danger" role="alert">
            {error}
          </p>
        ) : null}
        <div className="dialog-actions">
          <Button kind="primary" busy={busy} onClick={onStart}>
            Continue
          </Button>
          <StepCancel />
        </div>
      </>
    );
  }
  const ways: ConfirmWay[] = answer.ways ?? ["password"];
  // The password and the inbox never stand in for the authenticator: its holders use it or a passkey.
  const offered: ConfirmWay[] = passkeyOnly
    ? []
    : ways.includes("totp")
      ? ways
      : [...ways, "password"];
  const others = offered.filter((w, i, all) => w !== how && all.indexOf(w) === i);
  const label: Record<ConfirmWay, string> = {
    passkey: "Use your passkey instead",
    totp: "Use your authenticator app instead",
    password: "Use my password instead",
  };
  const submitCode = (e: FormEvent) => {
    e.preventDefault();
    if (otpComplete(code)) onCode(code);
  };
  const emailed = answer.step === "email-code";
  return (
    <>
      {titled ? (
        <p className="acc-sub">
          <b>Confirm it&apos;s you</b>
        </p>
      ) : null}
      {emailed || how === "totp" ? (
        <form noValidate onSubmit={submitCode} className="form">
          <p className="muted">
            {emailed
              ? `We emailed a six-digit code to ${email}. It works for 10 minutes.`
              : "Enter the six digits your app shows."}
          </p>
          <OtpBoxes
            label={emailed ? "Code from the email" : "Code from your authenticator app"}
            value={code}
            onChange={setCode}
            error={error}
          />
          {emailed ? (
            <p className="muted small">
              No email?{" "}
              <button className="link" type="button" onClick={onResend} disabled={busy}>
                Send another code
              </button>
            </p>
          ) : null}
          <div className="dialog-actions">
            <Button kind="primary" type="submit" busy={busy}>
              Confirm
            </Button>
            <StepCancel />
          </div>
        </form>
      ) : how === "passkey" ? (
        <>
          <p className="muted">
            {passkeyOnly
              ? "Turning off the authenticator app takes your passkey."
              : "Use your passkey to carry on."}
          </p>
          {error ? (
            <p className="danger" role="alert">
              {error}
            </p>
          ) : null}
          <div className="dialog-actions">
            <Button kind="primary" busy={busy} onClick={onPasskey}>
              Use your passkey
            </Button>
            <StepCancel />
          </div>
        </>
      ) : (
        <form
          className="form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (password) onPassword(password);
          }}
        >
          <p className="muted">Enter your password to carry on.</p>
          <div className="field">
            <label htmlFor="acc-pw">Password</label>
            <input
              id="acc-pw"
              className="input"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "acc-pw-error" : undefined}
            />
            {error ? (
              <div className="hint danger" id="acc-pw-error" role="alert">
                {error}
              </div>
            ) : null}
          </div>
          <div className="dialog-actions">
            <Button kind="primary" type="submit" busy={busy}>
              Continue
            </Button>
            <StepCancel />
          </div>
        </form>
      )}
      {!emailed && others.length ? (
        <div className="tfa-alt">
          {others.map((w) => (
            <p key={w}>
              <button className="link" type="button" onClick={() => onHow(w)}>
                {label[w]}
              </button>
            </p>
          ))}
        </div>
      ) : null}
    </>
  );
}
