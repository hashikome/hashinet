"use client";

import type { AuthenticatorSetup, SignInAnswer } from "@hashinet/types";
import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";
import { ConfirmItsYou, confirmFirst } from "@/components/people/confirm-its-you";
import { StepDialog } from "@/components/ui/dialog";
import { Button, CopyText, OtpBoxes, otpComplete } from "@/components/ui/ui";
import { ApiRequestError, api } from "@/lib/api";
import {
  alreadyOnDevice,
  cancelled,
  deviceName,
  passkeyCreation,
  passkeyOptionsOf,
} from "@/lib/passkeys";
import { newPasswordProblem, PASSWORD_HINT } from "@/lib/passwords";
import { AUTH_SUPPORT, refusalOf } from "@/lib/sign-in";

/** A change to the account, through auth's sign-in service (ADR-0019; prototype `account.js`). */
export type FlowKind =
  | "name"
  | "email"
  | "password"
  | "passkey"
  | "tfa"
  | "tfa-replace"
  | "tfa-off"
  | "pk-rm";

const FLOW_TITLE: Record<FlowKind, string> = {
  name: "Change your name",
  email: "Change your email",
  password: "Set a new password",
  passkey: "Add a passkey",
  tfa: "Set up the authenticator app",
  "tfa-replace": "Replace the authenticator app",
  "tfa-off": "Turn off the authenticator app",
  "pk-rm": "Remove a passkey",
};

/** Where a lost authenticator goes: auth's support checks it's the person, then removes the app. */

const SETTINGS = "/api/me/sign-in";

const step = (path: string, body: unknown = {}) =>
  api.post<SignInAnswer>(`${SETTINGS}/${path}`, body);
/** Turning off the authenticator needs a passkey's Confirm it's you, whatever the sign-in proved. */
const needsPasskey = (e: unknown) => e instanceof ApiRequestError && e.code === "NEEDS_PASSKEY";

/**
 * One change, as a dialog in steps: Confirm it's you first unless the session may change its sign-in
 * now (`fresh`: its sign-in's own 10 minutes, or a Confirm it's you just done), then the change.
 * Confirm it's you offers what the service says the person holds, strongest first: a passkey or the
 * authenticator's code; someone with neither gives the password, then a code auth emails. Replacing
 * the authenticator starts from the current app's code, which is the confirmation too.
 */
export function AccountFlow({
  kind,
  passkey,
  email,
  fresh,
  onClose,
  onDone,
}: {
  kind: FlowKind;
  /** The passkey a removal is for. */
  passkey: { id: string; name: string } | null;
  email: string;
  fresh: boolean;
  onClose: () => void;
  /** After the change: what to tell the person. */
  onDone: (said: string) => Promise<void>;
}) {
  const replacing = kind === "tfa-replace";
  const [at, setAt] = useState<"confirm" | "old" | "change">(
    replacing ? "old" : fresh ? "change" : "confirm",
  );
  const confirming = !fresh || replacing;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  /** The authenticator's new secret, once asked for. */
  const [setup, setSetup] = useState<AuthenticatorSetup | null>(null);

  /** Runs one call; a flow that let go confirms again, a refusal is shown, a cancel is quiet. */
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      if (confirmFirst(e) || needsPasskey(e)) {
        // Replacing starts again from the current app's code, which confirms it's them too.
        setAt(replacing ? "old" : "confirm");
        setError(
          needsPasskey(e)
            ? "Confirm it's you with your passkey to turn off the authenticator app."
            : "Confirm it's you again to make this change.",
        );
      } else if (alreadyOnDevice(e)) {
        setError(
          "This device already has a passkey for you. Use it, or add one on another device.",
        );
      } else if (!cancelled(e)) setError(refusalOf(e));
    } finally {
      setBusy(false);
    }
  }

  const total = confirming ? 2 : 1;
  const stepAt = at === "change" ? total : 1;

  return (
    <StepDialog
      title={FLOW_TITLE[kind]}
      step={total > 1 ? { at: stepAt, of: total } : null}
      onClose={onClose}
      className="acct-flow"
    >
      {at === "old" ? (
        <OldCode
          busy={busy}
          error={error}
          onCode={(code) =>
            run(async () => {
              // The current app's code confirms it's you, then stands for the old app at the switch.
              if (!fresh) {
                await step("confirm/start");
                await step("confirm/totp", { code });
              }
              // The new secret first: a refused code stays here, to be typed again.
              await scan(code);
              setAt("change");
            })
          }
        />
      ) : at === "confirm" ? (
        <ConfirmItsYou
          key={error}
          email={email}
          passkeyOnly={kind === "tfa-off"}
          notice={error}
          onConfirmed={() => {
            setError("");
            setAt("change");
          }}
        />
      ) : (
        <Change
          kind={kind}
          passkey={passkey}
          email={email}
          busy={busy}
          error={error}
          run={run}
          setup={setup}
          onSetup={setSetup}
          onDone={onDone}
        />
      )}
    </StepDialog>
  );

  /** The authenticator's new secret, after the current app's code (or none, setting one up). */
  async function scan(currentCode: string | null) {
    setSetup(
      await api.post<AuthenticatorSetup>(`${SETTINGS}/authenticator/begin`, { currentCode }),
    );
  }
}

