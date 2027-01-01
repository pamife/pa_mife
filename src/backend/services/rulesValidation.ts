import { isBannerUrl } from "../../types/changelog";
import { RuleButtonStyle, RulesContent, RuleSection, ruleButtonStyles, rulesLimits as limits } from "../../types/rules";
import { snowflake } from "./changelogValidation";
import { PluginError } from "./pluginService";

const unicodeEmoji = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[#*0-9]\ufe0f?\u20e3)/u;
export const customEmoji = /^<a?:\w{2,32}:(\d{17,20})>$/;

function invalid(message: string): never {
  throw new PluginError(400, message);
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("Ungültige Regel-Daten.");
  return value as Record<string, unknown>;
}

function text(value: unknown, limit: number, label: string, multiline = false) {
  if (typeof value !== "string" || value.length > limit) invalid(`${label} darf höchstens ${limit} Zeichen haben.`);
  const normalized = value.replace(/\r\n?/g, "\n").split("\n").map((line) => line.trimEnd()).join("\n").trim();
  const lines = normalized.split("\n").length;
  if (!multiline && lines > 1) invalid(`${label} muss einzeilig sein.`);
  if (lines > limits.lines) invalid(`${label} darf höchstens ${limits.lines} Zeilen haben.`);
  return normalized;
}

function channel(value: unknown) {
  if (value !== null && !snowflake(value)) invalid("Ungültige Kanalauswahl.");
  return value;
}

function section(input: unknown): RuleSection {
  const value = object(input);
  if (typeof value.id !== "string" || !/^[a-f0-9]{16}$/.test(value.id)) invalid("Ungültige Abschnitts-ID.");
  if (!Object.values<unknown>(ruleButtonStyles).includes(value.style)) invalid("Wähle eine gültige Knopffarbe.");
  const emoji = text(value.emoji, limits.emoji, "Emoji");
  if (emoji && !customEmoji.test(emoji) && ([...new Intl.Segmenter().segment(emoji)].length !== 1 || !unicodeEmoji.test(emoji))) {
    invalid("Gib genau ein Emoji oder ein Server-Emoji im Format <:name:id> ein.");
  }
  return {
    id: value.id, emoji, style: value.style as RuleButtonStyle,
    label: text(value.label, limits.label, "Abschnittsname"),
    content: text(value.content, limits.content, "Regeltext", true),
  };
}

export function parseRules(input: unknown): RulesContent {
  const value = object(input);
  const { color, deleteAfterMinutes, sections } = value;
  if (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color)) invalid("Wähle eine gültige Akzentfarbe.");
  if (typeof deleteAfterMinutes !== "number" || !Number.isInteger(deleteAfterMinutes) || deleteAfterMinutes < 0
    || deleteAfterMinutes > limits.deleteAfterMinutes) invalid("Änderungsnachrichten können höchstens 30 Tage stehen bleiben.");
  if (!Array.isArray(sections) || sections.length > limits.sections) invalid(`Es sind bis zu ${limits.sections} Abschnitte möglich.`);
  const parsed = sections.map(section);
  if (new Set(parsed.map(({ id }) => id)).size !== parsed.length) invalid("Abschnitts-IDs müssen eindeutig sein.");
  const banner = text(value.banner, limits.banner, "Banner-URL");
  if (banner && !isBannerUrl(banner)) invalid("Verwende für das Banner eine HTTPS-Bild-URL.");
  return {
    title: text(value.title, limits.title, "Titel"),
    intro: text(value.intro, limits.intro, "Einleitung", true),
    footer: text(value.footer, limits.footer, "Fußzeile"),
    banner, color, deleteAfterMinutes,
    channelId: channel(value.channelId), changeChannelId: channel(value.changeChannelId),
    sections: parsed,
  };
}
