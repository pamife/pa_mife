-- AlterTable
ALTER TABLE "Ticket" ADD COLUMN "waitingSince" DATETIME;

-- CreateTable
CREATE TABLE "ManagementItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "guildId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "detail" TEXT NOT NULL DEFAULT '',
    "priority" TEXT NOT NULL DEFAULT 'normal',
    "status" TEXT NOT NULL DEFAULT 'open',
    "dueAt" DATETIME,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "OpenAIGrant" (
    "guildId" TEXT NOT NULL PRIMARY KEY,
    "binding" TEXT NOT NULL,
    "accessHash" TEXT NOT NULL,
    "accessUntil" DATETIME NOT NULL,
    "familyHash" TEXT NOT NULL,
    "refreshHash" TEXT NOT NULL,
    "expiresAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE INDEX "ManagementItem_guildId_status_dueAt_idx" ON "ManagementItem"("guildId", "status", "dueAt");

-- CreateIndex
CREATE INDEX "ManagementItem_guildId_updatedAt_idx" ON "ManagementItem"("guildId", "updatedAt");

-- CreateIndex
CREATE INDEX "AuditLog_guildId_action_timestamp_idx" ON "AuditLog"("guildId", "action", "timestamp");
