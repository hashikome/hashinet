"use client";

import type { LeaveState, UncountedCash } from "@hashinet/types";
import { useState } from "react";
import { useStepUp } from "@/components/people/confirm-its-you";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { Button, Panel, SettingRow, useToast } from "@/components/ui/ui";
import { api, messageOf } from "@/lib/api";
import { longDate } from "@/lib/dates";
import { tsh } from "@/lib/money";
import { useSession } from "@/lib/session";
import { useAccountFlow } from "./use-account-flow";

/**
 * Personal details (prototype `accountSections().profile`): the account's official name and its email,
 * as auth holds them and changed through it (ADR-0019), and leaving HashiNet.
 */
export default function ProfilePage() {
  const { me } = useSession();
  const { methods, dialog, start } = useAccountFlow();
  const [leaving, setLeaving] = useState<LeaveState | null>(null);
  const toast = useToast();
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
          Signs you out. Your account and details are deleted 30 days later; sign in before then to
          cancel.
          {owner
            ? " The only owner can't leave: HashiNet's team hands the business to another member, or the owner closes it, first."
            : ""}
        </p>
        <Button
          kind="danger"
          onClick={async () => {
            // The only owner, or the admin, hears why not when they press it (the prototype's refusal).
            try {
              setLeaving(await api.get<LeaveState>("/api/me/leave"));
            } catch (e) {
              toast(messageOf(e));
            }
          }}
        >
          Leave HashiNet
        </Button>
      </Panel>
      {leaving?.refused ? (
        <Dialog label="Leave HashiNet" onClose={() => setLeaving(null)}>
          <DialogClose onClose={() => setLeaving(null)} />
          <h2>Leave HashiNet</h2>
          <p className="muted">{leaving.refused}</p>
          <div className="dialog-actions">
            <Button kind="primary" onClick={() => setLeaving(null)}>
              Close
            </Button>
          </div>
        </Dialog>
      ) : leaving ? (
        <Leave uncounted={leaving.uncounted} onClose={() => setLeaving(null)} />
      ) : null}
    </>
  );
}

/**
 * Leave HashiNet (ADR-0020, 1): its own dialog first, then Confirm it's you on top when the API asks.
 * Signed out at once, deleted on its day unless they sign in and cancel; cash handed to them and not
 * counted goes back to its givers then.
 */
function Leave({ uncounted, onClose }: { uncounted: UncountedCash[]; onClose: () => void }) {
  const { me } = useSession();
  const { guard, overlay } = useStepUp();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Dialog label="Leave HashiNet" alert onClose={onClose}>
        <h2>Leave HashiNet</h2>
        <p className="muted">
          You&apos;re signed out, and your account and details are deleted on{" "}
          {longDate(me.deletesIfNow)}; until then, sign in to cancel. What you recorded keeps your
          name.
        </p>
        {uncounted.map((h) => (
          <p key={h.handoverId} className="callout">
            {tsh(h.amountTsh)} handed to you by {h.from.split(" ")[0]} isn&apos;t counted yet: it
            goes back to {h.from.split(" ")[0]} now, even if you cancel.
          </p>
        ))}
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
