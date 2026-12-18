"use client";

import { useState } from "react";
import { useStepUp } from "@/components/people/confirm-its-you";
import { Dialog } from "@/components/ui/dialog";
import { Button, Panel, SettingRow } from "@/components/ui/ui";
import { api, messageOf } from "@/lib/api";
import { useSession } from "@/lib/session";
import { useAccountFlow } from "./use-account-flow";

/**
 * Personal details (prototype `accountSections().profile`): the account's official name and its email,
 * as auth holds them and changed through it (ADR-0019), and leaving HashiNet.
 */
export default function ProfilePage() {
  const { me } = useSession();
  const { methods, dialog, start } = useAccountFlow();
  const [leaving, setLeaving] = useState(false);
  const owner = me.memberships.some((m) => m.role === "owner");
  const official =
    methods && (methods.givenName || methods.familyName)
      ? `${methods.givenName} ${methods.familyName}`.trim()
      : me.name;
  return (
    <>
      {dialog}
      <Panel title="Personal details">
        <ul className="rows">
          <SettingRow
            title="Name"
            sub={official}
            action={<Button onClick={() => start("name")}>Change</Button>}
          />
          <SettingRow
            title="Email"
            sub={`${me.email}. You sign in with it.`}
            action={<Button onClick={() => start("email")}>Change email</Button>}
          />
        </ul>
      </Panel>
      <Panel title="Leave HashiNet">
        <p className="muted">
          Deletes your account and sign-in.
          {owner ? " An owner hands the business to another owner first." : ""}
        </p>
        <Button kind="danger" onClick={() => setLeaving(true)}>
          Leave HashiNet
        </Button>
      </Panel>
      {leaving ? <Leave onClose={() => setLeaving(false)} /> : null}
    </>
  );
}

/**
 * Leave HashiNet (ADR-0020, 1): its own dialog first, then Confirm it's you on top when the API asks
 * (Paul, 17 December 2026). Signed out at once, deleted in 30 days unless they sign in and cancel.
 */
function Leave({ onClose }: { onClose: () => void }) {
  const { guard, overlay } = useStepUp();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Dialog label="Leave HashiNet" alert onClose={onClose}>
        <h2>Leave HashiNet</h2>
        <p className="muted">
          You&apos;re signed out, and your account and details are deleted in 30 days; until then,
          sign in to cancel. What you recorded keeps your name.
        </p>
        {error ? (
          <p className="danger" role="alert">
            {error}
          </p>
        ) : null}
        <div className="dialog-actions">
          <Button
            kind="danger"
            busy={busy}
            onClick={async () => {
              setBusy(true);
              setError("");
              await guard(
                async () => {
                  await api.post("/api/me/leave");
                  window.location.assign("/sign-in");
                },
                (e) => setError(messageOf(e)),
              );
              setBusy(false);
            }}
          >
            Leave HashiNet
          </Button>
          <Button data-cancel onClick={onClose}>
            Cancel
          </Button>
        </div>
      </Dialog>
      {overlay}
    </>
  );
}
