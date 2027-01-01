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
const accents = { added: 0x3ba55d, removed: 0xed4245, changed: 0xfaa61a };
const markers = { add: "+ ", del: "- ", same: "  ", gap: "  " };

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

/** Splits a diff into code block bodies that fit into one message. */
function blocks(lines: RuleDiffLine[], readable: (text: string) => string) {
  const result: string[] = [];
  let current = "";
  for (const line of lines) {
    // A zero-width space stops rule text from closing the code block.
    const content = readable(line.text).replaceAll("```", "`\u200b`\u200b`");
    for (let start = 0; start === 0 || start < content.length; start += 1000) {
      const row = markers[line.kind] + content.slice(start, start + 1000);
      if (current && current.length + row.length + 1 > blockBudget) {
        result.push(current);
        current = "";
      }
      current += (current ? "\n" : "") + row;
    }
  }
  return [...result, current];
}

export function buildRuleChangeMessages(diffs: RuleDiff[], options: {
  url: string; deleteAt: Date | null; readable: (text: string) => string;
}) {
  const pages: { containers: ContainerBuilder[]; size: number }[] = [];
  for (const diff of diffs) {
    blocks(diff.lines, options.readable).forEach((block, index) => {
      const heading = codeEmojis(`${ruleDiffTitles[diff.kind]} · ${diff.title}`);
      const content = `### ${heading}${index ? " (continued)" : ""}\n\`\`\`diff\n${block}\n\`\`\``;
      let page = pages.at(-1);
      if (!page || page.size + content.length > messageBudget || page.containers.length === maxContainers) {
        page = { containers: [], size: 0 };
        pages.push(page);
      }
      page.containers.push(new ContainerBuilder().setAccentColor(accents[diff.kind]).addTextDisplayComponents(text(content)));
      page.size += content.length;
    });
  }
  const shown = pages.slice(0, maxMessages);
  return shown.map(({ containers }, index) => {
    const last = index === shown.length - 1;
    const footer = [
      ...(last && pages.length > shown.length ? ["There are more changes than fit here. Read the current rules for the full text."] : []),
      ...(options.deleteAt ? [`This message will be deleted automatically <t:${Math.floor(options.deleteAt.getTime() / 1000)}:R>.`] : []),
    ].map((line) => `-# ${line}`).join("\n");
    return message([
      ...(index ? [] : [text("## `📝` The rules have changed")]),
      ...containers,
      ...(footer ? [text(footer)] : []),
      ...(last ? [new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("View current rules").setURL(options.url),
      )] : []),
    ]);
  });
}
