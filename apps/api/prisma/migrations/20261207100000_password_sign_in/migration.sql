-- Sign-in with a passkey or a password (ADR-0018): a session signed in with a password alone takes the
-- place of one signed in with an email code, so the value is renamed and every row keeps its meaning.
ALTER TYPE "sign_in_method" RENAME VALUE 'email_code' TO 'password';

-- The per-person budget now counts password-reset emails instead of sign-in codes.
ALTER TABLE "sign_in_code_budgets" RENAME TO "password_reset_budgets";
ALTER TABLE "password_reset_budgets" RENAME COLUMN "codes_sent" TO "emails_sent";
ALTER TABLE "password_reset_budgets" RENAME CONSTRAINT "sign_in_code_budgets_pkey" TO "password_reset_budgets_pkey";
ALTER TABLE "password_reset_budgets" RENAME CONSTRAINT "sign_in_code_budgets_user_id_fkey" TO "password_reset_budgets_user_id_fkey";

-- Sign-in codes in flight are void: nothing reads them any more. Verification identifiers are
-- stored hashed from now on, so plain ones left behind could never match.
DELETE FROM "verifications";
