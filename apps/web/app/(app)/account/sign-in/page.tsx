"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import { PasskeyAgain } from "@/components/people/protect";
import { Attention, Button, Panel, Pill, SettingRow } from "@/components/ui/ui";
import { longDate, todayIso } from "@/lib/dates";
import { passkeysSupported } from "@/lib/passkeys";
import { useSession } from "@/lib/session";
import { useAccountFlow } from "../use-account-flow";

/** "today", or the day it was. */
const usedOn = (at: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Dar_es_Salaam" }).format(new Date(at)) ===
  todayIso()
    ? "today"
    : longDate(at);

export default function SignInSettingsPage() {
  return (
    <Suspense>
      <SignInSettings />
    </Suspense>
  );
}

/**
 * How the person signs in (prototype `accountSections().signin`): passkeys, the password and the
 * authenticator app, held by auth and changed through it (ADR-0019); there are no recovery codes.
 * Each change opens in a dialog, Confirm it's you first unless the session may change its sign-in now.
 */
function SignInSettings() {
  const { me } = useSession();
  const params = useSearchParams();
  const { methods, dialog, start } = useAccountFlow();
  const { required } = me.protection;
  const keys = methods?.passkeys ?? [];
  const authenticator = methods?.authenticator ?? me.protection.authenticator;
  const password = methods?.password ?? { set: me.protection.password, changedAt: null };

  // Arriving from "Set up an authenticator app" or "Add a passkey" elsewhere opens the flow at once.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on arrival
  useEffect(() => {
    const flow = params.get("flow");
    if (flow === "authenticator" && !me.protection.authenticator) start("tfa");
    if (flow === "passkey" && passkeysSupported()) start("passkey");
  }, []);

  const noProtection = required && !authenticator && keys.length === 0;
  return (
    <>
      {dialog}
      {me.active.access === "account" ? (
        me.protection.passkeys > 0 || me.protection.authenticator ? (
          <Attention title="You signed in with your password alone" action={<PasskeyAgain />}>
            Sign in again with your passkey, or your password and the authenticator app, and the
            rest of HashiNet opens. A password alone reaches only this page.
          </Attention>
        ) : (
          <Attention title="Protect your sign-in first">
            Add a passkey or set up the authenticator app. Then the rest of HashiNet opens.
          </Attention>
        )
      ) : null}
      <Panel title="How you sign in">
        {required ? (
          <p className="muted settings-lead">Your role needs a passkey or the authenticator app.</p>
        ) : null}
        <ul className="rows">
          <SettingRow
            title={
              <>Passkeys {keys.length ? <Pill kind="ok">{`${keys.length} added`}</Pill> : null}</>
            }
            sub="Your fingerprint, face or device PIN, without your password."
            action={
              passkeysSupported() ? (
                <Button onClick={() => start("passkey")}>Add a passkey</Button>
              ) : null
            }
          />
          {keys.map((k) => (
            <SettingRow
              key={k.id}
              className="sub-row"
              title={k.name}
              sub={[
                k.addedAt ? `Added ${longDate(k.addedAt)}` : "Added",
                k.lastUsedAt ? `used ${usedOn(k.lastUsedAt)}` : "not used yet",
              ].join(" · ")}
              action={
                <Button kind="danger" onClick={() => start("pk-rm", { id: k.id, name: k.name })}>
                  Remove
                </Button>
              }
            />
          ))}
          <SettingRow
            title="Password"
            sub={
              password.set
                ? password.changedAt
                  ? `Set. Changed ${longDate(password.changedAt)}.`
                  : "Set."
                : "Not set. Your passkey signs you in; a password works where it can't."
            }
            action={
              <Button onClick={() => start("password")}>
                {password.set ? "Change password" : "Set a password"}
              </Button>
            }
          />
          <SettingRow
            title={
              <>
                Authenticator app{" "}
                <Pill kind={authenticator ? "ok" : noProtection ? "wait" : "neutral"}>
                  {authenticator ? "On" : noProtection ? "Not set up" : "Off"}
                </Pill>
              </>
            }
            sub={authenticator ? "Asked for after your password." : "A code after your password."}
            action={
              authenticator ? (
                <span className="actions">
                  <Button onClick={() => start("tfa-replace")}>Replace</Button>
                  <Button onClick={() => start("tfa-off")}>Turn off</Button>
                </span>
              ) : (
                <Button kind={noProtection ? "primary" : "secondary"} onClick={() => start("tfa")}>
                  Set up
                </Button>
              )
            }
          />
        </ul>
      </Panel>
    </>
  );
}
