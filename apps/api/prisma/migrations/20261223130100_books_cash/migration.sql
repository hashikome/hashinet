-- CreateEnum
CREATE TYPE "handover_settled" AS ENUM ('recover', 'written_off');

-- AlterTable
ALTER TABLE "businesses" ADD COLUMN     "petty_limit_tsh" INTEGER NOT NULL DEFAULT 20000;

-- AlterTable
ALTER TABLE "expenses" ADD COLUMN     "approved_at" TIMESTAMPTZ(3),
ADD COLUMN     "approved_by_id" UUID,
ADD COLUMN     "held_by_id" UUID,
ADD COLUMN     "receipt_key" VARCHAR(160);

-- CreateTable
CREATE TABLE "cash_handovers" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "business_id" UUID NOT NULL,
    "from_id" UUID NOT NULL,
    "to_id" UUID,
    "account_id" UUID,
    "amount_tsh" INTEGER NOT NULL,
    "got_tsh" INTEGER,
    "counted_at" TIMESTAMPTZ(3),
    "on" DATE NOT NULL,
    "settled" "handover_settled",
    "settled_at" TIMESTAMPTZ(3),
    "settled_by_id" UUID,
    "write_off_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cash_handovers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "cash_handovers_write_off_id_key" ON "cash_handovers"("write_off_id");

-- CreateIndex
CREATE INDEX "cash_handovers_business_id_created_at_idx" ON "cash_handovers"("business_id", "created_at");

-- CreateIndex
CREATE INDEX "cash_handovers_from_id_idx" ON "cash_handovers"("from_id");

-- CreateIndex
CREATE INDEX "cash_handovers_to_id_idx" ON "cash_handovers"("to_id");

-- CreateIndex
CREATE INDEX "expenses_held_by_id_idx" ON "expenses"("held_by_id");

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_held_by_id_fkey" FOREIGN KEY ("held_by_id") REFERENCES "memberships"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_handovers" ADD CONSTRAINT "cash_handovers_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_handovers" ADD CONSTRAINT "cash_handovers_from_id_fkey" FOREIGN KEY ("from_id") REFERENCES "memberships"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_handovers" ADD CONSTRAINT "cash_handovers_to_id_fkey" FOREIGN KEY ("to_id") REFERENCES "memberships"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_handovers" ADD CONSTRAINT "cash_handovers_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "money_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_handovers" ADD CONSTRAINT "cash_handovers_settled_by_id_fkey" FOREIGN KEY ("settled_by_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_handovers" ADD CONSTRAINT "cash_handovers_write_off_id_fkey" FOREIGN KEY ("write_off_id") REFERENCES "expenses"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- Paid from cash: whose cash it is, and approval only there; each way of paying carries what it needs.
ALTER TABLE "expenses" DROP CONSTRAINT "expenses_paid_check";
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_paid_check" CHECK (
  CASE "paid"
    WHEN 'business' THEN "account_id" IS NOT NULL AND "owed_to" IS NULL AND "owed_to_id" IS NULL AND "due_on" IS NULL
    WHEN 'own_money' THEN "account_id" IS NULL AND "owed_to" IS NULL AND "owed_to_id" IS NULL AND "due_on" IS NULL
    WHEN 'cash' THEN "account_id" IS NULL AND "owed_to" IS NULL AND "owed_to_id" IS NULL AND "due_on" IS NULL
    ELSE "account_id" IS NULL AND "owed_to" IS NOT NULL
  END
);
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_cash_check" CHECK (
  ("paid" = 'cash') = ("held_by_id" IS NOT NULL)
  AND ("paid" = 'cash' OR ("receipt_key" IS NULL AND "approved_at" IS NULL AND "approved_by_id" IS NULL))
);
ALTER TABLE "businesses" ADD CONSTRAINT "businesses_petty_limit_check" CHECK ("petty_limit_tsh" >= 0);
-- To a person or into an account; counted at most what was handed; settled only when short.
ALTER TABLE "cash_handovers" ADD CONSTRAINT "cash_handovers_to_check" CHECK (num_nonnulls("to_id", "account_id") = 1);
ALTER TABLE "cash_handovers" ADD CONSTRAINT "cash_handovers_amount_check" CHECK ("amount_tsh" > 0);
ALTER TABLE "cash_handovers" ADD CONSTRAINT "cash_handovers_count_check" CHECK (
  ("got_tsh" IS NULL) = ("counted_at" IS NULL)
  AND ("got_tsh" IS NULL OR "got_tsh" BETWEEN 0 AND "amount_tsh")
  AND ("account_id" IS NULL OR "got_tsh" = "amount_tsh")
);
ALTER TABLE "cash_handovers" ADD CONSTRAINT "cash_handovers_settled_check" CHECK (
  ("settled" IS NULL AND "settled_at" IS NULL AND "write_off_id" IS NULL)
  OR ("settled" IS NOT NULL AND "settled_at" IS NOT NULL AND "got_tsh" < "amount_tsh"
      AND ("settled" = 'written_off') = ("write_off_id" IS NOT NULL))
);
