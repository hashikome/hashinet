# A business keeps its books in HashiNet

This ExecPlan is a living document. Maintain it according to `PLANS.md`. Keep `Progress`,
`Surprises & Discoveries`, `Decision Log` and `Outcomes & Retrospective` current as work
proceeds. Its place in the build order is the item "The business's books" in
[build-in-slices](build-in-slices.md).

## Purpose / Big Picture

An owner sees whether the business makes a profit and where every shilling is. This is the
workspace's shared model, [business-money.md](https://github.com/hashikome/workspace/blob/main/business-money.md),
built as the approved prototype shows it (`prototypes/hearth-design/prototype/money.js`, approved
with the rest on 18 December 2026). The prototype's walkthrough "A day's money" is the
acceptance story:

1. Musa, a venue operator, pays a small cost from the cash he holds, with its receipt, then hands
   the rest to Grace.
2. Grace, the business manager, counts it and pays it into the bank.
3. Neema, the owner, pays TTCL's overdue bill from Bills to pay and reads October in Reports ›
   Financial.
4. Upendo, the accountant, checks the CRDB account against its statement, explains a difference
   and closes the month.

A business's books are its own. HashiNet's team never sees a business's expenses, cash or profit
(business-money.md §9), and that includes the Audit log.

## Progress

- [x] (2026-12-23) Plan written from the approved prototype, the AMENDMENTS of 8, 13, 14 and
  18 December, business-money.md and the code as it is.
- [x] (2026-12-23) Paul's answers; the prototype amended for the venue manager's books.
- [x] (2026-12-23) B1 The accountant, the menus and Accounts: built on `books-b1`, `bun run verify`
  and the 306 integration tests passing, screens checked at 390 and 1440. Reviewed (code, security,
  design) on the same branch; released 2026-12-23 (4558d8c). No live walk: the approved prototype is
  the acceptance (decision 4).
- [ ] B2 Expenses and Bills to pay. On `books-b2`: (2026-12-23) the API: expenses with Correct and
  Void, supplier bills paid in parts, "I've paid" and HashiNet's Confirm, Verify identity's third
  fact, the `supplier_bill_due` issue; (2026-12-23) the screens: Finance › Expenses, Bills to pay's
  other bills and "I've paid", a venue manager's Bills to pay, the platform's "Told as paid", the bill's
  issue; seeded expenses; 321 integration tests; walked at 390 and 1440 as every business role.
  (2026-12-23) Reviewed (code, security, design) on the same branch: a bill's issue follows its venue
  and says a void, amounts within Int, no person's name in the audit change; 325 integration tests.
  Released 2026-12-23 (6f66a1f), run 51328560723 green and deployed; no live walk (decision 4).
- [ ] B3 Cash in people's hands. On `books-b3`: (2026-12-23) built: cash held across days, handovers
  counted, short counts settled, petty costs with their receipts and the limit, the three cash issues,
  Finance › Cash, Today's and Sales' cash, Settings' Petty cash; 330 integration tests; walked against
  the prototype at 390 and 1440 as Musa, Grace and Neema. A raised cash cost is approved again by whoever
  raises it, who must approve costs; a receipt backs one cost. (2026-12-23) Reviewed (code, security):
  a venue manager's movements kept to their venues, a corrected cost moves once, a cost to approve never
  reaches its payer, Count it matched by id; a correction re-approved only above the limit; a photo
  that fails to upload says why under the field; 331 integration tests. Walked through every path at 390
  (and Cash, Settings at 1440): a cost paid at once and one approved with its receipt, a 10 MB photo
  refused, the count issue, a venue manager's empty Cash, the Expenses row, Sales' Your cash. Design
  checked against the prototype in light at 390 and 1440 only; 768 and dark not audited. Not merged: B3
  to B5 go to Paul together.
