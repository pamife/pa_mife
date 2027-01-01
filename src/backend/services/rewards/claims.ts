import { DiscordAPIError, Guild, PermissionFlagsBits, RESTJSONErrorCodes } from "discord.js";
import type { Prisma, RewardClaim } from "@prisma/client";
import { pluginDb as db } from "../pluginService";
import { campaignKey, campaignKeyFields, campaignState, claimScope, getCampaign, queueRefresh,
  RewardError, rewardChanges, rewardsEnabled, roleIds } from "./campaigns";

type ClaimRequest = { guildId: string; id: string; channelId: string; messageId: string; userId: string };

let pendingWrite: Promise<unknown> = Promise.resolve();

// SQLite has one writer. Overlapping Prisma transactions time out instead of taking turns, so claims queue here.
function claimTransaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  const result = pendingWrite.then(() => db.$transaction(work));
  pendingWrite = result.catch(() => undefined);
  return result;
}

export async function reserveClaim(request: ClaimRequest, clock = () => new Date()) {
  const { guildId, id, channelId, messageId, userId } = request;
  return claimTransaction(async tx => {
    // Take SQLite's write lock before reading the campaign and counting the remaining places.
    await tx.$executeRaw`UPDATE RewardCampaign SET syncVersion = syncVersion WHERE guildId = ${guildId} AND id = ${id}`;
    const row = await getCampaign(request, tx);
    if (row.channelId !== channelId || row.messageId !== messageId) throw new RewardError("This announcement is no longer available.");
    const scope = claimScope(row);
    const existing = await tx.rewardClaim.findUnique({
      where: { guildId_campaignId_activeUserId: { ...scope, activeUserId: userId } },
    });
    if (existing?.claimedAt) throw new RewardError("You already claimed this reward.");
    if (!await rewardsEnabled(guildId, tx)) throw new RewardError("Reward Claims is disabled on this server.");
    if (existing) return existing;
    const now = clock();
    const state = campaignState(row, now);
    if (state === "scheduled") throw new RewardError("This campaign has not started yet.");
    if (state === "ended") throw new RewardError("This campaign has ended.");
    if (state !== "active") throw new RewardError("This campaign is not open for claims.");
    if (row.claimLimit !== null && await tx.rewardClaim.count({ where: { ...scope, activeUserId: { not: null } } }) >= row.claimLimit) {
      throw new RewardError("All claim places are taken. You can try again later.");
    }
    return tx.rewardClaim.create({ data: {
      ...scope, userId, activeUserId: userId, rewardRoles: row.rewardRoles, requiredRoles: row.requiredRoles, reservedAt: now,
    } });
  });
}

export async function validateRewardRoles(guild: Guild, reward: string[], required: string[], actorId?: string) {
  if (!reward.length) throw new RewardError("Choose at least one reward role.");
  const [roles, bot] = await Promise.all([guild.roles.fetch(), guild.members.fetchMe({ force: true })]);
  if (!bot.permissions.has(PermissionFlagsBits.ManageRoles)) throw new RewardError("The bot needs the Manage Roles permission.");
  const actor = actorId && actorId !== guild.ownerId ? await guild.members.fetch({ user: actorId, force: true }) : null;
  for (const id of reward) {
    const role = roles.get(id);
    if (!role || id === guild.id || role.managed || bot.roles.highest.comparePositionTo(role) <= 0) {
      throw new RewardError("A reward role is missing, managed by Discord, or too high for the bot to give.");
    }
    if (actor && actor.roles.highest.comparePositionTo(role) <= 0) {
      throw new RewardError("Reward roles must be below your highest role.");
    }
  }
  if (required.some(id => id === guild.id || !roles.has(id))) throw new RewardError("A required role is missing or is the default server role.");
}

async function grant(guild: Guild, claim: RewardClaim) {
  const reward = roleIds(claim.rewardRoles);
  const required = roleIds(claim.requiredRoles);
  await validateRewardRoles(guild, reward, required);
  const member = await guild.members.fetch({ user: claim.userId, force: true });
  if (required.some(id => !member.roles.cache.has(id))) throw new RewardError("You do not have all the required roles.");
  for (const id of reward) {
    if (!member.roles.cache.has(id)) await member.roles.add(id, `Reward claim: ${claim.campaignId}`);
  }
}

const delivering = new Set<string>();

export async function deliverClaim(guild: Guild, claim: RewardClaim) {
  if (claim.guildId !== guild.id) throw new RewardError("This claim belongs to another server.");
  if (delivering.has(claim.id)) throw new RewardError("Your claim is already being processed.");
  delivering.add(claim.id);
  try {
    const current = await db.rewardClaim.findUnique({ where: { id: claim.id } });
    if (!current || current.failedAt) throw new RewardError("That claim attempt has closed. Please try again.");
    if (current.claimedAt) throw new RewardError("You already claimed this reward.");
    try {
      if (!await rewardsEnabled(guild.id)) throw new RewardError("Reward Claims is disabled on this server.");
      await grant(guild, current);
    } catch (error) {
      await db.rewardClaim.updateMany({ where: { id: current.id, claimedAt: null, failedAt: null },
        data: { activeUserId: null, failedAt: new Date() } });
      if (error instanceof RewardError) throw error;
      if (error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownMember) {
        throw new RewardError("You must be a member of this server to claim this reward.");
      }
      console.warn("[Rewards] Role delivery failed:", error);
      throw new RewardError("The bot could not give you every reward role. Please try again or ask a server administrator.");
    }
    const key = { guildId: current.guildId, id: current.campaignId };
    const updated = await claimTransaction(async tx => {
      const saved = await tx.rewardClaim.updateMany({ where: { id: current.id, claimedAt: null, failedAt: null }, data: { claimedAt: new Date() } });
      if (!saved.count) return false;
      const campaign = await tx.rewardCampaign.findUniqueOrThrow({ where: campaignKey(key) });
      if (campaign.messageId && campaign.claimLimit !== null &&
          await tx.rewardClaim.count({ where: { ...claimScope(key), claimedAt: { not: null }, resetAt: null } }) >= campaign.claimLimit) {
        await tx.rewardCampaign.updateMany({ where: campaignKeyFields(key), data: queueRefresh() });
        return true;
      }
      return false;
    });
    if (updated) rewardChanges.emit("refresh");
  } finally {
    delivering.delete(claim.id);
  }
}

export async function recoverClaims(guild: Guild) {
  const pending = await db.rewardClaim.findMany({ where: { guildId: guild.id, claimedAt: null, failedAt: null }, orderBy: { reservedAt: "asc" } });
  for (const claim of pending) {
    try {
      await deliverClaim(guild, claim);
    } catch (error) {
      if (!(error instanceof RewardError)) console.error("[Rewards] Could not recover claim:", error);
    }
  }
}
