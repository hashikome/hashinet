"use client";

import type { InvitationRecord } from "@hashinet/types";
import { Button } from "@/components/ui/ui";
import { api } from "@/lib/api";
import { shortDate, when } from "@/lib/dates";

/**
 * Invitations where the person will belong (prototype `invitesPanel`): a new business's owner on
 * Businesses, staff on Team, a business's members on People. Each row as ntumie's pending ones: an
 * initial, the email, "role · sent … · expires …" or "lapsed …", then Resend and a red Revoke, or Send
 * again for one that lapsed (listed 30 days). Accepted and revoked invitations aren't listed.
 */
export function InvitationRows({
  invitations,
  roleOf,
  base,
  mayAct,
  act,
}: {
  invitations: InvitationRecord[];
  /** What the person is invited as, in words. */
  roleOf: (inv: InvitationRecord) => string;
  /** The invitations' routes: HashiNet's businesses, or a team's. */
  base: "/api/invitations" | "/api/team/invitations";
  mayAct: boolean;
  act: (what: () => Promise<unknown>, done: string) => Promise<void>;
}) {
  return (
    <ul className="rows inv-rows">
      {invitations.map((inv) => {
        const waiting = inv.state === "waiting";
        return (
          <li className="inv-row" key={inv.id}>
            <span className="avatar" aria-hidden="true">
              {inv.email[0]?.toUpperCase()}
            </span>
            <div>
              <b>{inv.email}</b>
              <span className="sub">
                {roleOf(inv)} · sent {shortDate(inv.createdAt)}
                {inv.invitedBy ? ` by ${inv.invitedBy}` : ""} ·{" "}
                {waiting ? `expires ${when(inv.expiresAt)}` : `lapsed ${shortDate(inv.expiresAt)}`}
              </span>
            </div>
            {mayAct ? (
              <div className="actions row-actions">
                <Button
                  onClick={() =>
                    act(
                      () => api.post(`${base}/${inv.id}/resend`),
                      `A new link is on its way to ${inv.email}.`,
                    )
                  }
                >
                  {waiting ? "Resend" : "Send again"}
                </Button>
                {waiting ? (
                  <Button
                    kind="danger"
                    onClick={() =>
                      act(
                        () => api.delete(`${base}/${inv.id}`),
                        "Invitation revoked. Its link no longer works.",
                      )
                    }
                  >
                    Revoke
                  </Button>
                ) : null}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
