import type { RewardCampaign } from "@prisma/client";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, Client, ContainerBuilder, DiscordAPIError,
  Events, Guild, MessageFlags, PermissionFlagsBits, RESTJSONErrorCodes, TextDisplayBuilder } from "discord.js";
import { pluginDb as db } from "../pluginService";
import { campaignKeyFields, campaignState, changeCampaign, claimCounts, nextBoundary, RewardError,
  rewardChanges, rewardsEnabled, roleIds } from "./campaigns";
import { recoverClaims, validateRewardRoles } from "./claims";

export const safeMentions = { parse: [] as [] };
export const claimPrefix = "rw:claim:";
const retryDelay = 60_000;

const dateLabel = (label: string, value: Date | null) => value ? `${label} <t:${Math.floor(value.getTime() / 1000)}:F>` : "";

export function announcement(row: RewardCampaign, now: Date, enabled: boolean, claims: number, preview = false) {
  const state = campaignState(row, now);
  const full = row.claimLimit !== null && claims >= row.claimLimit;
  const status = !enabled ? "Reward claims are unavailable." : state === "ended" ? "This campaign has ended."
    : state === "paused" ? "Claims are paused." : full ? "All rewards have been claimed." : "";
  const details = [dateLabel("Opens", row.startsAt), dateLabel("Closes", row.endsAt), status].filter(Boolean).join("\n");
  const button = new ButtonBuilder().setCustomId(claimPrefix + row.id).setLabel(row.buttonLabel)
    .setStyle(row.buttonStyle as ButtonStyle).setDisabled(preview || !enabled || state !== "active" || full);
  if (row.buttonEmoji) button.setEmoji(row.buttonEmoji);
  const card = new ContainerBuilder().setAccentColor(row.accentColor)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${row.title}\n${row.description}`));
  if (details) card.addTextDisplayComponents(new TextDisplayBuilder().setContent(details));
  card.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(button));
  return { flags: MessageFlags.IsComponentsV2 as const, components: [card], allowedMentions: safeMentions };
}

export async function publishReward(guild: Guild, row: RewardCampaign, actorId: string, channelId: string) {
  if (row.guildId !== guild.id || row.messageId || campaignState(row) === "ended" || (row.endsAt && row.endsAt <= new Date())) {
    throw new RewardError("This campaign already has an announcement or has ended.");
  }
  await validateRewardRoles(guild, roleIds(row.rewardRoles), roleIds(row.requiredRoles), actorId);
  const channel = await guild.channels.fetch(channelId);
  if (channel?.type !== ChannelType.GuildText && channel?.type !== ChannelType.GuildAnnouncement) {
    throw new RewardError("Choose a text or announcement channel in this server.");
  }
  const permissions = channel.permissionsFor(await guild.members.fetchMe());
  if (!permissions.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) {
    throw new RewardError("The bot needs permission to view and send messages in that channel.");
  }
  const message = await channel.send(announcement(row, new Date(), true, 0, true));
  try {
    return await changeCampaign(row, actorId, "PUBLISHED", {
      status: row.status === "draft" ? "active" : row.status, channelId, messageId: message.id,
    });
  } catch (error) {
    // The disabled post may be removed safely if its binding never committed.
    const stored = await db.rewardCampaign.findFirst({ where: { ...campaignKeyFields(row), messageId: message.id } });
    if (!stored) await message.delete().catch(cleanup => console.warn("[Rewards] Could not remove disabled post:", cleanup));
    throw error;
  }
}

export async function syncRewardAnnouncement(client: Client, row: RewardCampaign, now: Date) {
  const key = { ...campaignKeyFields(row), syncVersion: row.syncVersion };
  const ends = row.status !== "draft" && row.status !== "ended" && row.endsAt && row.endsAt <= now;
  const state = ends ? { status: "ended", revision: { increment: 1 } } : {};
  const guild = client.guilds.cache.get(row.guildId);
  try {
    if (!guild?.available) throw new Error("Server is unavailable.");
    const channel = await guild.channels.fetch(row.channelId!);
    if (channel?.type !== ChannelType.GuildText && channel?.type !== ChannelType.GuildAnnouncement) {
      await db.rewardCampaign.updateMany({ where: key, data: { ...state, messageId: null, channelId: null,
        refreshAt: null, revision: { increment: 1 }, syncVersion: { increment: 1 } } });
      return;
    }
    const [enabled, counts] = await Promise.all([rewardsEnabled(guild.id), claimCounts(row)]);
    try {
      await channel.messages.edit(row.messageId!, announcement(row, now, enabled, counts.active));
    } catch (error) {
      if (!(error instanceof DiscordAPIError) || error.code !== RESTJSONErrorCodes.InvalidFormBodyOrContentType || !row.buttonEmoji) throw error;
      await channel.messages.edit(row.messageId!, announcement({ ...row, buttonEmoji: null }, now, enabled, counts.active));
    }
    await db.rewardCampaign.updateMany({ where: key, data: { ...state, refreshAt: nextBoundary(row, now) } });
  } catch (error) {
    if (error instanceof DiscordAPIError &&
        (error.code === RESTJSONErrorCodes.UnknownMessage || error.code === RESTJSONErrorCodes.UnknownChannel)) {
      await db.rewardCampaign.updateMany({ where: key, data: { ...state, messageId: null, channelId: null,
        refreshAt: null, revision: { increment: 1 }, syncVersion: { increment: 1 } } });
      return;
    }
    console.warn("[Rewards] Could not update announcement:", row.guildId, row.id, error);
    await db.rewardCampaign.updateMany({ where: key, data: { ...state, refreshAt: new Date(Date.now() + retryDelay) } });
  }
}

export function setupRewardAnnouncements(client: Client) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let requested = false;
  let stopped = false;
  const arm = (delay: number) => {
    if (stopped) return;
    timer = setTimeout(wake, Math.min(delay, 2_147_483_647));
    timer.unref();
  };
  function wake() {
    if (stopped || !client.isReady()) return;
    requested = true;
    if (running) return;
    clearTimeout(timer);
    running = true;
    void (async () => {
      do {
        requested = false;
        const row = await db.rewardCampaign.findFirst({
          where: { messageId: { not: null }, refreshAt: { not: null }, guildId: { in: [...client.guilds.cache.keys()] } },
          orderBy: { refreshAt: "asc" },
        });
        if (stopped || !row?.refreshAt) continue;
        const now = new Date();
        const delay = row.refreshAt.getTime() - now.getTime();
        if (delay > 0) {
          if (!requested) arm(delay);
        } else {
          await syncRewardAnnouncement(client, row, now);
          requested = true;
        }
      } while (requested && !stopped && client.isReady());
    })().catch(error => {
      console.error("[Rewards] Announcement scheduling failed:", error);
      arm(retryDelay);
    }).finally(() => {
      running = false;
      if (requested) wake();
    });
  }
  const recover = (guild: Guild) => {
    if (client.isReady() && guild.available) void recoverClaims(guild).catch(error => console.error("[Rewards] Claim recovery failed:", error));
    wake();
  };
  client.once(Events.ClientReady, () => {
    rewardChanges.on("refresh", wake);
    for (const guild of client.guilds.cache.values()) recover(guild);
    wake();
  });
  client.on(Events.GuildAvailable, recover);
  client.on(Events.GuildCreate, recover);
  client.on(Events.ShardResume, wake);
  client.once("invalidated", () => {
    stopped = true;
    rewardChanges.off("refresh", wake);
    clearTimeout(timer);
  });
}
