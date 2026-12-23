import { Events, MessageFlags, PermissionFlagsBits as P, SlashCommandBuilder,
  escapeMarkdown, type ChatInputCommandInteraction, type Client } from "discord.js";
import { activeLinks, bridgeGuild, links, ownLink, redeemCode, unlinkAccount } from "../services/minecraftLinks";
import { syncMinecraftRoles } from "../services/minecraftRoles";
import { pluginDb, PluginError } from "../services/pluginService";
import { showLinkedPlayerCases } from "./punishmentCaseHandler";

export const minecraftLinkCommands = [
  new SlashCommandBuilder().setName("link").setDescription("Minecraft-Konto mit einem einmaligen Code verknüpfen")
    .addStringOption(option => option.setName("code").setDescription("Code aus /link in Minecraft").setMinLength(16).setMaxLength(16).setRequired(true)),
  new SlashCommandBuilder().setName("unlink").setDescription("Eigene Minecraft-Verknüpfung aufheben")
    .addBooleanOption(option => option.setName("bestaetigen").setDescription("Aufhebung bestätigen").setRequired(true)),
  new SlashCommandBuilder().setName("linkedaccounts").setDescription("Verknüpfte Minecraft-Konten verwalten")
    .addSubcommand(sub => sub.setName("uebersicht").setDescription("Konten auflisten oder nach Minecraft und Discord suchen")
      .addStringOption(o => o.setName("suche").setDescription("Name, Minecraft-UUID oder Discord-ID").setMaxLength(40))
      .addUserOption(o => o.setName("discord").setDescription("Discord-Konto auswählen"))
      .addIntegerOption(o => o.setName("seite").setDescription("Seite").setMinValue(1).setMaxValue(10000)))
    .addSubcommand(sub => sub.setName("unlink").setDescription("Ausgewählte Verknüpfung administrativ aufheben")
      .addUserOption(o => o.setName("discord").setDescription("Discord-Konto").setRequired(true))
      .addBooleanOption(o => o.setName("bestaetigen").setDescription("Aufhebung bestätigen").setRequired(true)))
    .addSubcommand(sub => sub.setName("faelle").setDescription("BetterPunish-Fälle zum verknüpften Minecraft-Namen anzeigen")
      .addUserOption(o => o.setName("discord").setDescription("Verknüpftes Discord-Konto").setRequired(true)))
    .addSubcommand(sub => sub.setName("audit").setDescription("Letzte administrative Änderungen anzeigen")),
];

const allowedMentions = { parse: [] as never[] };

export class LinkAttemptLimit {
  private readonly attempts = new Map<string, { until: number; count: number }>();
  allow(user: string, now = Date.now()) {
    for (const [key, value] of this.attempts) if (value.until <= now) this.attempts.delete(key);
    const global = this.attempts.get("guild") ?? { until: now + 60_000, count: 0 };
    const personal = this.attempts.get(user) ?? { until: now + 60_000, count: 0 };
    if (personal.count >= 5 || global.count >= 60) return false;
    global.count++;
    personal.count++;
    this.attempts.set("guild", global);
    this.attempts.set(user, personal);
    return true;
  }
}