- [ ] B4 Cash and loans, and statement checks. On `books-b4`: (2026-12-23) built: the ledger and
  balances from the records, money added and taken out, loans and repayments, transfers, statement
  checks and their causes, the `statement_difference` issue, Cash and loans' figures, cash flow and
  loans, each account's page, Accounts' balance today; the seed's history booked into its accounts
  (mobile money by its way's account, each day's cash banked by its seller); 336 integration tests. (2026-12-23) Reviewed (code, security): a cause books the difference as it stands, one difference at a time, charges from a check stand, "checked to" follows the books, HashiNet's invoices in the cash flow by their payments; 339 integration tests (two portal tests failed once under load and pass on rerun).
  Walked against the prototype at 390 and 1440 as Neema: a check found TSh 5,250 short and explained as
  charges, a transfer, own money put in, the dialogs' empty states.
- [ ] B5 Reports › Financial and closing months. On `books-b5`: (2026-12-23) built: each record's
  booking day beside its own, closing and reopening months, the Financial report's five tabs for the
  venues in view, the open month's HashiNet fee to date from the monthly run's own pricing, Export for
  the bank as one A4 PDF, "(recorded late)" in Expenses, the seed's August and September closed; B4's
  leftovers: a waiting difference shown as it stands, a statement dated to last month's end by default.
  The tests build last month's books from invented records rather than the seed's October, so they don't
  depend on the seed. Then, from the advisor's and the automated security review: a credit note after
  a close, a cash cost approved after it, and a bill paid in a closed month hold the closed month; Close
  waits for the monthly run; fee lines whose venue is gone count business-wide; Expenses offers Correct
  and Void only where they are allowed (`fixable`); the books' dates have a floor. Reviewed (finish-work,
  code and security): a HashiNet invoice voided after a close is taken back in the month it was voided;
  months reopen from the latest back; Close is offered from the first account's opening; only HashiNet's
  own lines count as its fees. 347 integration tests, a clean full run. Walked against the prototype at
  390, 768 and 1440, light and dark, as Neema and Daudi; Upendo closes, a manager can't, Neema reopens.

