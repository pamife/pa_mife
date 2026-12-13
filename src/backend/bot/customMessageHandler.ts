import { createHash } from "node:crypto";
import {
  Client,
  TextChannel,
  Guild,
  GuildMember,
  Interaction,
  MessageFlags,
  MessageMentionOptions,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} from "discord.js";
import { getCustomMessageById, getCustomMessageForButton, updateCustomMessage } from "../services/customMessageService";
import { parseAndValidateEmoji } from "../utils/emojiValidator";

function isValidUrl(str?: string | null): boolean {
  if (!str || !str.trim()) return false;
  try {
    const url = new URL(str.trim());
    return url.protocol === "http:" || url.protocol === "https:";
  } catch (e) {
    return false;
  }
}

function hexToInt(hexStr?: string | null): number | undefined {
  if (!hexStr) return undefined;
  const clean = hexStr.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return undefined;
  return parseInt(clean, 16);
}

function formatDiscordApiError(error: any): string {
  const rawError = error?.rawError;
  const details: string[] = [];

  const collectErrors = (value: any, path: string[] = []) => {
    if (!value || typeof value !== "object") return;

    if (Array.isArray(value._errors)) {
      for (const item of value._errors) {
        if (item?.message) {
          details.push(`${path.join(".") || "payload"}: ${item.message}`);
        }
      }
    }

    for (const [key, child] of Object.entries(value)) {
      if (key !== "_errors") collectErrors(child, [...path, key]);
    }
  };

  collectErrors(rawError?.errors);
  const baseMessage = rawError?.message || error?.message || String(error);
  return details.length > 0 ? `${baseMessage} – ${details.slice(0, 5).join("; ")}` : baseMessage;
}

function replaceGuildEmojiShortcodes(text: string, emojiMarkupByName: Map<string, string>): string {
  // Discord never renders emojis inside inline code. If the complete inline
  // code token is only an emoji, remove its backticks so it can render.
  const withoutEmojiOnlyCode = text
    .replace(/`:([a-zA-Z0-9_]{2,32}):`/g, (match, name: string) => {
      return emojiMarkupByName.get(name.toLowerCase()) || match;
    })
    .replace(/`(<a?:[a-zA-Z0-9_]+:\d{17,20}>)`/g, "$1");

  // Keep genuine inline/fenced code untouched. In normal Markdown segments,
  // the prefix prevents matching inside an already valid <:name:id> value.
  return withoutEmojiOnlyCode
    .split(/(```[\s\S]*?```|`[^`\n]*`)/g)
    .map((segment) => {
      if (segment.startsWith("`")) return segment;
      return segment.replace(/(^|[^<\w]):([a-zA-Z0-9_]{2,32}):/g, (match, prefix: string, name: string) => {
        const markup = emojiMarkupByName.get(name.toLowerCase());
        return markup ? `${prefix}${markup}` : match;
      });
    })
    .join("");
}

async function resolveGuildEmojiShortcodes(data: any, guild: Guild): Promise<any> {
  const fetchedEmojis = await guild.emojis.fetch().catch(() => guild.emojis.cache);
  const emojiMarkupByName = new Map<string, string>();

  for (const emoji of fetchedEmojis.values()) {
    if (!emoji.name) continue;
    emojiMarkupByName.set(
      emoji.name.toLowerCase(),
      `<${emoji.animated ? "a" : ""}:${emoji.name}:${emoji.id}>`
    );
  }

  if (emojiMarkupByName.size === 0) return data;

  const nonRenderedKeys = new Set([
    "id",
    "guildId",
    "channelId",
    "messageId",
    "roleId",
    "targetCustomMessageId",
    "customId",
    "url",
    "authorUrl",
    "authorIcon",
    "thumbnail",
    "image",
    "footerIcon",
  ]);

  const transform = (value: any, key?: string): any => {
    if (typeof value === "string") {
      return key && nonRenderedKeys.has(key)
        ? value
        : replaceGuildEmojiShortcodes(value, emojiMarkupByName);
    }
    if (Array.isArray(value)) return value.map((item) => transform(item));
    if (!value || typeof value !== "object" || value instanceof Date) return value;

    return Object.fromEntries(
      Object.entries(value).map(([childKey, childValue]) => [childKey, transform(childValue, childKey)])
    );
  };

  const transformConfig = (value: any) => {
    if (typeof value !== "string") return transform(value);
    try {
      return transform(JSON.parse(value));
    } catch {
      return value;
    }
  };

  return {
    ...data,
    name: typeof data.name === "string" ? replaceGuildEmojiShortcodes(data.name, emojiMarkupByName) : data.name,
    content: typeof data.content === "string" ? replaceGuildEmojiShortcodes(data.content, emojiMarkupByName) : data.content,
    containerConfig: transformConfig(data.containerConfig),
    embedConfig: transformConfig(data.embedConfig),
    componentsConfig: transformConfig(data.componentsConfig),
  };
}

