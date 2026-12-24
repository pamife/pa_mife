import type { RewardCampaign } from "@prisma/client";
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder, ChannelType, Client, Events, InteractionContextType,
  LabelBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits, RoleSelectMenuBuilder, SlashCommandBuilder,
  StringSelectMenuBuilder, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder, escapeMarkdown,
  type ButtonInteraction, type ChatInputCommandInteraction, type ModalSubmitInteraction, type StringSelectMenuInteraction,
} from "discord.js";
import { pluginDb as db } from "../services/pluginService";
import { auditReward, campaignIdPattern, campaignState, changeCampaign, claimCounts, claimsCsv, claimsPage, createCampaign,
  getCampaign, parseUtc, resetClaim, RewardError, rewardsEnabled, roleIds, utcInput } from "../services/rewards/campaigns";
import { deliverClaim, reserveClaim, validateRewardRoles } from "../services/rewards/claims";
import { announcement, claimPrefix, publishReward, safeMentions, setupRewardAnnouncements } from "../services/rewards/announcements";

const adminPrefix = "rw:admin:";
const privateFlag = MessageFlags.Ephemeral;
const pageSize = 20;
const styles = { blue: ButtonStyle.Primary, gray: ButtonStyle.Secondary, green: ButtonStyle.Success, red: ButtonStyle.Danger };
const modalActions = new Set(["new", "text", "appearance", "rules", "publish", "duplicate", "reset"]);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const privateContent = (content: string) => ({ content, allowedMentions: safeMentions });

type AdminInteraction = ChatInputCommandInteraction<"cached"> | ButtonInteraction<"cached"> |
  StringSelectMenuInteraction<"cached"> | ModalSubmitInteraction<"cached">;

export const rewardCommand = new SlashCommandBuilder().setName("rewards").setDescription("Manage role reward campaigns")
  .setContexts(InteractionContextType.Guild).setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addStringOption(option => option.setName("campaign").setDescription("Open a campaign by ID").setMaxLength(32));

function custom(action: string, id = "", arg = "") {
  return `${adminPrefix}${action}:${id}:${arg}`;
}

function button(action: string, label: string, id = "", arg = "", style = ButtonStyle.Secondary) {
  return new ButtonBuilder().setCustomId(custom(action, id, arg)).setLabel(label).setStyle(style);
}

const buttons = (...items: ButtonBuilder[]) => new ActionRowBuilder<ButtonBuilder>().addComponents(items);

async function home(guildId: string, page: number) {
  const rows = await db.rewardCampaign.findMany({
    where: { guildId }, orderBy: { id: "asc" }, skip: (page - 1) * pageSize, take: pageSize + 1,
  });
  const navigation = [button("new", "Create campaign", "", "", ButtonStyle.Primary)];
  if (page > 1) navigation.push(button("list", "Previous", "", String(page - 1)));
  if (rows.length > pageSize) navigation.push(button("list", "Next", "", String(page + 1)));
  const visible = rows.slice(0, pageSize);
  const menu = new StringSelectMenuBuilder().setCustomId(custom("open")).setPlaceholder("Choose a campaign");
  if (visible.length) menu.addOptions(visible.map(row => ({
    label: row.name.slice(0, 100), value: row.id, description: `${row.id} · ${campaignState(row)}`,
  })));
  return { ...privateContent(visible.length ? `**Reward campaigns** · Page ${page}` : "There are no campaigns on this page."),
    components: [...(visible.length ? [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)] : []), buttons(...navigation)] };
}

