-- CreateTable
CREATE TABLE "MinecraftLink" (
    "guildId" TEXT NOT NULL,
    "uuid" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "discordId" TEXT NOT NULL,
    "discordName" TEXT NOT NULL,
    "discordKey" TEXT NOT NULL,
    "linkedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "groupsJson" TEXT NOT NULL DEFAULT '[]',
    "observedAt" DATETIME,
    "reconciledAt" DATETIME,

    PRIMARY KEY ("guildId", "uuid")
);

-- CreateTable
CREATE TABLE "MinecraftLinkCode" (
    "guildId" TEXT NOT NULL,
    "uuid" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" DATETIME NOT NULL,

    PRIMARY KEY ("guildId", "uuid")
);

-- CreateTable
CREATE TABLE "MinecraftLinkAudit" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "guildId" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "uuid" TEXT,
    "discordId" TEXT,
    "detail" TEXT,
    "at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "MinecraftRoleGrant" (
    "guildId" TEXT NOT NULL,
    "discordId" TEXT NOT NULL,
    "roleId" TEXT NOT NULL,

    PRIMARY KEY ("guildId", "discordId", "roleId")
);

-- CreateIndex
CREATE INDEX "MinecraftLink_guildId_nameKey_idx" ON "MinecraftLink"("guildId", "nameKey");

-- CreateIndex
CREATE INDEX "MinecraftLink_guildId_reconciledAt_idx" ON "MinecraftLink"("guildId", "reconciledAt");

-- CreateIndex
CREATE UNIQUE INDEX "MinecraftLink_guildId_discordId_key" ON "MinecraftLink"("guildId", "discordId");

-- CreateIndex
CREATE INDEX "MinecraftLinkCode_guildId_expiresAt_idx" ON "MinecraftLinkCode"("guildId", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "MinecraftLinkCode_guildId_digest_key" ON "MinecraftLinkCode"("guildId", "digest");

-- CreateIndex
CREATE INDEX "MinecraftLinkAudit_guildId_at_idx" ON "MinecraftLinkAudit"("guildId", "at");
