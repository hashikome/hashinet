"use client";

import { passkeysSupported } from "@/lib/passkeys";
import { useSession } from "@/lib/session";
import { Attention, Button, ButtonLink, Head, Panel } from "../ui/ui";

/** The two ways to protect a sign-in, as one pair of actions: each opens in Settings › Sign-in. */
function ProtectChoices() {
  return (
    <div className="actions">
      <ButtonLink href="/account/sign-in?flow=authenticator" kind="primary">
        Set up an authenticator app
      </ButtonLink>
      {passkeysSupported() ? (
        <ButtonLink href="/account/sign-in?flow=passkey">Add a passkey</ButtonLink>
      ) : null}
    </div>
  );
}

/**
 * A password-only session can't be lifted in place: signing in again with the passkey (or the
 * authenticator) the person has makes a session that counts as protected.
 */
export function PasskeyAgain() {
  const { signOut } = useSession();
  return (
    <Button kind="primary" onClick={() => void signOut()}>
      Sign in again
    </Button>
  );
}

/**
 * What a session that may reach only Account and security sees instead of a page (ADR-0011, 9):
 * sign in with the passkey it has, or protect the sign-in first.
 */
export function ProtectGate() {
  const { me } = useSession();
  if (me.protection.passkeys > 0 || me.protection.authenticator) {
    return (
      <>
        <Head
          title="Sign in with your passkey"
          sub="A password alone reaches only Account and security"
        />
        <Panel title="One of these, then you can carry on">
          <p className="muted" style={{ marginBottom: 12 }}>
            Your sign-in is protected, so sign in again with your passkey, or your password and the
            authenticator app.
          </p>
          <div className="actions">
            <PasskeyAgain />
            <ButtonLink href="/account/sign-in?flow=authenticator">
              Set up an authenticator app
            </ButtonLink>
          </div>
        </Panel>
      </>
    );
  }
  return (
    <>
      <Head
        title="Protect your sign-in first"
        sub={
          me.active.scope === "platform"
            ? "Everyone on HashiNet's team does this before they start work"
            : "Your 7 days to get set up without it have ended"
        }
      />
      <Panel title="One of these, then you can start">
        <p className="muted" style={{ marginBottom: 12 }}>
          An authenticator app confirms each sign-in after your password; a passkey signs you in
          with one tap. Either one means a password alone can&apos;t get into your account.
        </p>
        <ProtectChoices />
      </Panel>
    </>
  );
}

/** Under the overview's title while an owner or manager gets set up without protection. */
export function ProtectNotice() {
  const { me } = useSession();
  const ends = me.protection.setupEndsAt;
  if (me.active.access !== "setup" || !ends) return null;
  const days = Math.max(1, Math.ceil((Date.parse(ends) - Date.now()) / 86_400_000));
  const left = `${days} ${days === 1 ? "day" : "days"} left to get set up; after that, only Account and security opens.`;
  // The accountant sells nothing, so what protection keeps safe for them is the books.
  if (me.active.role === "accountant") {
    return (
      <Attention title="Protect your sign-in" action={<ProtectChoices />}>
        Set up an authenticator app or add a passkey, so someone who gets hold of your password
        can&apos;t read the business&apos;s books. {left}
      </Attention>
    );
  }
  return (
    <Attention title="Protect your sign-in before you start serving" action={<ProtectChoices />}>
      Set up an authenticator app or add a passkey. Until then no venue goes live, so someone who
      gets hold of your password can&apos;t sell or change what guests get. {left}
    </Attention>
  );
}
