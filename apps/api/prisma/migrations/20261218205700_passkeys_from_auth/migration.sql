/*
  Warnings:

  - You are about to drop the column `credential_id` on the `sign_in_attempts` table. All the data in the column will be lost.
  - You are about to drop the column `passkey` on the `sign_in_attempts` table. All the data in the column will be lost.
  - You are about to drop the `passkeys` table. If the table is not empty, all the data it contains will be lost.

*/
-- DropForeignKey
ALTER TABLE "passkeys" DROP CONSTRAINT "passkeys_user_id_fkey";

-- AlterTable
ALTER TABLE "sign_in_attempts" DROP COLUMN "credential_id",
DROP COLUMN "passkey";

-- DropTable
DROP TABLE "passkeys";
