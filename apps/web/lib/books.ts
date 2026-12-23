import type { CostCategory, CostGroup, ExpenseLine, ExpenseStatus } from "@hashinet/types";
import type { PillKind } from "@/components/ui/ui";

/** The categories as the books name them (business-money.md, 5). */
export const CATEGORY_NAME: Record<CostCategory, string> = {
  labour: "Labour",
  utilities: "Utilities",
  internet: "Internet",
  rent: "Rent",
  transport: "Transport",
  general: "General",
  loan_interest: "Loan interest",
  buildings_equipment: "Buildings and equipment",
  hashinet_fees: "HashiNet fees",
  sms_credits: "SMS credits",
};

export const GROUP_NAME: Record<CostGroup, string> = {
  direct: "Direct costs",
  overheads: "Overheads",
  finance: "Finance",
  investment: "Investment",
};

export const STATUS: Record<ExpenseStatus, [string, PillKind]> = {
  paid: ["Paid", "ok"],
  due: ["Due", "wait"],
  overdue: ["Overdue", "bad"],
};

/** How it was paid, under its Paid pill. */
export function paidFromText(e: ExpenseLine): string {
  const from = e.paidFrom;
  if (from === null) return "";
  if (from.kind === "hashinet") return "to HashiNet";
  if (from.kind === "own_money")
    return from.who === null
      ? "by someone who has left, own money"
      : `by ${from.who.split(" ")[0]}, own money`;
  if (from.kind === "cash") return `from ${from.who}'s cash`;
  return `from ${from.name}`;
}

/** What has been paid on it so far. */
export const paidTsh = (e: ExpenseLine) => e.amountTsh - e.leftTsh;
