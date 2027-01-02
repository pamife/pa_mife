import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags,
  SeparatorBuilder, TextDisplayBuilder,
} from "discord.js";
import { codeEmojis, RuleDiff, RuleDiffLine, RulesContent, RuleSection, ruleDiffTitles } from "../../types/rules";

export const rulePrefix = "rules:";
const maxMessages = 5;
const maxContainers = 12;
// Discord allows 4,000 characters per message. The rest is reserved for heading and footer.
const messageBudget = 3400;
const blockBudget = 1600;
const accents = { added: 0x3ba55d, removed: 0xed4245 };
const markers = { add: "+ ", del: "- " };

const text = (content: string) => new TextDisplayBuilder().setContent(content);
const message = (components: (ContainerBuilder | TextDisplayBuilder | ActionRowBuilder<ButtonBuilder>)[]) => ({
  flags: MessageFlags.IsComponentsV2 as const,
  components: components.map((component) => component.toJSON()),
  allowedMentions: { parse: [] },
});

export function buildRulesMessage(content: RulesContent) {
  const container = new ContainerBuilder().setAccentColor(Number.parseInt(content.color.slice(1), 16));
  if (content.banner) container.addMediaGalleryComponents(
    new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(content.banner)),
  );
  container.addTextDisplayComponents(text(codeEmojis(`# ${content.title}`)));
  if (content.intro) container.addTextDisplayComponents(text(codeEmojis(content.intro)));
  container.addSeparatorComponents(new SeparatorBuilder());
  for (let index = 0; index < content.sections.length; index += 5) {
    container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
      content.sections.slice(index, index + 5).map((section) => {
        const button = new ButtonBuilder().setCustomId(rulePrefix + section.id).setLabel(section.label).setStyle(section.style);
        return section.emoji ? button.setEmoji(section.emoji) : button;
      }),
    ));
  }
  if (content.footer) container.addTextDisplayComponents(text(codeEmojis(`-# ${content.footer}`)));
  return message([container]);
}

export function buildRuleSection(content: RulesContent, section: RuleSection, publishedAt: Date | null) {
  const container = new ContainerBuilder().setAccentColor(Number.parseInt(content.color.slice(1), 16))
    .addTextDisplayComponents(text(codeEmojis(`## ${[section.emoji, section.label].filter(Boolean).join(" ")}`)))
    .addSeparatorComponents(new SeparatorBuilder())
    .addTextDisplayComponents(text(codeEmojis(section.content)));
  if (publishedAt) container.addTextDisplayComponents(text(`-# Last updated: <t:${Math.floor(publishedAt.getTime() / 1000)}:D>`));
  return message([container]);
}

/** Code blocks show bold, underline and strikethrough as raw characters. */
const withoutFormatting = (text: string) => text.replace(/(\*\*|__|~~)(?=\S)(.+?)\1/g, "$2");

/** Splits lines into code block bodies that fit into one message. */
function blocks(lines: string[], marker: string) {
  const result: string[] = [];
  let current = "";
  for (const line of lines) {
    // A zero-width space stops rule text from closing the code block.
    const content = line.replaceAll("```", "`\u200b`\u200b`");
    for (let start = 0; start === 0 || start < content.length; start += 1000) {
      const row = marker + content.slice(start, start + 1000);
      if (current && current.length + row.length + 1 > blockBudget) {
        result.push(current);
        current = "";
      }
      current += (current ? "\n" : "") + row;
    }
  }
  return [...result, current];
}

/** Groups neighboring changes, with removed lines before added ones. Unchanged lines only separate the groups. */
function changeBlocks(lines: RuleDiffLine[], readable: (text: string) => string) {
  const plain = (kind: RuleDiffLine["kind"]) => lines.filter((line) => line.kind === kind).map(({ text }) => withoutFormatting(text));
  const added = new Set(plain("add").filter(Boolean));
  // Keep the formatting characters if a line would otherwise look unchanged.
  const display = plain("del").some((text) => added.has(text)) ? readable : (text: string) => withoutFormatting(readable(text));

  const groups: RuleDiffLine[][] = [[]];
  for (const line of lines) {
    if (line.kind === "add" || line.kind === "del") groups[groups.length - 1].push(line);
    else if (groups[groups.length - 1].length) groups.push([]);
  }
  return groups.flatMap((group) => (["del", "add"] as const).flatMap((kind) => {
    const all = group.filter((line) => line.kind === kind);
    const filled = all.filter(({ text }) => text);
    const shown = filled.length ? filled : all;
    return shown.length ? blocks(shown.map(({ text }) => display(text)), markers[kind]).map((block) => ({ kind, block })) : [];
  }));
}

export function buildRuleChangeMessages(diffs: RuleDiff[], options: {
  url: string; deleteAt: Date | null; readable: (text: string) => string;
}) {
  const pages: { components: (ContainerBuilder | TextDisplayBuilder)[]; containers: number; size: number }[] = [];
  for (const diff of diffs) {
    const heading = `### ${codeEmojis(`${ruleDiffTitles[diff.kind]} · ${diff.title}`)}`;
    changeBlocks(diff.lines, options.readable).forEach(({ kind, block }, index) => {
      const change = kind === "add" ? "added" : "removed";
      // Mobile apps do not color diff code blocks, so the container and its label carry the color as well.
      const label = diff.kind === "changed" ? `**${codeEmojis(ruleDiffTitles[change])}**\n` : "";
      const content = `${label}\`\`\`diff\n${block}\n\`\`\``;
      let page = pages.at(-1);
      const full = !page || page.size + content.length + heading.length > messageBudget || page.containers === maxContainers;
      if (!page || full) {
        page = { components: [], containers: 0, size: 0 };
        pages.push(page);
      }
      if (!index || full) {
        const title = heading + (index ? " (continued)" : "");
        page.components.push(text(title));
        page.size += title.length;
      }
      page.components.push(new ContainerBuilder().setAccentColor(accents[change]).addTextDisplayComponents(text(content)));
      page.containers++;
      page.size += content.length;
    });
  }
  const shown = pages.slice(0, maxMessages);
  return shown.map(({ components }, index) => {
    const last = index === shown.length - 1;
    const footer = [
      ...(last && pages.length > shown.length ? ["There are more changes than fit here. Read the current rules for the full text."] : []),
      ...(options.deleteAt ? [`This message will be deleted automatically <t:${Math.floor(options.deleteAt.getTime() / 1000)}:R>.`] : []),
    ].map((line) => `-# ${line}`).join("\n");
    return message([
      ...(index ? [] : [text("## `📝` The rules have changed")]),
      ...components,
      ...(footer ? [text(footer)] : []),
      ...(last ? [new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("View current rules").setURL(options.url),
      )] : []),
    ]);
  });
}
