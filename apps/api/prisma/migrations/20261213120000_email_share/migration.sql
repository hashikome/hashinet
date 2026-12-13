-- HashiNet's own emails per business day, and those held until there is room.
CREATE TABLE "email_days" (
    "day" DATE NOT NULL,
    "sent" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "email_days_pkey" PRIMARY KEY ("day")
);

CREATE TABLE "held_emails" (
    "id" UUID NOT NULL,
    "recipient" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "html" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "held_emails_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "held_emails_created_at_idx" ON "held_emails"("created_at");
