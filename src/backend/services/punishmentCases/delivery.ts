import type { PunishmentForumCase } from "@prisma/client";
import {
  ChannelType, Client, DiscordAPIError, embedLength, escapeMarkdown, ForumChannel, GatewayIntentBits,
  PermissionFlagsBits as P, REST, RESTJSONErrorCodes, Routes, type AnyThreadChannel, type APIEmbed,
} from "discord.js";
import { privateModLogChannel } from "../../bot/moderationLog";
import type { Config } from "./config";
import { authorized, type CaseEvent, type CaseState, parse } from "./events";
import { db, ingest, keyOf, scopeOf } from "./store";

export const noMentions = { parse: [] as never[], repliedUser: false };
export const url = (guild: string, channel: string, message?: string) =>
  ["https://discord.com/channels", guild, channel, message].filter(Boolean).join("/");
const caseMarker = (id: string) => `GuildPilot case · ${id}`;
const eventMarker = (id: string) => `GuildPilot event · ${id}`;
const unavailable = "Unknown";
const color = { blue: 0x5865f2, gray: 0x95a5a6, red: 0xed4245, yellow: 0xfee75c };
const eventTitles = {
  create: "Punishment issued", edit: "Punishment edited", proofAdded: "Proof added", proofRemoved: "Proof removed",
  expired: "Punishment expired", replaced: "Punishment replaced", revoked: "Punishment revoked",
};

export class CaseIssue extends Error {
  constructor(public readonly detail: string, public readonly recovery = false) { super(detail); }
}

export function safeError(error: unknown) {
  if (error instanceof CaseIssue) return error.detail;
  if (error instanceof DiscordAPIError) return `Discord API error ${error.code} (HTTP ${error.status})`;
  return "Database, network, or internal processing error";
}

const creationClients = new WeakMap<Client, REST>();

// Forum creation has no message nonce. Do not let REST repeat an ambiguous POST.
async function createPost(forum: ForumChannel, name: string, tags: string[], embed: APIEmbed) {
  const client = forum.client;
  let rest = creationClients.get(client);
  if (!rest) {
    rest = new REST({ retries: 0 }).setToken(client.token!);
    creationClients.set(client, rest);
  }
  const created = await rest.post(Routes.threads(forum.id), {
    body: { name, applied_tags: tags, message: { embeds: [embed], allowed_mentions: { parse: [] } } },
  }) as { id: string };
  const thread = await forum.guild.channels.fetch(created.id, { force: true });
  if (!thread?.isThread() || thread.parentId !== forum.id) {
    throw new CaseIssue("Created forum post could not be verified.", true);
  }
  return thread;
}

export async function getChannels(client: Client, config: Config) {
  if (!client.options.intents.has(GatewayIntentBits.MessageContent)) {
    throw new CaseIssue("Enable Message Content Intent in the Discord Developer Portal and restart.");
  }
  const guild = await client.guilds.fetch(config.guildId);
  const [source, forum, bot] = await Promise.all([
    guild.channels.fetch(config.sourceId, { force: true }),
    guild.channels.fetch(config.forumId, { force: true }),
    guild.members.fetchMe(),
  ]);
  if (source?.type !== ChannelType.GuildText || forum?.type !== ChannelType.GuildForum) {
    throw new CaseIssue("Configure a guild text source and a guild forum target.");
  }
  if (forum.permissionsFor(guild.roles.everyone).has(P.ViewChannel)) {
    throw new CaseIssue("Deny View Channel for @everyone in the case forum.");
  }
  if (!source.permissionsFor(bot).has([P.ViewChannel, P.ReadMessageHistory])) {
    throw new CaseIssue("Source requires View Channel and Read Message History.");
  }
  if (!forum.permissionsFor(bot).has([P.ViewChannel, P.ReadMessageHistory, P.SendMessages, P.SendMessagesInThreads,
    P.EmbedLinks, P.ManageThreads])) {
    throw new CaseIssue("Forum requires View Channel, Read Message History, Send Messages, Send Messages in Threads, Embed Links and Manage Threads.");
  }
  if (Object.values(config.tags).some(id => !forum.availableTags.some(tag => tag.id === id))) {
    throw new CaseIssue("A configured forum tag ID is missing. Create the required tags and update the configuration.");
  }
  if (config.roleIds.some(id => id === guild.id || !guild.roles.cache.has(id))) {
    throw new CaseIssue("A configured staff role is missing or is @everyone.");
  }
  if (config.errorChannelId) {
    try { await privateModLogChannel(guild, config.errorChannelId); }
    catch { throw new CaseIssue("The configured error channel must be private and writable by the bot."); }
  }
  return { guild, source, forum, createPost };
}
export type Channels = Awaited<ReturnType<typeof getChannels>>;

