export const CHANGELOG_PLUGIN = "changelog-publisher";
export const GIVEAWAYS_PLUGIN = "giveaways";
export const PUNISHMENT_CASES_PLUGIN = "punishment-cases";

export interface PluginDefinition {
  id: string;
  name: string;
  description: string;
  icon: "changelog" | "gift" | "cases";
  permission: "manage-server";
  configurable: boolean;
  experimental?: boolean;
}

export const plugins: readonly PluginDefinition[] = [{
  id: CHANGELOG_PLUGIN,
  name: "Changelog Publisher",
  description: "Create and publish beautiful changelog announcements directly to your Discord server using Components V2.",
  icon: "changelog",
  permission: "manage-server",
  configurable: true,
}, {
  id: GIVEAWAYS_PLUGIN,
  name: "Giveaways",
  description: "Create, manage, and monitor professional Discord giveaways with advanced participant verification and winner management.",
  icon: "gift",
  permission: "manage-server",
  configurable: true,
}, {
  id: PUNISHMENT_CASES_PLUGIN,
  name: "Minecraft-Fälle",
  description: "TGGPunish-Webhooks in Discord-Forumsfälle mit Status und Verlauf umwandeln.",
  icon: "cases",
  permission: "manage-server",
  configurable: true,
}];

export type PluginState = PluginDefinition & { enabled: boolean };
