"use client";

import { AlwaysDark } from "@/components/ui/always-dark";
import { longDate } from "@/lib/dates";
import { useSession } from "@/lib/session";
import { AuthFrame, SUPPORT_EMAIL } from "./auth-frame";

/**
 * A closed business's team reaches only this, and Account and security (ADR-0020, 4; prototype
 * `closedBizPage`): who closed it and when, the day it's deleted with its records, and for its owner
 * that HashiNet's team can restore it until then. Someone with another workspace can go to it.
 */
export function ClosedBusiness() {
  const { me, switchTo } = useSession();
  const business = me.active.business;
  const closed = business?.closed ?? null;
  if (business === null || closed === null) return null;
  const others = me.memberships.filter(
    (m) => m.id !== me.active.id && (m.business === null || m.business.closed === null),
  );
  return (
    <>
      <AlwaysDark />
      <AuthFrame>
        <h1>{business.name} is closed</h1>
        <p className="lead">
          {closed.byOwner ? `${closed.byOwner} closed it` : "HashiNet's team closed it"} on{" "}
          {longDate(closed.since)}. Its hotspots are off, and it&apos;s deleted with its records on{" "}
          {longDate(closed.deletesAt)}.
          {me.active.role === "owner"
            ? " Until then HashiNet's team can restore it, as it was."
            : ""}
        </p>
        <a
          className="btn primary big"
          href={`mailto:${SUPPORT_EMAIL}?subject=Help%20with%20HashiNet`}
        >
          Contact support
        </a>
        {others.map((m) => (
          <button
            key={m.id}
            className="btn secondary big"
            type="button"
            onClick={() => void switchTo(m.id)}
          >
            Go to {m.business?.name ?? "HashiNet's team"}
          </button>
        ))}
        <p className="auth-terms auth-rule">
          <a href="/account">Account and security</a>
        </p>
      </AuthFrame>
    </>
  );
}