async function execute(interaction: ChatInputCommandInteraction, limits: LinkAttemptLimit) {
  const guildId = interaction.guildId!;
  const config = await activeLinks(guildId);
  if (!config) throw new PluginError(409, "Die Minecraft-Anbindung ist für diesen Server deaktiviert.");
  const reply = (content: string) => interaction.editReply({ content, allowedMentions });
  const actor = interaction.user.id;
  if (interaction.commandName === "link") {
    if (!limits.allow(actor)) throw new PluginError(429, "Zu viele Versuche. Warte eine Minute.");
    const link = await redeemCode(guildId, interaction.options.getString("code", true), actor, interaction.user.username);
    return reply(`Verknüpft mit **${escapeMarkdown(link.name)}**.`);
  }
  if (interaction.commandName === "unlink") {
    if (!interaction.options.getBoolean("bestaetigen", true)) return reply("Aufhebung nicht bestätigt.");
    return reply(await unlinkAccount(guildId, { discordId: actor }, `discord:${actor}`) ? "Verknüpfung aufgehoben." : "Keine Verknüpfung vorhanden.");
  }
  const member = await interaction.guild?.members.fetch({ user: actor, force: true });
  const manager = member?.permissions.has(P.ManageGuild);
  if (!member || (!manager && !config.staffRoles.some(id => member.roles.cache.has(id)))) {
    throw new PluginError(403, "Für die Kontoverwaltung fehlt dir die Berechtigung.");
  }
  const sub = interaction.options.getSubcommand();
  if (sub === "audit") {
    if (!manager) throw new PluginError(403, "Für das Audit brauchst du „Server verwalten“.");
    const rows = await pluginDb.minecraftLinkAudit.findMany({ where: { guildId, action: { notIn: ["link", "unlink"] } }, orderBy: { at: "desc" }, take: 10 });
    return reply(rows.length ? rows.map(row => `${row.at.toISOString()} · ${row.action} · ${row.actor} · ${row.discordId ?? row.uuid ?? "—"}`).join("\n") : "Keine administrativen Änderungen vorhanden.");
  }
  const selected = interaction.options.getUser("discord");
  if (sub === "unlink") {
    if (!manager) throw new PluginError(403, "Für administrative Aufhebungen brauchst du „Server verwalten“.");
    if (!interaction.options.getBoolean("bestaetigen", true)) return reply("Aufhebung nicht bestätigt.");
    return reply(await unlinkAccount(guildId, { discordId: selected!.id }, `discord:${actor}`, true) ? "Verknüpfung aufgehoben." : "Keine Verknüpfung vorhanden.");
  }
  if (sub === "faelle") {
    const link = await ownLink(guildId, selected!.id);
    if (!link) return reply("Keine Verknüpfung vorhanden.");
    return showLinkedPlayerCases(interaction, link.name);
  }
  const page = interaction.options.getInteger("seite") ?? 1;
  const rows = selected ? [await ownLink(guildId, selected.id)].filter(row => row != null) :
    await links(guildId, interaction.options.getString("suche") ?? "", page);
  return reply(rows.length ? [`Seite ${page}${rows.length > 10 ? ` · nächste Seite ${page + 1}` : ""}`,
    ...rows.slice(0, 10).map(row => `**${escapeMarkdown(row.name)}** · ${row.uuid}\n${escapeMarkdown(row.discordName)} · ${row.discordId} · ${row.linkedAt.toISOString().slice(0, 10)}`)].join("\n") : "Keine passenden Verknüpfungen.");
}

export function setupMinecraftLinks(client: Client) {
  const limits = new LinkAttemptLimit();
  client.on(Events.InteractionCreate, interaction => {
    if (!interaction.isChatInputCommand() || !interaction.inGuild() || !minecraftLinkCommands.some(cmd => cmd.name === interaction.commandName)) return;
    void interaction.deferReply({ flags: MessageFlags.Ephemeral }).then(() => execute(interaction, limits)).catch(async error => {
      if (!(error instanceof PluginError)) console.warn("[Minecraft links] Command did not complete.");
      if (interaction.deferred) await interaction.editReply({ content: error instanceof PluginError ? error.message : "Die Minecraft-Anfrage konnte nicht abgeschlossen werden.", allowedMentions }).catch(() => undefined);
    });
  });
  let busy = false;
  client.once(Events.ClientReady, () => {
    const timer = setInterval(() => {
      const guild = client.guilds.cache.get(bridgeGuild());
      if (busy || !guild) return;
      busy = true;
      void syncMinecraftRoles(guild).catch(() => console.warn("[Minecraft links] Role synchronization unavailable."))
        .finally(() => { busy = false; });
    }, 20_000);
    timer.unref();
    client.once(Events.Invalidated, () => clearInterval(timer));
  });
}
