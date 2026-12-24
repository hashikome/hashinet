-- A router's first setup, which later setups never move: what Reliability counts its time from.
ALTER TABLE "routers" ADD COLUMN "set_up_at" TIMESTAMPTZ(3);
UPDATE "routers" SET "set_up_at" = "provisioned_at" WHERE "provisioned_at" IS NOT NULL;

-- Portal sign-ins become counts per router, hour and outcome, so the public route grows the table
-- by at most one row per router, hour and outcome. The rows so far are folded into their hours.
CREATE TABLE "portal_sign_in_counts" (
    "router_id" UUID NOT NULL,
    "hour" TIMESTAMPTZ(3) NOT NULL,
    "outcome" "sign_in_outcome" NOT NULL,
    "count" INTEGER NOT NULL,
    CONSTRAINT "portal_sign_ins_pkey_new" PRIMARY KEY ("router_id", "hour", "outcome")
);
INSERT INTO "portal_sign_in_counts" ("router_id", "hour", "outcome", "count")
SELECT "router_id", date_trunc('hour', "at"), "outcome", count(*)::int
FROM "portal_sign_ins" GROUP BY 1, 2, 3;
DROP TABLE "portal_sign_ins";
ALTER TABLE "portal_sign_in_counts" RENAME TO "portal_sign_ins";
ALTER TABLE "portal_sign_ins" RENAME CONSTRAINT "portal_sign_ins_pkey_new" TO "portal_sign_ins_pkey";
CREATE INDEX "portal_sign_ins_hour_idx" ON "portal_sign_ins"("hour");
ALTER TABLE "portal_sign_ins" ADD CONSTRAINT "portal_sign_ins_router_id_fkey" FOREIGN KEY ("router_id") REFERENCES "routers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