function panel(row: RewardCampaign, notice?: string) {
  const state = campaignState(row);
  const id = row.id;
  const when = (value: Date | null) => value ? `<t:${Math.floor(value.getTime() / 1000)}:F>` : "—";
  const roles = (value: string) => roleIds(value).map(role => `<@&${role}>`).join(", ") || "None";
  const content = [
    notice, `**${escapeMarkdown(row.name)}** · \`${id}\` · **${state}**`,
    `Reward roles · ${roles(row.rewardRoles)}`, `Required roles · ${roles(row.requiredRoles)}`,
    `Opens · ${when(row.startsAt)}\nCloses · ${when(row.endsAt)}\nClaim limit · ${row.claimLimit ?? "Unlimited"}`,
    row.messageId ? `[Open announcement](https://discord.com/channels/${row.guildId}/${row.channelId}/${row.messageId})` : "Announcement has not been published.",
  ].filter(Boolean).join("\n");
  const editing = state === "ended" ? [] : [buttons(button("text", "Edit text", id), button("appearance", "Edit appearance", id),
    button("rules", "Edit rules", id), ...(!row.messageId ? [button("publish", "Publish", id, "", ButtonStyle.Primary)] : []))];
  const lifecycle = [];
  if (state === "active" || state === "scheduled") lifecycle.push(button("pause", "Pause", id));
  if (state === "paused") lifecycle.push(button("resume", "Resume", id));
  if (state !== "ended") lifecycle.push(button("confirm-end", "End campaign", id, "", ButtonStyle.Danger));
  return { ...privateContent(content), components: [
    ...editing, buttons(button("preview", "Preview", id), button("duplicate", "Duplicate", id), ...lifecycle),
    buttons(button("stats", "Claims and stats", id), button("list", "All campaigns")),
  ] };
}

function field(id: string, label: string, value: string, max: number, options?: { optional?: boolean; paragraph?: boolean; hint?: string }) {
  const input = new TextInputBuilder().setCustomId(id).setMaxLength(max).setRequired(!options?.optional)
    .setStyle(options?.paragraph ? TextInputStyle.Paragraph : TextInputStyle.Short);
  if (value) input.setValue(value);
  if (options?.hint) input.setPlaceholder(options.hint);
  return new LabelBuilder().setLabel(label).setTextInputComponent(input);
}

function adminModal(action: string, row?: RewardCampaign) {
  const modal = new ModalBuilder().setCustomId(custom(action, row?.id, row ? String(row.revision) : ""));
  switch (action) {
    case "new":
    case "duplicate":
    case "text":
      modal.setTitle(action === "new" ? "Create reward campaign" : action === "duplicate" ? "Duplicate campaign" : "Edit announcement text");
      if (action !== "text") modal.addLabelComponents(field("id", "Campaign ID", "", 32, { hint: "example-event" }));
      return modal.addLabelComponents(
        field("name", "Internal name", row?.name ?? "", 100),
        field("title", "Announcement title", row?.title ?? "", 120),
        field("description", "Announcement description", row?.description ?? "", 3500, { paragraph: true }),
      );
    case "appearance":
      return modal.setTitle("Edit announcement appearance").addLabelComponents(
        field("accent", "Accent color (hex)", "#" + row!.accentColor.toString(16).padStart(6, "0"), 7),
        field("label", "Button text", row!.buttonLabel, 80),
        field("emoji", "Button emoji", row!.buttonEmoji ?? "", 100, { optional: true, hint: "Unicode or a custom server emoji" }),
        new LabelBuilder().setLabel("Button color").setStringSelectMenuComponent(
          new StringSelectMenuBuilder().setCustomId("style").addOptions(Object.entries(styles).map(([name, value]) => ({
            label: name, value: String(value), default: row!.buttonStyle === value,
          }))),
        ),
      );
    case "rules":
      return modal.setTitle("Edit claim rules").addLabelComponents(
        new LabelBuilder().setLabel("Reward roles").setRoleSelectMenuComponent(new RoleSelectMenuBuilder()
          .setCustomId("reward").setMinValues(1).setMaxValues(25).setDefaultRoles(roleIds(row!.rewardRoles))),
        new LabelBuilder().setLabel("Required roles (all)").setRoleSelectMenuComponent(new RoleSelectMenuBuilder()
          .setCustomId("required").setMinValues(0).setMaxValues(25).setRequired(false).setDefaultRoles(roleIds(row!.requiredRoles))),
        field("start", "Start time (UTC)", utcInput(row!.startsAt), 16, { optional: true, hint: "YYYY-MM-DD HH:MM" }),
        field("end", "End time (UTC)", utcInput(row!.endsAt), 16, { optional: true, hint: "YYYY-MM-DD HH:MM" }),
        field("limit", "Claim limit", row!.claimLimit?.toString() ?? "", 10, { optional: true, hint: "Leave blank for unlimited" }),
      );
    case "publish":
      return modal.setTitle("Publish to Discord").addLabelComponents(
        new LabelBuilder().setLabel("Channel to post the announcement in").setChannelSelectMenuComponent(
          new ChannelSelectMenuBuilder().setCustomId("channel").setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        ),
      );
    case "reset":
      return modal.setTitle("Reset a claim").addLabelComponents(new LabelBuilder().setLabel("User whose claim to reset")
        .setDescription("This frees a claim place. The user keeps their Discord roles.")
        .setUserSelectMenuComponent(new UserSelectMenuBuilder().setCustomId("user").setRequired(false).setMinValues(0)),
      field("user-id", "Discord user ID", "", 20, { optional: true, hint: "Use this for a user who left the server" }));
    default:
      throw new RewardError("That action is unavailable.");
  }
}

