import { EventEmitter } from "node:events";
import { Prisma, RewardCampaign, RewardClaim } from "@prisma/client";
import { REWARDS_PLUGIN } from "../../../types/plugins";
import { pluginDb as db } from "../pluginService";

type Tx = Prisma.TransactionClient;
type CampaignKey = Pick<RewardCampaign, "guildId" | "id">;
type CampaignSettings = Pick<RewardCampaign, "name" | "title" | "description" | "accentColor" | "buttonLabel" |
  "buttonEmoji" | "buttonStyle" | "rewardRoles" | "requiredRoles" | "startsAt" | "endsAt" | "claimLimit">;
type CampaignChange = Partial<CampaignSettings> & Partial<Pick<RewardCampaign, "status" | "channelId" | "messageId">>;

export class RewardError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
  }
}

export const rewardChanges = new EventEmitter();
export const campaignIdPattern = /^[a-z0-9][a-z0-9-]{0,31}$/;
export const rewardKey = (guildId: string) => ({ guildId_pluginId: { guildId, pluginId: REWARDS_PLUGIN } });
export const campaignKey = ({ guildId, id }: CampaignKey) => ({ guildId_id: { guildId, id } });
export const claimScope = ({ guildId, id }: CampaignKey) => ({ guildId, campaignId: id });
export const queueRefresh = () => ({ refreshAt: new Date(), syncVersion: { increment: 1 } });
export const roleIds = (stored: string): string[] => JSON.parse(stored);

export async function rewardsEnabled(guildId: string, tx: Tx = db) {
  return Boolean((await tx.guildPlugin.findUnique({ where: rewardKey(guildId) }))?.enabled);
}

export function auditReward(tx: Tx, guildId: string, actorId: string, action: string, details: object) {
  return tx.auditLog.create({ data: { guildId, action: `REWARDS_${action}`, details: JSON.stringify({ actorId, ...details }) } });
}

export async function activateRewards(guildId: string, actorId: string, enabled: boolean) {
  const row = await db.$transaction(async tx => {
    const plugin = await tx.guildPlugin.upsert({
      where: rewardKey(guildId), update: { enabled }, create: { guildId, pluginId: REWARDS_PLUGIN, enabled },
    });
    await tx.rewardCampaign.updateMany({ where: { guildId, messageId: { not: null } }, data: queueRefresh() });
    await auditReward(tx, guildId, actorId, enabled ? "PLUGIN_ENABLED" : "PLUGIN_DISABLED", {});
    return plugin;
  });
  rewardChanges.emit("refresh");
  return row;
}

export async function getCampaign(key: CampaignKey, tx: Tx = db) {
  const campaign = await tx.rewardCampaign.findUnique({ where: campaignKey(key) });
  if (!campaign) throw new RewardError("Campaign not found.", 404);
  return campaign;
}

