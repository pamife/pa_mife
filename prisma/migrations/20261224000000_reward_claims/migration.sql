CREATE TABLE "RewardCampaign" (
    "guildId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "accentColor" INTEGER NOT NULL,
    "buttonLabel" TEXT NOT NULL,
    "buttonEmoji" TEXT,
    "buttonStyle" INTEGER NOT NULL CHECK ("buttonStyle" BETWEEN 1 AND 4),
    "rewardRoles" TEXT NOT NULL,
    "requiredRoles" TEXT NOT NULL,
    "startsAt" DATETIME,
    "endsAt" DATETIME,
    "claimLimit" INTEGER CHECK ("claimLimit" > 0),
    "status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft', 'active', 'paused', 'ended')),
    "channelId" TEXT,
    "messageId" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "syncVersion" INTEGER NOT NULL DEFAULT 0,
    "refreshAt" DATETIME,
    "updatedAt" DATETIME NOT NULL,
    PRIMARY KEY ("guildId", "id"),
    CHECK (("channelId" IS NULL) = ("messageId" IS NULL)),
    CHECK ("startsAt" IS NULL OR "endsAt" IS NULL OR "startsAt" < "endsAt")
);

CREATE TABLE "RewardClaim" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "guildId" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "activeUserId" TEXT,
    "rewardRoles" TEXT NOT NULL,
    "requiredRoles" TEXT NOT NULL,
    "reservedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimedAt" DATETIME,
    "failedAt" DATETIME,
    "resetAt" DATETIME,
    CONSTRAINT "RewardClaim_guildId_campaignId_fkey" FOREIGN KEY ("guildId", "campaignId")
      REFERENCES "RewardCampaign" ("guildId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CHECK (("activeUserId" IS NULL AND "resetAt" IS NOT NULL AND "claimedAt" IS NOT NULL AND "failedAt" IS NULL)
      OR ("activeUserId" IS NULL AND "resetAt" IS NULL AND "claimedAt" IS NULL AND "failedAt" IS NOT NULL)
      OR ("activeUserId" IS NOT NULL AND "activeUserId" = "userId" AND "resetAt" IS NULL AND "failedAt" IS NULL))
);

CREATE INDEX "RewardCampaign_refreshAt_idx" ON "RewardCampaign"("refreshAt");
CREATE INDEX "RewardClaim_guildId_campaignId_reservedAt_id_idx" ON "RewardClaim"("guildId", "campaignId", "reservedAt", "id");
CREATE INDEX "RewardClaim_guildId_claimedAt_failedAt_reservedAt_idx" ON "RewardClaim"("guildId", "claimedAt", "failedAt", "reservedAt");
CREATE UNIQUE INDEX "RewardClaim_guildId_campaignId_activeUserId_key" ON "RewardClaim"("guildId", "campaignId", "activeUserId");
