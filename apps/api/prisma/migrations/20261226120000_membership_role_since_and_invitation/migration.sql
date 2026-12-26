-- When someone was given the role they hold, and the invitation they joined by (who invited them, when).
ALTER TABLE "memberships" ADD COLUMN     "invitation_id" UUID,
ADD COLUMN     "role_since" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE UNIQUE INDEX "memberships_invitation_id_key" ON "memberships"("invitation_id");

ALTER TABLE "memberships" ADD CONSTRAINT "memberships_invitation_id_fkey" FOREIGN KEY ("invitation_id") REFERENCES "invitations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfilled only from what the audit log proves. The invitation a membership joined by is the last one
-- it accepted (`invitation.accept` is recorded as the new membership).
UPDATE "memberships" m
SET "invitation_id" = (
  SELECT i."id" FROM "audit_logs" a JOIN "invitations" i ON i."id"::text = a."target_id"
  WHERE a."action" = 'invitation.accept' AND a."actor_membership_id" = m."id"
  ORDER BY a."created_at" DESC LIMIT 1
);

-- Its role dates from its last change of role, else from the invitation it accepted, else from when the
-- membership was made (the role it was made with, never changed since).
UPDATE "memberships" m
SET "role_since" = COALESCE(
  (SELECT max(a."created_at") FROM "audit_logs" a
   WHERE (a."action" = 'membership.role' AND a."target_id" = m."id"::text)
      OR (a."action" = 'invitation.accept' AND a."actor_membership_id" = m."id")),
  m."created_at"
);
