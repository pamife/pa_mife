import { randomBytes } from "node:crypto";
import { GuildRuleChange, GuildRules } from "@prisma/client";
import { Client, DiscordAPIError, Guild } from "discord.js";
import { diffRules, RuleChange, RulesContent, rulesDefaults, rulesPublishError, RulesState } from "../../types/rules";
import { buildRuleChangeMessages, buildRulesMessage } from "../bot/rulesComponents";
import { ChangelogChannel, discordCode, fetchChangelogChannel, validateDestination } from "./changelogValidation";
import { PluginError, pluginDb } from "./pluginService";
import { customEmoji } from "./rulesValidation";

const { guildRules, guildRuleChange: changes } = pluginDb;
const conflict = () => new PluginError(409, "Die Regeln wurden zwischenzeitlich geändert. Lade die Seite neu.");
const maxAttempts = 15;
const interruptedAfter = 10 * 60_000;

function view(row: GuildRules | null): RulesState {
  return {
    content: row ? JSON.parse(row.draft) : rulesDefaults,
    published: row?.published ? JSON.parse(row.published) : null,
    revision: row?.revision ?? 0,
    channelId: row?.channelId ?? null,
    messageId: row?.messageId ?? null,
    publishedAt: row?.publishedAt?.toISOString() ?? null,
  };
}

export async function getRules(guildId: string) {
  return view(await guildRules.findUnique({ where: { guildId } }));
}

export async function publishedRules(guildId: string) {
  const row = await guildRules.findUnique({ where: { guildId }, select: { published: true, publishedAt: true } });
  return row?.published ? { content: JSON.parse(row.published) as RulesContent, publishedAt: row.publishedAt } : null;
}

export async function listRuleChanges(guildId: string): Promise<RuleChange[]> {
  const rows = await changes.findMany({ where: { guildId, status: "published" }, orderBy: { createdAt: "desc" }, take: 20 });
  return rows.map(({ id, diff, authorName, createdAt, channelId, deleteAt, deletedAt }) => ({
    id, authorName, diff: JSON.parse(diff), createdAt: createdAt.toISOString(), announced: channelId !== null,
    deleteAt: deleteAt?.toISOString() ?? null, deletedAt: deletedAt?.toISOString() ?? null,
  }));
}

export async function saveRulesDraft(guildId: string, revision: number, content: RulesContent) {
  const draft = JSON.stringify(content);
  // Revision 0 is the unsaved default, so the first save creates the row.
  if (revision === 0) await guildRules.upsert({ where: { guildId }, create: { guildId, draft: JSON.stringify(rulesDefaults) }, update: {} });
  const saved = await guildRules.updateMany({ where: { guildId, revision }, data: { draft, revision: { increment: 1 } } });
  if (!saved.count) throw conflict();
  return getRules(guildId);
}

const send = (channel: ChangelogChannel, message: ReturnType<typeof buildRulesMessage>) =>
  channel.send({ ...message, nonce: randomBytes(12).toString("hex"), enforceNonce: true });

async function deleteMessage(channel: ChangelogChannel, id: string) {
  await channel.messages.delete(id).catch((error) => {
    if (!discordCode(error, 10008)) throw error;
  });
}

/** Updates the existing rules message or posts a new one. undo restores the previous state in Discord. */
async function deliverRules(channel: ChangelogChannel, row: GuildRules, content: RulesContent) {
  const message = buildRulesMessage(content);
  if (row.messageId && row.channelId === channel.id) {
    const id = row.messageId;
    try {
      await channel.messages.edit(id, message);
      return { id, undo: async () => {
        if (row.published) await channel.messages.edit(id, buildRulesMessage(JSON.parse(row.published)));
      } };
    } catch (error) {
      if (!discordCode(error, 10008)) throw error;
    }
  }
  const { id } = await send(channel, message);
  return { id, undo: () => deleteMessage(channel, id) };
}

