import type { Guild } from "discord.js";
import { rewardButtonColors } from "../../../types/rewards";
import { parseUtc, RewardError } from "./campaigns";
import { validateRewardRoles } from "./claims";

export function rewardText(input: { name: string; title: string; description: string }) {
  const { name, title, description } = input;
  const text = { name: name.trim(), title: title.trim(), description: description.trim() };
  if (!text.name || !text.title || !text.description) throw new RewardError("Fill in the name, title, and description.");
  if (text.name.length > 100 || text.title.length > 120 || text.description.length > 3500) {
    throw new RewardError("The campaign name, title, or description is too long.");
  }
  return text;
}

export async function rewardAppearance(guild: Guild, input: { accent: string; buttonLabel: string; buttonStyle: number; buttonEmoji: string }) {
  const accent = input.accent.trim();
  if (!/^#?[\da-f]{6}$/i.test(accent)) throw new RewardError("Enter a six-digit hex color, such as #5865F2.");
  const buttonLabel = input.buttonLabel.trim();
  if (!buttonLabel || buttonLabel.length > 80) throw new RewardError("Enter button text between 1 and 80 characters.");
  const { buttonStyle } = input;
  if (!Object.values<number>(rewardButtonColors).includes(buttonStyle)) throw new RewardError("Choose a button color.");
  const buttonEmoji = input.buttonEmoji.trim() || null;
  if (buttonEmoji) {
    const customEmoji = /^<a?:\w+:(\d{17,20})>$/.exec(buttonEmoji);
    if (customEmoji) {
      const emoji = await guild.emojis.fetch(customEmoji[1]).catch(() => null);
      if (!emoji?.available) throw new RewardError("Choose a custom emoji from this server that the bot can use.");
    } else {
      const graphemes = [...new Intl.Segmenter().segment(buttonEmoji)];
      const unicodeEmoji = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[#*0-9]\ufe0f?\u20e3)/u;
      if (graphemes.length !== 1 || !unicodeEmoji.test(buttonEmoji)) throw new RewardError("Enter one Unicode emoji or a custom server emoji.");
    }
  }
  return { accentColor: Number.parseInt(accent.replace("#", ""), 16), buttonLabel, buttonStyle, buttonEmoji };
}

export async function rewardRules(guild: Guild, actorId: string, input: {
  rewardRoles: string[]; requiredRoles: string[]; startsAt: string; endsAt: string; claimLimit: string;
}) {
  const reward = [...new Set(input.rewardRoles)], required = [...new Set(input.requiredRoles)];
  if (reward.some(id => required.includes(id))) throw new RewardError("A reward role cannot also be required.");
  const startsAt = parseUtc(input.startsAt.trim()), endsAt = parseUtc(input.endsAt.trim());
  if (startsAt && endsAt && startsAt >= endsAt) throw new RewardError("The end time must be after the start time.");
  const limit = input.claimLimit.trim();
  const claimLimit = limit ? Number(limit) : null;
  if (claimLimit !== null && (!/^\d+$/.test(limit) || claimLimit < 1 || claimLimit > 2_147_483_647)) {
    throw new RewardError("Enter a whole number between 1 and 2,147,483,647 for the claim limit.");
  }
  await validateRewardRoles(guild, reward, required, actorId);
  return { rewardRoles: JSON.stringify(reward), requiredRoles: JSON.stringify(required), startsAt, endsAt, claimLimit };
}
