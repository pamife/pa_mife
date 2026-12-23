import { setTimeout as delay } from "node:timers/promises";
import {
  type ChatInputCommandInteraction, type Message, type PartialMessage, Client, DiscordAPIError, Events, InteractionContextType, MessageFlags,
  PermissionFlagsBits as P, RESTJSONErrorCodes, SlashCommandBuilder,
} from "discord.js";
import { authorizePermission } from "../services/moderationActions";
import { importDate, importScope, previewImport, scanImport, stepImport } from "../services/punishmentCases/backfill";
import { PUNISHMENT_CASES_PLUGIN } from "../../types/plugins";
import { type Config, parseConfig } from "../services/punishmentCases/config";
import { enabledCaseConfig, importLegacyCaseConfig } from "../services/punishmentCases/plugin";
import {
  bindRecoveredMessage, boundThread, CaseIssue, type Channels, getChannels, noMentions, report, safeError, summary, synchronize, url,
} from "../services/punishmentCases/delivery";
import { authorized, parse, punishmentId, type SourceMessage } from "../services/punishmentCases/events";
import { db, ingest, keyOf, scopeOf } from "../services/punishmentCases/store";

export const punishmentCaseCommand = new SlashCommandBuilder().setName("case").setDescription("Minecraft punishment forum cases")
  .setContexts(InteractionContextType.Guild)
  .addSubcommand(sub => sub.setName("find").setDescription("Find a punishment case")
    .addStringOption(option => option.setName("id").setDescription("Punishment ID").setMaxLength(40).setRequired(true)))
  .addSubcommand(sub => sub.setName("player").setDescription("Find cases by exact player name")
    .addStringOption(option => option.setName("name").setDescription("Player name").setMaxLength(80).setRequired(true))
    .addIntegerOption(option => option.setName("page").setDescription("Page number").setMinValue(1).setMaxValue(10000)))
  .addSubcommand(sub => sub.setName("sync").setDescription("Reconcile a punishment case")
    .addStringOption(option => option.setName("id").setDescription("Punishment ID").setMaxLength(40).setRequired(true))
    .addStringOption(option => option.setName("repair").setDescription("Administrator only. Verify Discord before confirming.")
      .addChoices({ name: "Retry uncertain sends after checking markers", value: "retry" },
        { name: "Recreate a verified deleted post", value: "recreate" },
        { name: "Bind a recovered bot message by ID", value: "bind" }))
    .addStringOption(option => option.setName("message").setDescription("Bot message ID for bind repair").setMaxLength(20)))
  .addSubcommand(sub => sub.setName("status").setDescription("Show punishment case synchronization health"))
  .addSubcommand(sub => sub.setName("backfill").setDescription("Administrator-only historical import")
    .addStringOption(option => option.setName("action").setDescription("Import action").setRequired(true)
      .addChoices(...["preview", "start", "pause", "resume", "status"].map(value => ({ name: value, value }))))
    .addIntegerOption(option => option.setName("limit").setDescription("Maximum messages to scan").setMinValue(1).setMaxValue(1000))
    .addStringOption(option => option.setName("from").setDescription("First UTC date, YYYY-MM-DD").setMaxLength(10))
    .addStringOption(option => option.setName("to").setDescription("Last UTC date, YYYY-MM-DD").setMaxLength(10)));

async function importCommand(interaction: ChatInputCommandInteraction, channels: Channels, config: Config) {
  const action = interaction.options.getString("action", true);
  const scope = importScope(config);
  if (action === "pause" || action === "resume") {
    const result = await db.punishmentCaseImport.updateMany({
      where: { scope, phase: action === "pause" ? "running" : "paused" },
      data: { phase: action === "pause" ? "paused" : "running" },
    });
    return result.count ? (action === "pause" ? "Import paused. An event already being saved may finish." : "Import resumed.")
      : "No import is in the required state.";
  }
  const job = await db.punishmentCaseImport.findUnique({ where: { scope } });
  if (action === "status") {
    return job ? `Import · ${job.phase}\nCheckpoint · ${job.cursor}\nAccepted · ${job.accepted}\nDuplicates · ${job.duplicates}\nRejected · ${job.failures}\nUse /case status for Discord synchronization failures.`
      : "No historical import has been started.";
  }
  if (action === "start" && job && job.phase !== "complete") return "An import already exists. Resume it or wait for it to finish.";
  const from = importDate(interaction.options.getString("from"));
  const to = importDate(interaction.options.getString("to"), true);
  const { entries, scanned, rejected } = await scanImport(channels, config,
    interaction.options.getInteger("limit") ?? config.importLimit, from, to);
  const preview = await previewImport(config, entries, scanned, rejected);
  if (action === "preview" || !entries.length) return preview;
  const data = { phase: "running", entries: JSON.stringify(entries), cursor: 0, accepted: 0, duplicates: 0, failures: rejected };
  const saved = job ? await db.punishmentCaseImport.updateMany({ where: { scope, phase: "complete", updatedAt: job.updatedAt }, data })
    : await db.punishmentCaseImport.create({ data: { scope, ...data } });
  return "count" in saved && !saved.count ? "Another import was started. Use /case backfill status." : `Import started.\n${preview}`;
}

