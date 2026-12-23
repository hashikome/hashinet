// A business's books (docs/exec-plans/active/business-books.md; workspace business-money.md).

/** What an account is: where its money sits. */
export const MONEY_ACCOUNT_KINDS = [
  "bank_account",
  "mobile_money_wallet",
  "payment_provider",
  "cash_box",
] as const;
export type MoneyAccountKind = (typeof MONEY_ACCOUNT_KINDS)[number];

/** Where a business's money sits, as Finance › Accounts lists it. */
export interface MoneyAccount {
  id: string;
  name: string;
  kind: MoneyAccountKind;
  /** The bank, network or provider; the number; the name it is held in; a bank's branch. */
  provider: string | null;
  number: string | null;
  holder: string | null;
  branch: string | null;
  openingTsh: number;
  /** The business day its opening balance stood, YYYY-MM-DD. */
  openingOn: string;
  /** The labels of the ways to be paid that land in it. */
  waysLanding: string[];
}

/** `GET /api/money-accounts`: a business's accounts, oldest first. */
export interface MoneyAccountList {
  accounts: MoneyAccount[];
}

/** `GET /api/money-accounts/choices`: the accounts to pay from, by name, for whoever records a payment. */
export interface MoneyAccountChoices {
  accounts: { id: string; name: string; kind: MoneyAccountKind }[];
}

/** The categories someone enters an expense in (business-money.md, 5). */
export const EXPENSE_CATEGORIES = [
  "labour",
  "utilities",
  "internet",
  "rent",
  "transport",
  "general",
  "loan_interest",
  "buildings_equipment",
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
/** Every category an expense line has: HashiNet's own invoices enter as fees or SMS credits by themselves. */
export type CostCategory = ExpenseCategory | "hashinet_fees" | "sms_credits";
/** The groups the reports add up: direct costs, overheads, finance, and investment (outside profit). */
export type CostGroup = "direct" | "overheads" | "finance" | "investment";

/** How an expense was paid when it was recorded. */
export const EXPENSE_PAID = ["business", "own_money", "owed"] as const;
export type ExpensePaid = (typeof EXPENSE_PAID)[number];

/** Where an expense stands: paid, or a bill still owed, due or overdue. */
export type ExpenseStatus = "paid" | "due" | "overdue";

/** One line of Finance › Expenses: an entered expense, or one of HashiNet's invoices by itself. */
export interface ExpenseLine {
  id: string;
  /** The business day it belongs to, YYYY-MM-DD. */
  on: string;
  what: string;
  category: CostCategory;
  group: CostGroup;
  /** Null: the whole business. */
  venue: { id: string; name: string } | null;
  amountTsh: number;
  /** What is left to pay on a bill; 0 once paid. */
  leftTsh: number;
  status: ExpenseStatus;
  /** How it was paid, once it is: from an account, the owner's own money, or to HashiNet. */
  paidFrom:
    | { kind: "account"; name: string }
    /** `who` is null once the person who paid has left and their membership is gone. */
    | { kind: "own_money"; who: string | null }
    | { kind: "hashinet" }
    | null;
  owedTo: string | null;
  invoiceNo: string | null;
  dueOn: string | null;
  /** One of HashiNet's invoices: paid from Bills to pay, never corrected here. */
  hashinet: boolean;
  /** Why it was last corrected, as the reader sees it. */
  corrected: string | null;
  /** Payments made on a bill so far. */
  payments: { on: string; amountTsh: number; account: string; reference: string | null }[];
}

/** `GET /api/expenses`: the lines in view, newest first, and the figures above them. */
export interface ExpenseList {
  /** The month the figures are for, YYYY-MM: the one asked, else the last whole month. */
  month: string;
  figures: {
    costsTsh: number;
    hashinetFeesTsh: number;
    owedTsh: number;
    owedBills: number;
    overdueBills: number;
    investedTsh: number;
  };
  /** The months that have a line, newest first, YYYY-MM. */
  months: string[];
  lines: ExpenseLine[];
}

/** A business's "I've paid" on one of HashiNet's invoices, waiting for HashiNet to see it arrive. */
export interface BillClaimRecord {
  id: string;
  invoiceNumber: string;
  amountTsh: number;
  /** The account's name it was paid from. */
  from: string;
  reference: string;
  paidOn: string;
  by: string | null;
}
