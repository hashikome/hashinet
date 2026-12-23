-- AlterTable
ALTER TABLE "bill_payments" ADD COLUMN     "account_id" UUID;

-- CreateIndex
CREATE INDEX "bill_payments_account_id_idx" ON "bill_payments"("account_id");

-- AddForeignKey
ALTER TABLE "bill_payments" ADD CONSTRAINT "bill_payments_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "money_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A payment confirmed from an "I've paid" left the account its claim named: copied once, so the
-- payment is the one place its account is read from.
UPDATE "bill_payments" bp SET "account_id" = c."account_id"
FROM "bill_claims" c WHERE c."bill_payment_id" = bp."id";
