-- CreateEnum
CREATE TYPE "platform_cost_kind" AS ENUM ('hosting', 'sms', 'mobile_money_charges', 'email_delivery', 'routers_in_stock', 'other');

-- CreateTable
CREATE TABLE "platform_costs" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "occurred_on" DATE NOT NULL,
    "kind" "platform_cost_kind" NOT NULL,
    "what" VARCHAR(160) NOT NULL,
    "amount_tsh" INTEGER NOT NULL,
    "recorded_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_costs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "platform_costs_occurred_on_idx" ON "platform_costs"("occurred_on");

-- AddForeignKey
ALTER TABLE "platform_costs" ADD CONSTRAINT "platform_costs_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;
