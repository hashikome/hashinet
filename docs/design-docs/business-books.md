# A business's books

Status: current.

How a business keeps its books in HashiNet. Why they are records with every figure derived is
[ADR-0021](../engineering-decisions/0021-the-books-are-records.md); who may do what is
[ADR-0011](../engineering-decisions/0011-platform-and-business-scopes.md).
Deleting a business deletes its books with it (ADR-0020): `platform/businesses/business-deletion.ts`
names every table it clears and relies on no cascade, so a new books table is added there; HashiNet's
invoices and payments stay.

## Who keeps them

| Role | Books |
| --- | --- |
| Owner | the whole business's; alone adds accounts and ways to be paid |
| Business manager | the whole business's; reads Accounts and the ways to be paid |
| Accountant | the whole business's; reads Accounts and the ways to be paid; never sells, refunds, or reaches vouchers, sessions or devices |
| Venue manager | their venues' Sales, Expenses and bills; never Accounts, HashiNet's bills or "I've paid" |
| Venue operator | their own cash on Today: hand it over, pay a small cost from it |

`books.read` gives the Finance menu; `money_account.read` (owner, business manager, accountant) Accounts;
`money_account.manage` and `payment_way.manage` are the owner's. `expense.read` and `expense.record` are
everyone's who keeps books, a venue manager's for their venues; `money_account.choose` lets them pick an
account by name to say where money left. `bill.claim` ("I've paid") is the whole business's books'
people's; `bill.confirm` is HashiNet's admin's and managers'. Cash: `cash.read`, `cash.hand_over` and
`cash.pay_cost` are whoever sells' (owner, managers, operators; the accountant reads); `cash.count` and
`cash.approve` the owner's and managers' (a venue manager at their venues); `cash.settle` and
`cash.limit` the owner's. `month.close` is the owner's and the accountant's, `month.reopen` the owner's
alone. HashiNet's staff have none of the books' own actions, and never see `expense.*`,
`money_account.*`, `cash.*` or `month.*` entries in the Audit log.

## Menus

A business's menu (prototype `NAV`):

- **Finance:** Sales (`/sales`), Expenses (`/finance/expenses`), Bills to pay (`/bills`: HashiNet's
  invoices and the other bills), Cash and loans (`/finance/cash`), Accounts (`/finance/accounts`). A
  venue manager's Finance holds Sales, Expenses, Bills to pay and Cash, for their venues alone.
