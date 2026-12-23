-- AlterEnum
ALTER TYPE "handover_settled" ADD VALUE 'returned';

-- AlterTable
ALTER TABLE "cash_handovers" ADD COLUMN     "counted_by_id" UUID,
ADD COLUMN     "return_seen_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "expenses" ADD COLUMN     "decline_seen_at" TIMESTAMPTZ(3);

-- AddForeignKey
ALTER TABLE "cash_handovers" ADD CONSTRAINT "cash_handovers_counted_by_id_fkey" FOREIGN KEY ("counted_by_id") REFERENCES "memberships"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- Counted in the receiver's place only once counted, and only for a handover to a person. A returned
-- handover is counted at nothing, by no one. The new label is compared as text: Postgres refuses an enum
-- value in the transaction that adds it.
ALTER TABLE "cash_handovers" ADD CONSTRAINT "cash_handovers_counted_by_check" CHECK (
  "counted_by_id" IS NULL OR ("got_tsh" IS NOT NULL AND "to_id" IS NOT NULL)
);
ALTER TABLE "cash_handovers" ADD CONSTRAINT "cash_handovers_returned_check" CHECK (
  ("settled"::text = 'returned') IS NOT TRUE OR ("got_tsh" = 0 AND "counted_by_id" IS NULL)
);
ALTER TABLE "cash_handovers" ADD CONSTRAINT "cash_handovers_return_seen_check" CHECK (
  "return_seen_at" IS NULL OR "settled"::text = 'returned'
);
-- Only a declined cost (voided before it was approved) has a notice to dismiss.
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_decline_seen_check" CHECK (
  "decline_seen_at" IS NULL OR ("voided_at" IS NOT NULL AND "approved_at" IS NULL)
);
CREATE INDEX "cash_handovers_counted_by_id_idx" ON "cash_handovers"("counted_by_id");
