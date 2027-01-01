import { Events, MessageFlags, PermissionFlagsBits as P, SlashCommandBuilder,
  escapeMarkdown, type ChatInputCommandInteraction, type Client } from "discord.js";
import { activeLinks, bridgeGuild, links, ownLink, redeemCode, unlinkAccount } from "../services/minecraftLinks";
import { syncMinecraftRoles } from "../services/minecraftRoles";
import { pluginDb, PluginError } from "../services/pluginService";
import { showLinkedPlayerCases } from "./punishmentCaseHandler";

export const minecraftLinkCommands = [
  new SlashCommandBuilder().setName("link").setDescription("Link your Minecraft account with a one-time code")
    .addStringOption(option => option.setName("code").setDescription("Code from /link in Minecraft").setMinLength(16).setMaxLength(16).setRequired(true)),
  new SlashCommandBuilder().setName("unlink").setDescription("Unlink your Minecraft account")
    .addBooleanOption(option => option.setName("confirm").setDescription("Confirm unlinking").setRequired(true)),
  new SlashCommandBuilder().setName("linkedaccounts").setDescription("Manage linked Minecraft accounts")
    .addSubcommand(sub => sub.setName("overview").setDescription("List accounts or search by Minecraft or Discord")
      .addStringOption(o => o.setName("search").setDescription("Name, Minecraft UUID or Discord ID").setMaxLength(40))
      .addUserOption(o => o.setName("discord").setDescription("Choose a Discord account"))
      .addIntegerOption(o => o.setName("page").setDescription("Page").setMinValue(1).setMaxValue(10000)))
    .addSubcommand(sub => sub.setName("unlink").setDescription("Unlink another member's account")
      .addUserOption(o => o.setName("discord").setDescription("Discord account").setRequired(true))
      .addBooleanOption(o => o.setName("confirm").setDescription("Confirm unlinking").setRequired(true)))
    .addSubcommand(sub => sub.setName("cases").setDescription("Show BetterPunish cases for the linked Minecraft name")
      .addUserOption(o => o.setName("discord").setDescription("Linked Discord account").setRequired(true)))
    .addSubcommand(sub => sub.setName("audit").setDescription("Show recent administrative changes")),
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
  if (!config) throw new PluginError(409, "Minecraft linking is disabled on this server.");
  const reply = (content: string) => interaction.editReply({ content, allowedMentions });
  const actor = interaction.user.id;
  if (interaction.commandName === "link") {
    if (!limits.allow(actor)) throw new PluginError(429, "Too many attempts. Please wait a minute.");
    const link = await redeemCode(guildId, interaction.options.getString("code", true), actor, interaction.user.username);
    return reply(`Linked to **${escapeMarkdown(link.name)}**.`);
  }
  if (interaction.commandName === "unlink") {
    if (!interaction.options.getBoolean("confirm", true)) return reply("Unlinking was not confirmed.");
    return reply(await unlinkAccount(guildId, { discordId: actor }, `discord:${actor}`) ? "Account unlinked." : "No linked account found.");
  }
  const member = await interaction.guild?.members.fetch({ user: actor, force: true });
  const manager = member?.permissions.has(P.ManageGuild);
  if (!member || (!manager && !config.staffRoles.some(id => member.roles.cache.has(id)))) {
    throw new PluginError(403, "You do not have permission to manage linked accounts.");
  }
  const sub = interaction.options.getSubcommand();
  if (sub === "audit") {
    if (!manager) throw new PluginError(403, "You need the Manage Server permission to view the audit log.");
    const rows = await pluginDb.minecraftLinkAudit.findMany({ where: { guildId, action: { notIn: ["link", "unlink"] } }, orderBy: { at: "desc" }, take: 10 });
    return reply(rows.length ? rows.map(row => `${row.at.toISOString()} · ${row.action} · ${row.actor} · ${row.discordId ?? row.uuid ?? "—"}`).join("\n") : "No administrative changes found.");
  }
  const selected = interaction.options.getUser("discord");
  if (sub === "unlink") {
    if (!manager) throw new PluginError(403, "You need the Manage Server permission to unlink other members.");
    if (!interaction.options.getBoolean("confirm", true)) return reply("Unlinking was not confirmed.");
    return reply(await unlinkAccount(guildId, { discordId: selected!.id }, `discord:${actor}`, true) ? "Account unlinked." : "No linked account found.");
  }
  if (sub === "cases") {
    const link = await ownLink(guildId, selected!.id);
    if (!link) return reply("No linked account found.");
    return showLinkedPlayerCases(interaction, link.name);
  }
  const page = interaction.options.getInteger("page") ?? 1;
  const rows = selected ? [await ownLink(guildId, selected.id)].filter(row => row != null) :
    await links(guildId, interaction.options.getString("search") ?? "", page);
  return reply(rows.length ? [`Page ${page}${rows.length > 10 ? ` · next page ${page + 1}` : ""}`,
    ...rows.slice(0, 10).map(row => `**${escapeMarkdown(row.name)}** · ${row.uuid}\n${escapeMarkdown(row.discordName)} · ${row.discordId} · ${row.linkedAt.toISOString().slice(0, 10)}`)].join("\n") : "No matching linked accounts.");
}

export function setupMinecraftLinks(client: Client) {
  const limits = new LinkAttemptLimit();
  client.on(Events.InteractionCreate, interaction => {
    if (!interaction.isChatInputCommand() || !interaction.inGuild() || !minecraftLinkCommands.some(cmd => cmd.name === interaction.commandName)) return;
    void interaction.deferReply({ flags: MessageFlags.Ephemeral }).then(() => execute(interaction, limits)).catch(async error => {
      if (!(error instanceof PluginError)) console.warn("[Minecraft links] Command did not complete.");
      if (interaction.deferred) await interaction.editReply({ content: error instanceof PluginError ? error.message : "The Minecraft request could not be completed.", allowedMentions }).catch(() => undefined);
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