- [ ] B6 The open questions after B5 (decision 5). On `books-b6`: (2026-12-23) built: corrections and
  voids booked in the open month once their month is closed; reopening reopens every later month, with a
  confirm naming them; self-approval shown; Decline with a reason; returned handovers, count in another's
  place, notices on Cash and Today, and the warning in Team › Remove; receipt photos shrunk on the phone,
  5 MB at most; a HashiNet payment without a claim and a mobile money refund of a cash sale name their
  account. From the advisor and the automated security reviews: a cost voided after its close still
  counts as paid in it; counting in another's place only for someone you outrank; naming an account is
  the business's books in the audit log; Due lists only a line with something left. 355 integration
  tests. Screens at 390, 768 and 1440 as Neema and Musa (Cash, Bills to pay, Today). Reviewed
  (finish-work, code and security): a bill paid in its closed month and corrected later is paid once,
  and Void is decided by the API (`voidable`); whether a payment is unnamed is the business's alone; the
  portal payment tests poll instead of sleeping. Dark theme checked against the prototype. 356
  integration tests. Left for Paul: the receipts bucket (decision 5's private bucket).

Each slice records, separately:
- built, with `bun run verify` and the integration tests passing;
- screens checked at 390 and 1440;
- reviewed (finish-work);
- released (pushed with Paul's word, the run green, deployed);
- accepted live.

## Decisions settled with Paul (23 December 2026)

1. **A venue manager keeps their venue's books.** Paul: "A venue manager should have a Finance menu, they
   manage the venue, no? … the business manager sees the whole business finances, then the venue manager
   should see the finances for the venue". The prototype is amended (AMENDMENTS, 23 December 2026;
   `checks/venue-finance.journey.mjs`):
   - Finance holds Sales, Expenses, Bills to pay and Cash, and Reports holds Financial, all for their
     venues.
   - They record, pay, correct and void their venues' expenses, count cash handed to them and approve
     petty cash at their venues.
   - The business's accounts, loans, statement checks, months, Cash flow, Owns and owes, Export for the
     bank and HashiNet's invoices are not theirs.
   - This replaces the open item "Daudi's way to his own cash".
2. **The books are built inside HashiNet.** Paul: "you can build it now in hashinet we will see later if
   it's worth it, i am starting to think it might not". business-money.md's shared names and records are
   kept, and no shared service is planned.
3. **Receipt photos, Correct, the business manager's venues and the slice order.** Paul said "proceed",
   so these follow the recommendations:
   - B3 stores receipt photos privately: in the file store the logos use (the private R2 bucket),
     under `receipts/`, read only through the books' route. A bucket of their own is Paul's to ask for.
   - Correct changes What, Category, Venue and Amount.
   - A business manager sees every venue plus "The whole business".
   - The slices are built in order, B1 to B5.

4. **The approved prototype is the acceptance.** Paul: "the prototype was already approved, we don't
   have to repeat the same acceptance test again, you can just check what you develop against the
   approved prototype and raise questions for things that involve tradeoffs that need to be settled",
   and "since we have no router yet … let's build to the end". B3 to B5 are built back to back, each
   on its branch with finish-work, checked against the prototype; the pushes still wait for his word.

5. **The open questions after B5, settled from practice (B6).** Each was put to Paul with how
   established tools handle it (Xero and QuickBooks lock dates, NetSuite period close, petty cash and
   cash-handling policies, Cloudflare's R2 guidance); Paul: "proceed with recommendations".
   - **Correct and Void in a closed month** book the difference in the open month, recorded late, as
     the prototype does; the closed record stays as it was. Reopening is for real restatements.
   - **Reopening a month reopens every later closed month** (NetSuite), each audited; the owner closes
     them again.
   - **Close waits for HashiNet's monthly run**, and **a void after a close is a reversal line**: kept.
   - **A waiting cash cost can be declined** with a reason; its cash is free again and the payer is told.
   - **A handover to someone who leaves before counting it** returns to the giver, unless a manager
     counts it in their place: at once on a removal or Deactivate, on the deletion day for someone who
     left HashiNet (they may cancel until then).
   - **Self-approval**: only the owner approves their own cost, and it is shown as such.
   - **Receipt photos** are shrunk on the phone before upload; the server keeps re-encoding them and
     takes at most 5 MB.
   - **Receipts get a private bucket of their own**, once Paul has created it and its key.
   - **A mobile money refund of a cash sale, and a HashiNet payment without a claim, name their
     account**: asked when recorded, an issue until named.
   - **Kept as built:** an account page's sales a venue a day; a repayment picks its loan.

## Surprises & Discoveries

- Observation: an operator's cash on Today is worked out for today only
  (`apps/api/src/analytics/analytics.service.ts`, `yourCashTsh`). In the books, cash stays with
  whoever took it until it is handed over, across days.
  Evidence: business-money.md §3. B3 replaces the day's sum with a running one.
- Observation: amounts have two types. `Payment` and `Refund` are `Decimal(12,2)`;
  `BillPayment`, `Invoice` and `PlatformCost` are `Int`.
  Evidence: `apps/api/prisma/schema.prisma`.
- Observation: the dev database keeps a business the seed has already made, so the seed adds no
  accounts to it; after B1's migration it shows the backfilled accounts (named after each way, opened at
  TSh 0) until the database is reset and seeded again.
  Evidence: `apps/api/prisma/seed.ts` skips a business found by name.
- Observation: the prototype's "Protect your sign-in before you start serving" banner is about
  selling, which the accountant never does; the accountant's says what protection keeps safe for them,
  the books. To confirm with Paul.
  Evidence: `apps/web/components/people/protect.tsx`.
- Observation: B1's migration, as first written, cleared a way's number before lifting its NOT NULL,
  and named accounts after ways without making the names unique: it would have stopped the release on
  any business with a mobile-number or bank way, or two ways of one name. Fixed before release; a probe
  database with such ways (every earlier migration, then this one) shows names suffixed " (2)" and an
  old payment linked only to the one account with its number.
  Evidence: the review commit after `fef29d7`; the test database migrated from empty.
- Observation: the business deletion job names every table it clears
  (`apps/api/src/platform/businesses/business-deletion.ts`). It doesn't rely on cascades, so each
  new table has to be added to it.

## Decision Log

- Decision: the books are records, and every figure is worked out from them. Nothing stores a
  total: balances, the cash a person holds, profit, cash flow, owns and owes, and HashiNet's
  invoices as bills are all derived.
  Rationale: the prototype and business-money.md §2. One record per action keeps one source per
  fact.
  Date/Author: 2026-12-23 / Claude, from the prototype.
- Decision: a closed month stays fixed because nothing can be booked into it, not because its
  figures are stored.
  - Every record carries two days: `on`, the day it belongs to, and `booked_on`.
  - A record dated in a closed month is booked today and reads "recorded late".
  - A correction is a new row, never an edit.
  - The reports read each figure by the month it was booked in.
  Rationale: business-money.md §6; the prototype's `bookOn`.
  Date/Author: 2026-12-23 / Claude.
- Decision: new money columns are whole shillings, `Int`. Reports read `Payment` and `Refund`
  amounts through `::int`; their cents are always zero.
  Rationale: the prototype refuses anything but whole shillings (`parseTsh`); billing is already
  `Int`.
  Date/Author: 2026-12-23 / Claude.
- Decision: the accountant is a business role, ranked between the business manager and the venue
  manager.
  - The accountant must protect their sign-in, as every role but the operator must (ADR-0011, 9).
  - They read every venue, keep the books, and read Sales, Reports and the Audit log.
  - They never sell or refund.
  - The owner invites, changes and removes them.
  Rationale: prototype `TEAM_RANK`, `tfaRequired` and `refundsMoney`; business-money.md §8;
  AMENDMENTS of 18 December.
  Date/Author: 2026-12-23 / Claude, from the prototype.
- Decision: who may do what, as the prototype's `MAY` has it (AMENDMENTS of 13 December).

  | Action | Who |
  | --- | --- |
  | Settle a short handover; add or take out money; accounts and ways to be paid | the owner |
  | Approve a petty-cash cost | the owner or the business manager |
  | Move money between accounts; check against a statement; close a month | the owner or the accountant |
  | Reopen a month | the owner alone |
  | Approve a petty-cash cost at their venues | the venue manager |
  | Record expenses; pay bills | everyone who keeps the books (owner, business manager, accountant); a venue manager for their venues |
  | Count cash handed to them; hand over the cash they hold | whoever sells |

  Date/Author: 2026-12-23 / Claude, from the prototype.

- Decision (B2): "With my own money" by the owner is one expense, `paid = own_money`; the capital it put
  in is derived from it (B4's figures read it), never a second record. Anyone else who paid it
  themselves is owed it back: the API stores `owed`, owed to them (`owed_to_id`), whatever was sent.
  The plan's `cash` kind is B3's petty cash and is not stored until B3.
  Rationale: one record per action; the prototype's `money-save`.
  Date/Author: 2026-12-23 / Claude.
- Decision (B2): a correction is a new row that `corrects` the old one (each corrected once), copying how
  it was paid; part payments hang on the chain's first row, so a corrected bill keeps what was paid. An
  expense with payments is corrected, never voided, and never corrected below what was paid.
  Rationale: "the record keeps both" (prototype `fixDialog`); a void would leave money paid out against
  nothing.
  Date/Author: 2026-12-23 / Claude.
- Decision (B2): whoever records an expense or pays a bill chooses the account it was paid from by name
  (venue managers included, as the prototype's dialogs show them); balances, numbers and Finance ›
  Accounts stay with those who read the accounts. HashiNet's team sees, on a claim, only the account's
  name, as the prototype's "Told as paid" shows it.
  Date/Author: 2026-12-23 / Claude, from the prototype.
- Decision (B2): a bill falling due (`supplier_bill_due`) is for whoever keeps the whole business's books,
  as the prototype raises bill issues only with every venue in view. The accountant reads issues, but
  never a router's or a venue setup's: those kinds are seen through `issue.network.read`.
  Date/Author: 2026-12-23 / Claude, from the prototype.

## Outcomes & Retrospective

Not started.

## Context And Orientation

What the code has now (main at dd4ffb0):

- **Sales.** Guests' payments are `Payment` rows; refunds are `Refund` rows (ADR-0017).
  - The business's screens are Payments (`apps/web/app/(app)/(workspace)/payments`) and Analytics ›
    Sales.
  - An operator's cash for the day comes from `analytics.service.ts`.
- **Ways to be paid.** These are `PaymentWay` rows (Lipa namba, mobile number, bank account),
  kept in Settings › Payments.
  - Each venue reads out one of them, or the business's default.
  - There is no account where their money lands.
- **HashiNet's bills.** `Invoice`, `CreditNote`, `BillPayment` and `BillAllocation` live in
  `apps/api/src/platform/billing/`.
  - HashiNet's team records payments as they arrive.
  - The owner reads them in the business's Billing.
  - `invoice-pdf.ts` already makes PDFs.
- **Roles.** `MembershipRole` has no accountant. A CHECK keeps each role in its own scope. Role sets
  are in `apps/api/src/core/access/policy.ts`.
- **Issues** are stored rows with a `kind` (`IssueKind`) and `IssueEvent`s, opened and resolved by
  the actions and jobs that cause them.
- **Audit.** `AuditLog.record` writes the entries. AUDIT_ACTIONS and AUDIT_KINDS live in
  `packages/types/src/core.ts`.
- **Locking.** `lockBusiness(tx, id)` serializes a business's money operations.
- **The menu** is `apps/web/lib/nav.ts`.

Terms used here:
- **Account:** where money sits: a bank account, a mobile money wallet, a payment provider or a
  cash box.
- **Way to be paid:** what a guest uses. It lands in one account.
- **Handover:** cash passed to a person or paid into an account. It is counted by whoever
  receives it.
- **Money move:** money that isn't trading: own money put in, a loan, a repayment, drawings, or
  money found on a statement.
- **Statement check:** an account's balance compared with its statement on a date.

## Plan Of Work

Each slice goes on its own local branch, and each is a journey Paul can walk live. Every money
mutation:
- runs under `lockBusiness`;
- refuses an amount above what is held or owed;
- is audited, under the "sales" kind or a new "books" kind.

### B1 The accountant, the menus and Accounts

- **Schema:**
  - `accountant` joins `MembershipRole`, and the scope CHECK allows it.
  - New `money_accounts` table: business, name, kind (`bank_account`, `mobile_money_wallet`,
    `payment_provider`, `cash_box`), provider, number, holder, branch, `opening_tsh`, `opening_on`
    and `added_by`.
  - `payment_ways.account_id` (required). A bank or wallet way takes its number and name from its
    account; a Lipa namba keeps its own and chooses its account.
- **Migration backfill:**
  - Each bank or mobile-number way becomes an account built from its own details.
  - Each Lipa namba lands in a new account named after it, opened at TSh 0 on the migration day.
  - A name two ways share is suffixed " (2)" and on; an old payment is linked to an account only
    where exactly one has the number it was paid to.
  - Production's rows are read first; none are discarded.
- **Access:**
  - The accountant joins the books' and readers' sets in `policy.ts`, `ROLE_NAME` and
    invitations. The owner's invite lists them with the prototype's description.
  - New actions: `books.read` (the Finance menu: whoever keeps books), `money_account.read` (the whole
    business's keepers) and `money_account.manage` (owner).
  - `payment_way.manage` stays the owner's.
- **Menu (venue manager):** Finance holds Sales, Expenses, Bills to pay and Cash; Reports holds Financial,
  Takings and Usage. Each appears as its slice lands.
- **Menu (business):**
  - Finance holds Sales, Expenses, Bills to pay, Cash and loans and Accounts.
  - Reports holds Financial, Takings and Usage. Analytics is gone.
  - Payments becomes `/sales`, the business's Billing becomes `/bills`, Analytics becomes
    `/reports/*`, and Settings › Payments becomes `/finance/accounts`. The old routes are deleted.
  - Each link appears as its slice lands. B1 moves Sales, Bills to pay (the HashiNet invoices
    already there), Takings, Usage and Accounts.
- **Accounts page** (`#neema-paydetails`):
  - Accounts, with Add an account.
  - Ways to be paid, with "Lands in"; Add a way to be paid is the two-step dialog.
- **Tests:**
  - The role CHECK.
  - The accountant can read Sales and cannot sell or refund (403).
  - Account and way CRUD is the owner's.
  - Platform staff get 403 on every books route.

### B2 Expenses and Bills to pay

- **Schema:**
  - `expenses`:
    - business, venue (null for the whole business), what, category, `amount_tsh`, `on` and
      `booked_on`;
    - `paid`: `business`, `own_money`, `owed` or `cash`;
    - account, `owed_to`, invoice number, `due_on`, recorded by;
    - voided at, by and reason;
    - `corrects_id`, for a correction.
  - `expense_payments`: part payments, each with its amount, day, reference and account.
  - `bill_claims`, for "I've paid": invoice, amount, account, reference, day, by, state, and the
    confirming `bill_payment_id`.
  - Categories are a fixed enum (business-money.md §5): HashiNet fees, SMS credits, Labour,
    Utilities, Internet, Rent, Transport, General, Loan interest, Buildings and equipment.
- **How money is recorded:**
  - "With my own money" by the owner is two records: capital put in, then paid out.
  - By anyone else, it is a bill the business owes them.
  - HashiNet's invoices enter as lines by themselves, derived, never copied:
    - a month's fees are a direct cost of that month;
    - SMS is a direct cost;
    - a setup is an investment;
    - what a credit note took off is not a cost.
- **Bills to pay:**
  - Supplier bills, oldest first, with Record payment (a part or all of it).
  - HashiNet's invoices, with How to pay HashiNet and "I've paid".
  - The platform's business bill page gains Confirm, which records the `BillPayment` from the
    claim. The books then take it from that account on that day.
  - A claim's paying number gives Verify identity its third fact (the last 3 digits), which
    `/api/accounts/:id/verify` starts to compare (ADR-0020, 6; lifecycle milestone 4).
- **Expenses page:**
  - Figures for the month, Owed now and Invested.
  - Filters: month, venue and status.
  - Rows have Record payment, Correct and Void.
- **Issues:** a new kind `supplier_bill_due`, opened by an hourly job when a bill is due within
  3 days or is overdue. It goes to the books' people and nothing goes to the supplier.
- **Tests:**
  - A part payment leaves the rest owed.
  - Over-payment is refused.
  - A correction keeps both lines.
  - A voided expense leaves the figures.
  - A claim is confirmed only by HashiNet's admin or managers, and never twice.
  - Verify identity counts the third fact.

### B3 Cash in people's hands

A venue manager's Cash (`venueCash` in the prototype) comes with this slice: the cash in their people's
hands, what waits to be counted or approved at their venues, and today's movements there.

- **Schema:**
  - `cash_handovers`: from (membership), to a membership or an account, amount, `got`, counted at
    and by, and settled (`recover` or `written_off`) with by and at.
  - `businesses.petty_limit_tsh`, default 20,000, set in Settings › General by the owner.
  - Expenses with `paid = cash` carry who holds the cash, the receipt (per decision 1), and
    approved by and at.
- **Cash held** is derived across days:
  - plus the cash sales a person recorded and the handovers they received (counted);
  - less their cash refunds, the handovers they gave (counted) and the costs paid from their cash
    (approved).
  - Cash handed over but not yet counted is still the giver's, and can't be handed over twice.
  - Today's `yourCashTsh` becomes this figure.
- **Screens:**
  - Today (operator): Hand over, Pay a cost, Count it. The venue manager's Cash: Hand over, Count it,
    Costs to approve.
  - Cash and loans' "Waiting for you to count", "Costs to approve" and short handovers, where the
    owner chooses Recover or Write off. A write-off is a General cost paid from the giver's cash.
- **Issues:** `cash_to_count` for the receiver, `cash_short` for the owner, `cost_to_approve` for
  the owner or business manager.
- **Tests:**
  - Hand over more than is held: refused.
  - A short count moves only what arrived.
  - Recover keeps the short with the giver.
  - Above the limit, the cost waits for approval.
  - A seller sees only their own cash.

### B4 Cash and loans, and statement checks

- **Schema:**
  - `money_moves`: kind, counterparty, account, amount, `on`, `booked_on`, note, and the loan a
    repayment pays.
  - `account_transfers`.
  - `statement_checks`: account, statement day, the statement's balance, the books' balance,
    cause (`charge` or `missing`) with a note, by and at.
- **Screens:**
  - Cash and loans: Cash today, Money added net, Loans owed and Runway; Where the cash is; Cash
    flow; Movements today; Money added and taken out; Loans, with Record a repayment.
  - Actions: Add money and Take money out (owner); Move between accounts (owner or accountant).
  - Each account's page: balance, "checked to", movements with a running balance, and statement
    checks.
  - Check against statement and Record the cause. A charge becomes a cost from that account; money
    in not recorded becomes "Money in found on a statement".
- **Issues:** `statement_difference` until its cause is recorded.
- **Tests:**
  - A balance from the opening balance plus every movement.
  - A transfer moves money without earning or spending it.
  - Taking out more than the account holds is refused.
  - A difference stays open until it is explained.

### B5 Reports › Financial and closing months

- **API:** `GET /api/books/financial?month=` returns, for the venues in view:
  - Overview: Needs attention, profit or loss by month, where the money went, and Months.
  - Profit and loss against the month before.
  - Venue by venue, with business-wide costs apart.
  - Cash flow, and Owns and owes, for the whole business only.
  - The fee to date for the open month, from billing's fee rule.
- **Months:** a new `month_closes` table. Close is the owner's or the accountant's; Reopen is the
  owner's. A record dated in a closed month is booked today, "recorded late".
- **Export for the bank:** the month's statements as a PDF through the existing PDF path
  (`invoice-pdf.ts`'s renderer).
- **Tests:**
  - The prototype's October for Neema Hospitality, rebuilt from the seed: Net sales, Gross profit,
    Operating profit, Finance and Net profit.
  - A late record lands in the open month.
  - A closed month's figures are unchanged by it.
  - A manager can't close.
  - Only the owner reopens.

### Every slice

- Seed the prototype's invented books for Neema Hospitality as each slice needs them: accounts,
  TTCL fibre, Musa's allowance, the UPS, the CRDB loan, and the drawings.
- `business-deletion.ts` deletes the slice's tables (the claims too). HashiNet's invoices and
  payments stay, as ADR-0020 says.
- The Audit log hides books actions from platform readers, and a test holds it.
- Each slice adds its screens to `docs/design-docs/` (a new `business-books.md` design doc) and
  its CHANGELOG entry. The ADRs the decisions above shape come with B1: the accountant widens
  ADR-0011, and the books' records-not-totals rule becomes a new ADR.

## Concrete Steps

Per slice, from the repository root:

```bash
git switch -c books-b<n> main
bun run db:migrate          # name the migration after the slice's tables
bun run verify
bun run test:integration
```

Expected result: verify passes, and the slice's new integration tests pass beside the existing
300.

## Validation And Acceptance

- The prototype's checks are the reference: `prototypes/hearth-design/prototype/checks/`
  `money-books`, `ways`, `review-fixes` and `finance-and-fields`. Each slice's screens do what
  those check, against the API.
- Screens are checked at 390 first (operators and managers work on a phone), then 1440.
- Accepted live by walking "A day's money" with invented people on hashinet.app.

## Idempotence And Recovery

- Migrations are new files, and none is edited once applied.
- The B1 backfill runs inside its migration. It reads `payment_ways` and creates accounts, so
  running it twice is guarded by the new column already being set.
- The seed adds the books only where none exist.
- Nothing is deleted except by `business-deletion.ts` on a business's day.

## Artifacts And Notes

- The prototype: `prototypes/hearth-design/prototype/money.js` (records, `MAY`, the pages and
  dialogs), and in `app.js` the `FINANCE`, `REPORTS` and `NAV` menus.
- The AMENDMENTS of 8 December (Finance and Reports, cash controls, accounts and ways),
  13 December (the review's fixes, months) and 14 December (categories, part payments).

## Interfaces And Dependencies

- Every books query takes the reader's venues from the session's membership: the whole business for the
  owner, the business manager and the accountant; their venues for a venue manager.

- The web reads everything through `@hashinet/types` (a new `books.ts`).
- Totals come from the API (ADR-0003).
- Copy says "mobile money", never the company.
- Business days are counted in `Africa/Dar_es_Salaam`.
- B2 depends on billing's invoices and payments. B5 depends on billing's fee rule. B3 depends on
  decision 1 for storage.
