-- CreateEnum
CREATE TYPE "expense_category" AS ENUM ('labour', 'utilities', 'internet', 'rent', 'transport', 'general', 'loan_interest', 'buildings_equipment');

-- CreateEnum
CREATE TYPE "expense_paid" AS ENUM ('business', 'own_money', 'owed');

-- CreateEnum
CREATE TYPE "bill_claim_state" AS ENUM ('waiting', 'confirmed');

-- AlterEnum
ALTER TYPE "issue_kind" ADD VALUE 'supplier_bill_due';

-- CreateTable
CREATE TABLE "expenses" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "business_id" UUID NOT NULL,
    "venue_id" UUID,
    "what" VARCHAR(160) NOT NULL,
    "category" "expense_category" NOT NULL,
    "amount_tsh" INTEGER NOT NULL,
    "on" DATE NOT NULL,
    "booked_on" DATE NOT NULL,
    "paid" "expense_paid" NOT NULL,
    "account_id" UUID,
    "owed_to" VARCHAR(120),
    "owed_to_id" UUID,
    "invoice_no" VARCHAR(60),
    "due_on" DATE,
    "recorded_by_id" UUID,
    "corrects_id" UUID,
    "first_id" UUID,
    "reason" VARCHAR(240),
    "voided_at" TIMESTAMPTZ(3),
    "voided_by_id" UUID,
    "void_reason" VARCHAR(240),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expenses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_payments" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "expense_id" UUID NOT NULL,
    "amount_tsh" INTEGER NOT NULL,
    "on" DATE NOT NULL,
    "booked_on" DATE NOT NULL,
    "reference" VARCHAR(80),
    "account_id" UUID NOT NULL,
    "recorded_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expense_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bill_claims" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "business_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "amount_tsh" INTEGER NOT NULL,
    "account_id" UUID NOT NULL,
    "reference" VARCHAR(80) NOT NULL,
    "paid_on" DATE NOT NULL,
    "by_id" UUID,
    "state" "bill_claim_state" NOT NULL DEFAULT 'waiting',
    "bill_payment_id" UUID,
    "confirmed_by_id" UUID,
    "confirmed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bill_claims_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "expenses_corrects_id_key" ON "expenses"("corrects_id");

-- CreateIndex
CREATE INDEX "expenses_business_id_on_idx" ON "expenses"("business_id", "on");

-- CreateIndex
CREATE INDEX "expenses_business_id_paid_idx" ON "expenses"("business_id", "paid");

-- CreateIndex
CREATE INDEX "expense_payments_expense_id_idx" ON "expense_payments"("expense_id");

-- CreateIndex
CREATE UNIQUE INDEX "bill_claims_bill_payment_id_key" ON "bill_claims"("bill_payment_id");

-- CreateIndex
CREATE INDEX "bill_claims_business_id_state_idx" ON "bill_claims"("business_id", "state");

-- CreateIndex
CREATE INDEX "bill_claims_invoice_id_idx" ON "bill_claims"("invoice_id");

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "money_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_owed_to_id_fkey" FOREIGN KEY ("owed_to_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_corrects_id_fkey" FOREIGN KEY ("corrects_id") REFERENCES "expenses"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_payments" ADD CONSTRAINT "expense_payments_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "expenses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_payments" ADD CONSTRAINT "expense_payments_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "money_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_payments" ADD CONSTRAINT "expense_payments_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bill_claims" ADD CONSTRAINT "bill_claims_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bill_claims" ADD CONSTRAINT "bill_claims_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bill_claims" ADD CONSTRAINT "bill_claims_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "money_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bill_claims" ADD CONSTRAINT "bill_claims_by_id_fkey" FOREIGN KEY ("by_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bill_claims" ADD CONSTRAINT "bill_claims_bill_payment_id_fkey" FOREIGN KEY ("bill_payment_id") REFERENCES "bill_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bill_claims" ADD CONSTRAINT "bill_claims_confirmed_by_id_fkey" FOREIGN KEY ("confirmed_by_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Every amount is whole shillings above zero; each way of paying carries what it needs and nothing else.
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_amount_check" CHECK ("amount_tsh" > 0);
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_paid_check" CHECK (
  CASE "paid"
    WHEN 'business' THEN "account_id" IS NOT NULL AND "owed_to" IS NULL AND "owed_to_id" IS NULL AND "due_on" IS NULL
    WHEN 'own_money' THEN "account_id" IS NULL AND "owed_to" IS NULL AND "owed_to_id" IS NULL AND "due_on" IS NULL
    ELSE "account_id" IS NULL AND "owed_to" IS NOT NULL
  END
);
-- A correction names the row it corrects, its chain's first row and why; a first row has none of them.
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_correction_check" CHECK (
  ("corrects_id" IS NULL AND "first_id" IS NULL AND "reason" IS NULL)
  OR ("corrects_id" IS NOT NULL AND "first_id" IS NOT NULL AND "reason" IS NOT NULL)
);
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_void_check" CHECK (("voided_at" IS NULL) = ("void_reason" IS NULL));
ALTER TABLE "expense_payments" ADD CONSTRAINT "expense_payments_amount_check" CHECK ("amount_tsh" > 0);
ALTER TABLE "bill_claims" ADD CONSTRAINT "bill_claims_amount_check" CHECK ("amount_tsh" > 0);
ALTER TABLE "bill_claims" ADD CONSTRAINT "bill_claims_state_check" CHECK (
  ("state" = 'waiting' AND "bill_payment_id" IS NULL AND "confirmed_at" IS NULL)
  OR ("state" = 'confirmed' AND "bill_payment_id" IS NOT NULL AND "confirmed_at" IS NOT NULL)
);
