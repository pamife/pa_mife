import { DiscordAPIError, PermissionFlagsBits as P, RESTJSONErrorCodes, type Guild, type Role } from "discord.js";
import { activeLinks, bridgeGuild, roleWritesAllowed, type LinkSettings } from "./minecraftLinks";
import { pluginDb } from "./pluginService";

const privileged = [P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.ManageWebhooks,
  P.BanMembers, P.KickMembers, P.ModerateMembers, P.ManageMessages, P.MentionEveryone];

export const safeMinecraftRole = (role: Role) => role.id !== role.guild.id && !role.managed && role.editable
  && !privileged.some(permission => role.permissions.has(permission));

export function minecraftRoleChanges(groups: string[], mappings: LinkSettings["mappings"], current: Set<string>, owned: Set<string>) {
  const desired = new Set(mappings.filter(mapping => groups.includes(mapping.group)).map(mapping => mapping.role));
  return { add: [...desired].filter(role => !current.has(role)), remove: [...owned].filter(role => !desired.has(role)) };
}

export async function syncMinecraftRoles(guild: Guild) {
  if (!roleWritesAllowed() || guild.id !== bridgeGuild()) return;
  const config = await activeLinks(guild.id);
  if (!config?.sync || !guild.available) return;
  const roles = await guild.roles.fetch();
  const linked = await pluginDb.minecraftLink.findMany({ where: { guildId: guild.id, observedAt: { not: null } },
    orderBy: [{ reconciledAt: "asc" }, { uuid: "asc" }], take: 10 });
  const former = await pluginDb.$queryRaw<{ discordId: string }[]>`SELECT DISTINCT g.discordId FROM MinecraftRoleGrant g
    WHERE g.guildId = ${guild.id} AND NOT EXISTS (SELECT 1 FROM MinecraftLink l WHERE l.guildId=g.guildId AND l.discordId=g.discordId) LIMIT 10`;
  for (const id of [...new Set([...linked, ...former].map(row => row.discordId))]) {
    const active = await activeLinks(guild.id);
    if (!active?.sync || !roleWritesAllowed()) return;
    const link = await pluginDb.minecraftLink.findUnique({ where: { guildId_discordId: { guildId: guild.id, discordId: id } } });
    const owned = new Set((await pluginDb.minecraftRoleGrant.findMany({ where: { guildId: guild.id, discordId: id } })).map(row => row.roleId));
    try {
      const member = await guild.members.fetch({ user: id, force: true }).catch(error => {
        if (error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownMember) return null;
        throw error;
      });
      if (!member) {
        await pluginDb.minecraftRoleGrant.deleteMany({ where: { guildId: guild.id, discordId: id } });
        continue;
      }
      if (link && (!link.observedAt || link.observedAt.getTime() < Date.now() - 300_000)) continue;
      const { add, remove } = minecraftRoleChanges(link ? JSON.parse(link.groupsJson) : [], active.mappings,
        new Set(member.roles.cache.keys()), owned);
      for (const roleId of remove) {
        const role = roles.get(roleId);
        if (role && member.roles.cache.has(roleId)) {
          if (!role.editable || role.managed) continue;
          await member.roles.remove(roleId, "Minecraft-Verknüpfung oder LuckPerms-Zuordnung aufgehoben");
        }
        await pluginDb.$transaction([
          pluginDb.minecraftRoleGrant.deleteMany({ where: { guildId: guild.id, discordId: id, roleId } }),
          pluginDb.minecraftLinkAudit.create({ data: { guildId: guild.id, discordId: id, action: "role-remove", actor: "luckperms-sync", detail: roleId } }),
        ]);
      }
      for (const roleId of add) {
        const role = roles.get(roleId);
        if (!link || !role || !safeMinecraftRole(role)) continue;
        const current = await pluginDb.minecraftLink.findUnique({ where: { guildId_uuid: { guildId: guild.id, uuid: link.uuid } } });
        if (current?.linkedAt.getTime() !== link.linkedAt.getTime() || current?.groupsJson !== link.groupsJson) break;
        const grant = { guildId: guild.id, discordId: id, roleId };
        await pluginDb.minecraftRoleGrant.upsert({ where: { guildId_discordId_roleId: grant }, create: grant, update: {} });
        await member.roles.add(roleId, "Konfigurierte LuckPerms-Zuordnung");
        await pluginDb.minecraftLinkAudit.create({ data: { guildId: guild.id, discordId: id,
          actor: "luckperms-sync", action: "role-add", uuid: link.uuid, detail: roleId } });
      }
    } catch {
      console.warn("[Minecraft links] One role reconciliation failed and will be retried.");
    } finally {
      if (link) await pluginDb.minecraftLink.updateMany({ where: { guildId: guild.id, uuid: link.uuid, linkedAt: link.linkedAt }, data: { reconciledAt: new Date() } });
    }
  }
}