export async function showLinkedPlayerCases(interaction: ChatInputCommandInteraction, name: string) {
  try {
    const config = await enabledCaseConfig(interaction.guildId!);
    if (!config) throw new CaseIssue("The Minecraft cases plugin is disabled in this server.");
    await executeCommand(interaction, config, name);
  }
  catch (error) {
    if (error instanceof CaseIssue) return interaction.editReply({ content: error.detail, allowedMentions: noMentions });
    throw error;
  }
}

async function executeCommand(interaction: ChatInputCommandInteraction, config: Config, linkedName?: string) {
  const member = await interaction.guild?.members.fetch({ user: interaction.user.id, force: true });
  if (!member) throw new CaseIssue("This command is limited to authorized staff.");
  const admin = member.permissions.has(P.Administrator);
  const sub = linkedName ? "player" : interaction.commandName === "cases" ? interaction.options.getString("id") ? "find" : "player"
    : interaction.options.getSubcommand();
  const repair = sub === "sync" ? interaction.options.getString("repair") : null;
  if ((sub === "backfill" || repair) && !admin) throw new CaseIssue("This command requires Administrator.");
  if (!admin) {
    if (config.roleIds.length && !config.roleIds.some(id => member.roles.cache.has(id))) {
      throw new CaseIssue("This command is limited to authorized staff.");
    }
    try { await authorizePermission(member.guild, member.id, "cases"); }
    catch { throw new CaseIssue("This command is limited to authorized staff."); }
  }
  // Check forum confidentiality even if source access or module synchronization is currently failing.
  const forum = await member.guild.channels.fetch(config.forumId, { force: true });
  if (!forum?.isThreadOnly() || !forum.permissionsFor(member).has([P.ViewChannel, P.ReadMessageHistory])) {
    throw new CaseIssue("You need access to the case forum and its message history.");
  }
  const scope = scopeOf(config);
  const reply = (content: string) => interaction.editReply({ content, allowedMentions: noMentions });
  if (sub === "status") {
    const [health, counts, last, problems] = await Promise.all([
      getChannels(interaction.client, config).then(() => "Operational", safeError),
      db.punishmentForumCase.groupBy({ by: ["sync"], where: scope, _count: true }),
      db.punishmentForumCase.findFirst({ where: { ...scope, syncedAt: { not: null } }, orderBy: { syncedAt: "desc" } }),
      db.punishmentForumCase.findMany({ where: { ...scope, sync: { in: ["failed", "recovery"] } },
        orderBy: { updatedAt: "desc" }, take: 5 }),
    ]);
    return reply([`Module · ${health}`, `Last successful sync · ${last?.syncedAt?.toISOString() ?? "None"}`,
      counts.map(item => `${item.sync} · ${item._count}`).join(" | "),
      ...problems.map(row => `${row.punishmentId} · ${row.error ?? row.sync}`)].filter(Boolean).join("\n"));
  }
  if (sub === "backfill") return reply(await importCommand(interaction, await getChannels(interaction.client, config), config));
  if (sub === "player") {
    const page = linkedName ? 1 : interaction.options.getInteger("page") ?? 1;
    const rows = await db.punishmentForumCase.findMany({ where: { ...scope, forumId: config.forumId,
      playerKey: (linkedName ?? interaction.options.getString("name", true)).trim().toLowerCase() }, orderBy: { punishmentId: "desc" },
    skip: (page - 1) * 10, take: 11 });
    return reply(rows.length ? [`Page ${page}`, ...rows.slice(0, 10).map(row =>
      row.threadId && row.sync !== "recovery" ? `[${row.punishmentId}](${url(config.guildId, row.threadId)})` : row.punishmentId),
    rows.length > 10 ? `Run /cases with the same name and page ${page + 1} for more.` : ""].filter(Boolean).join("\n") : "No matching cases on this page.");
  }
  const identity = punishmentId(interaction.options.getString("id", true));
  if (!identity) throw new CaseIssue("Enter a valid punishment ID.");
  const row = await db.punishmentForumCase.findUnique({ where: keyOf(config, identity.id) });
  if (!row || row.forumId !== config.forumId) throw new CaseIssue("No matching case in the configured forum.");
  if (sub === "find") return interaction.editReply({
    content: row.threadId && row.sync !== "recovery" ? `[Open forum post](${url(config.guildId, row.threadId)})` : "Forum post unavailable.",
    embeds: [await summary(config, row)], allowedMentions: noMentions,
  });

  if (repair) {
    if (row.sync !== "recovery") throw new CaseIssue("Repair is available only for cases marked as requiring recovery.");
    const channels = await getChannels(interaction.client, config);
    if (repair === "bind") {
      const id = interaction.options.getString("message");
      if (!id || !/^\d{17,20}$/.test(id)) throw new CaseIssue("Provide a Discord message ID for bind repair.");
      await bindRecoveredMessage(channels, row, id);
      return reply(`Message bound. Synchronization queued for ${row.punishmentId}.`);
    }
    if (repair === "recreate") {
      if (!row.threadId) throw new CaseIssue("No previous post ID is recorded. Use ordinary sync to search for its marker.");
      const gone = await channels.guild.channels.fetch(row.threadId, { force: true }).then(() => false, error =>
        error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownChannel);
      if (!gone) throw new CaseIssue("Discord did not confirm the stored post was deleted.");
    } else if (row.threadId) {
      const thread = await boundThread(channels, row);
      if (thread.locked) throw new CaseIssue("Staff must unlock this post before retrying.");
    }
    await db.$transaction(async tx => {
      const updated = await tx.punishmentForumCase.updateMany({ where: { id: row.id, sync: "recovery", revision: row.revision },
        data: { sync: "pending", sending: false, ...(repair === "recreate" ? { threadId: null, starterId: null, restoreArchive: false } : {}),
          nextRun: new Date(), attempts: 0, revision: { increment: 1 } } });
      if (!updated.count) throw new CaseIssue("The case changed. Check its current state before retrying.");
      await tx.punishmentSourceEvent.updateMany({ where: { caseId: row.id }, data: repair === "recreate"
        ? { historyId: null, sending: false, writtenRevision: null } : { sending: false } });
    });
  } else {
    await db.punishmentForumCase.update({ where: { id: row.id }, data: {
      sync: "pending", nextRun: new Date(), attempts: 0, revision: { increment: 1 },
    } });
  }
  return reply(`Synchronization queued for ${row.punishmentId}.`);
}

