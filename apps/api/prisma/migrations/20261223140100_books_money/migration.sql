-- CreateEnum
CREATE TYPE "money_move_kind" AS ENUM ('capital', 'loan', 'found', 'drawings', 'repayment');

-- CreateEnum
CREATE TYPE "statement_cause" AS ENUM ('charge', 'missing');

-- CreateTable
CREATE TABLE "money_moves" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "business_id" UUID NOT NULL,
    "kind" "money_move_kind" NOT NULL,
    "counterparty" VARCHAR(120) NOT NULL,
    "account_id" UUID NOT NULL,
    "amount_tsh" INTEGER NOT NULL,
    "on" DATE NOT NULL,
    "booked_on" DATE NOT NULL,
    "note" VARCHAR(200),
    "loan_id" UUID,
    "recorded_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "money_moves_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account_transfers" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "business_id" UUID NOT NULL,
    "from_id" UUID NOT NULL,
    "to_id" UUID NOT NULL,
    "amount_tsh" INTEGER NOT NULL,
    "on" DATE NOT NULL,
    "recorded_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "account_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "statement_checks" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "business_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "statement_on" DATE NOT NULL,
    "statement_tsh" INTEGER NOT NULL,
    "books_tsh" INTEGER NOT NULL,
    "checked_by_id" UUID,
    "cause" "statement_cause",
    "note" VARCHAR(200),
    "expense_id" UUID,
    "move_id" UUID,
    "caused_by_id" UUID,
    "caused_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "statement_checks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "money_moves_business_id_on_idx" ON "money_moves"("business_id", "on");

-- CreateIndex
CREATE INDEX "money_moves_account_id_idx" ON "money_moves"("account_id");

-- CreateIndex
CREATE INDEX "account_transfers_business_id_on_idx" ON "account_transfers"("business_id", "on");

-- CreateIndex
CREATE INDEX "account_transfers_from_id_idx" ON "account_transfers"("from_id");

-- CreateIndex
CREATE INDEX "account_transfers_to_id_idx" ON "account_transfers"("to_id");

-- CreateIndex
CREATE UNIQUE INDEX "statement_checks_expense_id_key" ON "statement_checks"("expense_id");

-- CreateIndex
CREATE UNIQUE INDEX "statement_checks_move_id_key" ON "statement_checks"("move_id");

-- CreateIndex
CREATE INDEX "statement_checks_business_id_created_at_idx" ON "statement_checks"("business_id", "created_at");

-- CreateIndex
CREATE INDEX "statement_checks_account_id_idx" ON "statement_checks"("account_id");

-- AddForeignKey
ALTER TABLE "money_moves" ADD CONSTRAINT "money_moves_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "money_moves" ADD CONSTRAINT "money_moves_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "money_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "money_moves" ADD CONSTRAINT "money_moves_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "money_moves"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "money_moves" ADD CONSTRAINT "money_moves_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_transfers" ADD CONSTRAINT "account_transfers_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_transfers" ADD CONSTRAINT "account_transfers_from_id_fkey" FOREIGN KEY ("from_id") REFERENCES "money_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_transfers" ADD CONSTRAINT "account_transfers_to_id_fkey" FOREIGN KEY ("to_id") REFERENCES "money_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_transfers" ADD CONSTRAINT "account_transfers_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "statement_checks" ADD CONSTRAINT "statement_checks_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "statement_checks" ADD CONSTRAINT "statement_checks_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "money_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "statement_checks" ADD CONSTRAINT "statement_checks_checked_by_id_fkey" FOREIGN KEY ("checked_by_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "statement_checks" ADD CONSTRAINT "statement_checks_caused_by_id_fkey" FOREIGN KEY ("caused_by_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "statement_checks" ADD CONSTRAINT "statement_checks_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "expenses"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "statement_checks" ADD CONSTRAINT "statement_checks_move_id_fkey" FOREIGN KEY ("move_id") REFERENCES "money_moves"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- What the models say in words, held by the database.
ALTER TABLE "money_moves"
  ADD CONSTRAINT "money_moves_amount_check" CHECK ("amount_tsh" > 0),
  -- A repayment, and only a repayment, pays a loan.
  ADD CONSTRAINT "money_moves_loan_check" CHECK (("kind" = 'repayment') = ("loan_id" IS NOT NULL));

ALTER TABLE "account_transfers"
  ADD CONSTRAINT "account_transfers_amount_check" CHECK ("amount_tsh" > 0),
  ADD CONSTRAINT "account_transfers_accounts_check" CHECK ("from_id" <> "to_id");

ALTER TABLE "statement_checks"
  -- A cause is recorded with who and when, and only for a difference.
  ADD CONSTRAINT "statement_checks_caused_check" CHECK (
    num_nonnulls("cause", "caused_at") IN (0, 2)
    AND ("cause" IS NULL OR "statement_tsh" <> "books_tsh")
  ),
  -- A charge is recorded as a cost (the statement had less) or as money found (it had more); a missing
  -- record is said in words.
  ADD CONSTRAINT "statement_checks_cause_check" CHECK (
    CASE "cause"
      WHEN 'charge' THEN num_nonnulls("expense_id", "move_id") = 1
      WHEN 'missing' THEN "note" IS NOT NULL AND "expense_id" IS NULL AND "move_id" IS NULL
      ELSE "expense_id" IS NULL AND "move_id" IS NULL
    END
  );
