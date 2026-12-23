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
  /** Its balance at the end of today, from its opening balance and every movement since. */
  balanceTsh: number;
  /** The last statement day it agrees with, or was explained to, YYYY-MM-DD; null until checked. */
  checkedTo: string | null;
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
/** The groups the reports add up: direct costs, overheads, finance, and investment (outside profit). */
export type CostGroup = "direct" | "overheads" | "finance" | "investment";

/** How an expense is paid when it is added in Finance › Expenses; a cost from someone's cash is paid
 * from Cash (`CashCostInput`). */
export const EXPENSE_PAID = ["business", "own_money", "owed"] as const;
export type ExpensePaid = (typeof EXPENSE_PAID)[number];

/** Where an expense stands: paid, or a bill still owed, due or overdue. */
/** `void` and `credited`: one of HashiNet's invoices, or what it took back of one, after its month closed. */
export type ExpenseStatus = "paid" | "due" | "overdue" | "void" | "credited";

/** One line of Finance › Expenses: an entered expense, or one of HashiNet's invoices by itself. */
export interface ExpenseLine {
  id: string;
  /** The business day it belongs to, YYYY-MM-DD. */
  on: string;
  /** The day it counts in the figures: its own, or the day it was recorded once its month was closed. */
  bookedOn: string;
  /** Dated in a month closed before it was recorded: it counts in a later month. */
  recordedLate: boolean;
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
    /**
     * Paid from the cash a person holds, with its receipt (`receipt`: its photo's route);
     * `selfApproved` when the owner approved a cost from their own cash.
     */
    | { kind: "cash"; who: string; receipt: string | null; selfApproved: boolean }
    | { kind: "hashinet" }
    | null;
  owedTo: string | null;
  invoiceNo: string | null;
  dueOn: string | null;
  /** One of HashiNet's invoices: paid from Bills to pay, never corrected here. */
  hashinet: boolean;
  /**
   * Whether Correct and Void are open on it: false for HashiNet's, a handover's write-off, a statement's
   * charges, and what is booked or paid on in a closed month.
   */
  fixable: boolean;
  /** Whether Void is open on it: fixable, and nothing was ever paid on it (a bill paid on is corrected). */
  voidable: boolean;
  /** Why it was last corrected, as the reader sees it. */
  corrected: string | null;
  /** Payments made on a bill so far. */
  payments: {
    on: string;
    bookedOn: string;
    amountTsh: number;
    account: string;
    reference: string | null;
  }[];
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

/** Where one person's cash stands: what they hold, and what of it waits to be counted by someone else. */
export interface CashHolder {
  membershipId: string;
  name: string;
  heldTsh: number;
  /** Handed over, not counted yet: still theirs, but not theirs to hand over again. */
  handedOutTsh: number;
  /** Costs from their cash waiting for approval: kept back, so it can't be handed over too. */
  waitingCostsTsh: number;
  /** What they may hand over or pay from now: held, less both of the above. */
  freeTsh: number;
  /** Where it stands, worded once here: "Handed to Grace, not counted yet", "TSh 500 short in a handover". */
  state: "holding" | "handed_out" | "short";
  /** The open short handover, for the owner to settle. */
  short: { handoverId: string; shortTsh: number } | null;
  /** The person it is waiting with, when handed out. */
  handedTo: string | null;
  /** The handover the reader may count in its receiver's place (a manager, not its giver or receiver). */
  countFor: { handoverId: string; amountTsh: number } | null;
}

/**
 * What the reader was told about their cash, until they dismiss it: a cost of theirs declined (`what`,
 * `who` declined it, and why), or a handover back with them uncounted (`who` left before counting it).
 * `who` is null once that person's membership is gone.
 */
export type CashNotice = {
  id: string;
  amountTsh: number;
  who: string | null;
  /** ISO time. */
  at: string;
} & ({ kind: "declined"; what: string; reason: string } | { kind: "returned" });

/** A handover waiting for the reader to count it. */
export interface HandoverToCount {
  id: string;
  /** Who handed it over: their membership, and their name. */
  fromId: string;
  from: string;
  amountTsh: number;
  /** When it was handed over, ISO. */
  at: string;
}

/** A cost paid from someone's cash, above the business's petty-cash limit, waiting for approval. */
export interface CostToApprove {
  id: string;
  from: string;
  what: string;
  category: ExpenseCategory;
  amountTsh: number;
  venue: { id: string; name: string } | null;
  /** The receipt photo's route. */
  receipt: string | null;
}

/** One movement of cash today: a cash sale or refund, a cost paid from cash, or a handover. */
export interface CashMovement {
  /** ISO time. */
  at: string;
  who: string;
  kind: "sale" | "refund" | "cost" | "handover" | "banked";
  /** What the reader sees: "Sold 1 day", "Handed to Grace Wambura, not counted yet". */
  what: string;
  /** Positive in, negative out; a handover is shown as moved, not earned or spent. */
  amountTsh: number;
}

/** Someone, or an account, the reader may hand cash to. */
export interface HandoverTarget {
  kind: "person" | "account";
  id: string;
  name: string;
}

/**
 * `GET /api/cash`: the cash in people's hands, for the reader. Whoever sells sees their own; a venue
 * manager their venues' people; the whole business's keepers everyone's.
 */
export interface CashView {
  /** The reader's own cash; null for whoever never holds any (the accountant). */
  me: CashHolder | null;
  toCount: HandoverToCount[];
  /** Null when the reader can't approve. */
  toApprove: CostToApprove[] | null;
  /** The reader's own notices (empty for whoever holds no cash). */
  notices: CashNotice[];
  /** Null when the reader sees only their own cash. */
  people: CashHolder[] | null;
  /** Today's movements, for those who see people's cash. */
  movements: CashMovement[] | null;
  /** The most a cost from cash may be without approval. */
  pettyLimitTsh: number;
  /** Who the reader may hand over to. */
  targets: HandoverTarget[];
  /** Whether the reader settles short handovers (the owner). */
  canSettle: boolean;
}

/** `POST /api/cash/receipts`: the stored photo, to name in the cost. */
export interface ReceiptUpload {
  receiptKey: string;
}

/** Money added or taken out that isn't a sale or a cost. */
export const MONEY_MOVE_KINDS = ["capital", "loan", "found", "drawings", "repayment"] as const;
export type MoneyMoveKind = (typeof MONEY_MOVE_KINDS)[number];

/** A month's cash, counted on the day money moved (prototype `cashFlowOf`). */
export interface CashFlowFigures {
  /** Sales taken, less refunds. */
  salesTsh: number;
  /** Trading costs paid out. */
  costsTsh: number;
  /** Sales less trading costs. */
  tradingTsh: number;
  /** Routers and equipment paid for. */
  investedTsh: number;
  /** Money added, less money taken out. */
  addedTsh: number;
  /** All of it: what the business's cash changed by. */
  changeTsh: number;
}

/** A line of Money added and taken out: a move, or an expense the owner paid with their own money. */
export interface MoneyAdded {
  id: string;
  /** YYYY-MM-DD. */
  on: string;
  kind: MoneyMoveKind | "own_money";
  /** How it reads: "Loan received", "Own money put in". */
  what: string;
  who: string;
  note: string | null;
  /** In positive, out negative. */
  amountTsh: number;
}

export interface Loan {
  id: string;
  lender: string;
  note: string | null;
  /** The day it was received, YYYY-MM-DD. */
  on: string;
  amountTsh: number;
  repaidTsh: number;
  owedTsh: number;
}

/** `GET /api/money`: Cash and loans for whoever reads the whole business's accounts. */
export interface MoneyView {
  accounts: MoneyAccount[];
  inAccountsTsh: number;
  /** Cash in people's hands. */
  inHandsTsh: number;
  /** In the accounts and in people's hands. */
  cashTodayTsh: number;
  /** Own money put in, less drawings. */
  addedNetTsh: number;
  loansOwedTsh: number;
  /** Trading costs paid a month, on average over the last whole months (`burnMonths`, YYYY-MM). */
  burnTsh: number;
  burnMonths: string[];
  /** Null while sales cover costs over those months; else the whole months the cash lasts. */
  runwayMonths: number | null;
  /** This month so far (`month`, YYYY-MM), and since the books began (`since`, YYYY-MM). */
  month: string;
  cashFlow: CashFlowFigures;
  since: string;
  cashFlowSince: CashFlowFigures;
  added: MoneyAdded[];
  loans: Loan[];
  /**
   * Payments HashiNet recorded with no "I've paid" and no account named yet: they left one of the accounts,
   * so `inAccountsTsh` is already less by them, but no account's balance is.
   */
  unnamed: UnnamedPayment[];
  canMove: boolean;
  canTransfer: boolean;
  canCheck: boolean;
  /** Names the account an unnamed payment left. */
  canName: boolean;
}

/** A payment HashiNet recorded with no "I've paid": what it paid, and when it arrived. */
export interface UnnamedPayment {
  paymentId: string;
  /** The invoices it paid, by number. */
  invoices: string[];
  amountTsh: number;
  /** YYYY-MM-DD. */
  receivedOn: string;
  /** As HashiNet recorded it, such as the mobile money message's. */
  reference: string | null;
}

/** A statement check on an account's page: the statement against the books, and what caused a difference. */
export interface StatementCheckRecord {
  id: string;
  /** YYYY-MM-DD. */
  statementOn: string;
  statementTsh: number;
  booksTsh: number;
  /** The statement less the books: positive when the statement has more. */
  differenceTsh: number;
  /** How it was explained, as it reads; null while a difference waits. */
  cause: string | null;
  by: string | null;
  /** When it was checked, ISO. */
  at: string;
}

/** `GET /api/money/accounts/:id`: an account, its movements with the running balance, and its checks. */
export interface MoneyAccountPage {
  account: MoneyAccount;
  /** Newest first, ending with the opening balance's day. */
  moves: { on: string; what: string; amountTsh: number; balanceTsh: number }[];
  checks: StatementCheckRecord[];
  canCheck: boolean;
}

/**
 * A month's profit and loss for the venues in view (Reports › Financial): each sale and cost in the
 * month it is booked, investment apart.
 */
export interface ProfitFigures {
  /** YYYY-MM. */
  month: string;
  /** Vouchers sold. */
  salesTsh: number;
  refundsTsh: number;
  netTsh: number;
  /** Costs by category, those with something in either month compared. */
  costs: { category: CostCategory; group: CostGroup; amountTsh: number }[];
  /** HashiNet's fees are the fee to date: the month is not invoiced yet. */
  feeToDate: boolean;
  directTsh: number;
  grossTsh: number;
  overheadsTsh: number;
  operatingTsh: number;
  financeTsh: number;
  profitTsh: number;
}

/** A venue's month: its sales, its costs (its share of HashiNet's fees among them), its profit. */
export interface FinancialVenue {
  id: string;
  name: string;
  salesTsh: number;
  costsTsh: number;
  profitTsh: number;
}

/** Something in the books that needs a look, as Needs attention lists it. */
export type FinancialAttention =
  | { kind: "loss"; amountTsh: number }
  | {
      kind: "owed";
      amountTsh: number;
      to: string;
      what: string;
      dueOn: string | null;
      overdue: boolean;
    }
  | { kind: "cash"; amountTsh: number; who: string }
  | { kind: "approve"; amountTsh: number; who: string; what: string };

/** A month of the books: open or closed, and the accounts not checked to its end. */
export interface BooksMonth {
  /** YYYY-MM. */
  month: string;
  closed: boolean;
  /** What reopening it reopens, YYYY-MM: it and every later closed month (empty while it is open). */
  reopens: string[];
  unchecked: string[];
}

/** What the whole business owns and owes today. */
export interface OwnsAndOwes {
  inAccountsTsh: number;
  accounts: string[];
  inHandsTsh: number;
  /** Routers, setups and equipment, at cost. */
  equipmentTsh: number;
  billsTsh: number;
  loansTsh: number;
  ownsTsh: number;
  owesTsh: number;
  worthTsh: number;
}

/** `GET /api/books/financial?month=`: Reports › Financial for the venues in view. */
export interface FinancialView {
  /** The month shown, and the months there are, newest first (YYYY-MM). */
  month: string;
  months: string[];
  /** The month in progress. */
  current: string;
  figures: ProfitFigures;
  /** The month before, when the books have one. */
  before: ProfitFigures | null;
  byMonth: { month: string; profitTsh: number }[];
  attention: FinancialAttention[];
  venues: FinancialVenue[];
  /** The whole business's costs no venue carries; null unless the whole business is in view. */
  sharedTsh: number | null;
  /** The whole business's only (null otherwise): its cash flow and its accounts at each month's end. */
  cashFlow: {
    month: CashFlowFigures;
    since: string;
    sinceFigures: CashFlowFigures;
    monthEnds: { month: string; inAccountsTsh: number }[];
  } | null;
  owns: OwnsAndOwes | null;
  /** The months to close and reopen; null unless the whole business is in view. */
  closes: BooksMonth[] | null;
  canClose: boolean;
  canReopen: boolean;
}
