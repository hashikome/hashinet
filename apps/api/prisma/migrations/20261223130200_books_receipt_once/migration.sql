-- A receipt's photo belongs to one cost: only a correction, which carries it on, names it again.
CREATE UNIQUE INDEX "expenses_receipt_key_once" ON "expenses" ("receipt_key")
  WHERE "receipt_key" IS NOT NULL AND "corrects_id" IS NULL;
