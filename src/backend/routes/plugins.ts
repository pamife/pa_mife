import { NextFunction, Request, Response, Router } from "express";
import { ChannelType, PermissionFlagsBits } from "discord.js";
import { changelogDefaults } from "../../types/changelog";
import { CHANGELOG_PLUGIN, GIVEAWAYS_PLUGIN, MINECRAFT_LINKS_PLUGIN, PUNISHMENT_CASES_PLUGIN, REWARDS_PLUGIN, RULES_PLUGIN, PluginDefinition, plugins } from "../../types/plugins";
import { punishmentCaseDefaults } from "../../types/punishmentCases";
import { discordClient } from "../bot/client";
import { AuthenticatedRequest, requireAuth, requireManageServer, requireTrustedMutation } from "../middleware/authMiddleware";
import { deleteAnnouncement, deleteDraft, getChangelog, listChangelogs, publishChangelog, saveChangelog } from "../services/changelogService";
import { isChangelogChannel, parseChangelog, parseChangelogSettings, snowflake, validateDestination } from "../services/changelogValidation";
import { getGuildPlugin, listGuildPlugins, pluginDb, PluginError, saveGuildPlugin } from "../services/pluginService";
import { bridgeGuild, linkDefaults, linkSettings } from "../services/minecraftLinks";
import { safeMinecraftRole } from "../services/minecraftRoles";
import { getUserManageableGuilds } from "../services/guildService";
import { activation } from "../services/giveaways/store";
import { getRules, listRuleChanges, publishRules, saveRulesDraft } from "../services/rulesService";
import { parseRules } from "../services/rulesValidation";
import { activateRewards } from "../services/rewards/campaigns";
import { parseConfig } from "../services/punishmentCases/config";
import { CaseIssue, getChannels } from "../services/punishmentCases/delivery";
import { db } from "../services/punishmentCases/store";
import giveaways from "./giveaways";
import rewards from "./rewards";

const permissions = { "manage-server": requireManageServer } satisfies Record<PluginDefinition["permission"], typeof requireManageServer>;

function endpoint(handler: (req: AuthenticatedRequest, res: Response) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    void handler(req, res).catch(next);
  };
}

function guild(req: Request) {
  const guild = discordClient.guilds.cache.get(req.params.guildId);
  if (!guild?.available) throw new PluginError(503, "Der Bot ist nicht mit diesem Server verbunden.");
  return guild;
}

function draftId(req: Request) {
  if (!/^[a-f0-9]{32}$/.test(req.params.id)) throw new PluginError(400, "Ungültige Changelog-ID.");
  return req.params.id;
}

function revision(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 2147483647) {
    throw new PluginError(400, "Ungültige Version.");
  }
  return value;
}

function confirm(req: Request) {
  if (req.body?.confirmed !== true) throw new PluginError(400, "Bestätige zuerst diese Aktion.");
}

const changelog = Router({ mergeParams: true });
changelog.get("/settings", endpoint(async (req, res) => {
  res.json({ ...changelogDefaults, ...JSON.parse(res.locals.pluginConfig) });
}));
changelog.put("/settings", endpoint(async (req, res) => {
  const settings = parseChangelogSettings(req.body);
  await validateDestination(guild(req), settings.channelId, settings.roleId, settings.autoPing);
  await saveGuildPlugin(req.params.guildId, CHANGELOG_PLUGIN, { config: JSON.stringify(settings) });
  res.json(settings);
}));
const destinationOptions = endpoint(async (req, res) => {
  const server = guild(req);
  const [channels, roles, bot] = await Promise.all([server.channels.fetch(), server.roles.fetch(), server.members.fetchMe()]);
  res.json({
    channels: [...channels.values()].filter(isChangelogChannel)
      .filter((channel) => channel.permissionsFor(bot).has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]))
      .sort((a, b) => a.rawPosition - b.rawPosition).map(({ id, name }) => ({ id, name })),
    roles: [...roles.values()].filter(({ id }) => id !== server.id)
      .sort((a, b) => b.position - a.position).map(({ id, name }) => ({ id, name })),
  });
});
changelog.get("/options", destinationOptions);
changelog.get("/changelogs", endpoint(async (req, res) => {
  const page = typeof req.query.page === "string" ? Number(req.query.page) : 1;
  if (!Number.isSafeInteger(page) || page < 1 || page > 1_000_000) throw new PluginError(400, "Ungültige Seite.");
  if (req.query.view !== "drafts" && req.query.view !== "history") throw new PluginError(400, "Ungültige Ansicht.");
  res.json(await listChangelogs(req.params.guildId, req.query.view === "drafts", page));
}));
changelog.get("/changelogs/:id", endpoint(async (req, res) => {
  res.json(await getChangelog(req.params.guildId, draftId(req)));
}));
changelog.put("/changelogs/:id", endpoint(async (req, res) => {
  const id = draftId(req);
  const draftRevision = req.body?.revision === null ? null : revision(req.body?.revision);
  const content = parseChangelog(req.body?.content);
  res.json(await saveChangelog(req.params.guildId, id, draftRevision, content));
}));
changelog.delete("/changelogs/:id", endpoint(async (req, res) => {
  await deleteDraft(req.params.guildId, draftId(req), revision(req.body?.revision));
  res.sendStatus(204);
}));
changelog.post("/changelogs/:id/publish", endpoint(async (req, res) => {
  confirm(req);
  res.json(await publishChangelog(guild(req), draftId(req), revision(req.body?.revision), req.user!));
}));
changelog.delete("/changelogs/:id/announcement", endpoint(async (req, res) => {
  confirm(req);
  res.json(await deleteAnnouncement(guild(req), draftId(req)));
}));