function getButtonStyleNumber(styleName?: string | number): number {
  if (typeof styleName === "number") return styleName;
  switch (styleName) {
    case "Primary":
    case "1":
      return 1; // Blurple
    case "Secondary":
    case "2":
      return 2; // Grey
    case "Success":
    case "3":
      return 3; // Green
    case "Danger":
    case "4":
      return 4; // Red
    case "Link":
    case "5":
      return 5; // URL link
    default:
      return 1;
  }
}

function getButtonActions(buttonData: any): any[] {
  if (Array.isArray(buttonData?.actions)) return buttonData.actions;
  if (buttonData?.actionData) return [buttonData.actionData];
  return [];
}

function isLinkButton(buttonData: any): boolean {
  const actions = getButtonActions(buttonData);
  return (
    buttonData?.style === "Link" ||
    buttonData?.style === 5 ||
    buttonData?.actionType === "LINK" ||
    buttonData?.actionData?.actionType === "LINK" ||
    actions[0]?.actionType === "LINK"
  );
}

function getButtonUrl(buttonData: any): string | undefined {
  const actions = getButtonActions(buttonData);
  const candidates = [
    buttonData?.url,
    buttonData?.actionData?.url,
    actions.find((action: any) => action?.actionType === "LINK")?.url,
  ];

  const url = candidates.find((candidate) => isValidUrl(candidate) && candidate.trim().length <= 512);
  return url?.trim();
}

function buildButtonPayload(buttonData: any, customId: string) {
  const linkButton = isLinkButton(buttonData);
  const url = getButtonUrl(buttonData);

  if (linkButton && !url) {
    throw new Error(`Der Link-Button „${buttonData?.label || "Button"}“ benötigt eine gültige HTTP- oder HTTPS-URL.`);
  }

  const buttonPayload: any = {
    type: 2,
    style: linkButton ? 5 : getButtonStyleNumber(buttonData?.style),
    disabled: !!buttonData?.disabled,
  };

  const label = buttonData?.label ? String(buttonData.label).trim().substring(0, 80) : "";
  if (label) buttonPayload.label = label;

  if (buttonData?.emoji) {
    const parsedEmoji = parseAndValidateEmoji(buttonData.emoji);
    if (parsedEmoji) buttonPayload.emoji = parsedEmoji;
  }

  // Discord requires every button to have at least a label or an emoji.
  if (!buttonPayload.label && !buttonPayload.emoji) {
    buttonPayload.label = "Button";
  }

  if (linkButton) {
    // Link buttons require a URL and must never contain a custom_id.
    buttonPayload.url = url;
  } else {
    // Interactive buttons require a custom_id and must never contain a URL.
    buttonPayload.custom_id = customId.substring(0, 100);
  }

  return buttonPayload;
}

/**
 * Builds an official Discord Components V2 payload adhering strictly to Discord API rules:
 * Rule 1: Never mix Components V1 and Components V2 patterns.
 * Rule 6: IS_COMPONENTS_V2 (flag 32768 / 1 << 15) is set for the message.
 * Rule 7: Content, embeds and V2 components are kept separate.
 * Rule 9: Construct exact raw Discord API v10 payloads for V2 components.
 */
