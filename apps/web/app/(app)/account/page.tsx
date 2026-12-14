"use client";

import { Button, Panel, SettingRow } from "@/components/ui/ui";
import { useSession } from "@/lib/session";
import { useAccountFlow } from "./use-account-flow";

/**
 * Personal details (prototype `accountSections().profile`): the account's official name and its email,
 * as auth holds them and changed through it (ADR-0019), and leaving HashiNet.
 */
export default function ProfilePage() {
  const { me } = useSession();
  const { methods, dialog, start } = useAccountFlow();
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
        <Button kind="danger" onClick={() => start("leave")}>
          Leave HashiNet
        </Button>
      </Panel>
    </>
  );
}
