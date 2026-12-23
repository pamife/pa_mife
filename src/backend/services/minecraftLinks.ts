import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { MINECRAFT_LINKS_PLUGIN } from "../../types/plugins";
import { getGuildPlugin, pluginDb, PluginError } from "./pluginService";

export const namePattern = /^[A-Za-z0-9_]{1,16}$/;
export const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const snowflakePattern = /^\d{17,20}$/;
const codePattern = /^[A-F0-9]{16}$/;
const groupPattern = /^[a-z0-9_-]{1,50}$/;
const display = { uuid: true, name: true, discordId: true, discordName: true, linkedAt: true } as const;
export const linkDefaults = { ttl: 300, staffRoles: [] as string[], sync: false, mappings: [] as { group: string; role: string }[] };
export type LinkSettings = typeof linkDefaults;

export function bridgeGuild() { return process.env.MINECRAFT_LINK_GUILD_ID ?? ""; }
export function roleWritesAllowed() { return process.env.MINECRAFT_LINK_ROLE_WRITES === "true"; }

export function bridgeAuthorized(guild: string, header: string | undefined, scope: "GAME" | "PORTAL") {
  const secret = process.env[`MINECRAFT_LINK_${scope}_TOKEN`];
  const other = process.env[scope === "GAME" ? "MINECRAFT_LINK_PORTAL_TOKEN" : "MINECRAFT_LINK_GAME_TOKEN"];
  if (!secret || secret.length < 32 || secret === other || !snowflakePattern.test(guild) || guild !== bridgeGuild()) return false;
  if (!header?.startsWith("Bearer ") || header.length > 1024) return false;
  return timingSafeEqual(digest(header.slice(7)), digest(secret));
}

function digest(value: string) { return createHash("sha256").update(value).digest(); }
function codeDigest(value: string) { return digest(value).toString("hex"); }

export function linkSettings(input: unknown): LinkSettings {
  if (typeof input !== "object" || !input || Array.isArray(input)) throw new PluginError(400, "Ungültige Einstellungen.");
  const { ttl, staffRoles, sync, mappings } = input as Record<string, unknown>;
  if (typeof ttl !== "number" || !Number.isInteger(ttl) || ttl < 60 || ttl > 600 || typeof sync !== "boolean"
    || !Array.isArray(staffRoles) || staffRoles.length > 20 || staffRoles.some(value => typeof value !== "string" || !snowflakePattern.test(value))
    || !Array.isArray(mappings) || mappings.length > 30 || mappings.some(value => !value || typeof value.group !== "string"
      || !groupPattern.test(value.group) || typeof value.role !== "string" || !snowflakePattern.test(value.role))) {
    throw new PluginError(400, "Prüfe Ablaufzeit, Rollen-IDs und LuckPerms-Zuordnungen.");
  }
  if (new Set(mappings.map(({ group }) => group)).size !== mappings.length) throw new PluginError(400, "Eine LuckPerms-Gruppe darf nur einmal zugeordnet werden.");
  if (sync && !mappings.length) throw new PluginError(400, "Lege mindestens eine Rollenzuordnung fest.");
  return { ttl, sync, mappings: mappings.map(({ group, role }) => ({ group, role })), staffRoles: [...new Set(staffRoles)] };
}

export async function activeLinks(guildId: string) {
  if (guildId !== bridgeGuild() || (process.env.MINECRAFT_LINK_GAME_TOKEN?.length ?? 0) < 32) return null;
  const row = await getGuildPlugin(guildId, MINECRAFT_LINKS_PLUGIN);
  return row?.enabled ? linkSettings(JSON.parse(row.config)) : null;
}

async function requireEnabled(tx: Prisma.TransactionClient, guildId: string) {
  const plugin = await tx.guildPlugin.findUnique({ where: { guildId_pluginId: { guildId, pluginId: MINECRAFT_LINKS_PLUGIN } } });
  if (!plugin?.enabled) throw new PluginError(404, "Die Minecraft-Anbindung ist deaktiviert.");
}