export function buildComponentsV2Payload(data: any) {
  const containerComponents: any[] = [];
  const messageDbId = data.id || "temp";

  // Parse items from containerConfig
  let items: any[] = [];
  try {
    if (typeof data.containerConfig === "string") {
      items = JSON.parse(data.containerConfig || "[]");
    } else if (Array.isArray(data.containerConfig)) {
      items = data.containerConfig;
    }
  } catch (e) {
    items = [];
  }

  // Process up to 10 root-level container children (Discord API limit)
  for (const item of items.slice(0, 10)) {
    if (!item || !item.type) continue;

    switch (item.type) {
      // 1. Text Display Component (Type 10)
      case "text":
      case 10: {
        const textContent = (item.content || "").trim();
        if (textContent) {
          containerComponents.push({
            type: 10,
            content: textContent.substring(0, 4000),
          });
        }
        break;
      }

      // 2. Separator Component (Type 14)
      case "separator":
      case 14: {
        const separatorPayload: any = { type: 14 };
        if (item.spacing !== undefined) {
          separatorPayload.spacing = Number(item.spacing);
        }
        if (item.divider !== undefined) {
          separatorPayload.divider = !!item.divider;
        }
        containerComponents.push(separatorPayload);
        break;
      }

      // 3. Media Gallery Component (Type 12)
      case "media_gallery":
      case 12: {
        const galleryItems = Array.isArray(item.items) ? item.items : [];
        const validGalleryItems: any[] = [];

        for (const m of galleryItems.slice(0, 10)) {
          if (m && m.url && isValidUrl(m.url)) {
            const mediaItem: any = {
              media: { url: m.url.trim() },
            };
            if (m.description) {
              mediaItem.description = String(m.description).substring(0, 1024);
            }
            if (m.spoiler) {
              mediaItem.spoiler = true;
            }
            validGalleryItems.push(mediaItem);
          }
        }

        if (validGalleryItems.length > 0) {
          containerComponents.push({
            type: 12,
            items: validGalleryItems,
          });
        }
        break;
      }

      // 4. Section Component (Type 9)
      case "section":
      case 9: {
        const sectionComponents: any[] = [];
        const sectionText = (item.content || "").trim();
        if (sectionText) {
          sectionComponents.push({
            type: 10,
            content: sectionText.substring(0, 2000),
          });
        }

        const sectionPayload: any = {
          type: 9,
          components: sectionComponents,
        };

        // Section Accessory (Thumbnail Type 11 or Button Type 2)
        if (item.accessory) {
          if (item.accessory.type === "thumbnail" || item.accessory.type === 11) {
            if (item.accessory.url && isValidUrl(item.accessory.url)) {
              sectionPayload.accessory = {
                type: 11,
                media: { url: item.accessory.url.trim() },
                spoiler: !!item.accessory.spoiler,
              };
            }
          } else if (item.accessory.type === "button" || item.accessory.type === 2) {
            const btnData = item.accessory;
            const btnId = btnData.id || `sec_btn_${item.id || Date.now()}`;
            sectionPayload.accessory = buildButtonPayload(btnData, `cmsg_btn:${messageDbId}:${btnId}`);
          }
        }

        if (sectionComponents.length > 0 && sectionPayload.accessory) {
          containerComponents.push(sectionPayload);
        } else if (sectionComponents.length > 0) {
          // A Discord Section requires an accessory. Preserve its text as a
          // regular Text Display when an image URL/accessory is incomplete.
          containerComponents.push(...sectionComponents);
        } else if (sectionPayload.accessory) {
          throw new Error("Eine Components-v2-Section mit Button oder Thumbnail benötigt einen Textinhalt.");
        }
        break;
      }

      // 5. Action Row Component (Type 1)
      case "action_row":
      case 1: {
        const buttons = Array.isArray(item.buttons) ? item.buttons : [];
        const validButtons: any[] = [];

        for (const btnData of buttons.slice(0, 5)) {
          const btnId = btnData.id || `btn_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
          validButtons.push(buildButtonPayload(btnData, `cmsg_btn:${messageDbId}:${btnId}`));
        }

        if (validButtons.length > 0) {
          containerComponents.push({
            type: 1,
            components: validButtons,
          });
        }
        break;
      }
    }
  }

  // If container is empty, add a default placeholder text display
  if (containerComponents.length === 0) {
    const fallbackText = data.content || (data.name ? `# ${data.name}` : "Hello from pa_mife!");
    containerComponents.push({
      type: 10,
      content: String(fallbackText).substring(0, 4000),
    });
  }

  const totalComponentCount = 1 + containerComponents.reduce((count, component) => {
    const children = Array.isArray(component.components) ? component.components.length : 0;
    const accessory = component.accessory ? 1 : 0;
    return count + 1 + children + accessory;
  }, 0);

  if (totalComponentCount > 40) {
    throw new Error(`Die Nachricht enthält ${totalComponentCount} Components. Discord erlaubt maximal 40 pro Nachricht.`);
  }

  // Build Root Container (Type 17)
  const containerPayload: any = {
    type: 17,
    components: containerComponents,
  };

  if (data.accentColor) {
    const colorInt = hexToInt(data.accentColor);
    if (colorInt !== undefined) {
      containerPayload.accent_color = colorInt;
    }
  }

  if (data.spoiler) {
    containerPayload.spoiler = true;
  }

  return {
    components: [containerPayload],
    flags: MessageFlags.IsComponentsV2 as any, // 32768
  };
}

/**
 * Builds Classic Embed & ActionRow payload (Legacy mode without V2 flag)
 */
export function buildClassicEmbedPayload(data: any) {
  let embedConfig: any = {};
  const messageDbId = data.id || "temp";

  try {
    if (typeof data.embedConfig === "string") {
      embedConfig = JSON.parse(data.embedConfig || "{}");
    } else if (typeof data.embedConfig === "object") {
      embedConfig = data.embedConfig || {};
    }
  } catch (e) {
    embedConfig = {};
  }

  const embed = new EmbedBuilder();
  let hasEmbedData = false;

  if (embedConfig.title && embedConfig.title.trim()) {
    embed.setTitle(embedConfig.title.trim().substring(0, 256));
    hasEmbedData = true;
  }
  if (embedConfig.description && embedConfig.description.trim()) {
    embed.setDescription(embedConfig.description.trim().substring(0, 4096));
    hasEmbedData = true;
  }
  if (embedConfig.color) {
    const colorInt = hexToInt(embedConfig.color);
    if (colorInt !== undefined) embed.setColor(colorInt);
  } else if (data.accentColor) {
    const colorInt = hexToInt(data.accentColor);
    if (colorInt !== undefined) embed.setColor(colorInt);
  }
  if (embedConfig.url && isValidUrl(embedConfig.url)) {
    embed.setURL(embedConfig.url.trim());
  }
  if (embedConfig.authorName && embedConfig.authorName.trim()) {
    embed.setAuthor({
      name: embedConfig.authorName.trim().substring(0, 256),
      iconURL: isValidUrl(embedConfig.authorIcon) ? embedConfig.authorIcon.trim() : undefined,
      url: isValidUrl(embedConfig.authorUrl) ? embedConfig.authorUrl.trim() : undefined,
    });
    hasEmbedData = true;
  }
  if (embedConfig.thumbnail && isValidUrl(embedConfig.thumbnail)) {
    embed.setThumbnail(embedConfig.thumbnail.trim());
    hasEmbedData = true;
  }
  if (embedConfig.image && isValidUrl(embedConfig.image)) {
    embed.setImage(embedConfig.image.trim());
    hasEmbedData = true;
  }
  if (embedConfig.footerText && embedConfig.footerText.trim()) {
    embed.setFooter({
      text: embedConfig.footerText.trim().substring(0, 2048),
      iconURL: isValidUrl(embedConfig.footerIcon) ? embedConfig.footerIcon.trim() : undefined,
    });
    hasEmbedData = true;
  }
  if (embedConfig.showTimestamp) {
    embed.setTimestamp();
  }

  if (Array.isArray(embedConfig.fields)) {
    for (const field of embedConfig.fields.slice(0, 25)) {
      if (field && field.name && field.value) {
        embed.addFields({
          name: field.name.substring(0, 256),
          value: field.value.substring(0, 1024),
          inline: !!field.inline,
        });
        hasEmbedData = true;
      }
    }
  }

  // Process Action Rows / Buttons
  const actionRows: ActionRowBuilder<ButtonBuilder>[] = [];
  let rowsConfig: any[] = [];
  try {
    if (typeof data.componentsConfig === "string") {
      rowsConfig = JSON.parse(data.componentsConfig || "[]");
    } else if (Array.isArray(data.componentsConfig)) {
      rowsConfig = data.componentsConfig;
    }
  } catch (e) {
    rowsConfig = [];
  }

  for (const rowData of rowsConfig.slice(0, 5)) {
    const buttons = Array.isArray(rowData.buttons) ? rowData.buttons : [];
    if (buttons.length > 0) {
      const row = new ActionRowBuilder<ButtonBuilder>();
      for (const btnData of buttons.slice(0, 5)) {
        const btn = new ButtonBuilder();
        const isLink = btnData.style === "Link" || btnData.style === 5 || btnData.actionType === "LINK";
        let style = ButtonStyle.Primary;
        if (btnData.style === "Secondary" || btnData.style === 2) style = ButtonStyle.Secondary;
        if (btnData.style === "Success" || btnData.style === 3) style = ButtonStyle.Success;
        if (btnData.style === "Danger" || btnData.style === 4) style = ButtonStyle.Danger;
        if (isLink) style = ButtonStyle.Link;

        btn.setStyle(style);
        if (btnData.label) btn.setLabel(btnData.label.substring(0, 80));

        if (isLink && btnData.url && isValidUrl(btnData.url)) {
          btn.setURL(btnData.url.trim());
        } else {
          const btnId = btnData.id || `btn_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
          btn.setCustomId(`cmsg_btn:${messageDbId}:${btnId}`);
        }

        if (btnData.emoji) {
          const parsedEmoji = parseAndValidateEmoji(btnData.emoji);
          if (parsedEmoji) btn.setEmoji(parsedEmoji);
        }
        if (btnData.disabled) btn.setDisabled(true);

        row.addComponents(btn);
      }
      if (row.components.length > 0) {
        actionRows.push(row);
      }
    }
  }

  const payload: any = {};
  if (data.content && data.content.trim()) {
    payload.content = data.content.trim();
  }
  if (hasEmbedData) {
    payload.embeds = [embed];
  }
  if (actionRows.length > 0) {
    payload.components = actionRows;
  }

  if (!payload.content && (!payload.embeds || payload.embeds.length === 0)) {
    payload.content = data.name || "Custom message from pa_mife";
  }

  return payload;
}

/**
 * Builds the complete Discord API payload based on message configuration mode
 */
export function buildCustomMessagePayload(data: any) {
  if (data.mode === "components_v2" || !data.mode) {
    return buildComponentsV2Payload(data);
  }
  if (data.mode === "plain") {
    const content = getChannelMessageContent(data);
    if (!content) throw new Error("Gib einen Nachrichtentext ein.");
    return { content };
  }
  return buildClassicEmbedPayload(data);
}

const textMentions: MessageMentionOptions = { parse: ["users", "roles"] };

function getChannelMessageContent(data: any): string {
  if (data.content != null && typeof data.content !== "string") {
    throw new Error("Der Nachrichtentext muss aus Text bestehen.");
  }
  const content = data.content?.trim() || "";
  if (content.length > 2000) throw new Error("Discord erlaubt maximal 2.000 Zeichen im Nachrichtentext.");
  return content;
}

export function buildChannelMessage(data: any) {
  const content = getChannelMessageContent(data);
  if (data.mode === "components_v2" || !data.mode) {
    return {
      payload: buildComponentsV2Payload({ ...data, content: null }),
      companion: content ? { content, allowedMentions: textMentions } : undefined,
    };
  }
  return { payload: { ...buildCustomMessagePayload({ ...data, content }), allowedMentions: textMentions } };
}

function sendNonce(scheduleId?: string, part = "message") {
  if (!scheduleId) return {};
  const nonce = createHash("sha256").update(`${scheduleId}:${part}`).digest("base64url").slice(0, 25);
  return { nonce, enforceNonce: true };
}

/**
 * Sends or updates a custom message in a Discord channel
 */
export async function deployCustomMessage(
  client: Client,
  guildId: string,
  messageIdOrData: string | any,
  targetChannelId?: string,
  schedule?: {
    id: string;
    editOnly?: boolean;
    skipCompanion?: boolean;
    onPublished: (messageId: string) => Promise<void>;
  }
) {
  const isId = typeof messageIdOrData === "string";
  let messageRecord: any = null;

  if (isId) {
    messageRecord = await getCustomMessageById(messageIdOrData, guildId);
    if (!messageRecord) throw new Error("Custom message not found in database.");
  } else {
    messageRecord = messageIdOrData;
  }

  const channelId = targetChannelId || messageRecord.channelId;
  if (!channelId) {
    throw new Error("No target Discord channel selected. Please choose a channel.");
  }

  // 1. Fetch Guild
  const guild = client.guilds.cache.get(guildId) || (await client.guilds.fetch(guildId).catch(() => null));
  if (!guild) {
    throw new Error("Discord server (guild) not found. Is the bot connected?");
  }

  // 2. Fetch Channel
  const channel = (await guild.channels.fetch(channelId).catch(() => null)) as TextChannel;
  if (!channel || channel.guildId !== guildId || !channel.isSendable()) {
    throw new Error("The target channel was not found or is not a text-based channel.");
  }

  // 3. Resolve :emoji_name: aliases against this guild, then build payload.
  const resolvedMessageRecord = await resolveGuildEmojiShortcodes(messageRecord, guild);
  const { payload, companion } = buildChannelMessage(resolvedMessageRecord);
  const isV2 = messageRecord.mode === "components_v2" || !messageRecord.mode;

  let sentMessage;
  let edited = false;
  const existingMessageId = messageRecord.messageId;

  if (existingMessageId && (!targetChannelId || targetChannelId === messageRecord.channelId)) {
    try {
      const existingMessage = await channel.messages.fetch(existingMessageId);
      if (existingMessage && (isV2 || !existingMessage.flags.has(MessageFlags.IsComponentsV2))) {
        const editPayload = isV2
          ? {
              ...payload,
              // Required when converting a legacy message to Components V2.
              content: null,
              embeds: [],
            }
          : { content: null, embeds: [], components: [], ...payload };
        sentMessage = await existingMessage.edit(editPayload);
        edited = true;
      }
    } catch (e) {
      if (schedule?.editOnly) {
        throw new Error(`Discord-Post konnte nicht bearbeitet werden: ${formatDiscordApiError(e)}`);
      }
      console.warn("[CustomMessage] Editing existing message failed, creating new message:", formatDiscordApiError(e));
    }
  }

  if (!sentMessage) {
    if (schedule?.editOnly) {
      throw new Error("Der ursprüngliche Discord-Post fehlt oder das Format ist nicht kompatibel.");
    }
    try {
      sentMessage = await channel.send({ ...payload, ...sendNonce(schedule?.id) });
    } catch (sendErr: any) {
      const discordError = formatDiscordApiError(sendErr);
      console.error("[CustomMessage] Error sending message:", discordError);
      if (sendErr.code === 50013) {
        throw new Error(`The bot is missing permissions to send messages in #${channel.name}.`);
      } else if (sendErr.code === 50001) {
        throw new Error(`The bot does not have access to view channel #${channel.name}.`);
      } else {
        throw new Error(`Discord API Error: ${discordError}`);
      }
    }
  }

  // Save the rich message before delivering its companion so edits can resume
  // after a companion send fails without creating a second rich message.
  const previousCompanionId = edited ? messageRecord.companionMessageId : null;
  if (isId && messageRecord.id) {
    messageRecord = await updateCustomMessage(messageRecord.id, guildId, {
      channelId: channel.id,
      messageId: sentMessage.id,
      lastSentAt: new Date(),
    }, previousCompanionId);
  }
  await schedule?.onPublished(sentMessage.id);

  let companionId: string | null = previousCompanionId ?? null;
  if (!schedule?.skipCompanion && (companion || previousCompanionId)) {
    try {
      const previous = previousCompanionId
        ? await channel.messages.fetch(previousCompanionId).catch(error => {
            if (error.code === 10008 && (!schedule?.editOnly || !companion)) return null;
            throw error;
          })
        : null;
      companionId = null;
      if (companion) {
        const posted = previous
          ? await previous.edit(companion)
          : await channel.send({ ...companion, ...sendNonce(schedule?.id, "companion") });
        companionId = posted.id;
      } else if (previous) {
        await previous.delete();
      }

      if (isId && companionId !== previousCompanionId) {
        messageRecord = await updateCustomMessage(messageRecord.id, guildId, {}, companionId);
      }
    } catch (error) {
      throw new Error(`Die Hauptnachricht wurde veröffentlicht. Der separate Text konnte nicht aktualisiert werden: ${formatDiscordApiError(error)}`);
    }
  }

  return {
    success: true,
    messageId: sentMessage.id,
    companionMessageId: companionId,
    channelId: channel.id,
    channelName: channel.name,
    message: messageRecord,
  };
}

/**
 * Handles button interactions configured on Custom Messages
 * Supports: EPHEMERAL_REPLY, ROLE_TOGGLE, ROLE_ADD, ROLE_REMOVE, SEND_DM, etc.
 */
export async function handleCustomMessageInteraction(client: Client, interaction: Interaction) {
  if (!interaction.isButton()) return;
  if (!interaction.customId.startsWith("cmsg_btn:")) return;

  const parts = interaction.customId.split(":");
  const messageDbId = parts[1];
  const btnId = parts[2];

  const member = interaction.member as GuildMember;
  if (!member || !interaction.guild) return;

  try {
    const customMessage = await getCustomMessageForButton(messageDbId, interaction.guild.id);
    if (!customMessage) {
      await interaction.reply({
        content: "ℹ️ Button action clicked.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    // Find the button in containerConfig or componentsConfig
    let targetButton: any = null;

    const resolvedCustomMessage = await resolveGuildEmojiShortcodes(customMessage, interaction.guild);

    if (resolvedCustomMessage.mode === "components_v2" || !resolvedCustomMessage.mode) {
      const containerItems: any[] = typeof resolvedCustomMessage.containerConfig === "string"
        ? JSON.parse(resolvedCustomMessage.containerConfig || "[]")
        : (resolvedCustomMessage.containerConfig || []);

      for (const item of containerItems) {
        if (item.type === "action_row" && Array.isArray(item.buttons)) {
          const found = item.buttons.find((b: any) => b.id === btnId || b.customId === btnId);
          if (found) {
            targetButton = found;
            break;
          }
        } else if (item.type === "section" && item.accessory?.type === "button") {
          if (item.accessory.id === btnId || item.accessory.customId === btnId || `sec_btn_${item.id}` === btnId) {
            targetButton = item.accessory;
            break;
          }
        }
      }
    } else {
      const rows: any[] = typeof resolvedCustomMessage.componentsConfig === "string"
        ? JSON.parse(resolvedCustomMessage.componentsConfig || "[]")
        : (resolvedCustomMessage.componentsConfig || []);

      for (const row of rows) {
        if (Array.isArray(row.buttons)) {
          const found = row.buttons.find((b: any) => b.id === btnId || b.customId === btnId);
          if (found) {
            targetButton = found;
            break;
          }
        }
      }
    }

    if (!targetButton) {
      await interaction.reply({
        content: "✅ Action processed.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    // Extract actions list (supports both new multi-action `actions` array and legacy single `actionData`)
    let actionsList: any[] = [];
    if (Array.isArray(targetButton.actions) && targetButton.actions.length > 0) {
      actionsList = targetButton.actions;
    } else if (targetButton.actionData) {
      actionsList = [{ ...targetButton.actionData, actionType: targetButton.actionType || targetButton.actionData.actionType || "EPHEMERAL_REPLY" }];
    } else if (targetButton.actionType) {
      actionsList = [{ actionType: targetButton.actionType, ephemeralText: targetButton.responseMessage }];
    }

    if (actionsList.length === 0) {
      await interaction.reply({
        content: "✅ Action processed.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const ephemeralMessages: string[] = [];
    let linkedReplyPayload: any = null;

    for (const act of actionsList) {
      const type = act.actionType;

      // 1. Role Toggle & Role Add (auto-toggles if user already has the role)
      if ((type === "ROLE_TOGGLE" || type === "ROLE_ADD") && act.roleId) {
        const role = interaction.guild.roles.cache.get(act.roleId) || (await interaction.guild.roles.fetch(act.roleId).catch(() => null));
        if (role) {
          const hasRole = member.roles.cache.has(act.roleId);
          if (hasRole) {
            await member.roles.remove(act.roleId).catch(console.error);
            const msg = (act.roleRemoveMessage || "❌ Role {role} removed!")
              .replace("{role}", `<@&${act.roleId}>`)
              .replace("{user}", `<@${member.id}>`);
            ephemeralMessages.push(msg);
          } else {
            await member.roles.add(act.roleId).catch(console.error);
            const msg = (act.roleAddMessage || "✅ Role {role} added!")
              .replace("{role}", `<@&${act.roleId}>`)
              .replace("{user}", `<@${member.id}>`);
            ephemeralMessages.push(msg);
          }
        }
      }

      // 2. Role Remove
      else if (type === "ROLE_REMOVE" && act.roleId) {
        const role = interaction.guild.roles.cache.get(act.roleId) || (await interaction.guild.roles.fetch(act.roleId).catch(() => null));
        if (role) {
          await member.roles.remove(act.roleId).catch(console.error);
          const msg = (act.roleRemoveMessage || "❌ Role {role} removed!")
            .replace("{role}", `<@&${act.roleId}>`)
            .replace("{user}", `<@${member.id}>`);
          ephemeralMessages.push(msg);
        }
      }

      // 3. Send DM
      else if (type === "SEND_DM" && (act.dmText || act.targetCustomMessageId)) {
        if (act.targetCustomMessageId) {
          const linkedMsg = await getCustomMessageById(act.targetCustomMessageId, interaction.guild.id);
          if (linkedMsg) {
            const resolvedLinkedMsg = await resolveGuildEmojiShortcodes(linkedMsg, interaction.guild);
            const payload = resolvedLinkedMsg.mode === "embed"
              ? buildClassicEmbedPayload(resolvedLinkedMsg)
              : buildCustomMessagePayload(resolvedLinkedMsg);
            try {
              await interaction.user.send(payload);
              ephemeralMessages.push("📩 Sent you the requested message in your DMs!");
            } catch {
              ephemeralMessages.push("⚠️ Could not send DM. Please enable server DMs in Discord settings.");
            }
          }
        } else if (act.dmText) {
          const dmContent = act.dmText
            .replace("{user}", `<@${interaction.user.id}>`)
            .replace("{username}", interaction.user.username);

          try {
            await interaction.user.send({ content: dmContent });
            ephemeralMessages.push("📩 Sent you a direct message (DM)!");
          } catch (dmErr) {
            ephemeralMessages.push("⚠️ Could not send DM. Please enable server direct messages in your Discord settings.");
          }
        }
      }

      // 4. Ephemeral Reply (Custom text OR Linked Saved Custom Message!)
      else if (type === "EPHEMERAL_REPLY" || type === "REPLY") {
        if (act.targetCustomMessageId) {
          const linkedMsg = await getCustomMessageById(act.targetCustomMessageId, interaction.guild.id);
          if (linkedMsg) {
            const resolvedLinkedMsg = await resolveGuildEmojiShortcodes(linkedMsg, interaction.guild);
            const rawPayload = resolvedLinkedMsg.mode === "embed"
              ? buildClassicEmbedPayload(resolvedLinkedMsg)
              : buildCustomMessagePayload(resolvedLinkedMsg);

            linkedReplyPayload = {
              ...rawPayload,
              flags: (rawPayload.flags || 0) | MessageFlags.Ephemeral,
            };
          }
        } else {
          const text = (act.ephemeralText || act.content || "✅ Button action executed successfully!")
            .replace("{user}", `<@${interaction.user.id}>`)
            .replace("{username}", interaction.user.username)
            .replace("{server}", interaction.guild.name);
          ephemeralMessages.push(text);
        }
      }
    }

    if (linkedReplyPayload) {
      if (ephemeralMessages.length > 0 && linkedReplyPayload.components) {
        // Optionally prepend role confirmation note in linked payload if possible
      }
      await interaction.reply(linkedReplyPayload);
      return;
    }

    const finalResponse = ephemeralMessages.length > 0
      ? ephemeralMessages.join("\n")
      : "✅ Action processed successfully!";

    await interaction.reply({
      content: finalResponse,
      flags: MessageFlags.Ephemeral,
    });
  } catch (err: any) {
    console.error("[CustomMessage Interaction] Error:", err);
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({
        content: "❌ An error occurred processing this button action.",
        flags: MessageFlags.Ephemeral,
      });
    }
  }
}

export function setupCustomMessageInteractions(client: Client) {
  client.on("interactionCreate", async (interaction) => {
    try {
      await handleCustomMessageInteraction(client, interaction);
    } catch (err) {
      console.error("[CustomMessage] Interaction listener error:", err);
    }
  });
}