export async function report(client: Client, config: Config, operation: string, error: unknown, notify = true) {
  const detail = safeError(error);
  console.warn(`[Punishment cases] ${operation}: ${detail}`);
  if (!notify || !config.errorChannelId) return;
  try {
    const guild = await client.guilds.fetch(config.guildId);
    const channel = await privateModLogChannel(guild, config.errorChannelId);
    await channel.send({ content: `Punishment cases • ${operation}: ${detail}`, allowedMentions: noMentions });
  } catch {
    console.warn("[Punishment cases] Could not reach the configured private error channel.");
  }
}

function plain(value: string) {
  return escapeMarkdown(value.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/@/g, "@\u200b").replace(/</g, "‹").replace(/>/g, "›"));
}
function clip(value: string, max: number) {
  return value.length > max ? value.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "") + "…" : value;
}
const text = (value?: string) => value ? clip(plain(value), 480) : unavailable;
const time = (value?: number) => value === undefined ? unavailable : `<t:${Math.floor(value / 1000)}:F>`;
const timeText = (value?: string) => value && /^<t:\d{1,12}(?::[tTdDfFR])?>$/.test(value) ? value : text(value);
const field = (name: string, value: string, inline = true) => ({ name, value, inline });

export function title(row: PunishmentForumCase) {
  return clip(`${row.punishmentId} | ${row.player?.replace(/[^\p{L}\p{N}_. -]/gu, " ").trim() || "Unknown player"}`, 100);
}

export async function summary(config: Config, row: PunishmentForumCase): Promise<APIEmbed> {
  const state = JSON.parse(row.state) as CaseState;
  const [replacement, predecessors] = await Promise.all([
    state.replacement ? db.punishmentForumCase.findUnique({ where: keyOf(config, state.replacement) }) : null,
    db.punishmentForumCase.findMany({ where: { ...scopeOf(config), forumId: config.forumId, replacementId: row.punishmentId },
      orderBy: { punishmentId: "asc" }, take: 8 }),
  ]);
  function related(id: string, relatedRow: PunishmentForumCase | null) {
    return relatedRow?.forumId === config.forumId && relatedRow.threadId && relatedRow.sync !== "recovery"
      ? `[${id}](${url(config.guildId, relatedRow.threadId)})` : id;
  }
  const fields = [
    field("Punishment ID", row.punishmentId), field("Player", text(state.player)), field("Type", row.kind),
    field("Status", state.status ?? unavailable), field("Responsible moderator", text(state.moderator)),
    field("Issued", state.issuedText ? text(state.issuedText) : time(state.issued)), field("Duration", text(state.duration)),
    field("Expires", timeText(state.expires)), field("Last updated", state.updatedText ? text(state.updatedText) : time(state.updated)),
    field("Reason", text(state.reason), false),
    field("Original log", state.original ? `[Open Discord log](${url(config.guildId, config.sourceId, state.original)})` : "Not available"),
  ];
  if (state.issuer && state.issuer !== state.moderator) fields.push(field("Issuing moderator", text(state.issuer)));
  if (state.count !== undefined) fields.push(field("Evidence count", String(state.count)));
  if (state.replacement) fields.push(field("Replacement", related(state.replacement, replacement)));
  if (predecessors.length) fields.push(field("Replaces", predecessors.map(item => related(item.punishmentId, item)).join("\n"), false));
  return {
    author: { name: config.brand }, title: title(row), fields, footer: { text: caseMarker(row.id) },
    description: state.incomplete ? "Incomplete case. The original issue log is unavailable." : undefined,
    color: ["Expired", "Replaced", "Revoked"].includes(state.status ?? "") ? color.gray
      : row.kind === "Ban" ? color.red : color.yellow,
  };
}

