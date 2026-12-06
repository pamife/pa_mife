ALTER TABLE "CustomMessage" ADD COLUMN "companionMessageId" TEXT;

CREATE TABLE "ScheduledCustomMessage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "guildId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "scheduledAt" DATETIME NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "startedAt" DATETIME,
    "messageId" TEXT,
    "error" TEXT
);

CREATE INDEX "ScheduledCustomMessage_status_scheduledAt_idx" ON "ScheduledCustomMessage"("status", "scheduledAt");
CREATE INDEX "ScheduledCustomMessage_guildId_scheduledAt_idx" ON "ScheduledCustomMessage"("guildId", "scheduledAt");
