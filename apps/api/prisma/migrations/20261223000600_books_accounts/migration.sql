-- A business's accounts, where its money sits (Finance › Accounts), and the account each way to be paid
-- lands in (docs/exec-plans/active/business-books.md, B1).

-- The accountant is a business role, invited to the whole business, never to chosen venues.
ALTER TABLE "memberships" DROP CONSTRAINT "memberships_scope_role";
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_scope_role" CHECK (
  ("scope" = 'platform' AND "business_id" IS NULL AND "role" IN ('admin', 'manager', 'operator'))
  OR ("scope" = 'business' AND "business_id" IS NOT NULL
      AND "role" IN ('owner', 'business_manager', 'accountant', 'venue_manager', 'venue_operator'))
);
ALTER TABLE "invitations" DROP CONSTRAINT "invitations_scope_role";
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_scope_role" CHECK (
  ("scope" = 'platform' AND "business_id" IS NULL AND "role" IN ('admin', 'manager', 'operator'))
  OR ("scope" = 'business' AND "role" IN ('owner', 'business_manager', 'accountant', 'venue_manager', 'venue_operator')
      AND ("business_id" IS NOT NULL OR "role" = 'owner'))
);

CREATE TYPE "money_account_kind" AS ENUM ('bank_account', 'mobile_money_wallet', 'payment_provider', 'cash_box');

CREATE TABLE "money_accounts" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "business_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "kind" "money_account_kind" NOT NULL,
    "provider" VARCHAR(60),
    "number" VARCHAR(40),
    "holder" VARCHAR(120),
    "branch" VARCHAR(60),
    "opening_tsh" INTEGER NOT NULL DEFAULT 0,
    "opening_on" DATE NOT NULL,
    "added_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "money_accounts_pkey" PRIMARY KEY ("id"),
    -- Guests pay to a bank account or a wallet: its bank or network, number and name are known.
    CONSTRAINT "money_accounts_details_check" CHECK (
      "kind" NOT IN ('bank_account', 'mobile_money_wallet')
      OR ("provider" IS NOT NULL AND "number" IS NOT NULL AND "holder" IS NOT NULL)
    ),
    CONSTRAINT "money_accounts_branch_check" CHECK ("branch" IS NULL OR "kind" = 'bank_account'),
    CONSTRAINT "money_accounts_opening_check" CHECK ("opening_tsh" >= 0)
);
CREATE UNIQUE INDEX "money_accounts_business_id_id_key" ON "money_accounts"("business_id", "id");
CREATE UNIQUE INDEX "money_accounts_business_id_name_key" ON "money_accounts"("business_id", "name");
ALTER TABLE "money_accounts" ADD CONSTRAINT "money_accounts_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "money_accounts" ADD CONSTRAINT "money_accounts_added_by_id_fkey" FOREIGN KEY ("added_by_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Each existing way gets an account, with the way's own id (one account per way, so nothing is merged
-- by guesswork), opened at TSh 0 on today's business day for the owner to correct:
-- a mobile number or a bank account is itself the account, its details moved there; a Lipa namba lands
-- in a wallet named after it. Names are unique in a business, so a name two ways share gets " (2)" and on.
INSERT INTO "money_accounts" ("id", "business_id", "name", "kind", "provider", "number", "holder", "branch", "opening_on", "added_by_id", "created_at")
SELECT w."id", w."business_id",
       CASE WHEN w."nth" = 1 THEN left(w."base", 80) ELSE left(w."base", 72) || ' (' || w."nth" || ')' END,
       CASE w."kind" WHEN 'bank_account' THEN 'bank_account'::"money_account_kind" ELSE 'mobile_money_wallet'::"money_account_kind" END,
       coalesce(w."provider", 'Mobile money'), w."number", w."name",
       CASE w."kind" WHEN 'bank_account' THEN w."branch" END,
       (now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date, w."added_by_id", w."created_at"
FROM (
  SELECT n.*, row_number() OVER (PARTITION BY n."business_id", left(n."base", 80) ORDER BY n."created_at", n."id") AS "nth"
  FROM (
    SELECT p.*, coalesce(p."label", CASE p."kind"
             WHEN 'lipa_namba' THEN coalesce(p."provider" || ' ', '') || 'Lipa namba ' || p."number"
             ELSE p."provider" || ' ' || p."number" END) AS "base"
    FROM "payment_ways" p
  ) n
) w;

ALTER TABLE "payment_ways" DROP CONSTRAINT "payment_ways_branch_check";
ALTER TABLE "payment_ways" DROP CONSTRAINT "payment_ways_provider_check";
ALTER TABLE "payment_ways" ADD COLUMN "account_id" UUID;
UPDATE "payment_ways" SET "account_id" = "id";
ALTER TABLE "payment_ways" DROP COLUMN "branch",
  ALTER COLUMN "account_id" SET NOT NULL,
  ALTER COLUMN "number" DROP NOT NULL,
  ALTER COLUMN "name" DROP NOT NULL;
-- A mobile number or a bank account reads its details from its account from now on.
UPDATE "payment_ways" SET "provider" = NULL, "number" = NULL, "name" = NULL WHERE "kind" <> 'lipa_namba';
ALTER TABLE "payment_ways" ADD CONSTRAINT "payment_ways_details_check" CHECK (
  CASE WHEN "kind" = 'lipa_namba' THEN "number" IS NOT NULL AND "name" IS NOT NULL
       ELSE "provider" IS NULL AND "number" IS NULL AND "name" IS NULL END
);
ALTER TABLE "payment_ways" ADD CONSTRAINT "payment_ways_business_id_account_id_fkey" FOREIGN KEY ("business_id", "account_id") REFERENCES "money_accounts"("business_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The account a mobile money sale at the counter landed in: from now, the way read out; before, the
-- way whose number it was paid to, where one still matches.
ALTER TABLE "payments" ADD COLUMN "account_id" UUID;
ALTER TABLE "payments" ADD CONSTRAINT "payments_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "money_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
-- Only where one account has that number, so none is chosen by guesswork.
UPDATE "payments" p SET "account_id" = (
  SELECT a."id" FROM "venues" v JOIN "money_accounts" a ON a."business_id" = v."business_id"
  WHERE v."id" = p."venue_id" AND a."number" = p."paid_to_number"
)
WHERE p."paid_to_number" IS NOT NULL AND (
  SELECT count(*) FROM "venues" v JOIN "money_accounts" a ON a."business_id" = v."business_id"
  WHERE v."id" = p."venue_id" AND a."number" = p."paid_to_number"
) = 1;
