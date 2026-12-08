-- Void, the standard word, replaces cancelled (ADR-0013, 6). Renamed, so the reasons already given
-- are kept; the onboarding index and the reason check follow the renamed columns.
ALTER TABLE "invoices" RENAME COLUMN "cancelled_at" TO "voided_at";
ALTER TABLE "invoices" RENAME COLUMN "cancel_reason" TO "void_reason";
ALTER TABLE "invoices" RENAME CONSTRAINT "invoices_cancel_reason" TO "invoices_void_reason";

-- Who voided it; null when it was withdrawn by itself.
ALTER TABLE "invoices" ADD COLUMN "voided_by_id" UUID;
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_voided_by_id_fkey" FOREIGN KEY ("voided_by_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Credit notes: their own numbered document and series.
CREATE SEQUENCE "credit_note_number_seq";

CREATE TABLE "credit_notes" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "number" VARCHAR(20) NOT NULL,
    "business_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "amount_tsh" INTEGER NOT NULL,
    "reason" VARCHAR(240) NOT NULL,
    "issued_at" TIMESTAMPTZ(3) NOT NULL,
    "issued_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_notes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "credit_notes_amount" CHECK ("amount_tsh" > 0),
    CONSTRAINT "credit_notes_reason" CHECK (length(trim("reason")) > 0)
);

CREATE UNIQUE INDEX "credit_notes_number_key" ON "credit_notes"("number");
CREATE INDEX "credit_notes_invoice_id_idx" ON "credit_notes"("invoice_id");
CREATE INDEX "credit_notes_business_id_issued_at_idx" ON "credit_notes"("business_id", "issued_at");

ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_issued_by_id_fkey" FOREIGN KEY ("issued_by_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;
