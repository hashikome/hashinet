-- AlterTable
ALTER TABLE "refunds" ADD COLUMN     "account_id" UUID;

-- CreateIndex
CREATE INDEX "refunds_account_id_idx" ON "refunds"("account_id");

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "money_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A mobile money refund so far left the account its sale landed in: copied once, so the refund is the
-- one place its account is read from. A cash refund leaves no account.
UPDATE "refunds" r SET "account_id" = p."account_id"
FROM "payments" p WHERE p."id" = r."payment_id" AND r."method" = 'mobile_money';
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_account_check" CHECK ("method" = 'mobile_money' OR "account_id" IS NULL);
