"use client";

import type { MyPasskey, ProofAction, ProofRule } from "@hashinet/types";
import { type FormEvent, type ReactNode, useState } from "react";
import { StepDialog } from "@/components/ui/dialog";
import { Button, OtpBoxes, otpComplete } from "@/components/ui/ui";
import { api } from "@/lib/api";
import { cancelled, passkeysSupported, signInWithPasskey } from "@/lib/passkeys";

/** What a flow does, and so its title, its steps and the proof it asks for. */
export type Kind = "setup" | "replace" | "remove" | "passkey";

export type Step = "confirm" | "password" | "scan" | "add" | "try";

export interface Flow {
  kind: Kind;
  steps: Step[];
  step: Step;
  /** Fits its content: its steps don't hand work on, so it needn't hold the tallest one's size. */
  fit: boolean;
  /** The passkey a removal is for, or the one just added to try. */
  passkey?: MyPasskey;
  totpURI?: string;
  /** The person's password once given, for the changes Better Auth asks it for (ADR-0018, 6). */
  password: string | null;
  /** Why the password step is shown again: the last one given wasn't right. */
  passwordError: string | null;
}

/** The changes that ask for the password of someone who has one. */
export const ASKS_PASSWORD: ReadonlySet<Kind> = new Set(["setup", "replace"]);

const STEP_NAME: Record<Step, string> = {
  confirm: "Confirm it's you",
  password: "Your password",
  scan: "Scan and verify",
  add: "Add it",
  try: "Try it",
};

const TITLE: Record<Kind, string> = {
  setup: "Set up your authenticator app",
  replace: "Replace your authenticator app",
  remove: "Remove a passkey",
  passkey: "Add a passkey",
};

/** The change each flow makes, whose proof rule the API serves. */
export const ACTION: Record<Kind, ProofAction> = {
  setup: "add",
  passkey: "add",
  remove: "removePasskey",
  replace: "replaceAuthenticator",
};

/**
 * A change to how you sign in, as a dialog over the page: its name, one quiet line for where you are
 * in it, then the step. The × in its corner, a click outside or Escape closes it at any step; once the
 * old app has stopped working, it asks first.
 */
export function FlowCard({
  flow,
  onCancel,
  children,
}: {
  flow: Flow;
  onCancel: () => void;
  children: ReactNode;
}) {
  // Where closing costs something it asks first: a replacement's old app has already stopped working.
  const leave =
    flow.step === "scan" && flow.kind === "replace"
      ? {
          question: "Stop replacing your authenticator app?",
          why: "Your old app has already stopped working. Until you set up a new one, HashiNet asks you to protect your sign-in again.",
          stop: "Stop",
        }
      : null;
  return (
    <StepDialog
      title={TITLE[flow.kind]}
      step={{
        name: STEP_NAME[flow.step],
        at: flow.steps.indexOf(flow.step) + 1,
        of: flow.steps.length,
      }}
      leave={leave}
      fit={flow.fit}
      onClose={onCancel}
      className="acct-flow"
    >
      {children}
    </StepDialog>
  );
}

/**
 * Proof, from the factors this change accepts (the API's rule), strongest first: a passkey, then a
 * code from the app. Replacing the app offers no passkey: only the old app, and for a lost phone,
 * removing it (`onNeither`) with a passkey, or support.
 */
export function Confirm({
  rule,
  hasPasskey,
  hasAuthenticator,
  onProved,
  onNeither,
}: {
  rule: ProofRule;
  hasPasskey: boolean;
  hasAuthenticator: boolean;
  onProved: () => Promise<void>;
  onNeither: (() => void) | null;
}) {
  const byPasskey = rule.accepts.includes("passkey") && hasPasskey && passkeysSupported();
  const byApp = rule.accepts.includes("authenticator") && hasAuthenticator;
  const [code, setCode] = useState("");
  const [showApp, setShowApp] = useState(!byPasskey);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (attempt: () => Promise<unknown>, failed: string) => {
    setBusy(true);
    setError("");
    try {
      await attempt();
      await onProved();
    } catch (e) {
      if (!cancelled(e)) setError(failed);
    } finally {
      setBusy(false);
    }
  };
  const submitCode = (e: FormEvent) => {
    e.preventDefault();
    if (!otpComplete(code)) return setError("Enter all 6 digits.");
    void run(
      () => api.post("/api/auth/two-factor/verify-totp", { code }),
      "That code didn't work. Enter the one your app shows now.",
    );
  };
  const hours = Math.floor(rule.holdsMinutes / 60);
  return (
    <>
      <p className="muted">
        This changes how you sign in, so we check it&apos;s really you.
        {hours > 0 ? ` Changes like this won't ask again for ${hours} hours.` : ""}
      </p>
      {byPasskey ? (
        <div className="actions flow-primary">
          <Button
            kind="primary"
            busy={busy}
            onClick={() =>
              void run(() => signInWithPasskey(), "That passkey didn't confirm it. Try again.")
            }
          >
            Use your passkey
          </Button>
        </div>
      ) : null}
      {byApp && showApp ? (
        <form noValidate onSubmit={submitCode} className="tfa-verify">
          <OtpBoxes
            label={
              onNeither
                ? "Code from your current authenticator app"
                : "Code from your authenticator app"
            }
            value={code}
            onChange={setCode}
            error={error}
          />
          <Button kind={byPasskey ? "secondary" : "primary"} type="submit" busy={busy}>
            Continue
          </Button>
        </form>
      ) : null}
      {(byApp && !showApp) || onNeither ? (
        <div className="tfa-alt">
          {byApp && !showApp ? (
            <p>
              <button className="link" type="button" onClick={() => setShowApp(true)}>
                Use your authenticator app instead
              </button>
            </p>
          ) : null}
          {onNeither ? (
            <p>
              Lost your phone?{" "}
              <button className="link" type="button" onClick={onNeither}>
                Remove the authenticator app
              </button>
            </p>
          ) : null}
        </div>
      ) : null}
      {!(byApp && showApp) && error ? (
        <p className="danger" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}

/** The person's password, asked before a change Better Auth confirms with it. */
export function PasswordStep({
  error,
  busy,
  onPassword,
}: {
  error: string;
  busy: boolean;
  onPassword: (password: string) => void;
}) {
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState("");
  const shown = problem || error;
  return (
    <form
      className="form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!password) return setProblem("Enter your password.");
        setProblem("");
        onPassword(password);
      }}
    >
      <p className="muted">Enter your password to make this change.</p>
      <div className="field">
        <label htmlFor="flow-pw">Password</label>
        <input
          id="flow-pw"
          className="input"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-invalid={shown ? true : undefined}
          aria-describedby={shown ? "flow-pw-error" : undefined}
        />
        {shown ? (
          <div className="hint danger" id="flow-pw-error" role="alert">
            {shown}
          </div>
        ) : null}
      </div>
      <div className="actions">
        <Button kind="primary" type="submit" busy={busy}>
          Continue
        </Button>
      </div>
    </form>
  );
}
