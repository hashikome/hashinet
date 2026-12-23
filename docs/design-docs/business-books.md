# A business's books

Status: current for the accountant, the menus, Accounts, Expenses and Bills to pay; cash in people's
hands, Cash and loans, and Reports › Financial with closing months are planned
([business-books plan](../exec-plans/active/business-books.md)).

How a business keeps its books in HashiNet. Why they are records with every figure derived is
[ADR-0021](../engineering-decisions/0021-the-books-are-records.md); who may do what is
[ADR-0011](../engineering-decisions/0011-platform-and-business-scopes.md).

## Who keeps them

| Role | Books |
| --- | --- |
| Owner | the whole business's; alone adds accounts and ways to be paid |
| Business manager | the whole business's; reads Accounts and the ways to be paid |
| Accountant | the whole business's; reads Accounts and the ways to be paid; never sells, refunds, or reaches vouchers, sessions or devices |
| Venue manager | their venues' Sales, Expenses and bills; never Accounts, HashiNet's bills or "I've paid" |
| Venue operator | none: their day is on Today |

`books.read` gives the Finance menu; `money_account.read` (owner, business manager, accountant) Accounts;
`money_account.manage` and `payment_way.manage` are the owner's. `expense.read` and `expense.record` are
everyone's who keeps books, a venue manager's for their venues; `money_account.choose` lets them pick an
account by name to say where money left. `bill.claim` ("I've paid") is the whole business's books'
people's; `bill.confirm` is HashiNet's admin's and managers'. HashiNet's staff have none of the books'
own actions, and never see `expense.*` or `money_account.*` entries in the Audit log.

## Menus

A business's menu (prototype `NAV`):

- **Finance:** Sales (`/sales`), Expenses (`/finance/expenses`), Bills to pay (`/bills`: HashiNet's
  invoices and the other bills), Accounts (`/finance/accounts`). A venue manager's Finance holds Sales,
  Expenses and Bills to pay with their venues' bills alone.
- **Reports:** Takings (`/reports/sales`) and Usage (`/reports/usage`). HashiNet's own Reports have
  Sales across businesses in place of Takings.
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

On the page, Accounts lists the accounts with the ways landing in each; Ways to be paid lists each way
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
