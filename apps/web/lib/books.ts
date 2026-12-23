import type { CostGroup, ExpenseLine, ExpenseStatus } from "@hashinet/types";
import type { PillKind } from "@/components/ui/ui";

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
  void: ["Void", "neutral"],
  credited: ["Credited", "neutral"],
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
  if (from.kind === "cash")
    return `from ${from.who}'s cash${from.selfApproved ? ", self-approved by the owner" : ""}`;
  return `from ${from.name}`;
}

/** What has been paid on it so far. */
export const paidTsh = (e: ExpenseLine) => e.amountTsh - e.leftTsh;