export function history(config: Config, event: CaseEvent, id: string): APIEmbed {
  const fields = [
    field("Event timestamp", event.atText ? text(event.atText) : time(event.at)),
    field("Source", `[Open Discord log](${url(config.guildId, config.sourceId, event.message)})`),
  ];
  if (event.action !== "expired") fields.push(field("Acting moderator", text(event.moderator)));
  if (event.changed) fields.push(field("Changed", event.changed), field("Before", text(event.before)), field("After", text(event.after)));
  if (event.expires) fields.push(field("Updated expiration", timeText(event.expires)));
  if (event.count !== undefined) fields.push(field("Total proofs reported", String(event.count)));
  if (event.action !== "edit" && event.reason) fields.push(field("Reason", text(event.reason), false));
  if (event.replacement) fields.push(field("Replacement ID", event.replacement));
  if (event.links.length) {
    // The full URLs remain in the source event. Render bounded links without fetching or embedding remote media.
    const links = event.links.flatMap((link, index) => link.length <= 420
      ? [`[Evidence source ${index + 1}](<${link.replace(/[()<>]/g, char => encodeURIComponent(char))}>)`] : []);
    if (links.length) fields.push(field("Evidence references", links.slice(0, 2).join("\n"), false));
  }
  const embed: APIEmbed = {
    title: eventTitles[event.action], fields, footer: { text: eventMarker(id) },
    color: ["expired", "replaced", "revoked"].includes(event.action) ? color.gray : color.blue,
  };
  if (embedLength(embed) > 6000) throw new CaseIssue("History embed exceeds Discord limits.");
  return embed;
}

export function appliedTags(config: Config, row: Pick<PunishmentForumCase, "kind" | "state">, existing: readonly string[]) {
  const state = JSON.parse(row.state) as CaseState;
  const managed = Object.values(config.tags);
  const manual = existing.filter(id => !managed.includes(id));
  const status = state.status?.toLowerCase();
  const statusTags = { active: config.tags.active, revoked: config.tags.revoked, expired: config.tags.expired, replaced: config.tags.replaced };
  const statusTag = statusTags[status as keyof typeof statusTags];
  const typeTag = row.kind === "Ban" ? config.tags.ban : row.kind.includes("Mute") || row.kind === "Shadowmute" ? config.tags.mute : undefined;
  return [...manual, ...[statusTag, typeTag, state.evidence || (state.count ?? 0) > 0 ? config.tags.evidence : undefined]
    .filter((id): id is string => !!id)].slice(0, 5);
}

function missing(error: unknown) {
  return error instanceof DiscordAPIError && [RESTJSONErrorCodes.UnknownChannel, RESTJSONErrorCodes.UnknownMessage,
    RESTJSONErrorCodes.MissingAccess].includes(error.code as number);
}

function rejectedWrite(error: unknown) {
  return error instanceof DiscordAPIError && [400, 401, 403, 404, 429].includes(error.status);
}

export async function boundThread(channels: Channels, row: PunishmentForumCase) {
  const thread = await channels.guild.channels.fetch(row.threadId!, { force: true }).catch(error => {
    if (missing(error)) throw new CaseIssue("Saved forum post is missing or inaccessible.", true);
    throw error;
  });
  if (!thread?.isThread() || thread.parentId !== row.forumId || row.forumId !== channels.forum.id) {
    throw new CaseIssue("Saved forum post is outside the configured forum or inaccessible.", true);
  }
  return thread;
}

async function recoverCreation(forum: ForumChannel, row: PunishmentForumCase) {
  const active = await forum.threads.fetchActive(false);
  const archived = await forum.threads.fetchArchived({ limit: 100 }, false);
  const matches: AnyThreadChannel[] = [];
  for (const thread of [...new Map([...active.threads, ...archived.threads]).values()]) {
    if (thread.parentId !== forum.id || thread.ownerId !== forum.client.user.id) continue;
    const message = await thread.fetchStarterMessage({ force: true }).catch(error => {
      if (missing(error)) return null;
      throw error;
    });
    if (message?.author.id === forum.client.user.id &&
        message.embeds.some(embed => embed.footer?.text === caseMarker(row.id))) matches.push(thread);
  }
  if (matches.length !== 1) throw new CaseIssue("Forum creation is uncertain. Check the original marker before retrying.", true);
  return matches[0];
}

