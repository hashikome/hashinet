-- CreateTable
CREATE TABLE "month_closes" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "business_id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "closed_by_id" UUID,
    "closed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "month_closes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "month_closes_business_id_month_key" ON "month_closes"("business_id", "month");

-- AddForeignKey
ALTER TABLE "month_closes" ADD CONSTRAINT "month_closes_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "month_closes" ADD CONSTRAINT "month_closes_closed_by_id_fkey" FOREIGN KEY ("closed_by_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;
