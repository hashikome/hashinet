# A business's books

Status: current for the accountant, the menus and Accounts; Expenses and Bills to pay, cash in people's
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
| Venue manager | their venues' Sales; never Accounts or HashiNet's bills |
| Venue operator | none: their day is on Today |

`books.read` gives the Finance menu; `money_account.read` (owner, business manager, accountant) Accounts;
`money_account.manage` and `payment_way.manage` are the owner's. HashiNet's staff have none of them.

## Menus

A business's menu (prototype `NAV`):

- **Finance:** Sales (`/sales`), Bills to pay (`/bills`, HashiNet's invoices), Accounts
  (`/finance/accounts`). A venue manager's Finance holds Sales.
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