export async function bindRecoveredMessage(channels: Channels, row: PunishmentForumCase, id: string) {
  const thread = await boundThread(channels, { ...row, threadId: row.threadId ?? id });
  const message = await thread.messages.fetch({ message: id, force: true });
  if (message.author.id !== thread.client.user.id) throw new CaseIssue("Select a case message written by this bot.");
  const marker = message.embeds[0]?.footer?.text;
  if (id === thread.id && marker === caseMarker(row.id) && !row.threadId && row.sending) {
    await db.punishmentForumCase.update({ where: { id: row.id, sync: "recovery", revision: row.revision },
      data: { threadId: id, starterId: id, sending: false, sync: "pending", nextRun: new Date(), attempts: 0, revision: { increment: 1 } } });
    return;
  }
  const eventId = marker?.match(/^GuildPilot event · ([a-z0-9]{25})$/)?.[1];
  if (!row.threadId || !eventId) throw new CaseIssue("The selected message has no matching case or event marker.");
  await db.$transaction(async tx => {
    const bound = await tx.punishmentSourceEvent.updateMany({
      where: { id: eventId, caseId: row.id, sending: true, historyId: null }, data: { historyId: id, sending: false },
    });
    if (!bound.count) throw new CaseIssue("The event marker does not match an uncertain history delivery.");
    await tx.punishmentForumCase.update({ where: { id: row.id, sync: "recovery", revision: row.revision },
      data: { sync: "pending", nextRun: new Date(), attempts: 0, revision: { increment: 1 } } });
  });
}

async function ensureThread(channels: Channels, config: Config, row: PunishmentForumCase) {
  if (row.threadId) return boundThread(channels, row);
  let thread: AnyThreadChannel;
  if (row.sending) {
    thread = await recoverCreation(channels.forum, row);
  } else {
    const embed = await summary(config, row);
    const mark = await db.punishmentForumCase.updateMany({ where: { id: row.id, threadId: null, sending: false, revision: row.revision },
      data: { sending: true } });
    if (!mark.count) throw new CaseIssue("Case changed while synchronization was starting.");
    try {
      thread = await channels.createPost(channels.forum, title(row), appliedTags(config, row, []), embed);
    } catch (error) {
      // A definitive Discord rejection did not create a post. Timeouts and uncertain server errors retain the write marker.
      if (rejectedWrite(error)) {
        await db.punishmentForumCase.update({ where: { id: row.id }, data: { sending: false } });
      }
      throw error;
    }
  }
  await db.punishmentForumCase.update({ where: { id: row.id }, data: { threadId: thread.id, starterId: thread.id, sending: false } });
  await db.punishmentForumCase.updateMany({ where: { ...scopeOf(config), sync: "synced", OR: [
    { replacementId: row.punishmentId }, ...(row.replacementId ? [{ punishmentId: row.replacementId }] : []),
  ] }, data: { sync: "pending", nextRun: new Date(), revision: { increment: 1 } } });
  return thread;
}

