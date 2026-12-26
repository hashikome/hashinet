"use client";

import type { BusinessList } from "@hashinet/types";
import { useState } from "react";
import { type Column, Head, Panel, Pill, Table } from "@/components/ui/ui";
import { api } from "@/lib/api";
import { venueStatus } from "@/lib/issues";
import { LoadFailed, useLoad } from "@/lib/load";
import { matchesSearch } from "@/lib/search";
import { useSession } from "@/lib/session";
import { useVenues } from "@/lib/venues";
import { counted } from "@/lib/words";
import { BusinessVenues } from "./business-venues";

/** The platform's Venues across every business, or a business's own. */
export default function VenuesPage() {
  const { me } = useSession();
  return me.active.scope === "platform" ? <PlatformVenues /> : <BusinessVenues />;
}

/**
 * Venues across every business (prototype `venues`, the platform's): where each is on its way to
 * serving, its routers and its guests as counts. Each business edits its own.
 */
function PlatformVenues() {
  const { me } = useSession();
  const [search, setSearch] = useState("");
  // The menu's business picker narrows them (walkthrough finding 39); no picker of the page's own.
  const { business } = useVenues();
  const across = business === "all";
  const data = useLoad("businesses", () => api.get<BusinessList>("/api/businesses"), [
    me.active.id,
  ]);
  const all = (data.data?.businesses ?? []).flatMap((b) =>
    b.venues.map((v) => ({ ...v, business: { id: b.id, name: b.name } })),
  );
  const list = all.filter(
    (v) =>
      (across || v.business.id === business) &&
      matchesSearch(search, v.name, v.area, v.region, v.business.name),
  );
  return (
    <>
      <Head
        title="Venues"
        sub={`${counted(list.length, all.filter((v) => across || v.business.id === business).length, "venue")} · ${across ? "every business" : (all.find((v) => v.business.id === business)?.business.name ?? "one business")}. Each business edits its own.`}
      />
      {data.error ? <LoadFailed error={data.error} retry={data.reload} /> : null}
      <section className="panel">
        <form className="audit-filters" onSubmit={(e) => e.preventDefault()}>
          <div className="field grow">
            <label htmlFor="vq">Search</label>
            <input
              id="vq"
              className="input"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </form>
      </section>
      {data.data ? (
        <Panel>
          {list.length ? (
            <Table
              cols={[
                ["Venue"],
                ["Status"],
                ["Routers", true],
                ["Online now", true],
                ...(across ? [["Business"] as Column] : []),
              ]}
              rows={list.map((v) => {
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
                    ...(across ? [v.business.name] : []),
                  ],
                };
              })}
            />
          ) : (
            <p className="muted empty">
              {all.length ? "Nothing matches these filters." : "No venues yet."}
            </p>
          )}
        </Panel>
      ) : null}
    </>
  );
}
