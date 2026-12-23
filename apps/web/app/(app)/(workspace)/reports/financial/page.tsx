import { Financial, type FinancialTab } from "./financial";

const TABS: FinancialTab[] = ["overview", "pl", "venues", "cashflow", "owns"];

/** Reports › Financial; `?tab=` opens one of its tabs, `?month=` (YYYY-MM) one month. */
export default async function FinancialPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[]; month?: string | string[] }>;
}) {
  const { tab, month } = await searchParams;
  const open = TABS.find((t) => t === tab) ?? "overview";
  return <Financial tab={open} month={typeof month === "string" ? month : null} />;
}
