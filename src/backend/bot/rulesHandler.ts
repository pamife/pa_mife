import { Client, Events, MessageFlags } from "discord.js";
import { RULES_PLUGIN } from "../../types/plugins";
import { getGuildPlugin } from "../services/pluginService";
import { publishedRules } from "../services/rulesService";
import { buildRuleSection, rulePrefix } from "./rulesComponents";

export function setupRules(client: Client) {
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isButton() || !interaction.guildId || !interaction.customId.startsWith(rulePrefix)) return;
    const notice = (content: string) => interaction.reply({ content, flags: MessageFlags.Ephemeral });
    try {
      const plugin = await getGuildPlugin(interaction.guildId, RULES_PLUGIN);
      if (!plugin?.enabled) return void await notice("The rules are currently disabled.");
      const rules = await publishedRules(interaction.guildId);
      const section = rules?.content.sections.find(({ id }) => id === interaction.customId.slice(rulePrefix.length));
      if (!rules || !section) return void await notice("This rules section no longer exists. Check the current rules message.");
      const reply = buildRuleSection(rules.content, section, rules.publishedAt);
      await interaction.reply({ ...reply, flags: reply.flags | MessageFlags.Ephemeral });
    } catch (error) {
      console.error("[Rules] Could not show a section:", error);
      if (!interaction.replied) await notice("This rules section could not be loaded. Please try again.").catch(() => {});
    }
  });
}
