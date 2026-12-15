-- An invitation is tied to auth's by the ID auth gives it, not by a person: inviting someone makes
-- no account until they accept (ADR-0019). The person's ID it held is on "users" once they have one.
DROP INDEX "invitations_subject_idx";
ALTER TABLE "invitations" DROP COLUMN "subject";
ALTER TABLE "invitations" ADD COLUMN "auth_invitation_id" VARCHAR(32);
CREATE UNIQUE INDEX "invitations_auth_invitation_id_key" ON "invitations"("auth_invitation_id");
