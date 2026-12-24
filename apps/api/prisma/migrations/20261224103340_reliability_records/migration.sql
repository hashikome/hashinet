-- CreateEnum
CREATE TYPE "sign_in_outcome" AS ENUM ('worked', 'wrong_code', 'wrong_pin', 'expired', 'router_no_answer', 'other');

-- CreateTable
CREATE TABLE "router_setup_runs" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "router_id" UUID NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "finished_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "router_setup_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "portal_sign_ins" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "router_id" UUID NOT NULL,
    "outcome" "sign_in_outcome" NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "portal_sign_ins_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "router_setup_runs_finished_at_idx" ON "router_setup_runs"("finished_at");

-- CreateIndex
CREATE INDEX "router_setup_runs_router_id_finished_at_idx" ON "router_setup_runs"("router_id", "finished_at");

-- CreateIndex
CREATE INDEX "portal_sign_ins_at_idx" ON "portal_sign_ins"("at");

-- CreateIndex
CREATE INDEX "portal_sign_ins_router_id_at_idx" ON "portal_sign_ins"("router_id", "at");

-- AddForeignKey
ALTER TABLE "router_setup_runs" ADD CONSTRAINT "router_setup_runs_router_id_fkey" FOREIGN KEY ("router_id") REFERENCES "routers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portal_sign_ins" ADD CONSTRAINT "portal_sign_ins_router_id_fkey" FOREIGN KEY ("router_id") REFERENCES "routers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
