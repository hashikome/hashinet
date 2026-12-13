/*
  Warnings:

  - You are about to drop the `email_days` table. If the table is not empty, all the data it contains will be lost.

*/
-- DropTable
DROP TABLE "email_days";

-- CreateTable
CREATE TABLE "email_counts" (
    "day" DATE NOT NULL,
    "key" TEXT NOT NULL,
    "sent" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "email_counts_pkey" PRIMARY KEY ("day","key")
);
