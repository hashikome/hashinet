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
