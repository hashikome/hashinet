"use client";

import type { BusinessList, RouterCondition, RouterList } from "@hashinet/types";
import { useState } from "react";
import { CONDITION, type Column, Head, Panel, Pill, Table } from "@/components/ui/ui";
import { api } from "@/lib/api";
import { LoadFailed, useLoad } from "@/lib/load";
import { matchesSearch } from "@/lib/search";
import { useSession } from "@/lib/session";
import { useVenues } from "@/lib/venues";

/**
 * Routers (prototype `routers`): the platform's across every business, or a business's own, following
 * the menu's venue; only routers that exist, as a venue still waiting for one is in Issues and Venues.
 */
export default function RoutersPage() {
  const { me } = useSession();
  const { shown, business } = useVenues();
  const platform = me.active.scope === "platform";
  const [search, setSearch] = useState("");
  const [state, setState] = useState<RouterCondition | "">("");
  const data = useLoad("routers-and-businesses", async () => {
    const [r, b] = await Promise.all([
      api.get<RouterList>("/api/routers"),
      platform ? api.get<BusinessList>("/api/businesses") : null,
    ]);
    return { routers: r.routers, businesses: b?.businesses ?? [] };
  }, [me.active.id]);
  const businessOf = new Map(
    (data.data?.businesses ?? []).flatMap((b) => b.venues.map((v) => [v.id, b.name] as const)),
  );
  // A business sees the venues its menu picks; the platform, every router.
  // The platform's business picker, or a business's venue picker, narrows them.
  const businessIdOf = new Map(
    (data.data?.businesses ?? []).flatMap((b) => b.venues.map((v) => [v.id, b.id] as const)),
  );
  const all = (data.data?.routers ?? []).filter((r) =>
    platform
      ? business === "all" || businessIdOf.get(r.venueId) === business
      : shown.some((v) => v.id === r.venueId),
  );
  const acrossBusinesses = platform && business === "all";
  // The venue column where the scope spans venues, never because the rows happen to share one.
  const manyVenues = platform || shown.length > 1;
  const list = all.filter(
    (r) =>
      (!state || r.condition === state) &&
      matchesSearch(search, r.name, r.model, r.venueName, businessOf.get(r.venueId) ?? null),
  );
  const serving = all.filter((r) => r.condition === "serving").length;
  const down = all.filter((r) => r.condition !== "serving" && r.condition !== "setting-up").length;
  const states = [...new Set(all.map((r) => r.condition))];
  return (
    <>
      <Head
        title="Routers"
        sub={`${serving} serving${down ? `, ${down} not serving` : ""} · ${platform ? "every business" : shown.length === 1 && shown[0] ? shown[0].name : "your venues"}`}
      />
      {data.error ? <LoadFailed error={data.error} retry={data.reload} /> : null}
      {all.length ? (
        <section className="panel">
          <form className="audit-filters" onSubmit={(e) => e.preventDefault()}>
            <div className="field grow">
              <label htmlFor="rq">Search</label>
              <input
                id="rq"
                className="input"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            {states.length > 1 ? (
              <div className="field">
                <label htmlFor="rs">Status</label>
                <select
                  id="rs"
                  className="input"
                  value={state}
                  onChange={(e) => setState(e.target.value as RouterCondition | "")}
                >
                  <option value="">All statuses</option>
                  {states.map((c) => (
                    <option key={c} value={c}>
                      {CONDITION[c][0]}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
          </form>
        </section>
      ) : null}
      {data.data ? (
        <Panel title={`${list.length} ${list.length === 1 ? "router" : "routers"}`}>
          {list.length ? (
            <Table
              cols={[
                ["Router"],
                ["RouterOS"],
                ["Status"],
                ["Devices", true],
                ...(acrossBusinesses ? [["Business"] as Column] : []),
                ...(manyVenues ? [["Venue"] as Column] : []),
              ]}
              rows={list.map((r) => {
                const [label, kind] = CONDITION[r.condition];
                return {
                  key: r.id,
                  href: `/venues/${r.venueId}/router`,
                  cells: [
                    <div key="n">
                      <div className="name">{r.name}</div>
                      {r.model ? <div className="sub">{r.model}</div> : null}
                    </div>,
                    r.rosVersion ?? (
                      <span className="muted" key="o">
                        Not connected
                      </span>
                    ),
                    <Pill key="s" kind={kind}>
                      {label}
                    </Pill>,
                    r.connectedDevices,
                    ...(acrossBusinesses ? [businessOf.get(r.venueId) ?? ""] : []),
                    ...(manyVenues ? [r.venueName] : []),
                  ],
                };
              })}
            />
          ) : (
            <p className="muted empty">
              {all.length
                ? "Nothing matches these filters."
                : "No routers yet. HashiNet's team adds the first during a venue's setup."}
            </p>
          )}
        </Panel>
      ) : null}
    </>
  );
}
