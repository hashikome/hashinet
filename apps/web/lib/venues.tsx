"use client";

import type { BusinessList, VenueList, VenueRecord } from "@hashinet/types";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { api } from "./api";
import { useSession } from "./session";

interface Venues {
  /** Every venue the workspace reaches. */
  all: VenueRecord[];
  /** The venue filter: one venue's id, or "all". */
  filter: string;
  setFilter: (id: string) => void;
  /** The venues in view after the filter. */
  shown: VenueRecord[];
  /** Reads them again: after a venue is added or changed. */
  reload: () => void;
  /** HashiNet's team: every business, for the menu's business picker; empty in a business. */
  businesses: { id: string; name: string }[];
  /** The platform's business picker: one business's id, or "all"; kept as the team moves between pages. */
  business: string;
  setBusiness: (id: string) => void;
}

const VenuesContext = createContext<Venues>({
  all: [],
  filter: "all",
  businesses: [],
  business: "all",
  setBusiness: () => {},
  setFilter: () => {},
  shown: [],
  reload: () => {},
});

/** The venues the workspace reaches, for the menu, the venue filter and the pages. */
export function VenuesProvider({
  children,
}: {
  children: (venues: VenueRecord[] | null) => ReactNode;
}) {
  const { me } = useSession();
  const [all, setAll] = useState<VenueRecord[] | null>(null);
  const [filter, setFilter] = useState("all");
  const [round, setRound] = useState(0);
  const [businesses, setBusinesses] = useState<{ id: string; name: string }[]>([]);
  const [business, setBusiness] = useState("all");
  const reads = me.active.capabilities.includes("venue.read") && me.active.scope === "business";
  const team = me.active.scope === "platform" && me.active.capabilities.includes("business.read");
  // biome-ignore lint/correctness/useExhaustiveDependencies: reload when the workspace changes
  useEffect(() => {
    setBusiness("all");
    if (!team) {
      setBusinesses([]);
      return;
    }
    let live = true;
    api
      .get<BusinessList>("/api/businesses")
      .then(
        (list) => live && setBusinesses(list.businesses.map((b) => ({ id: b.id, name: b.name }))),
      )
      .catch(() => live && setBusinesses([]));
    return () => {
      live = false;
    };
  }, [team, me.active.id]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reload when the workspace changes
  useEffect(() => {
    setFilter("all");
    if (!reads) {
      setAll([]);
      return;
    }
    let live = true;
    api
      .get<VenueList>("/api/venues")
      .then((list) => live && setAll(list.venues))
      .catch(() => live && setAll([]));
    return () => {
      live = false;
    };
  }, [reads, me.active.id, round]);
  const value = useMemo(() => {
    const list = all ?? [];
    return {
      all: list,
      filter,
      setFilter,
      shown: filter === "all" ? list : list.filter((v) => v.id === filter),
      reload: () => setRound((n) => n + 1),
      businesses,
      business,
      setBusiness,
    };
  }, [all, filter, businesses, business]);
  return <VenuesContext.Provider value={value}>{children(all)}</VenuesContext.Provider>;
}

export const useVenues = () => useContext(VenuesContext);
