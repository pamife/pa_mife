ALTER TABLE "ScheduledCustomMessage" ADD COLUMN "companionMessageId" TEXT;
ALTER TABLE "ScheduledCustomMessage" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0;
