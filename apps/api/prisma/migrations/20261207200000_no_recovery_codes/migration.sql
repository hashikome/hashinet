-- No recovery codes (ADR-0018): a session that signed in or proved itself with one counts down, as a
-- password's, never up; then the value leaves the enum. Postgres can't drop an enum value, so the type
-- is rebuilt.
UPDATE "sessions" SET "signed_in_with" = 'password' WHERE "signed_in_with" = 'recovery_code';
UPDATE "sessions" SET "proved_at" = NULL, "proved_with" = NULL WHERE "proved_with" = 'recovery_code';

ALTER TYPE "sign_in_method" RENAME TO "sign_in_method_old";
CREATE TYPE "sign_in_method" AS ENUM ('password', 'authenticator', 'passkey');
ALTER TABLE "sessions"
  ALTER COLUMN "signed_in_with" TYPE "sign_in_method" USING "signed_in_with"::text::"sign_in_method",
  ALTER COLUMN "proved_with" TYPE "sign_in_method" USING "proved_with"::text::"sign_in_method";
DROP TYPE "sign_in_method_old";
