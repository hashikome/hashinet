"use client";

import { useSession } from "@/lib/session";
import { Financial, type FinancialTab } from "./financial";
import { PLATFORM_TABS, PlatformFinancial } from "./platform-financial";

const TABS: FinancialTab[] = ["overview", "pl", "venues", "cashflow", "owns"];

/** A business's books, or on the platform HashiNet's own: one Reports › Financial, by workspace. */
export function FinancialByScope({ tab, month }: { tab: string | null; month: string | null }) {
  const { me } = useSession();
  if (me.active.scope === "platform") {
    return (
      <PlatformFinancial tab={PLATFORM_TABS.find((t) => t === tab) ?? "overview"} month={month} />
    );
  }
  return <Financial tab={TABS.find((t) => t === tab) ?? "overview"} month={month} />;
}
