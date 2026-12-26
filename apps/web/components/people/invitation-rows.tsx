"use client";

import type { InvitationRecord } from "@hashinet/types";
import { useState } from "react";
import { PersonRow } from "@/components/people/person-row";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/ui";
import { api } from "@/lib/api";
import { shortDate } from "@/lib/dates";

/** When it runs out, or ran out: "Expires 2 Jan 2027", or in red "Expired …" or "Revoked …". */
function Ends({ inv }: { inv: InvitationRecord }) {
  if (inv.state === "waiting") return <>Expires {shortDate(inv.expiresAt)}</>;
  const [said, on] =
    inv.state === "revoked"
      ? ["Revoked", inv.revokedAt ?? inv.expiresAt]
      : ["Expired", inv.expiresAt];
  return (
    <span className="danger">
      {said} {shortDate(on)}
    </span>
  );
}

/**
 * Invitations where the person will belong (prototype `invitesPanel`): a new business's owner on
 * Businesses, staff on Team, a business's members on People. Rows that open like the people's: the
 * email, the role under it, and at the right when it expires (or, in red, when it expired or was
 * revoked). Opened: the role and what it does, when it was sent and by whom, its end; then Resend and
 * Revoke, or Resend alone for one that expired or was revoked (listed 30 days from that day).
 */
export function InvitationRows({
  invitations,
  roleOf,
  doesOf,
  base,
  mayAct,
  act,
}: {
  invitations: InvitationRecord[];
  /** What the person is invited as, in words, with where. */
  roleOf: (inv: InvitationRecord) => string;
  /** What that role does. */
  doesOf: (inv: InvitationRecord) => string;
  /** The invitations' routes: HashiNet's businesses, or a team's. */
  base: "/api/invitations" | "/api/team/invitations";
  mayAct: boolean;
  act: (what: () => Promise<unknown>, done: string) => Promise<void>;
}) {
  const [opened, setOpened] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<InvitationRecord | null>(null);
  return (
    <>
      <ul className="rows person-rows">
        {invitations.map((inv) => {
          const waiting = inv.state === "waiting";
          const ended =
            inv.state === "revoked"
              ? ["Revoked", inv.revokedAt ?? inv.expiresAt]
              : [waiting ? "Expires" : "Expired", inv.expiresAt];
          return (
            <PersonRow
              key={inv.id}
              id={inv.id}
              initial={inv.email.charAt(0)}
              name={inv.email}
              line={roleOf(inv)}
              mark={null}
              aside={
                <span className="inv-when">
                  <Ends inv={inv} />
                </span>
              }
              columns={[
                {
                  title: "",
                  facts: [
                    [
                      "Role",
                      <>
                        {roleOf(inv)}
                        <span className="sub">{doesOf(inv)}</span>
                      </>,
                    ],
                    [
                      "Sent",
                      `${shortDate(inv.createdAt)}${inv.invitedBy ? ` by ${inv.invitedBy}` : ""}`,
                    ],
                    [ended[0] ?? "Expires", shortDate(ended[1] ?? inv.expiresAt)],
                  ],
                },
              ]}
              actions={
                mayAct ? (
                  <div className="actions row-actions">
                    <Button
                      onClick={() =>
                        act(
                          () => api.post(`${base}/${inv.id}/resend`),
                          `A new link is on its way to ${inv.email}.`,
                        )
                      }
                    >
                      Resend
                    </Button>
                    {waiting ? (
                      <Button kind="danger" onClick={() => setRevoking(inv)}>
                        Revoke
                      </Button>
                    ) : null}
                  </div>
                ) : null
              }
              open={opened === inv.id}
              onToggle={() => setOpened(opened === inv.id ? null : inv.id)}
            />
          );
        })}
      </ul>
      {revoking ? (
        <Dialog
          label={`Revoke the invitation to ${revoking.email}`}
          alert
          onClose={() => setRevoking(null)}
        >
          <h2>Revoke the invitation to {revoking.email}?</h2>
          <p className="muted">
            Its link stops working straight away. It stays here 30 days, to be sent again.
          </p>
          <div className="dialog-actions">
            <Button
              kind="danger"
              onClick={async () => {
                const inv = revoking;
                setRevoking(null);
                await act(
                  () => api.delete(`${base}/${inv.id}`),
                  `Invitation to ${inv.email} revoked.`,
                );
              }}
            >
              Revoke
            </Button>
            <Button data-cancel onClick={() => setRevoking(null)}>
              Cancel
            </Button>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}
