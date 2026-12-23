import { FinancialByScope } from "./by-scope";

/** Reports › Financial; `?tab=` opens one of its tabs, `?month=` (YYYY-MM) one month. */
export default async function FinancialPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[]; month?: string | string[] }>;
}) {
  const { tab, month } = await searchParams;
  return (
    <FinancialByScope
      tab={typeof tab === "string" ? tab : null}
      month={typeof month === "string" ? month : null}
    />
  );
}
