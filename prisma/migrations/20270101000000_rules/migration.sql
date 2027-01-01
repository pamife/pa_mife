CREATE TABLE "GuildRules" (
    "guildId" TEXT NOT NULL PRIMARY KEY,
    "draft" TEXT NOT NULL,
    "published" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "channelId" TEXT,
    "messageId" TEXT,
    "publishedAt" DATETIME,
    "updatedAt" DATETIME NOT NULL
);

CREATE TABLE "GuildRuleChange" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "guildId" TEXT NOT NULL,
    "diff" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "authorName" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "channelId" TEXT,
    "messageIds" TEXT NOT NULL DEFAULT '[]',
    "deleteAt" DATETIME,
    "deletedAt" DATETIME,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "GuildRuleChange_guildId_status_createdAt_idx" ON "GuildRuleChange"("guildId", "status", "createdAt");
CREATE INDEX "GuildRuleChange_deletedAt_deleteAt_idx" ON "GuildRuleChange"("deletedAt", "deleteAt");
