# ADR-0021: A business's books are records; every figure is worked out from them

Status: accepted, 23 December 2026.

## Context

A business on HashiNet keeps its books in it: what guests paid, what it spent, the bills it owes
(HashiNet's invoices among them), the cash in people's hands, its accounts and loans, and the reports
read from them ([design doc](../design-docs/business-books.md)). The workspace's shared money model,
[business-money.md](https://github.com/hashikome/workspace/blob/main/business-money.md), names the
records and how a month closes for every Hashikome product. Paul chose to build the books in HashiNet
first and to judge later whether the model is worth sharing (23 December 2026).

Who keeps them widens ADR-0011: the accountant keeps the whole business's books, a venue manager keeps
their venues'.

## Options considered

1. **Stored balances and totals** (an account's balance, the cash a person holds, a month's profit),
   updated as each action happens. Fast to read, but every action has to update each total in step,
   and a missed or doubled update leaves a figure that no record explains.
2. **Records only, every figure derived.** Each action writes one record; balances, the cash a person
   holds, profit, cash flow, what the business owns and owes, and HashiNet's invoices as bills are read
   from the records each time.

## Decision

Option 2.

1. **One record per action.** A sale, an expense, a payment of a bill, a handover, a movement between
   accounts and a loan repayment are each one row. Nothing stores a total or a balance.
2. **A closed month stays fixed because nothing can be booked into it, not because its figures are
   stored.** Every record carries the day it belongs to (`on`) and the day it was booked (`booked_on`).
   A record dated in a closed month is booked today and reads "recorded late"; a correction is a new
   row, never an edit; the reports read each figure by the month it was booked in.
3. **Whole shillings.** The books' amounts are `Int` shillings.
4. **Accounts and ways to be paid are apart.** An account is where money sits (a bank account, a mobile
   money wallet, a payment provider, a cash box), with its opening balance and day. A way to be paid is
   what whoever sells reads out to a guest, and it lands in one account: a mobile money wallet or a
   bank account way is that account; a Lipa namba keeps its own number and chooses its account. A sale
   records the account it landed in.
5. **The books are the business's own.** HashiNet's platform staff never read them, nor their Audit log
   rows (ADR-0012); deleting a business deletes its books (ADR-0020).

## What must hold

- No column holds a balance, a running total or a month's figure.
- Every books route refuses HashiNet's staff (403), and the Audit log hides `books` actions from them.
- A payment way's account is of the business, and of the way's kind.

## Evidence

- The approved prototype's `protoData` derives every figure (`money.js`), and its `MAY` table names
  who may do what (AMENDMENTS of 13 and 18 December 2026).
- `test/integration/books/accounts.integration.test.ts` and
  `test/integration/venues/payment-ways.integration.test.ts`.