/** Replacing the app: a code from the current one first; a lost app goes to a passkey or support. */
function OldCode({
  busy,
  error,
  onCode,
}: {
  busy: boolean;
  error: string;
  onCode: (code: string) => void;
}) {
  const [code, setCode] = useState("");
  return (
    <form
      className="form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (otpComplete(code)) onCode(code);
      }}
    >
      <p className="muted">Enter a code from your current app.</p>
      <OtpBoxes label="Code from your current app" value={code} onChange={setCode} error={error} />
      <p className="muted small">
        Lost your app? Turn it off with a passkey, or{" "}
        <a className="link" href={AUTH_SUPPORT}>
          contact support
        </a>
        .
      </p>
      <div className="dialog-actions">
        <Button kind="primary" type="submit" busy={busy}>
          Continue
        </Button>
      </div>
    </form>
  );
}

/** The change itself, once confirmed. */
function Change({
  kind,
  passkey,
  email,
  busy,
  error,
  run,
  setup,
  onSetup,
  onDone,
}: {
  kind: FlowKind;
  passkey: { id: string; name: string } | null;
  email: string;
  busy: boolean;
  error: string;
  run: (work: () => Promise<void>) => Promise<void>;
  setup: AuthenticatorSetup | null;
  onSetup: (setup: AuthenticatorSetup) => void;
  onDone: (said: string) => Promise<void>;
}) {
  const [given, setGiven] = useState("");
  const [family, setFamily] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState("");
  const told = (what: string) => `${what}. We've emailed ${email} to say so.`;
  const shown = problem || error;
  const actions = (label: string, onClick: () => void, danger = false) => (
    <div className="dialog-actions">
      <Button kind={danger ? "danger" : "primary"} busy={busy} onClick={onClick}>
        {label}
      </Button>
    </div>
  );
  const failure = shown ? (
    <p className="danger" role="alert">
      {shown}
    </p>
  ) : null;

  if (kind === "name") {
    return (
      <form
        className="form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!given.trim() || !family.trim()) return setProblem("Enter your first and last name.");
          setProblem("");
          void run(async () => {
            await api.put(`${SETTINGS}/name`, { givenName: given, familyName: family });
            await onDone(told("Name saved"));
          });
        }}
      >
        <div className="field">
          <label htmlFor="acc-given">First name</label>
          <input
            id="acc-given"
            className="input"
            autoComplete="given-name"
            value={given}
            onChange={(e) => setGiven(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="acc-family">Last name</label>
          <input
            id="acc-family"
            className="input"
            autoComplete="family-name"
            value={family}
            onChange={(e) => setFamily(e.target.value)}
          />
        </div>
        <p className="muted small">Your official name, as on your ID.</p>
        {failure}
        <div className="dialog-actions">
          <Button kind="primary" type="submit" busy={busy}>
            Save
          </Button>
        </div>
      </form>
    );
  }

  if (kind === "email") {
    if (sentTo === null) {
      return (
        <form
          className="form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail.trim())) {
              return setProblem("Enter an email address.");
            }
            setProblem("");
            void run(async () => {
              await api.post(`${SETTINGS}/email`, { newEmail });
              setSentTo(newEmail.trim().toLowerCase());
            });
          }}
        >
          <p className="muted">
            We&apos;ll send a code to the new address. {email} is told once it changes.
          </p>
          <div className="field">
            <label htmlFor="acc-new">New email address</label>
            <input
              id="acc-new"
              className="input"
              type="email"
              autoComplete="email"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
            />
          </div>
          {failure}
          <div className="dialog-actions">
            <Button kind="primary" type="submit" busy={busy}>
              Send the code
            </Button>
          </div>
        </form>
      );
    }
    return (
      <form
        className="form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!otpComplete(code)) return;
          void run(async () => {
            await api.post(`${SETTINGS}/email/confirm`, { code });
            await onDone(`Email changed to ${sentTo}. We've told ${email}.`);
          });
        }}
      >
        <p className="muted">Enter the six digits we sent to {sentTo}.</p>
        <OtpBoxes label="Code from the email" value={code} onChange={setCode} error={shown} />
        <div className="dialog-actions">
          <Button kind="primary" type="submit" busy={busy}>
            Change email
          </Button>
        </div>
      </form>
    );
  }

  if (kind === "password") {
    return (
      <form
        className="form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const wrong = newPasswordProblem(password);
          if (wrong !== null) return setProblem(wrong);
          setProblem("");
          void run(async () => {
            await api.put(`${SETTINGS}/password`, { password });
            await onDone(told("Password set"));
          });
        }}
      >
        <input type="email" autoComplete="username" value={email} readOnly hidden />
        <div className="field">
          <label htmlFor="acc-new-pw">New password</label>
          <input
            id="acc-new-pw"
            className="input"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-describedby="acc-new-pw-hint"
          />
          <div className="hint" id="acc-new-pw-hint">
            {PASSWORD_HINT}
          </div>
        </div>
        {failure}
        <div className="dialog-actions">
          <Button kind="primary" type="submit" busy={busy}>
            Set password
          </Button>
        </div>
      </form>
    );
  }

  if (kind === "passkey") {
    return (
      <>
        <p className="muted">
          Sign in with this device&apos;s fingerprint, face or PIN, without your password. Your
          device or password manager asks to save it; it&apos;s named for this device.
        </p>
        {failure}
        {actions("Add the passkey", () =>
          run(async () => {
            const options = passkeyOptionsOf(await step("passkeys/begin"));
            const credential = await passkeyCreation(options);
            await api.post(`${SETTINGS}/passkeys/finish`, { credential, name: deviceName() });
            await onDone(told("Passkey added"));
          }),
        )}
      </>
    );
  }

  if (kind === "tfa" || kind === "tfa-replace") {
    if (setup === null) {
      return (
        <>
          <p className="muted">
            Set up HashiNet in an authenticator app such as Google Authenticator, Microsoft
            Authenticator or 1Password.
          </p>
          {failure}
          {actions("Continue", () =>
            run(async () =>
              onSetup(
                await api.post<AuthenticatorSetup>(`${SETTINGS}/authenticator/begin`, {
                  currentCode: null,
                }),
              ),
            ),
          )}
        </>
      );
    }
    return (
      <Scan
        uri={setup.uri}
        secret={setup.secret}
        busy={busy}
        error={shown}
        replacing={kind === "tfa-replace"}
        onCode={(entered) =>
          run(async () => {
            await api.post(`${SETTINGS}/authenticator/finish`, { code: entered });
            await onDone(
              told(
                kind === "tfa-replace" ? "Authenticator replaced" : "Authenticator app turned on",
              ),
            );
          })
        }
      />
    );
  }

  if (kind === "tfa-off") {
    return (
      <>
        <p className="muted">
          Your password alone then reaches only Account and security, unless a passkey protects your
          sign-in.
        </p>
        {failure}
        {/* Neutral, never red: it can be turned on again. */}
        {actions("Turn off", () =>
          run(async () => {
            await api.delete(`${SETTINGS}/authenticator`);
            await onDone(told("Authenticator app turned off"));
          }),
        )}
      </>
    );
  }

  if (kind === "pk-rm" && passkey) {
    return (
      <>
        <p className="muted">
          <b>{passkey.name}</b> stops signing you in. Your device keeps its copy: delete it there
          too.
        </p>
        {failure}
        {actions(
          "Remove passkey",
          () =>
            run(async () => {
              await api.delete(`${SETTINGS}/passkeys/${encodeURIComponent(passkey.id)}`);
              await onDone(told(`Passkey ${passkey.name} removed`));
            }),
          true,
        )}
      </>
    );
  }

  return null;
}

