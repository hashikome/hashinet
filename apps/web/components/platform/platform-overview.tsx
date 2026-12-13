"use client";

import type { AuditList, BusinessStanding, IssueList, PlatformOverview } from "@hashinet/types";
import Link from "next/link";
import { useState } from "react";
import { ACCESS } from "@/components/platform/service-access";
import {
  Attention,
  Button,
  ButtonLink,
  Figs,
  Head,
  Panel,
  Pill,
  type PillKind,
  Table,
} from "@/components/ui/ui";
import { api } from "@/lib/api";
import { didOf, targetOf, whoOf } from "@/lib/audit";
import { clock, dayName, when } from "@/lib/dates";
import { issueTitle } from "@/lib/issues";
import { LoadFailed, useLoad } from "@/lib/load";
import { useCan, useSession } from "@/lib/session";
import { InviteBusinessDialog } from "./invite-business";

const STANDING: Record<BusinessStanding["kind"], (s: BusinessStanding) => [string, PillKind]> = {
  access: (s) => (s.kind === "access" ? ACCESS[s.access] : ["", "neutral"]),
  routers_down: (s) =>
    s.kind === "routers_down"
      ? [`${s.routers} ${s.routers === 1 ? "router" : "routers"} down`, "bad"]
      : ["", "neutral"],
  setting_up: () => ["Setting up", "wait"],
  serving: () => ["Serving", "ok"],
};

/**
 * The platform's Overview (prototype `platformOverview`), for its admin and managers: what needs
 * someone, how every business serves, the three to look at first, and what happened lately.
 */
export function PlatformOverviewPage() {
  const { me } = useSession();
  const can = useCan();
  const [inviting, setInviting] = useState(false);
  const load = useLoad("platform-overview", async () => {
    const [overview, issues, audit] = await Promise.all([
      api.get<PlatformOverview>("/api/businesses/overview"),
      api.get<IssueList>("/api/issues?status=open"),
      can("audit.read") ? api.get<AuditList>("/api/audit?limit=3") : null,
    ]);
    return { overview, issues: issues.issues, audit: audit?.entries ?? null };
  }, [me.active.id]);
  const head = (
    <Head
      title="Overview"
      sub={`HashiNet platform · ${dayName(new Date())}${load.at ? ` · updated ${clock(load.at)}` : ""}`}
      actions={
        can("business.invite") ? (
          <Button kind="primary" icon="plus" onClick={() => setInviting(true)}>
            Invite a business
          </Button>
        ) : null
      }
    />
  );
  if (load.error) {
    return (
      <>
        {head}
        <LoadFailed error={load.error} retry={load.reload} />
      </>
    );
  }
  if (!load.data) return head;
  const { overview: o, issues, audit } = load.data;
  const first = issues[0] ?? null;
  return (
    <>
      {head}
      {first ? (
        <Attention
          bad={issues.some((i) => i.kind === "router_offline")}
          title={issues.length === 1 ? issueTitle(first) : `${issues.length} issues`}
          action={
            <ButtonLink href={issues.length === 1 ? `/issues/${first.id}` : "/issues"}>
              {issues.length === 1 ? "Open issue" : "See issues"}
            </ButtonLink>
          }
        >
          {issues.slice(0, 3).map(issueTitle).join(" · ")}
          {issues.length > 3 ? ` · and ${issues.length - 3} more` : ""}
        </Attention>
      ) : null}
      <Figs
        items={[
          ["Devices online now", o.devicesOnline, "across all venues"],
          ["Businesses", o.businesses, `${o.businessesSettingUp} setting up`],
          ["Venues", o.venues, `${o.venuesServing} serving`],
          [
            "Routers online",
            o.routersOnline,
            o.routersDown ? `${o.routersDown} down` : "all serving",
          ],
        ]}
      />
      <Panel
        title={
          o.businesses > o.first.length
            ? `Businesses · ${o.first.length} of ${o.businesses}`
            : "Businesses"
        }
        right={
          <Link className="link" href="/businesses">
            All businesses
          </Link>
        }
      >
        {o.first.length ? (
          <Table
            cols={[
              ["Business"],
              ["Region"],
              ["Area"],
              ["Status"],
              ["Venues", true],
              ["Routers", true],
              ["Devices", true],
            ]}
            rows={o.first.map((b) => {
              const [label, kind] = STANDING[b.standing.kind](b.standing);
              return {
                key: b.id,
                href: `/businesses/${b.id}`,
                cells: [
                  <div key="n">
                    <div className="name">{b.name}</div>
                    <div className="sub">{b.ownerName ?? "No owner yet"}</div>
                  </div>,
                  b.region,
                  b.area,
                  <Pill key="s" kind={kind}>
                    {label}
                  </Pill>,
                  b.venues,
                  b.routers,
                  b.devicesOnline,
                ],
              };
            })}
          />
        ) : (
          <p className="muted empty">No businesses yet. Invite the first one.</p>
        )}
      </Panel>
      {audit ? (
        <Panel
          title="Recent activity"
          right={
            <Link className="link" href="/audit">
              Audit log
            </Link>
          }
        >
          {audit.length ? (
            <ul className="au-list">
              {audit.map((e) => (
                <li className="au-row" key={e.id}>
                  <Link className="au-line" href={`/audit/${e.id}`}>
                    <span className="au-s">
                      <b>{whoOf(e)}</b> {didOf(e)}
                      <span className="au-target"> · {targetOf(e)}</span>
                    </span>
                    <time className="au-t">{when(e.createdAt)}</time>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted empty">Nothing recorded yet.</p>
          )}
        </Panel>
      ) : null}
      {inviting ? (
        <InviteBusinessDialog onClose={() => setInviting(false)} onSent={load.reload} />
      ) : null}
    </>
  );
}
