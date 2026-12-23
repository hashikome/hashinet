-- B3's new values, on their own: PostgreSQL refuses a new enum value in the transaction that adds it,
-- and the next migration's checks name them.
ALTER TYPE "expense_paid" ADD VALUE 'cash';
ALTER TYPE "issue_kind" ADD VALUE 'cash_to_count';
ALTER TYPE "issue_kind" ADD VALUE 'cash_short';
ALTER TYPE "issue_kind" ADD VALUE 'cost_to_approve';