/** Code blocks show mentions as raw IDs, so replace them with names. */
function readable(guild: Guild) {
  return (text: string) => text
    .replace(/<#(\d+)>/g, (raw, id) => { const name = guild.channels.cache.get(id)?.name; return name ? `#${name}` : raw; })
    .replace(/<@&(\d+)>/g, (raw, id) => { const name = guild.roles.cache.get(id)?.name; return name ? `@${name}` : raw; })
    .replace(/<a?(:\w+:)\d+>/g, "$1");
}

const publishing = new Set<string>();

export async function publishRules(guild: Guild, revision: number, announce: boolean, author: { id: string; username: string }) {
  if (publishing.has(guild.id)) throw new PluginError(409, "Die Regeln werden gerade veröffentlicht.");
  publishing.add(guild.id);
  try {
    return await publish(guild, revision, announce, author);
  } catch (error) {
    if (!(error instanceof DiscordAPIError)) throw error;
    console.warn("[Rules] Discord rejected the publication:", guild.id, error);
    throw new PluginError(502, "Discord hat die Nachricht abgelehnt. Prüfe Regeltexte, Banner, Emojis und Kanalrechte und versuche es erneut.");
  } finally {
    publishing.delete(guild.id);
  }
}

async function publish(guild: Guild, revision: number, announce: boolean, author: { id: string; username: string }) {
  const row = await guildRules.findUnique({ where: { guildId: guild.id } });
  if (!row || row.revision !== revision) throw conflict();
  const { content, published } = view(row);
  const issue = rulesPublishError(content);
  if (issue) throw new PluginError(400, issue);
  for (const { emoji, label } of content.sections) {
    const id = customEmoji.exec(emoji)?.[1];
    if (id && !guild.client.emojis.cache.get(id)?.available) {
      throw new PluginError(400, `Der Bot kann das Emoji im Abschnitt „${label}“ nicht verwenden.`);
    }
  }

  const diff = published ? diffRules(published, content) : [];
  const announcing = announce && diff.length > 0;
  const channel = (await validateDestination(guild, content.channelId, null, false))!;
  const changeChannel = announcing && content.changeChannelId
    ? (await validateDestination(guild, content.changeChannelId, null, false))! : channel;

  const now = new Date();
  const change = diff.length ? await changes.create({ data: {
    guildId: guild.id, diff: JSON.stringify(diff), authorId: author.id, authorName: author.username, createdAt: now,
    channelId: announcing ? changeChannel.id : null,
    deleteAt: announcing && content.deleteAfterMinutes ? new Date(now.getTime() + content.deleteAfterMinutes * 60_000) : null,
  } }) : null;

  let delivered: Awaited<ReturnType<typeof deliverRules>> | undefined;
  try {
    delivered = await deliverRules(channel, row, content);
    if (change && announcing) {
      const messageIds: string[] = [];
      for (const message of buildRuleChangeMessages(diff, {
        url: `https://discord.com/channels/${guild.id}/${channel.id}/${delivered.id}`, deleteAt: change.deleteAt, readable: readable(guild),
      })) {
        messageIds.push((await send(changeChannel, message)).id);
        // Record every message right away so that an interrupted publication can be cleaned up.
        await changes.update({ where: { id: change.id }, data: { messageIds: JSON.stringify(messageIds) } });
      }
    }
    await pluginDb.$transaction(async (tx) => {
      // A draft saved in the meantime keeps its newer revision and stays unpublished.
      await tx.guildRules.update({ where: { guildId: guild.id }, data: {
        published: row.draft, publishedAt: now, channelId: channel.id, messageId: delivered!.id,
      } });
      if (change) await tx.guildRuleChange.update({ where: { id: change.id }, data: { status: "published" } });
    });
  } catch (error) {
    await delivered?.undo().catch((issue) => console.warn("[Rules] Could not restore the previous message:", guild.id, issue));
    if (change) {
      await changes.update({ where: { id: change.id }, data: { deleteAt: now } });
      await removeChange(guild.client, change.id);
    }
    throw error;
  }

  let warning: string | undefined;
  if (row.messageId && row.channelId && row.channelId !== channel.id) {
    try {
      await deleteMessage(await fetchChangelogChannel(guild, row.channelId), row.messageId);
    } catch (error) {
      if (!discordCode(error, 10003)) warning = "Die alte Regel-Nachricht im vorherigen Kanal konnte nicht gelöscht werden. Lösche sie bitte selbst.";
    }
  }
  return { state: await getRules(guild.id), warning };
}

async function deleteChangeMessages(client: Client, change: GuildRuleChange) {
  const messageIds: string[] = JSON.parse(change.messageIds);
  if (!change.channelId || !messageIds.length) return;
  const channel = await client.channels.fetch(change.channelId).catch((error) => {
    if (discordCode(error, 10003)) return null;
    throw error;
  });
  if (!channel) return;
  for (const id of messageIds) await deleteMessage(channel as ChangelogChannel, id);
}

async function removeChange(client: Client, id: string) {
  const change = await changes.findUniqueOrThrow({ where: { id } });
  try {
    await deleteChangeMessages(client, change);
    if (change.status === "pending") await changes.delete({ where: { id } });
    else await changes.update({ where: { id }, data: { deletedAt: new Date() } });
  } catch (error) {
    const attempts = change.attempts + 1;
    console.warn(`[Rules] Could not delete change announcement ${id} (attempt ${attempts}/${maxAttempts}):`, error);
    const delay = Math.min(2 ** attempts, 360) * 60_000;
    await changes.update({ where: { id }, data: { attempts, deleteAt: new Date(Date.now() + delay) } });
  }
}

export async function cleanUpRuleChanges(client: Client) {
  if (!client.isReady()) return;
  const now = new Date();
  const due = await changes.findMany({
    where: { deletedAt: null, attempts: { lt: maxAttempts }, OR: [
      { deleteAt: { lte: now } },
      { status: "pending", attempts: 0, createdAt: { lt: new Date(now.getTime() - interruptedAfter) } },
    ] },
    select: { id: true }, orderBy: { createdAt: "asc" }, take: 50,
  });
  for (const { id } of due) await removeChange(client, id);
}

export function startRuleChangeCleanup(getClient: () => Client) {
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await cleanUpRuleChanges(getClient());
    } catch (error) {
      console.error("[Rules] Cleanup failed:", error);
    } finally {
      running = false;
    }
  }, 15_000).unref();
}
