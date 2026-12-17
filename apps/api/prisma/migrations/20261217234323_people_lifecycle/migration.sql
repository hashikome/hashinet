-- CreateEnum
CREATE TYPE "person_state" AS ENUM ('active', 'leaving', 'deactivated', 'removed');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "deleted_at" TIMESTAMPTZ(3),
ADD COLUMN     "deletes_at" TIMESTAMPTZ(3),
ADD COLUMN     "removed_from_auth_at" TIMESTAMPTZ(3),
ADD COLUMN     "state" "person_state" NOT NULL DEFAULT 'active',
ADD COLUMN     "state_by_user_id" UUID,
ADD COLUMN     "state_from" VARCHAR(160),
ADD COLUMN     "state_reason" VARCHAR(200),
ADD COLUMN     "state_since" TIMESTAMPTZ(3);

-- Anyone not active has a day their data is deleted, and since when.
ALTER TABLE "users" ADD CONSTRAINT "users_state_dated"
  CHECK (("state" = 'active') = ("state_since" IS NULL AND "deletes_at" IS NULL));

-- People who lost their last role before this (admin@hashikome.com, 18 December 2026) are removed from
-- that removal, so their deletion is counted from it (ADR-0020, 3).
WITH last AS (
  SELECT DISTINCT ON (m."user_id") m."user_id", m."updated_at", m."scope", b."name" AS "business"
  FROM "memberships" m LEFT JOIN "businesses" b ON b."id" = m."business_id"
  ORDER BY m."user_id", m."updated_at" DESC
)
UPDATE "users" u
SET "state" = 'removed',
    "state_since" = last."updated_at",
    "deletes_at" = last."updated_at" + INTERVAL '30 days',
    "state_from" = CASE WHEN last."scope" = 'platform' THEN 'HashiNet''s team' ELSE last."business" END
FROM last
WHERE last."user_id" = u."id"
  AND NOT EXISTS (SELECT 1 FROM "memberships" a WHERE a."user_id" = u."id" AND a."status" = 'active');
