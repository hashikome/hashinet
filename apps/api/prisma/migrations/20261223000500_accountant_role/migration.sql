-- The accountant keeps a business's books (docs/exec-plans/active/business-books.md, B1). Its own
-- migration: a new enum value can't be used in the transaction that adds it.
ALTER TYPE "membership_role" ADD VALUE 'accountant' AFTER 'business_manager';