export async function synchronize(channels: Channels, config: Config, row: PunishmentForumCase) {
  if (row.forumId !== config.forumId) throw new CaseIssue("The configured forum differs from the saved forum.", true);
  if (!row.lookedUp && !row.sourceMessage && config.lookupLimit) {
    const messages = await channels.source.messages.fetch({ limit: config.lookupLimit, cache: false });
    for (const message of messages.values()) {
      if (!authorized(message, config, channels.guild.client.user.id)) continue;
      for (const event of parse(message).events) {
        if (event.id === row.punishmentId && event.action === "create") await ingest(config, event);
      }
    }
    row = await db.punishmentForumCase.update({ where: { id: row.id }, data: { lookedUp: true } });
  }
  let thread = await ensureThread(channels, config, row);
  if (thread.locked) throw new CaseIssue("Forum post is locked. Staff must unlock it before synchronization.", true);
  const restore = row.restoreArchive || thread.archived;
  const starter = await thread.messages.fetch({ message: row.starterId ?? thread.id, force: true }).catch(error => {
    if (missing(error)) throw new CaseIssue("The saved forum starter is missing or inaccessible.", true);
    throw error;
  });
  if (starter.author.id !== thread.client.user.id || !starter.embeds.some(embed => embed.footer?.text === caseMarker(row.id))) {
    throw new CaseIssue("The forum starter marker does not match the saved case.", true);
  }
  if (thread.archived) {
    await db.punishmentForumCase.update({ where: { id: row.id }, data: { restoreArchive: true } });
    thread = await thread.setArchived(false, "Synchronize punishment case");
  }
  let more = false;
  try {
    const pending = await db.punishmentSourceEvent.findMany({
      where: { caseId: row.id, OR: [{ writtenRevision: null }, { writtenRevision: { lt: db.punishmentSourceEvent.fields.revision } }] },
      orderBy: [{ eventAt: "asc" }, { sourceMessage: "asc" }, { slot: "asc" }], take: 11,
    });
    more = pending.length > 10;
    for (const item of pending.slice(0, 10)) {
      const event = JSON.parse(item.payload) as CaseEvent;
      let historyId = item.historyId;
      if (event.action !== "create" || event.links.length) {
        const payload = { embeds: [history(config, event, item.id)], allowedMentions: noMentions };
        const target = historyId
          ? await thread.messages.fetch({ message: historyId, force: true }).catch(error => {
            if (missing(error)) throw new CaseIssue("A saved history entry is missing.", true);
            throw error;
          })
          : item.sending ? (await thread.messages.fetch({ limit: 100, cache: false })).find(message =>
            message.author.id === thread.client.user.id && message.embeds.some(embed => embed.footer?.text === eventMarker(item.id))) : undefined;
        if (target) {
          if (target.author.id !== thread.client.user.id || !target.embeds.some(embed => embed.footer?.text === eventMarker(item.id))) {
            throw new CaseIssue("The saved history entry marker does not match.", true);
          }
          await target.edit(payload);
          historyId = target.id;
        } else {
          if (item.sending) throw new CaseIssue("History delivery is uncertain. Check the event marker before retrying.", true);
          const mark = await db.punishmentSourceEvent.updateMany({ where: { id: item.id, historyId: null, sending: false },
            data: { sending: true } });
          if (!mark.count) throw new CaseIssue("History delivery is already being processed.");
          try { historyId = (await thread.send({ ...payload, nonce: item.id, enforceNonce: true })).id; }
          catch (error) {
            if (rejectedWrite(error)) {
              await db.punishmentSourceEvent.update({ where: { id: item.id }, data: { sending: false } });
            }
            throw error;
          }
        }
      }
      await db.punishmentSourceEvent.update({ where: { id: item.id }, data: { historyId, sending: false, writtenRevision: item.revision } });
    }
    const current = await boundThread(channels, { ...row, threadId: thread.id });
    if (current.locked) throw new CaseIssue("Forum post was locked during synchronization.", true);
    const tags = appliedTags(config, row, current.appliedTags);
    const nextTitle = title(row);
    if (tags.join() !== current.appliedTags.join() || current.name !== nextTitle) {
      await current.edit({ appliedTags: tags, name: nextTitle, reason: "Synchronize punishment case metadata" });
    }
    await starter.edit({ embeds: [await summary(config, row)], allowedMentions: noMentions });
  } finally {
    if (restore) {
      const current = await boundThread(channels, { ...row, threadId: thread.id });
      if (!current.locked && !current.archived) await current.setArchived(true, "Restore case archive state");
      await db.punishmentForumCase.update({ where: { id: row.id }, data: { restoreArchive: false } });
    }
  }
  await db.punishmentForumCase.updateMany({ where: { id: row.id, revision: row.revision }, data: {
    sync: more ? "pending" : "synced", ...(more ? {} : { syncedAt: new Date() }),
    attempts: 0, error: null, nextRun: more ? new Date() : null,
  } });
}