export async function createCampaign(key: CampaignKey, actorId: string,
  draft: Pick<CampaignSettings, "name" | "title" | "description"> & Partial<CampaignSettings>, source?: RewardCampaign) {
  const settings: CampaignSettings = {
    accentColor: source?.accentColor ?? 0x5865f2,
    buttonLabel: source?.buttonLabel ?? "Claim reward",
    buttonEmoji: source?.buttonEmoji ?? null,
    buttonStyle: source?.buttonStyle ?? 1,
    rewardRoles: source?.rewardRoles ?? "[]",
    requiredRoles: source?.requiredRoles ?? "[]",
    startsAt: null, endsAt: null,
    claimLimit: source?.claimLimit ?? null,
    ...draft,
  };
  if (!campaignIdPattern.test(key.id)) throw new RewardError("Use 1–32 lowercase letters, numbers, or hyphens for the campaign ID. Start with a letter or number.");
  try {
    return await db.$transaction(async tx => {
      const campaign = await tx.rewardCampaign.create({ data: { ...key, ...settings } });
      if (!await rewardsEnabled(key.guildId, tx)) throw new RewardError("Reward Claims is disabled on this server.");
      await auditReward(tx, key.guildId, actorId, source ? "DUPLICATED" : "CREATED", {
        campaignId: key.id, sourceId: source?.id, settings,
      });
      return campaign;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new RewardError("That campaign ID is already in use.", 409);
    }
    throw error;
  }
}

export function campaignState(row: RewardCampaign, now = new Date()) {
  if (row.status === "ended" || (row.status !== "draft" && row.endsAt && row.endsAt <= now)) return "ended";
  if (row.status !== "active") return row.status;
  return row.startsAt && row.startsAt > now ? "scheduled" : "active";
}

export async function changeCampaign(row: RewardCampaign, actorId: string, action: string, change: CampaignChange) {
  const changed = await db.$transaction(async tx => {
    const result = await tx.rewardCampaign.updateMany({
      where: { ...campaignKeyFields(row), revision: row.revision },
      data: { ...change, revision: { increment: 1 }, ...(change.messageId || row.messageId ? queueRefresh() : {}) },
    });
    if (!result.count) throw new RewardError("This campaign changed. Open it again and retry.", 409);
    if (!await rewardsEnabled(row.guildId, tx)) throw new RewardError("Reward Claims is disabled on this server.");
    if (campaignState(row) === "ended") throw new RewardError("This campaign has ended. You can duplicate it to run it again.");
    const campaign = await getCampaign(row, tx);
    if (action === "PUBLISHED" && campaignState(campaign) === "ended") throw new RewardError("Set a future end time before publishing.");
    await auditReward(tx, row.guildId, actorId, action, { campaignId: row.id, changes: change });
    return campaign;
  });
  rewardChanges.emit("refresh");
  return changed;
}

export function campaignKeyFields({ guildId, id }: CampaignKey) {
  return { guildId, id };
}

export function nextBoundary(row: RewardCampaign, now: Date) {
  if (row.status === "draft" || campaignState(row, now) === "ended") return null;
  return row.status === "active" && row.startsAt && row.startsAt > now ? row.startsAt : row.endsAt;
}

export function parseUtc(value: string) {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(value)) {
    const date = new Date(value.replace(" ", "T") + ":00Z");
    if (Number.isFinite(date.getTime()) && utcInput(date) === value) return date;
  }
  throw new RewardError("Enter dates in UTC using YYYY-MM-DD HH:MM.");
}

export const utcInput = (date: Date | null) => date?.toISOString().slice(0, 16).replace("T", " ") ?? "";

export async function claimCounts(row: CampaignKey) {
  const scope = claimScope(row);
  const [active, pending, reset, failed] = await db.$transaction([
    db.rewardClaim.count({ where: { ...scope, resetAt: null, claimedAt: { not: null } } }),
    db.rewardClaim.count({ where: { ...scope, claimedAt: null, failedAt: null } }),
    db.rewardClaim.count({ where: { ...scope, resetAt: { not: null } } }),
    db.rewardClaim.count({ where: { ...scope, failedAt: { not: null } } }),
  ]);
  return { active, pending, reset, failed };
}

export async function resetClaim(row: CampaignKey, actorId: string, userId: string) {
  await db.$transaction(async tx => {
    const result = await tx.rewardClaim.updateMany({
      where: { ...claimScope(row), activeUserId: userId, claimedAt: { not: null } },
      data: { activeUserId: null, resetAt: new Date() },
    });
    if (!result.count) throw new RewardError("This user has no completed claim to reset.");
    if (!await rewardsEnabled(row.guildId, tx)) throw new RewardError("Reward Claims is disabled on this server.");
    await tx.rewardCampaign.updateMany({ where: { ...campaignKeyFields(row), messageId: { not: null } }, data: queueRefresh() });
    await auditReward(tx, row.guildId, actorId, "CLAIM_RESET", { campaignId: row.id, userId });
  });
  rewardChanges.emit("refresh");
}

export function claimsPage(row: CampaignKey, take: number, after?: string) {
  return db.rewardClaim.findMany({
    where: claimScope(row),
    orderBy: [{ reservedAt: "desc" }, { id: "desc" }], take,
    cursor: after ? { id: after } : undefined,
    skip: after ? 1 : undefined,
  });
}

export function claimsCsv(rows: RewardClaim[]) {
  const cell = (value: string) => '"' + value.replaceAll('"', '""') + '"';
  return ["user_id,reserved_at_utc,claimed_at_utc,failed_at_utc,reset_at_utc,reward_role_ids", ...rows.map(row =>
    [row.userId, row.reservedAt.toISOString(), row.claimedAt?.toISOString() ?? "", row.failedAt?.toISOString() ?? "",
      row.resetAt?.toISOString() ?? "", roleIds(row.rewardRoles).join(" ")]
      .map(cell).join(","))].join("\r\n") + "\r\n";
}
