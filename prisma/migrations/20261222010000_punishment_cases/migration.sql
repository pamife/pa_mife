-- CreateTable
CREATE TABLE "PunishmentForumCase" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "guildId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "punishmentId" TEXT NOT NULL,
    "forumId" TEXT NOT NULL,
    "threadId" TEXT,
    "starterId" TEXT,
    "player" TEXT,
    "playerKey" TEXT,
    "kind" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT '{}',
    "sourceMessage" TEXT,
    "replacementId" TEXT,
    "authoritative" DATETIME,
    "sync" TEXT NOT NULL DEFAULT 'pending',
    "error" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "sending" BOOLEAN NOT NULL DEFAULT false,
    "restoreArchive" BOOLEAN NOT NULL DEFAULT false,
    "lookedUp" BOOLEAN NOT NULL DEFAULT false,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextRun" DATETIME,
    "syncedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "PunishmentSourceEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "caseId" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "sourceMessage" TEXT NOT NULL,
    "slot" INTEGER NOT NULL,
    "revision" DATETIME NOT NULL,
    "eventAt" DATETIME NOT NULL,
    "payload" TEXT NOT NULL,
    "historyId" TEXT,
    "writtenRevision" DATETIME,
    "sending" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "PunishmentSourceEvent_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "PunishmentForumCase" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PunishmentSourceReceipt" (
    "guildId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "sourceMessage" TEXT NOT NULL,
    "slot" INTEGER NOT NULL,
    "eventId" TEXT NOT NULL,

    PRIMARY KEY ("guildId", "sourceId", "sourceMessage", "slot"),
    CONSTRAINT "PunishmentSourceReceipt_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "PunishmentSourceEvent" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PunishmentCaseImport" (
    "scope" TEXT NOT NULL PRIMARY KEY,
    "phase" TEXT NOT NULL,
    "entries" TEXT NOT NULL DEFAULT '[]',
    "cursor" INTEGER NOT NULL DEFAULT 0,
    "accepted" INTEGER NOT NULL DEFAULT 0,
    "duplicates" INTEGER NOT NULL DEFAULT 0,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "PunishmentForumCase_threadId_key" ON "PunishmentForumCase"("threadId");

-- CreateIndex
CREATE INDEX "PunishmentForumCase_guildId_sourceId_sync_nextRun_idx" ON "PunishmentForumCase"("guildId", "sourceId", "sync", "nextRun");

-- CreateIndex
CREATE INDEX "PunishmentForumCase_guildId_sourceId_playerKey_idx" ON "PunishmentForumCase"("guildId", "sourceId", "playerKey");

-- CreateIndex
CREATE INDEX "PunishmentForumCase_guildId_sourceId_replacementId_idx" ON "PunishmentForumCase"("guildId", "sourceId", "replacementId");

-- CreateIndex
CREATE UNIQUE INDEX "PunishmentForumCase_guildId_sourceId_punishmentId_key" ON "PunishmentForumCase"("guildId", "sourceId", "punishmentId");

-- CreateIndex
CREATE INDEX "PunishmentSourceEvent_caseId_fingerprint_idx" ON "PunishmentSourceEvent"("caseId", "fingerprint");

-- CreateIndex
CREATE INDEX "PunishmentSourceEvent_caseId_eventAt_idx" ON "PunishmentSourceEvent"("caseId", "eventAt");
