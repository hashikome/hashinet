"use client";

import type { BusinessDetail, IssueList } from "@hashinet/types";
import Link from "next/link";
import { use, useState } from "react";
import { PersonRow } from "@/components/people/person-row";
import { BusinessActions, ClosedNotice } from "@/components/platform/business-lifecycle";
import { AccessFact, ServiceAccessPanels } from "@/components/platform/service-access";
import { BusinessMark } from "@/components/ui/business-mark";
import { CopyText, Head, Panel, Pill, Table } from "@/components/ui/ui";
import { api } from "@/lib/api";
import { longDate } from "@/lib/dates";
import { issueTitle, venueStatus } from "@/lib/issues";
import { LoadFailed, useLoad } from "@/lib/load";
import { ROLE_NAME } from "@/lib/nav";
import { useCan, useSession } from "@/lib/session";

/**
 * A business as HashiNet's team sees it (prototype `business`): who it is and who owns it, what
 * needs someone there, its venues on their way to serving with their guests as counts, and its
 * owners and managers. What a business does inside itself is its own (ADR-0014).
 */
export default function BusinessPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { me } = useSession();
  const can = useCan();
  const data = useLoad("business", async () => {
    const [business, issues] = await Promise.all([
      api.get<BusinessDetail>(`/api/businesses/${id}`),
      can("issue.read") ? api.get<IssueList>(`/api/issues?status=open&businessId=${id}`) : null,
    ]);
    return { business, issues };
  }, [id, me.active.id]);
  const b = data.data?.business;
  const crumb = (
    <div className="crumb">
      <Link href="/businesses">Businesses</Link> /
    </div>
  );
  if (data.error) {
    return (
      <>
        {crumb}
        <LoadFailed error={data.error} retry={data.reload} />
      </>
    );
  }
  if (!data.data || !b) return crumb;
  const open = data.data.issues?.issues ?? [];

  return (
    <>
      {crumb}
      <Head
        title={b.name}
        sub={`${b.area}, ${b.region}`}
        actions={<BusinessActions b={b} onChanged={data.reload} />}
      />
      <aside className="profile-card">
        <div className="panel profile-body">
          <BusinessMark name={b.name} size={64} />
          <p>Joined {longDate(b.createdAt)}</p>
          <dl className="profile-list">
            <div>
              <dt>Owner</dt>
              <dd>
                {b.owner ? (
                  <>
                    {b.owner.name}
                    <span className="sub">
                      <CopyText text={b.owner.email} />
                      {b.owner.phone ? (
                        <>
                          {" · "}
                          <CopyText text={b.owner.phone} />
                        </>
                      ) : null}
                    </span>
                  </>
                ) : (
                  <span className="muted">Not accepted yet</span>
                )}
              </dd>
            </div>
            <div>
              <dt>Venues</dt>
              <dd>{b.venues.length}</dd>
            </div>
            <AccessFact access={b.serviceAccess} />
          </dl>
        </div>
      </aside>
      <ClosedNotice b={b} onChanged={data.reload} />
      {open.length ? (
        <Panel title={`Needs someone · ${open.length}`}>
          <Table
            cols={[["What"], ["Responsible"]]}
            rows={open.map((i) => ({
              key: i.id,
              href: `/issues/${i.id}`,
              cells: [
                <div className="name" key="t">
                  {issueTitle(i)}
                </div>,
                i.holder ? (i.mine ? "You" : i.holder.name) : "Nobody yet",
              ],
            }))}
          />
        </Panel>
      ) : null}
      <Panel title={`Venues · ${b.venues.length}`}>
        {b.venues.length ? (
          <Table
            cols={[
              ["Venue"],
              ["Status"],
              ["Routers", true],
              ["Online now", true],
              ["Mid-session", true],
            ]}
            rows={b.venues.map((v) => {
              const [state, kind] = venueStatus(v);
              return {
                key: v.id,
                href: `/venues/${v.id}/router`,
                cells: [
                  <div key="n">
                    <div className="name">{v.name}</div>
                    <div className="sub">
                      {v.area}, {v.region}
                    </div>
                  </div>,
                  <Pill key="s" kind={kind}>
                    {state}
                  </Pill>,
                  v.routers,
                  v.onlineNow,
                  v.midSession,
                ],
              };
            })}
          />
        ) : (
          <p className="muted empty">No venues yet.</p>
        )}
        <p className="muted small">
          Guests are counts here; their devices, codes and sessions are {b.name}&apos;s own.
        </p>
      </Panel>
      <ServiceAccessPanels
        businessId={b.id}
        name={b.name}
        access={b.serviceAccess}
        onChanged={data.reload}
      />
      <Owners people={b.people} />
    </>
  );
}

/** Who runs the business, as people's rows: the name and "role · email", opened to the facts. */
function Owners({ people }: { people: BusinessDetail["people"] }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Panel title="Owners and managers">
      <ul className="rows person-rows">
        {people.map((p) => (
          <PersonRow
            key={p.membershipId}
            id={p.membershipId}
            initial={p.name.charAt(0)}
            name={p.name}
            line={`${ROLE_NAME[p.role]} · ${p.email}`}
            mark={null}
            aside={null}
            columns={[
              {
                title: "",
                facts: [
                  ["Email", <CopyText key="e" text={p.email} />],
                  ["Role", ROLE_NAME[p.role]],
                  ["Venues", p.venues.length ? p.venues.join(", ") : "Every venue"],
                ],
              },
            ]}
            actions={null}
            open={open === p.membershipId}
            onToggle={() => setOpen(open === p.membershipId ? null : p.membershipId)}
          />
        ))}
      </ul>
    </Panel>
  );
}
