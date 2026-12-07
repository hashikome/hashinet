-- AlterTable
ALTER TABLE "audit_logs" ADD COLUMN     "reason" VARCHAR(200),
ADD COLUMN     "session_id" UUID,
ADD COLUMN     "signed_in_with" "sign_in_method";
