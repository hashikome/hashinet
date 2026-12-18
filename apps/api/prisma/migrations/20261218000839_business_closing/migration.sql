-- AlterTable
ALTER TABLE "businesses" ADD COLUMN     "closed_at" TIMESTAMPTZ(3),
ADD COLUMN     "closed_by_user_id" UUID,
ADD COLUMN     "closed_reason" VARCHAR(200),
ADD COLUMN     "deletes_at" TIMESTAMPTZ(3);

-- A closed business has a day it is deleted, and since when; an active one has neither.
ALTER TABLE "businesses" ADD CONSTRAINT "businesses_closed_dated"
  CHECK (("status" = 'closed') = ("closed_at" IS NOT NULL AND "deletes_at" IS NOT NULL));
