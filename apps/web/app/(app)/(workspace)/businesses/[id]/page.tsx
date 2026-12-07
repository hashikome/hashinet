"use client";

import type { BusinessDetail, IssueList } from "@hashinet/types";
import Link from "next/link";
import { use, useEffect, useState } from "react";
import { ResetSignInDialog } from "@/components/people/reset-sign-in";
import { AccessFact, ServiceAccessPanels } from "@/components/platform/service-access";
import { BusinessMark } from "@/components/ui/icons";
import { CopyText, Panel, Pill, Table, useToast } from "@/components/ui/ui";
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
  const toast = useToast();
  const [resetting, setResetting] = useState(false);
  const data = useLoad("business", async () => {
    const [business, issues] = await Promise.all([
      api.get<BusinessDetail>(`/api/businesses/${id}`),
      can("issue.read") ? api.get<IssueList>(`/api/issues?status=open&businessId=${id}`) : null,
    ]);
    return { business, issues };
  }, [id, me.active.id]);
  const b = data.data?.business;
  useEffect(() => {
    if (b) document.title = `${b.name} · HashiNet`;
  }, [b]);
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
  // The owner's membership, for support's sign-in reset.
  const ownerSeat = b.owner
    ? (b.people.find((p) => p.role === "owner" && p.email === b.owner?.email) ?? null)
    : null;

  return (
    <>
      {crumb}
      <aside className="profile-card">
        <div className="panel profile-body">
          <BusinessMark name={b.name} size={64} />
          <div>
            <h1>{b.name}</h1>
            <p className="profile-address">
              {b.area}, {b.region}
            </p>
            <p>Joined {longDate(b.createdAt)}</p>
          </div>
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
                    {ownerSeat && can("signin.reset") ? (
                      <span className="sub">
                        <button className="link" type="button" onClick={() => setResetting(true)}>
                          Reset sign-in
                        </button>
                      </span>
                    ) : null}
                    {resetting && ownerSeat ? (
                      <ResetSignInDialog
                        person={ownerSeat}
                        onClose={() => setResetting(false)}
                        onDone={(said) => {
                          setResetting(false);
                          toast(said);
                        }}
                      />
                    ) : null}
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
      <Panel title="Owners and managers">
        <Table
          cols={[["Name"], ["Role"], ["Venues"]]}
          rows={b.people.map((p) => ({
            key: p.membershipId,
            cells: [
              <div key="n">
                <div className="name">{p.name}</div>
                <div className="sub">
                  <CopyText text={p.email} />
                </div>
              </div>,
              ROLE_NAME[p.role],
              p.venues.length ? (
                p.venues.join(", ")
              ) : (
                <span className="muted" key="v">
                  Every venue
                </span>
              ),
            ],
          }))}
        />
      </Panel>
    </>
  );
}