export async function issueCode(guildId: string, uuid: string, name: string, ttl: number) {
  const code = randomBytes(8).toString("hex").toUpperCase();
  const now = new Date(), expiresAt = new Date(now.getTime() + ttl * 1000);
  await pluginDb.$transaction(async tx => {
    await requireEnabled(tx, guildId);
    const key = { guildId_uuid: { guildId, uuid } };
    if (await tx.minecraftLink.findUnique({ where: key })) throw new PluginError(409, "Dein Konto ist bereits verknüpft.");
    const previous = await tx.minecraftLinkCode.findUnique({ where: key });
    if (previous && now.getTime() - previous.createdAt.getTime() < 10_000) throw new PluginError(429, "Warte kurz, bevor du einen neuen Code anforderst.");
    await tx.minecraftLinkCode.deleteMany({ where: { guildId, expiresAt: { lte: now } } });
    await tx.minecraftLinkCode.upsert({ where: key, create: { guildId, uuid, name, digest: codeDigest(code), expiresAt },
      update: { name, digest: codeDigest(code), createdAt: now, expiresAt } });
  });
  return code;
}

export async function redeemCode(guildId: string, supplied: string, discordId: string, discordName: string) {
  const code = supplied.trim().toUpperCase();
  if (!codePattern.test(code)) throw new PluginError(400, "Der Code ist ungültig oder abgelaufen.");
  try {
    return await pluginDb.$transaction(async tx => {
      await requireEnabled(tx, guildId);
      const digest = codeDigest(code), now = new Date();
      const challenge = await tx.minecraftLinkCode.findUnique({ where: { guildId_digest: { guildId, digest } } });
      if (!challenge || challenge.expiresAt <= now || !(await tx.minecraftLinkCode.deleteMany({
        where: { guildId, digest, expiresAt: { gt: now } },
      })).count) throw new PluginError(400, "Der Code ist ungültig oder abgelaufen.");
      const { uuid, name } = challenge;
      const link = await tx.minecraftLink.create({ data: { guildId, uuid, name, nameKey: name.toLowerCase(), discordId,
        discordName, discordKey: discordName.toLowerCase() }, select: display });
      await tx.minecraftLinkAudit.create({ data: { guildId, uuid, discordId, actor: `discord:${discordId}`, action: "link" } });
      return link;
    });
  } catch (error) {
    if ((error as { code?: string })?.code === "P2002") throw new PluginError(409, "Eines der Konten ist bereits verknüpft.");
    throw error;
  }
}

export async function unlinkAccount(guildId: string, identity: { uuid: string } | { discordId: string }, actor: string, admin = false) {
  return pluginDb.$transaction(async tx => {
    const link = await tx.minecraftLink.findFirst({ where: { guildId, ...identity }, select: display });
    if (!link) {
      if ("uuid" in identity) await tx.minecraftLinkCode.deleteMany({ where: { guildId, uuid: identity.uuid } });
      return false;
    }
    await tx.minecraftLink.delete({ where: { guildId_uuid: { guildId, uuid: link.uuid } } });
    await tx.minecraftLinkCode.deleteMany({ where: { guildId, uuid: link.uuid } });
    await tx.minecraftLinkAudit.create({ data: { guildId, uuid: link.uuid, discordId: link.discordId, actor, action: admin ? "admin-unlink" : "unlink" } });
    return true;
  });
}

export function links(guildId: string, input: string, page = 1) {
  const query = input.trim().toLowerCase().slice(0, 40);
  let filter: Prisma.MinecraftLinkWhereInput = {};
  if (query) filter = { OR: [ { uuid: query }, { discordId: query }, { nameKey: { contains: query } }, { discordKey: { contains: query } } ] };
  return pluginDb.minecraftLink.findMany({ where: { guildId, ...filter }, select: display,
    orderBy: [{ nameKey: "asc" }, { uuid: "asc" }], skip: (page - 1) * 10, take: 11 });
}

export function ownLink(guildId: string, discordId: string) {
  return pluginDb.minecraftLink.findUnique({ where: { guildId_discordId: { guildId, discordId } }, select: display });
}

export function validIdentity(uuid: unknown, name: unknown): uuid is string {
  return typeof uuid === "string" && uuidPattern.test(uuid) && typeof name === "string" && namePattern.test(name);
}