- **Reports:** Financial (`/reports/financial`, for whoever keeps the books), Takings
  (`/reports/sales`) and Usage (`/reports/usage`). HashiNet's own Reports have its own books as
  Financial ([HashiNet's own books](#hashinets-own-books)) and Sales across businesses in place of
  Takings.
- **Business:** Venues and People. **Manage:** Routers and Devices.

## Accounts

`money_accounts` holds where the money sits: its name, kind (`bank_account`, `mobile_money_wallet`,
`payment_provider`, `cash_box`), provider, number, holder, branch (a bank's only), opening balance and
day. A bank account or a wallet needs its provider, number and holder, because guests pay to it.

Each `payment_ways` row lands in one account (`account_id`, required):

- a **mobile money wallet** or **bank account** way is that account: its number and name are the
  account's, and the API reads them from it;
- a **Lipa namba** keeps its own provider, number and name, and chooses the account it pays into.

A counter sale records the account its way landed in (`payments.account_id`). The API is
`GET` and `POST /api/money-accounts` (`apps/api/src/books/accounts/`), and the ways' routes in
`apps/api/src/venues/payment-ways/`.

On the page, Accounts lists the accounts with the ways landing in each and each one's balance today; Ways to be paid lists each way
with where it is used and the account it lands in. Add a way to be paid is two steps: its kind, its
details and its account; then what whoever sells reads out, to check before saving.

The migration that added accounts made one per existing way: a mobile number or bank way became an
account of its own details, and a Lipa namba an account named after it, opened at TSh 0. A name two ways
shared was suffixed " (2)"; an old sale was linked to an account only where one account had the number
it was paid to.

## Expenses

`expenses` holds what the business spends: its venue (null for the whole business), what, category (a
fixed list: HashiNet fees, SMS credits, Labour, Utilities, Internet, Rent, Transport, General, Loan
interest, Buildings and equipment), amount in whole shillings, day, and how it was paid (`paid`):

- `business`: from one of its accounts (`account_id`);
- `own_money`: the owner's own money is one expense, the capital it put in derived from it; anyone
  else's is owed back to them (`owed_to_id`, their name in `owed_to`);
- `owed`: a bill from a supplier (`owed_to`, its invoice number, `due_on`), paid in parts by
  `expense_payments`, each from an account, never more than is left.

A record is never edited. **Correct** adds a row that `corrects` the old one (each corrected once, with a
reason), copying how it was paid; part payments hang on the chain's first row (`first_id`), so a
corrected bill keeps what was paid, and it can't be corrected below that. **Void** takes out an expense
entered in error, with a reason, only while nothing is paid on it. The current row of a chain is the one
neither voided nor corrected.

HashiNet's own invoices are lines of their own, derived from billing and never copied
(`books/expenses/costs.ts`): a month's fees are a cost of that month, a router setup an investment, what
a credit note took off is not a cost. A venue manager sees those of their venues.

Finance › Expenses shows three figures, by default for the last whole month and for the venue in view:
what it cost, what is owed now and what was invested; then the month's lines, filtered by month, venue
and status, each with Record payment, Correct and Void. The API is `/api/expenses`
(`apps/api/src/books/expenses/`).

## Bills to pay

Bills to pay holds HashiNet's invoices (for those who read the business's billing) and the other bills,
oldest first, each with Record payment; while anything is owed to HashiNet, How to pay HashiNet lists
where to pay it (Fees' "Where businesses pay"), each detail to copy. A venue manager's lists their
venues' bills alone.

A bill due within 3 days, or overdue, is an issue (`supplier_bill_due`, one per bill, keyed by the
chain's first row) for whoever keeps the whole business's books (`issue.books.read`); an hourly job
(`bill-issues.ts`) keeps it in step: due or overdue, and at the bill's venue. Paying it in full,
correcting it down to what was paid, or voiding it closes it, saying whether it was paid or voided.
Nothing goes to the supplier.

**"I've paid"** tells HashiNet that one of its invoices is paid: the amount, the account it was paid from
and its reference (`bill_claims`, `apps/api/src/platform/billing/claims.ts`). One claim waits per
invoice, never for more than is left. HashiNet's admin or a manager confirms it on the business's bill
page ("Told as paid"), which records the payment by the account's kind (a bank account by bank transfer,
a wallet or provider by mobile money, a cash box in cash). Confirm refuses a claim whose invoice was paid
or voided since, and records nothing. The last confirmed claim's account gives Verify identity its third
fact (ADR-0020, 6): the last 3 digits of its number, never counted while a way to be paid lands in that
account, since guests may have seen it.

A payment's account is the payment's own (`bill_payments.account_id`): a confirmed claim gives it its
account. One HashiNet records with no claim is **unnamed** (no account, no claim: `UNNAMED` in
`platform/billing/unnamed.ts`, the one rule every reader uses) and opens "Which account paid INV-…?" (`payment_account`,
keyed `payment:<id>`) for whoever may say a bill is paid (`bill.claim`). Bills to pay offers **Name the
account** on the invoice it paid, and Cash and loans on its row; naming it resolves the issue. Which
account paid is the business's books: its audit line keeps the account under `account` and is filed
with the books, and the billing account says whether a payment is unnamed only to the business, so
HashiNet's team never reads it.

## Cash in people's hands

Cash stays with whoever took it, across days, until it is handed over and counted or paid into an
account. Nothing stores the figure: `books/cash/held.ts` works it out for everyone at once from the
records:

- **held:** the cash sales a person recorded, and the handovers they received and counted; less their
  cash refunds, the counted handovers they gave, and the approved costs paid from their cash;
- **handed out:** what they handed over that isn't counted yet, still theirs;
- **free:** held, less what is handed out and the costs waiting for approval. Only free cash is handed
  over or spent.

`cash_handovers` records each handover: from a person to a person, or into an account (`account_id`,
counted at once). The person it went to counts it, and only they see it to count (`cash_to_count`, an
issue of theirs alone). A count can't be more than was handed; found short, only what arrived moves,
and the shortfall stays with the giver as a `cash_short` issue for the owner, who **recovers** it
(it stays with them to hand over) or **writes it off**: a General cost paid from the giver's cash,
approved at once and linked to the handover (`write_off_id`).

A small cost is paid from cash (`expenses.paid = cash`, `held_by_id`) with a photo of its receipt,
whose file is the cost's alone. Up to the business's limit (`businesses.petty_limit_tsh`, TSh 20,000
until the owner changes it in Settings › General) it counts at once; above it, it waits out of the
books and is kept back from the payer's free cash until the owner, or a manager at its venue other
than the payer, approves it (`cost_to_approve`: an issue for those who may approve it, never its payer
unless they are the owner). Raising one above the limit by Correct needs the
same approval, given by whoever corrects it. Voiding a cost from cash gives the cash back. The owner's own
cost above the limit is approved by the owner and shown "self-approved by the owner"; no one else
approves their own. Whoever may approve a waiting cost may **Decline** it instead, with a reason: it never
enters the books (a void before approval), its cash is free again, and the payer is told.

Cash handed to someone who goes before counting it goes back to its giver (`books/cash/returns.ts`):
counted at nothing and settled `returned`, at once on a removal, a Deactivate or a person's Leave (a
Leave cancelled within its 30 days doesn't hand it to them again; Leave lists what goes back). Nobody
hands cash to someone who has left or been deactivated. While a receiver is away, a manager who
outranks them and reaches all their venues may **count it for them** (`counted_by_id`): the cash is
then theirs. The giver is told on Cash, and an operator on Today, until
they dismiss it (`return_seen_at`; a declined cost's `decline_seen_at`); nothing is emailed. Team ›
Remove says what would go back; Deactivate, done by HashiNet's admin, says only that it goes back,
since the amounts are the business's books.

**Receipts** are shrunk to about 1600px on the phone before upload (`apps/web/lib/photo.ts`); the API
takes at most 5 MB, re-encodes them as WebP, at most 1600px, without the phone's metadata, and keeps them in the
private file store (`core/files/`, shared with the logos: Cloudflare R2 in production) under
`receipts/<business>/`. They are read only through `GET /api/cash/receipts/:expenseId`, by the payer
or by whoever reads that venue's expenses or approves its costs; a daily job removes a photo no cost
names after a day.

Finance › Cash shows the cash in people's hands and the reader's own; what waits for them to count;
the costs to approve, each with its receipt; where the cash is, person by person, with Count it,
Recover and Write off; and today's movements, each once as it stands now. A venue manager's covers the
people at their venues, and only what they sold, refunded or spent there.
An operator's cash is on Today, with Pay a cost and Hand over cash. The API is `/api/cash`
(`apps/api/src/books/cash/`).

## Cash and loans

Nothing stores a balance. `books/money/ledger.ts` reads every movement through the business's
accounts from the records, in one query:

- mobile money sales by the account they landed in, a line a venue a business day, and mobile money
  refunds by the account they left (`refunds.account_id`): the account the sale landed in, or, for a
  cash sale paid back by mobile money, the account behind the way to be paid it went back through, which
  the refund asks for;
- expenses paid from an account, and payments on bills;
- HashiNet's invoices paid from an account: the payment's own account, from its claim or named later;
- cash paid in, as counted;
- money added and taken out (`money_moves`), and transfers between accounts (`account_transfers`).

An account's balance on a day is its opening balance, from its opening day, and every line from that
day to the day. A line before the opening day is already in the opening balance.

`money_moves` holds money that is not a sale or a cost: own money put in (`capital`), a loan received
(`loan`), drawings, a loan's repayment (`repayment`, naming the loan, never more than is still owed),
and money in found on a statement (`found`). Money taken out, and a transfer, can't be more than the
account holds today. The owner adds and takes out money; the owner or the accountant moves it between
accounts and checks statements.

Finance › Cash and loans, for whoever reads the business's accounts, adds to Cash:

- **Cash today**, in the accounts and in people's hands; **Money added, net** (own money put in, an
  expense the owner paid with their own money among it, less drawings); **Loans owed**; and
  **Runway**: trading costs a month over the last three whole months, and how many months the cash
  lasts at that rate. While sales cover those costs it reads "Not shrinking".
- **Where the cash is**: each account, with its balance and the day it was checked to; each unnamed
  payment to HashiNet ("Paid to HashiNet, account not named"), which the money in the accounts is
  already less by; then each person's cash, and the total.
- **Cash flow**: this month to date, and since the books began (the first account's opening month, or
  the first record before it). Sales in, less refunds; trading costs as they were paid, a bill by its
  payments and HashiNet's invoices by what was paid on them, on the day it arrived; investment; money added and taken out; the change in cash.
- **Money added and taken out**, and **Loans** with what was repaid, what is owed and Record a
  repayment.

Each account has its page (`/finance/cash/accounts/:id`): its balance, the day it was checked to,
its movements with the running balance, and its statement checks. **Check against statement** takes the
statement's last day and its closing balance, and records the books' balance on that day beside it
(`statement_checks`). A difference is a `statement_difference` issue for whoever may check statements,
until **Record the cause** says what it was: charges the account took (a General cost paid from the
account on the statement's day), money in not recorded (`found`), or a missing record, said in words.
An account has one difference at a time: a new check waits until the open one's cause is recorded.
The cause books the difference as the books stand when it is recorded, and the cost or found money it
makes stands with the check (Correct and Void refuse it). An account is checked to the last statement
day whose books still say what the statement said, or whose cause is a missing record.

The API is `/api/money` (`apps/api/src/books/money/`): the view, an account's page, moves, transfers,
checks and causes.

## Financial and closing months

Reports › Financial (`/reports/financial`) is accounts for running the business, not tax accounts: a
month at a time, chosen from the months the books hold (the last whole month by default), for the venues
in view. Its tabs:

- **Overview**: Needs attention (a loss, bills owed, cash still with people, costs waiting for
  approval), profit or loss by month, where the month's money went out of every TSh 100 of net sales,
  and the Months to close.
- **Profit and loss**, against the month before: vouchers sold, refunds, net sales; direct costs
  (HashiNet's fees, SMS credits) to the gross profit; overheads to the operating profit; finance (loan
  interest) to the net profit or loss. Investment is never a month's cost. HashiNet's fees for a month
  are its invoice's lines, less what credit notes took off them; for a month not invoiced yet, the fee
  to date, priced by the same rule and records as the monthly run (`platform/billing/month-fees.ts`).
- **Venues**: each venue's sales, its costs (its own share of HashiNet's fees among them) and its
  profit; costs for no one venue apart, as Business-wide costs.
- **Cash flow** and the accounts' balance at each month's end, and **Owns and owes** today (the
  accounts, cash in hands and equipment at cost; bills not yet paid and loans): the whole business's
  only, so with every venue in view.

A venue manager reads Overview, Profit and loss and Venues for their venues, never HashiNet's bills.
**Export for the bank** (whoever reads the accounts) downloads the month's profit and loss, cash flow,
and owns and owes as one A4 PDF.

**Closing a month** keeps its figures as they were (`month_closes`). Each record keeps the day it
happened (`on`, which the accounts' balances and statement checks read) and the day it counts
(`booked_on`, which Financial, Expenses and the cash flow read). A record dated in a closed month is
booked on the day it is recorded, and Expenses shows it "(recorded late)", with the day it is dated; a
HashiNet invoice or payment for a closed month counts in the month it was issued or recorded, and a
credit note issued after the close is a line of its own, taken off in the month it was issued. A cash
cost approved after its month closed counts on the day it was approved. Correct and Void stay open on
what a closed month holds, as accounting systems book a correction in the open period: a correction or
a void is booked when it is made, and once the month it changes is closed, that month keeps the line as
booked and the open month takes it back ("…, reversed (recorded late)") and books what replaced it, or
nothing for a void. A bill's payments stay with the line booked in their month. The expense's chain of
corrections (`corrects_id`) is read this way in `bookedLines` (`books/expenses/expenses.service.ts`);
nothing extra is stored. A month can be closed once it is over, from the first account's opening month, and
from November 2026 once HashiNet's monthly run has invoiced it, so a closed month never holds the fee
estimate. Reopening a month reopens every later closed month with it, since what was booked late out
of a month sits in a later one; the owner closes them again. A HashiNet invoice voided after its month was closed (by HashiNet, or when a site or venue is
removed) stays in that month, and the void takes it back in the month it was voided, as a line of its own. The Months panel says which accounts aren't checked to its end. Closing and reopening are in
the business's Audit log. The books' dates are never before 2000.

The API is `/api/books/financial` (`apps/api/src/books/financial/`), with `statements` for the PDF and
`/api/books/months/:month/close` and `reopen`; which months are closed and how a record is booked is
`apps/api/src/books/months/closed.ts`.

## HashiNet's own books

On the platform, Reports › Financial (`/reports/financial`, for HashiNet's admin and managers,
`books.platform.read`) is HashiNet's own accounts, read from its invoices, credit notes, payments and
Costs: nothing is entered there, and a business's own sales and books never appear in it. Its tabs are
Overview (a loss and every overdue invoice, profit or loss by month, where the month's billing went),
Profit and loss against the month before (billed by kind, less credit notes, then costs by kind),
Businesses (what each was billed in the month, what it paid in it and what it owes now) and Cash flow
(what businesses paid in less costs, for the month and since billing began).

A month's fees count in the month they are for, and the month the monthly run hasn't priced yet at its
fee to date (`platform/billing/month-fees.ts`); a one-off charge counts in the month it was issued; a
credit note, a payment and a cost count in the month each is dated, and a void invoice was never billed.
HashiNet closes no months: an issued invoice is never changed, and a correction is a credit note dated
when it is issued. What is owed and overdue now are Billing's Due now and Overdue now, from any month.
Billing's Billed, a worklist, also carries one-off charges still unpaid from earlier months, and says how
much of it they are. The API is `/api/platform/financial` (`apps/api/src/platform/financial/`).

## Open

- Receipt photos share the logos' private bucket, under `receipts/`. A bucket of their own, with its own
  key, waits for Paul to create them.