async function editAppearance(interaction: ModalSubmitInteraction<"cached">) {
  const value = (id: string) => interaction.fields.getTextInputValue(id).trim();
  const accent = value("accent");
  if (!/^#?[\da-f]{6}$/i.test(accent)) throw new RewardError("Enter a six-digit hex color, such as #5865F2.");
  const buttonLabel = value("label");
  if (!buttonLabel) throw new RewardError("Enter button text.");
  const buttonStyle = Number(interaction.fields.getStringSelectValues("style")[0]);
  if (!Object.values(styles).includes(buttonStyle)) throw new RewardError("Choose a button color.");
  const buttonEmoji = value("emoji") || null;
  if (buttonEmoji) {
    const customEmoji = /^<a?:\w+:(\d{17,20})>$/.exec(buttonEmoji);
    if (customEmoji) {
      const emoji = await interaction.guild.emojis.fetch(customEmoji[1]).catch(() => null);
      if (!emoji?.available) throw new RewardError("Choose a custom emoji from this server that the bot can use.");
    } else {
      const graphemes = [...new Intl.Segmenter().segment(buttonEmoji)];
      const unicodeEmoji = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[#*0-9]\ufe0f?\u20e3)/u;
      if (graphemes.length !== 1 || !unicodeEmoji.test(buttonEmoji)) throw new RewardError("Enter one Unicode emoji or a custom server emoji.");
    }
  }
  return { accentColor: Number.parseInt(accent.replace("#", ""), 16), buttonLabel, buttonStyle, buttonEmoji };
}

async function editRules(interaction: ModalSubmitInteraction<"cached">) {
  const value = (id: string) => interaction.fields.getTextInputValue(id).trim();
  const reward = [...interaction.fields.getSelectedRoles("reward", true).keys()];
  const required = [...(interaction.fields.getSelectedRoles("required", false)?.keys() ?? [])];
  if (required.some(id => reward.includes(id))) throw new RewardError("A reward role cannot also be required.");
  await validateRewardRoles(interaction.guild, reward, required, interaction.user.id);
  const startsAt = parseUtc(value("start")), endsAt = parseUtc(value("end"));
  if (startsAt && endsAt && startsAt >= endsAt) throw new RewardError("The end time must be after the start time.");
  const limit = value("limit");
  const claimLimit = limit ? Number(limit) : null;
  if (claimLimit !== null && (!/^\d+$/.test(limit) || claimLimit < 1 || claimLimit > 2_147_483_647)) {
    throw new RewardError("Enter a whole number between 1 and 2,147,483,647 for the claim limit.");
  }
  return { rewardRoles: JSON.stringify(reward), requiredRoles: JSON.stringify(required), startsAt, endsAt, claimLimit };
}

async function stats(row: RewardCampaign, after?: string) {
  const [counts, claims] = await Promise.all([claimCounts(row), claimsPage(row, 11, after)]);
  const info = `**Claims for ${escapeMarkdown(row.name)}**\nCompleted · ${counts.active}${row.claimLimit === null ? "" : ` / ${row.claimLimit}`}\nPending · ${counts.pending}\nReset · ${counts.reset}\nFailed · ${counts.failed}`;
  const entries = claims.slice(0, 10).map(claim => {
    const time = claim.resetAt ?? claim.failedAt ?? claim.claimedAt ?? claim.reservedAt;
    const status = claim.resetAt ? "Reset" : claim.failedAt ? "Failed" : claim.claimedAt ? "Completed" : "Pending";
    return `<@${claim.userId}> · <t:${Math.floor(time.getTime() / 1000)}:f> · ${status}`;
  });
  const controls = [button("export", "Export CSV", row.id), button("reset", "Reset a claim", row.id), button("open", "Back to campaign", row.id)];
  if (after) controls.push(button("stats", "First page", row.id));
  if (claims.length > 10) controls.push(button("stats", "Next claims", row.id, claims[9].id));
  return { ...privateContent(`${info}\n\n${entries.join("\n") || "No claim history on this page."}`), components: [buttons(...controls)] };
}

async function exportClaims(interaction: ButtonInteraction<"cached">, row: RewardCampaign, after?: string) {
  const page = await claimsPage(row, 10_001, after);
  const rows = page.slice(0, 10_000);
  const file = Buffer.from(claimsCsv(rows), "utf8");
  await auditReward(db, row.guildId, interaction.user.id, "CLAIMS_EXPORTED", { campaignId: row.id, after, count: rows.length });
  await interaction.editReply({ ...privateContent(page.length > rows.length ? "This export has more rows. Use Next CSV to download them." : "Claim export ready."),
    files: [{ name: `${row.id}-claims${after ? "-" + after : ""}.csv`, attachment: file }],
    components: page.length > rows.length ? [buttons(button("export", "Next CSV", row.id, rows[rows.length - 1].id))] : [] });
}

async function submit(interaction: ModalSubmitInteraction<"cached">, action: string, row: RewardCampaign | undefined, revision: string) {
  if (!modalActions.has(action)) throw new RewardError("That action is unavailable.");
  const value = (id: string) => interaction.fields.getTextInputValue(id).trim();
  const actor = interaction.user.id;
  if (action === "text" || action === "new" || action === "duplicate") {
    const text = { name: value("name"), title: value("title"), description: value("description") };
    if (Object.values(text).some(field => !field)) throw new RewardError("Fill in the name, title, and description.");
    if (action === "new" || action === "duplicate") {
      if (action === "duplicate" && !row) throw new RewardError("Campaign not found.");
      const copy = await createCampaign({ guildId: interaction.guildId, id: value("id") }, actor, text, row);
      return panel(copy, "Draft saved. Edit the claim rules before publishing.");
    }
    if (!row || String(row.revision) !== revision) throw new RewardError("This campaign changed. Open the form again.");
    return panel(await changeCampaign(row, actor, "TEXT_UPDATED", text), "Announcement text saved.");
  }
  if (!row) throw new RewardError("Campaign not found.");
  if (action === "reset") {
    const selected = interaction.fields.getSelectedUsers("user", false)?.firstKey();
    const entered = value("user-id");
    const user = entered || selected;
    if (!user || !/^\d{17,20}$/.test(user) || (entered && selected && entered !== selected)) {
      throw new RewardError("Choose a user or enter one valid Discord user ID.");
    }
    await resetClaim(row, actor, user);
    return panel(row, "Claim reset. The user can claim again while the campaign is open.");
  }
  if (String(row.revision) !== revision) throw new RewardError("This campaign changed. Open the form again.");
  if (action === "appearance") {
    return panel(await changeCampaign(row, actor, "APPEARANCE_UPDATED", await editAppearance(interaction)), "Appearance saved.");
  }
  if (action === "rules") {
    return panel(await changeCampaign(row, actor, "RULES_UPDATED", await editRules(interaction)), "Claim rules saved.");
  }
  const channel = interaction.fields.getSelectedChannels("channel", true).firstKey();
  if (!channel) throw new RewardError("Choose a channel.");
  return panel(await publishReward(interaction.guild, row, actor, channel), "Announcement published.");
}

async function manage(interaction: AdminInteraction) {
  if (!interaction.memberPermissions.has(PermissionFlagsBits.Administrator)) throw new RewardError("Only server administrators can manage reward campaigns.");
  if (!await rewardsEnabled(interaction.guildId)) throw new RewardError("Enable Reward Claims in the dashboard's Plugins page first.");
  const guildId = interaction.guildId;
  if (interaction.isChatInputCommand()) {
    await interaction.deferReply({ flags: privateFlag });
    const id = interaction.options.getString("campaign");
    return interaction.editReply(id ? panel(await getCampaign({ guildId, id })) : await home(guildId, 1));
  }

  const [action, target, arg] = interaction.customId.slice(adminPrefix.length).split(":");
  const id = interaction.isStringSelectMenu() ? interaction.values[0] : target;
  const row = id ? await getCampaign({ guildId, id }) : undefined;
  if (interaction.isModalSubmit()) {
    await interaction.deferReply({ flags: privateFlag });
    return interaction.editReply(await submit(interaction, action, row, arg));
  }
  if (interaction.isButton() && modalActions.has(action)) return interaction.showModal(adminModal(action, row));
  if (interaction.isButton() && row && action === "preview") {
    await interaction.deferReply({ flags: privateFlag });
    return interaction.editReply(announcement(row, new Date(), true, (await claimCounts(row)).active, true));
  }
  if (interaction.isButton() && row && action === "export") {
    await interaction.deferReply({ flags: privateFlag });
    return exportClaims(interaction, row, uuid.test(arg) ? arg : undefined);
  }
  await interaction.deferUpdate();
  if (action === "list") {
    const page = /^\d{1,5}$/.test(arg) ? Math.max(1, Number(arg)) : 1;
    return interaction.editReply(await home(guildId, page));
  }
  if (!row) throw new RewardError("Campaign not found.");
  if (action === "open") return interaction.editReply(panel(row));
  if (action === "stats") return interaction.editReply(await stats(row, uuid.test(arg) ? arg : undefined));
  if (action === "confirm-end") return interaction.editReply({
    ...privateContent(`End **${escapeMarkdown(row.name)}**? This closes claims permanently.`),
    components: [buttons(button("end", "End campaign", row.id, String(row.revision), ButtonStyle.Danger),
      button("open", "Cancel", row.id))],
  });
  if (action === "end" && String(row.revision) !== arg) throw new RewardError("This campaign changed. Confirm again.");
  if ((action === "pause" && row.status !== "active") || (action === "resume" && row.status !== "paused")) {
    throw new RewardError("This campaign has changed. Open it again.");
  }
  const changes = { pause: ["PAUSED", "paused"], resume: ["RESUMED", "active"], end: ["ENDED", "ended"] } as const;
  if (action === "pause" || action === "resume" || action === "end") {
    const [event, status] = changes[action];
    return interaction.editReply(panel(await changeCampaign(row, interaction.user.id, event, { status }), "Campaign status updated."));
  }
  throw new RewardError("That action is unavailable.");
}

export function setupRewards(client: Client) {
  setupRewardAnnouncements(client);
  client.on(Events.InteractionCreate, async interaction => {
    if (!interaction.inCachedGuild()) return;
    const claim = interaction.isButton() && interaction.customId.startsWith(claimPrefix);
    const admin = interaction.isChatInputCommand() && interaction.commandName === "rewards" ||
      (interaction.isButton() || interaction.isModalSubmit() || interaction.isStringSelectMenu()) && interaction.customId.startsWith(adminPrefix);
    if (!claim && !admin) return;
    try {
      if (claim && interaction.isButton()) {
        await interaction.deferReply({ flags: privateFlag });
        const id = interaction.customId.slice(claimPrefix.length);
        if (!campaignIdPattern.test(id)) throw new RewardError("This announcement is no longer available.");
        const reserved = await reserveClaim({ guildId: interaction.guildId, id, channelId: interaction.channelId,
          messageId: interaction.message.id, userId: interaction.user.id });
        await deliverClaim(interaction.guild, reserved);
        await interaction.editReply(privateContent("You claimed the reward. Your reward roles are ready."));
      } else {
        await manage(interaction as AdminInteraction);
      }
    } catch (error) {
      if (!(error instanceof RewardError)) console.error("[Rewards] Interaction failed:", error);
      const content = error instanceof RewardError ? error.message : "Something went wrong. Please try again.";
      const response = { ...privateContent(content), flags: MessageFlags.Ephemeral as const };
      const separateReply = claim || interaction.isChatInputCommand() || interaction.isModalSubmit() ||
        interaction.isButton() && ["preview", "export"].includes(interaction.customId.split(":")[2]);
      const report = !interaction.replied && interaction.deferred && separateReply ? interaction.editReply(privateContent(content))
        : interaction.replied || interaction.deferred ? interaction.followUp(response) : interaction.reply(response);
      await report.catch(issue => console.warn("[Rewards] Could not report interaction error:", issue));
    }
  });
}
