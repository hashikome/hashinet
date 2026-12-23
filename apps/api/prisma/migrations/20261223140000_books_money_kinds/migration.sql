-- An enum value can't be used in the transaction that adds it: the statement issue's kind comes first.
ALTER TYPE "issue_kind" ADD VALUE 'statement_difference';