const cases = Router({ mergeParams: true });

async function validateCaseSettings(req: Request, input: unknown) {
  let config;
  try { config = parseConfig(input, req.params.guildId); }
  catch (error) { throw new PluginError(400, (error as Error).message); }
  guild(req);
  try { await getChannels(discordClient, config); }
  catch (error) {
    if (error instanceof CaseIssue) throw new PluginError(400, error.detail);
    throw new PluginError(400, "Discord-Kanäle oder Bot-Berechtigungen konnten nicht überprüft werden.");
  }
  const mapped = await db.punishmentForumCase.findFirst({
    where: { guildId: config.guildId, sourceId: config.sourceId, forumId: { not: config.forumId } }, select: { id: true },
  });
  if (mapped) throw new PluginError(409, "Für diesen Log-Kanal existieren Fälle in einem anderen Forum. Verwende das bisherige Forum oder einen neuen Log-Kanal.");
  const { guildId: _guildId, ...settings } = config;
  return settings;
}

cases.get("/settings", endpoint(async (req, res) => {
  const row = await getGuildPlugin(req.params.guildId, PUNISHMENT_CASES_PLUGIN);
  res.json({ enabled: row?.enabled ?? false, settings: { ...punishmentCaseDefaults, ...JSON.parse(row?.config ?? "{}") } });
}));
cases.put("/settings", endpoint(async (req, res) => {
  const settings = await validateCaseSettings(req, req.body);
  const row = await saveGuildPlugin(req.params.guildId, PUNISHMENT_CASES_PLUGIN, { config: JSON.stringify(settings) });
  res.json({ enabled: row.enabled, settings });
}));
cases.get("/options", endpoint(async (req, res) => {
  const server = guild(req);
  const [channels, roles] = await Promise.all([server.channels.fetch(), server.roles.fetch()]);
  res.json({
    channels: [...channels.values()].flatMap(channel =>
      channel?.type === ChannelType.GuildText ? [{ id: channel.id, name: channel.name }] : []),
    forums: [...channels.values()].flatMap(channel =>
      channel?.type === ChannelType.GuildForum ? [{ id: channel.id, name: channel.name,
        tags: channel.availableTags.map(({ id, name }) => ({ id, name })) }] : []),
    roles: [...roles.values()].filter(role => role.id !== server.id).map(({ id, name }) => ({ id, name })),
  });
}));

const minecraft = Router({ mergeParams: true });
minecraft.get("/settings", endpoint(async (req, res) => {
  const row = await getGuildPlugin(req.params.guildId, MINECRAFT_LINKS_PLUGIN);
  res.json(row ? linkSettings(JSON.parse(row.config)) : linkDefaults);
}));
minecraft.put("/settings", endpoint(async (req, res) => {
  const guildId = req.params.guildId;
  const settings = linkSettings(req.body);
  if (guildId !== bridgeGuild()) throw new PluginError(409, "Dieser Discord-Server ist in der Minecraft-Bridge nicht eingerichtet.");
  const server = guild(req);
  const member = await server.members.fetch({ user: req.user!.id, force: true });
  if (!member.permissions.has(PermissionFlagsBits.Administrator)) {
    throw new PluginError(403, "Minecraft-Verknüpfungen kann nur ein Discord-Administrator konfigurieren.");
  }
  const roles = await server.roles.fetch();
  if (settings.staffRoles.some(id => id === guildId || !roles.has(id)) || settings.mappings.some(({ role }) => {
    const candidate = roles.get(role);
    return !candidate || settings.staffRoles.includes(role) || !safeMinecraftRole(candidate);
  })) throw new PluginError(400, "Eine Rolle fehlt, ist verwaltet, liegt über dem Bot oder hat sensitive Rechte.");
  const key = { guildId, pluginId: MINECRAFT_LINKS_PLUGIN };
  await pluginDb.$transaction([
    pluginDb.guildPlugin.upsert({ where: { guildId_pluginId: key }, create: { ...key, config: JSON.stringify(settings) },
      update: { config: JSON.stringify(settings) } }),
    pluginDb.minecraftLinkAudit.create({ data: { guildId, actor: `discord:${req.user!.id}`, action: "settings", detail: JSON.stringify(settings) } }),
  ]);
  res.json(settings);
}));
minecraft.get("/options", endpoint(async (req, res) => {
  const server = guild(req);
  const roles = await server.roles.fetch();
  res.json([...roles.values()].filter(role => role.id !== server.id)
    .map(role => ({ id: role.id, name: role.name, assignable: safeMinecraftRole(role) })));
}));

