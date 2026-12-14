-- Sign-in moves to auth's sign-in service, starting fresh (ADR-0019, 6): nobody is carried over. This
-- refuses to run while anyone is in `users`, so it can't meet a database that still holds people: wipe
-- it first, which production does only on the owner's go at cutover. Invitations from before have no
-- link from auth and go too.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "users") THEN
    RAISE EXCEPTION 'users is not empty: the move to auth''s sign-in service starts fresh (ADR-0019). Wipe the database first, on the owner''s go.';
  END IF;
END $$;

DELETE FROM "invitations";

-- CreateEnum
CREATE TYPE "sign_in_purpose" AS ENUM ('sign_in', 'reset', 'invitation');

-- DropForeignKey
ALTER TABLE "accounts" DROP CONSTRAINT "accounts_user_id_fkey";

-- DropForeignKey
ALTER TABLE "password_reset_budgets" DROP CONSTRAINT "password_reset_budgets_user_id_fkey";

-- DropForeignKey
ALTER TABLE "two_factors" DROP CONSTRAINT "two_factors_user_id_fkey";

-- DropIndex
DROP INDEX "invitations_token_digest_key";

-- DropIndex
DROP INDEX "sessions_token_key";

-- AlterTable
ALTER TABLE "invitations" DROP COLUMN "token_digest",
ADD COLUMN     "subject" VARCHAR(32);

-- AlterTable
ALTER TABLE "passkeys" DROP CONSTRAINT "passkeys_pkey",
DROP COLUMN "aaguid",
DROP COLUMN "backed_up",
DROP COLUMN "counter",
DROP COLUMN "created_at",
DROP COLUMN "device_type",
DROP COLUMN "public_key",
DROP COLUMN "transports",
ADD COLUMN     "added_at" TIMESTAMPTZ(3),
ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "id" SET DATA TYPE VARCHAR(64),
ALTER COLUMN "name" SET NOT NULL,
ALTER COLUMN "name" SET DATA TYPE VARCHAR(200),
ALTER COLUMN "credential_id" DROP NOT NULL,
ALTER COLUMN "credential_id" SET DATA TYPE VARCHAR(512),
ADD CONSTRAINT "passkeys_pkey" PRIMARY KEY ("id");

-- AlterTable
ALTER TABLE "sessions" DROP COLUMN "proved_at",
DROP COLUMN "proved_with",
DROP COLUMN "token",
ADD COLUMN     "change_flow" TEXT,
ADD COLUMN     "changes_until" TIMESTAMPTZ(3),
ADD COLUMN     "refresh_token" TEXT NOT NULL,
ADD COLUMN     "service_session" TEXT NOT NULL,
ADD COLUMN     "token_digest" VARCHAR(64) NOT NULL,
ALTER COLUMN "signed_in_with" SET NOT NULL;

-- AlterTable
ALTER TABLE "users" DROP COLUMN "email_verified",
DROP COLUMN "image",
DROP COLUMN "two_factor_enabled",
ADD COLUMN     "has_authenticator" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "has_password" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "passkey_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "subject" VARCHAR(32) NOT NULL;

-- DropTable
DROP TABLE "accounts";

-- DropTable
DROP TABLE "password_reset_budgets";

-- DropTable
DROP TABLE "two_factors";

-- DropTable
DROP TABLE "verifications";

-- CreateTable
CREATE TABLE "sign_in_attempts" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "token_digest" VARCHAR(64) NOT NULL,
    "purpose" "sign_in_purpose" NOT NULL,
    "flow" TEXT,
    "verifier" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "factors" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "invitation_id" UUID,
    "answers" JSONB,
    "passkey" JSONB,
    "next" TEXT,
    "service_session" TEXT,
    "credential_id" VARCHAR(512),
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sign_in_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "sign_in_attempts_token_digest_key" ON "sign_in_attempts"("token_digest");

-- CreateIndex
CREATE UNIQUE INDEX "sign_in_attempts_state_key" ON "sign_in_attempts"("state");

-- CreateIndex
CREATE INDEX "sign_in_attempts_expires_at_idx" ON "sign_in_attempts"("expires_at");

-- CreateIndex
CREATE INDEX "invitations_subject_idx" ON "invitations"("subject");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_digest_key" ON "sessions"("token_digest");

-- CreateIndex
CREATE UNIQUE INDEX "users_subject_key" ON "users"("subject");

