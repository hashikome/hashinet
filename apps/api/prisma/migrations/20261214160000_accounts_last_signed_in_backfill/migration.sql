-- Someone who signed in before the last sign-in was recorded: their newest session's start, so
-- Accounts never calls them "not signed in yet".
UPDATE "users" u
SET "last_signed_in_at" = s.started
FROM (SELECT "user_id", MAX("created_at") AS started FROM "sessions" GROUP BY "user_id") s
WHERE s."user_id" = u."id" AND u."last_signed_in_at" IS NULL;
