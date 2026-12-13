"use client";

import type { BusinessList, InvitationList } from "@hashinet/types";
import { type FormEvent, useState } from "react";
import { InvitationRows } from "@/components/people/invitation-rows";
import { InviteBusinessDialog } from "@/components/platform/invite-business";
import { Dialog } from "@/components/ui/dialog";
import { Button, CONDITION, Field, Head, Panel, Pill, Table, useToast } from "@/components/ui/ui";
import { ApiRequestError, api, messageOf } from "@/lib/api";
import { LoadFailed, useLoad } from "@/lib/load";
import { matchesSearch } from "@/lib/search";
import { useCan, useSession } from "@/lib/session";

/**
 * Businesses (prototype `businesses`): every business and whether it serves, each row opening its
 * page, and the invitations to start one that are not yet accepted.
 */
export default function BusinessesPage() {
  const { me } = useSession();
  const can = useCan();
  const toast = useToast();
  const [inviting, setInviting] = useState(false);
  const [search, setSearch] = useState("");
  const list = useLoad("businesses-and-invitations", async () => {
    const [b, i] = await Promise.all([
      api.get<BusinessList>("/api/businesses"),
      api.get<InvitationList>("/api/invitations/businesses"),
    ]);
    return { businesses: b.businesses, invitations: i.invitations };
  }, [me.active.id]);
  const mayInvite = can("business.invite");
  const businesses = (list.data?.businesses ?? []).filter((b) =>
    matchesSearch(search, b.name, b.owner?.name ?? null, b.owner?.email ?? null, b.region, b.area),
  );
  const venueCount = (list.data?.businesses ?? []).reduce((n, b) => n + b.venues.length, 0);

  const act = async (what: () => Promise<unknown>, done: string) => {
    try {
      await what();
      await list.reload();
      toast(done);
    } catch (e) {
      toast(messageOf(e));
    }
  };

  return (
    <>
      <Head
        title="Businesses"
        sub={
          list.data
            ? `${list.data.businesses.length} ${list.data.businesses.length === 1 ? "business" : "businesses"}, ${venueCount} ${venueCount === 1 ? "venue" : "venues"}`
            : "Every business on HashiNet"
        }
        actions={
          mayInvite ? (
            <Button kind="primary" icon="plus" onClick={() => setInviting(true)}>
              Invite a business
            </Button>
          ) : null
        }
      />
      {list.error ? <LoadFailed error={list.error} retry={list.reload} /> : null}
      {list.data?.invitations.length ? (
        <Panel title={`Invited to start a business · ${list.data.invitations.length}`}>
          <InvitationRows
            invitations={list.data.invitations}
            roleOf={() => "Owner of a new business"}
            base="/api/invitations"
            mayAct={mayInvite}
            act={act}
          />
        </Panel>
      ) : null}
      {list.data ? (
        <>
          <section className="panel">
            <form className="audit-filters" onSubmit={(e) => e.preventDefault()}>
              <div className="field grow">
                <label htmlFor="biz-q">Search</label>
                <input
                  id="biz-q"
                  className="input"
                  type="search"
                  placeholder="Name, owner or region"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </form>
          </section>
          <Panel
            title={`${businesses.length} ${businesses.length === 1 ? "business" : "businesses"}`}
          >
            {businesses.length ? (
              <Table
                cols={[
                  ["Business"],
                  ["Region"],
                  ["Area"],
                  ["Status"],
                  ["Venues", true],
                  ["Routers", true],
                ]}
                rows={businesses.map((b) => {
                  const [state, kind] = CONDITION[b.condition];
                  return {
                    key: b.id,
                    href: `/businesses/${b.id}`,
                    cells: [
                      <div key="n">
                        <div className="name">{b.name}</div>
                        <div className="sub">{b.owner?.name ?? "No owner yet"}</div>
                        {b.venues.length ? (
                          <div className="sub">{b.venues.map((v) => v.name).join(" · ")}</div>
                        ) : null}
                      </div>,
                      b.region,
                      b.area,
                      <Pill key="s" kind={kind}>
                        {state}
                      </Pill>,
                      b.venues.length,
                      b.venues.reduce((n, v) => n + v.routers, 0),
                    ],
                  };
                })}
              />
            ) : (
              <p className="muted empty">
                {list.data.businesses.length
                  ? "Nothing matches this search."
                  : "No businesses yet. Invite the first one."}
              </p>
            )}
          </Panel>
        </>
      ) : null}
      {inviting ? (
        <InviteBusinessDialog onClose={() => setInviting(false)} onSent={list.reload} />
      ) : null}
    </>
  );
}
