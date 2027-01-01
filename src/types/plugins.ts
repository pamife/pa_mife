export const CHANGELOG_PLUGIN = "changelog-publisher";
export const GIVEAWAYS_PLUGIN = "giveaways";
export const REWARDS_PLUGIN = "reward-claims";
export const PUNISHMENT_CASES_PLUGIN = "punishment-cases";
export const MINECRAFT_LINKS_PLUGIN = "minecraft-links";
export const RULES_PLUGIN = "rules";

export interface PluginDefinition {
  id: string;
  name: string;
  description: string;
  icon: "changelog" | "gift" | "cases" | "rules";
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
}, {
  id: REWARDS_PLUGIN,
  name: "Reward Claims",
  description: "Create Discord role reward campaigns in Messages & Embeds or with /rewards.",
  icon: "gift",
  permission: "manage-server",
  configurable: false,
}, {
  id: MINECRAFT_LINKS_PLUGIN,
  name: "Minecraft-Anbindung",
  description: "Minecraft-Konten verknüpfen, verwalten und konfigurierten LuckPerms-Rängen Discord-Rollen zuordnen.",
  icon: "cases",
  permission: "manage-server",
  configurable: true,
}, {
  id: RULES_PLUGIN,
  name: "Regeln",
  description: "Regel-Nachricht mit Knöpfen, die jeden Abschnitt privat anzeigen. Änderungen erscheinen als Git-Diff und löschen sich automatisch.",
  icon: "rules",
  permission: "manage-server",
  configurable: true,
}];

export type PluginState = PluginDefinition & { enabled: boolean };
