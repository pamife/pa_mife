import { PUNISHMENT_CASES_PLUGIN } from "../../../types/plugins";
import { getGuildPlugin, pluginDb } from "../pluginService";
import { loadConfig, parseConfig } from "./config";

export async function importLegacyCaseConfig() {
  const legacy = loadConfig();
  if (!legacy) return;
  const { guildId, ...settings } = legacy;
  await pluginDb.guildPlugin.upsert({
    where: { guildId_pluginId: { guildId, pluginId: PUNISHMENT_CASES_PLUGIN } },
    create: { guildId, pluginId: PUNISHMENT_CASES_PLUGIN, enabled: true, config: JSON.stringify(settings) },
    update: {},
  });
}

export async function enabledCaseConfig(guildId: string) {
  const row = await getGuildPlugin(guildId, PUNISHMENT_CASES_PLUGIN);
  return row?.enabled ? parseConfig(JSON.parse(row.config), guildId) : null;
}