const rules = Router({ mergeParams: true });
rules.get("/state", endpoint(async (req, res) => {
  res.json(await getRules(req.params.guildId));
}));
rules.get("/options", destinationOptions);
rules.get("/changes", endpoint(async (req, res) => {
  res.json(await listRuleChanges(req.params.guildId));
}));
rules.put("/draft", endpoint(async (req, res) => {
  res.json(await saveRulesDraft(req.params.guildId, revision(req.body?.revision), parseRules(req.body?.content)));
}));
rules.post("/publish", endpoint(async (req, res) => {
  confirm(req);
  if (typeof req.body.announce !== "boolean") throw new PluginError(400, "Ungültige Einstellung für die Änderungsnachricht.");
  res.json(await publishRules(guild(req), revision(req.body.revision), req.body.announce, req.user!));
}));

const features: Partial<Record<string, Router>> = {
  [CHANGELOG_PLUGIN]: changelog, [GIVEAWAYS_PLUGIN]: giveaways, [PUNISHMENT_CASES_PLUGIN]: cases, [MINECRAFT_LINKS_PLUGIN]: minecraft,
  [REWARDS_PLUGIN]: rewards, [RULES_PLUGIN]: rules,
};
const catalog = Router({ mergeParams: true });
catalog.get("/", requireManageServer, endpoint(async (req, res) => {
  res.json(await listGuildPlugins(req.params.guildId));
}));
for (const plugin of plugins) {
  const path = `/${plugin.id}`;
  catalog.use(path, permissions[plugin.permission]);
  catalog.patch(path, endpoint(async (req, res) => {
    if (typeof req.body?.enabled !== "boolean") throw new PluginError(400, "Ungültiger Plugin-Status.");
    if (plugin.id === MINECRAFT_LINKS_PLUGIN) {
      const guildId = req.params.guildId;
      const current = await getGuildPlugin(guildId, plugin.id);
      if (req.body.enabled && (!current || guildId !== bridgeGuild() || (process.env.MINECRAFT_LINK_GAME_TOKEN?.length ?? 0) < 32)) {
        throw new PluginError(400, "Konfiguriere zuerst die Minecraft-Bridge und das Plugin.");
      }
      const key = { guildId, pluginId: plugin.id }, enabled = req.body.enabled as boolean;
      await pluginDb.$transaction([
        pluginDb.guildPlugin.upsert({ where: { guildId_pluginId: key }, create: { ...key, enabled, config: JSON.stringify(linkDefaults) }, update: { enabled } }),
        pluginDb.minecraftLinkAudit.create({ data: { guildId, actor: `discord:${req.user!.id}`, action: enabled ? "enable" : "disable" } }),
        ...(enabled ? [] : [pluginDb.minecraftLinkCode.deleteMany({ where: { guildId } })]),
      ]);
      return res.json({ ...plugin, enabled });
    }
    if (plugin.id === PUNISHMENT_CASES_PLUGIN && req.body.enabled) {
      const current = await getGuildPlugin(req.params.guildId, plugin.id);
      if (!current) throw new PluginError(400, "Konfiguriere zuerst das Fallmodul.");
      await validateCaseSettings(req, JSON.parse(current.config));
    }
    if (plugin.id === REWARDS_PLUGIN) {
      const row = await activateRewards(req.params.guildId, req.user!.id, req.body.enabled);
      return res.json({ ...plugin, enabled: row.enabled });
    }
    const row = plugin.id === GIVEAWAYS_PLUGIN
      ? await activation(req.params.guildId, req.user!, req.body.enabled)
      : await saveGuildPlugin(req.params.guildId, plugin.id, { enabled: req.body.enabled });
    res.json({ ...plugin, enabled: row.enabled });
  }));

  const feature = features[plugin.id];
  if ((plugin.id === GIVEAWAYS_PLUGIN || plugin.id === PUNISHMENT_CASES_PLUGIN || plugin.id === MINECRAFT_LINKS_PLUGIN || plugin.id === REWARDS_PLUGIN) && feature) catalog.use(path, feature);
  else if (feature) catalog.use(path, (req, res, next) => {
    void getGuildPlugin(req.params.guildId, plugin.id).then((row) => {
      if (!row?.enabled) throw new PluginError(409, `${plugin.name} ist für diesen Server deaktiviert.`);
      res.locals.pluginConfig = row.config;
      next();
    }).catch(next);
  }, feature);
}

const router = Router();
router.get("/plugin-access", requireAuth, endpoint(async (req, res) => {
  res.set("Cache-Control", "no-store").json(await getUserManageableGuilds(req.user!.id, { fresh: true }));
}));
router.use("/:guildId/plugins", requireAuth, requireTrustedMutation, (req, res, next) => {
  if (!snowflake(req.params.guildId)) return res.status(400).json({ error: "Ungültige Server-ID." });
  res.set("Cache-Control", "no-store");
  next();
}, catalog);
router.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof PluginError) return res.status(error.status).json({ error: error.message });
  console.error("[Plugins] Request failed:", error);
  return res.status(502).json({ error: "Die Plugin-Anfrage konnte nicht abgeschlossen werden. Versuche es erneut." });
});

export default router;
