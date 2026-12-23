import { Router } from "express";
import { pluginDb, PluginError } from "../services/pluginService";
import { activeLinks, bridgeAuthorized, issueCode, links, ownLink, snowflakePattern, unlinkAccount,
  uuidPattern, validIdentity } from "../services/minecraftLinks";

const router = Router();
router.post("/:guildId/:scope/:action", (req, res) => {
  const { guildId, scope, action } = req.params;
  const { body = {} } = req;
  res.set("Cache-Control", "no-store");
  if ((scope !== "game" && scope !== "portal") || !bridgeAuthorized(guildId, req.get("authorization"), scope === "game" ? "GAME" : "PORTAL")) {
    res.sendStatus(401);
    return;
  }
  void (async () => {
    const config = await activeLinks(guildId);
    if (!config) throw new PluginError(409, "Minecraft-Anbindung ist deaktiviert.");
    if (action === "lookup") {
      const page = body.page ?? 1;
      if (typeof body.query !== "string" || body.query.length > 40 || !Number.isInteger(page) || page < 1 || page > 10000) {
        throw new PluginError(400, "Ungültige Suche.");
      }
      const rows = await links(guildId, body.query, page);
      return res.json({ rows: rows.slice(0, 10), more: rows.length > 10 });
    }
    if (scope === "portal") {
      if (action !== "own" || typeof body.discordId !== "string" || !snowflakePattern.test(body.discordId)) {
        throw new PluginError(400, "Ungültige Abfrage.");
      }
      return res.json({ link: await ownLink(guildId, body.discordId) });
    }
    switch (action) {
      case "code": {
        if (!validIdentity(body.uuid, body.name)) throw new PluginError(400, "Ungültiges Minecraft-Konto.");
        return res.json({ code: await issueCode(guildId, body.uuid, body.name, config.ttl), ttl: config.ttl });
      }
      case "unlink": {
        if (typeof body.uuid !== "string" || !uuidPattern.test(body.uuid) || typeof body.actor !== "string"
          || !(body.actor === "console" || uuidPattern.test(body.actor))) throw new PluginError(400, "Ungültiger Auftrag.");
        return res.json({ removed: await unlinkAccount(guildId, { uuid: body.uuid }, `minecraft:${body.actor}`, body.uuid !== body.actor) });
      }
      case "targets": {
        const after = body.after;
        if (after != null && (typeof after !== "string" || !uuidPattern.test(after))) throw new PluginError(400, "Ungültige Seite.");
        const targets = await pluginDb.minecraftLink.findMany({ where: { guildId, ...(after ? { uuid: { gt: after } } : {}) },
          orderBy: { uuid: "asc" }, take: 50, select: { uuid: true, linkedAt: true } });
        return res.json({ targets, sync: config.sync });
      }
      case "ranks": {
        if (!Array.isArray(body.players) || body.players.length > 50) throw new PluginError(400, "Ungültige Rangdaten.");
        const observations = (body.players as unknown[]).map((entry) => {
          const row = entry as { uuid: string; linkedAt: string; name?: string; groups: string[] };
          if (!row || typeof row.uuid !== "string" || !uuidPattern.test(row.uuid) || typeof row.linkedAt !== "string"
            || !Number.isFinite(Date.parse(row.linkedAt)) || (row.name != null && !validIdentity(row.uuid, row.name))
            || !Array.isArray(row.groups) || row.groups.length > 100 || row.groups.some(group => typeof group !== "string" || !/^[a-z0-9_-]{1,50}$/.test(group))) {
            throw new PluginError(400, "Ungültige Rangdaten.");
          }
          return row;
        });
        if (config.sync) await pluginDb.$transaction(observations.map(row => pluginDb.minecraftLink.updateMany({
          where: { guildId, uuid: row.uuid, linkedAt: new Date(row.linkedAt) }, data: {
            ...(row.name ? { name: row.name, nameKey: row.name.toLowerCase() } : {}), groupsJson: JSON.stringify(row.groups), observedAt: new Date(),
          },
        }))); else if (observations.some(row => row.name)) await pluginDb.$transaction(observations.filter(row => row.name).map(row =>
          pluginDb.minecraftLink.updateMany({ where: { guildId, uuid: row.uuid, linkedAt: new Date(row.linkedAt) },
            data: { name: row.name!, nameKey: row.name!.toLowerCase() } })));
        return res.sendStatus(204);
      }
      default: return res.sendStatus(404);
    }
  })().catch(error => {
    if (error instanceof PluginError) res.status(error.status).json({ error: error.message });
    else {
      console.warn("[Minecraft links] Request failed.");
      res.status(503).json({ error: "Minecraft-Anbindung vorübergehend nicht verfügbar." });
    }
  });
});

export default router;