export function setupPunishmentCases(client: Client) {
  const validated = new Map<string, { config: string; channels: Channels; checkedAt: number }>();
  const lastHealthReport = new Map<string, number>();
  let running = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  let cursor = 0;

  async function processGuild(guildId: string, stored: string) {
    let settings: Config | undefined;
    try {
      settings = parseConfig(JSON.parse(stored), guildId);
      let cached = validated.get(guildId);
      if (!cached || cached.config !== stored || Date.now() - cached.checkedAt >= 60000) {
        cached = { config: stored, channels: await getChannels(client, settings), checkedAt: Date.now() };
        validated.set(guildId, cached);
      }
      await stepImport(settings, error => { throw error; });
      const row = await db.punishmentForumCase.findFirst({
        where: { ...scopeOf(settings), forumId: settings.forumId, sync: "pending", nextRun: { lte: new Date() } },
        orderBy: [{ nextRun: "asc" }, { id: "asc" }],
      });
      if (!row) return;
      try { await synchronize(cached.channels, settings, row); }
      catch (error) {
        const recover = error instanceof CaseIssue && error.recovery;
        const attempts = row.attempts + 1;
        const finished = recover || attempts > settings.retries;
        const rateDelay = typeof (error as { timeToReset?: unknown })?.timeToReset === "number"
          ? (error as { timeToReset: number }).timeToReset : 0;
        await db.punishmentForumCase.updateMany({ where: { id: row.id, revision: row.revision }, data: {
          sync: recover ? "recovery" : finished ? "failed" : "pending", attempts, error: safeError(error),
          nextRun: finished ? null : new Date(Date.now() + Math.max(rateDelay, 5000 * 2 ** (attempts - 1))),
        } });
        await report(client, settings, row.punishmentId, error, finished);
      }
    } catch (error) {
      if (Date.now() - (lastHealthReport.get(guildId) ?? 0) > 60000) {
        lastHealthReport.set(guildId, Date.now());
        if (settings) await report(client, settings, "Worker health", error);
        else console.warn("[Punishment cases] Invalid stored settings for guild", guildId);
      }
    }
  }

  async function tick() {
    if (running || !client.isReady()) return;
    running = true;
    try {
      const active = await db.guildPlugin.findMany({ where: { pluginId: PUNISHMENT_CASES_PLUGIN, enabled: true },
        select: { guildId: true, config: true }, orderBy: { guildId: "asc" } });
      const guilds = active.filter(row => client.guilds.cache.get(row.guildId)?.available);
      const ids = new Set(guilds.map(row => row.guildId));
      for (const id of validated.keys()) if (!ids.has(id)) validated.delete(id);
      for (const id of lastHealthReport.keys()) if (!ids.has(id)) lastHealthReport.delete(id);
      if (!guilds.length) return;
      const batch = Array.from({ length: Math.min(4, guilds.length) }, (_, index) => guilds[(cursor + index) % guilds.length]);
      cursor = (cursor + batch.length) % guilds.length;
      await Promise.all(batch.map(row => processGuild(row.guildId, row.config)));
      lastHealthReport.delete("database");
    } catch {
      if (Date.now() - (lastHealthReport.get("database") ?? 0) > 60000) {
        lastHealthReport.set("database", Date.now());
        console.warn("[Punishment cases] Could not load active plugins.");
      }
    } finally { running = false; }
  }

  async function receive(message: SourceMessage, settings: Config) {
    if (!authorized(message, settings, client.user?.id)) return;
    const result = parse(message);
    if (result.malformed || result.unknown || !message.embeds.length && !message.components.length) {
      await report(client, settings, `Source message ${message.id}`, new CaseIssue("Unknown or malformed webhook payload."), false);
    }
    for (const event of result.events) {
      for (let attempt = 0; ; attempt++) {
        try {
          const outcome = await ingest(settings, event);
          if (outcome !== "accepted") console.info(`[Punishment cases] Source message ${message.id} · ${outcome}`);
          break;
        } catch (error) {
          if (attempt >= settings.retries) throw error;
          await delay(350 * 2 ** attempt);
        }
      }
    }
  }

  client.once(Events.ClientReady, async () => {
    try { await importLegacyCaseConfig(); }
    catch { console.warn("[Punishment cases] Could not import legacy environment settings."); }
    void tick();
    timer = setInterval(() => { void tick(); }, 1500);
    timer.unref();
  });
  client.on(Events.Invalidated, () => { if (timer) clearInterval(timer); });
  client.on(Events.ChannelUpdate, (_old, channel) => {
    if ("guildId" in channel) validated.delete(channel.guildId);
  });
  client.on(Events.ChannelDelete, channel => {
    if ("guildId" in channel) validated.delete(channel.guildId);
  });
  client.on(Events.GuildRoleUpdate, (_old, role) => validated.delete(role.guild.id));

  async function receiveGatewayMessage(candidate: Message | PartialMessage) {
    if (!candidate.guildId || !client.options.intents.has("MessageContent") || (!candidate.partial && !candidate.webhookId)) return;
    const settings = await enabledCaseConfig(candidate.guildId);
    if (!settings || settings.sourceId !== candidate.channelId) return;
    await receive(candidate.partial ? await candidate.fetch() : candidate, settings)
      .catch(error => report(client, settings, "Live ingestion", error));
  }
  const receiveError = (error: unknown) => console.warn("[Punishment cases] Could not read source event:", safeError(error));
  client.on(Events.MessageCreate, message => { void receiveGatewayMessage(message).catch(receiveError); });
  client.on(Events.MessageUpdate, (_old, message) => { void receiveGatewayMessage(message).catch(receiveError); });
  client.on(Events.InteractionCreate, interaction => {
    if (!interaction.isChatInputCommand() || !interaction.guildId) return;
    if (interaction.commandName === "cases") {
      const name = interaction.options.getString("name");
      const id = interaction.options.getString("id");
      const user = interaction.options.getUser("user");
      if (user && !name && !id) return;
      if (Number(Boolean(name)) + Number(Boolean(id)) + Number(Boolean(user)) !== 1) {
        void interaction.reply({ content: "Use /cases name:<Minecraft player>, /cases id:<punishment ID>, or /cases user:<Discord user>.",
          flags: MessageFlags.Ephemeral, allowedMentions: noMentions }).catch(receiveError);
        return;
      }
    } else if (interaction.commandName !== "case") return;
    const guildId = interaction.guildId;
    void interaction.deferReply({ flags: MessageFlags.Ephemeral }).then(async () => {
      const settings = await enabledCaseConfig(guildId);
      if (!settings) throw new CaseIssue("The Minecraft cases plugin is disabled in this server.");
      await executeCommand(interaction, settings);
    }).catch(async error => {
      if (!(error instanceof CaseIssue)) console.warn("[Punishment cases] Slash command:", safeError(error));
      if (interaction.deferred) await interaction.editReply({ content: safeError(error), allowedMentions: noMentions }).catch(() => undefined);
    });
  });
}