/** The new secret as a QR code and a setup key, then its first code to turn it on. */
function Scan({
  uri,
  secret,
  busy,
  error,
  replacing,
  onCode,
}: {
  uri: string;
  secret: string;
  busy: boolean;
  error: string;
  replacing: boolean;
  onCode: (code: string) => void;
}) {
  const [code, setCode] = useState("");
  const [showKey, setShowKey] = useState(false);
  const key = secret.replace(/(.{4})/g, "$1 ").trim();
  return (
    <div className="tfa-setup">
      <div className="tfa-qr">
        <QRCodeSVG
          value={uri}
          size={168}
          marginSize={2}
          title="QR code for your authenticator app"
        />
      </div>
      <form
        noValidate
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (otpComplete(code)) onCode(code);
        }}
      >
        <p className="muted">
          <span className="on-wide">Scan it with your authenticator app</span>
          <span className="on-phone">Add HashiNet to your authenticator app</span>, then enter the
          code it shows.
          {replacing ? " Your old app has stopped working; this one replaces it." : ""}
        </p>
        <a className="btn secondary on-phone" href={uri}>
          Open in your authenticator app
        </a>
        {showKey ? (
          <div className="as-keybox">
            <span className="lbl">AuthenticatorSetup key</span>
            <div className="key">
              <CopyText text={secret} label={key} />
            </div>
            <p className="muted">In your app, choose to enter a setup key, and pick time-based.</p>
          </div>
        ) : (
          <p className="as-key">
            <button className="link" type="button" onClick={() => setShowKey(true)}>
              Can&apos;t scan it? Use a setup key instead
            </button>
          </p>
        )}
        <div className="tfa-verify">
          <OtpBoxes
            label="6-digit code from the app"
            value={code}
            onChange={setCode}
            error={error}
          />
          <Button kind="primary" type="submit" busy={busy}>
            {replacing ? "Replace" : "Turn on"}
          </Button>
        </div>
      </form>
    </div>
  );
}
