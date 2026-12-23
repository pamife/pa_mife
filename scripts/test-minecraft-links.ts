import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, unlinkSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Guild } from "discord.js";

async function main() {
  const temp = mkdtempSync(join(tmpdir(), "minecraft-links-"));
  const guild = "100000000000000001", user = "200000000000000002", other = "200000000000000003";
  const managed = "300000000000000004", existing = "300000000000000005";
  const game = "test-game-credential-0123456789-abcdefgh", portal = "test-portal-credential-0123456789-abcdefgh";
  process.env.DATABASE_URL = "file:" + join(temp, "test.db");
  process.env.MINECRAFT_LINK_GUILD_ID = guild;
  process.env.MINECRAFT_LINK_GAME_TOKEN = game;
  process.env.MINECRAFT_LINK_PORTAL_TOKEN = portal;
  const { default: routes } = await import("../src/backend/routes/minecraftLinks");
  const { pluginDb } = await import("../src/backend/services/pluginService");
  const { redeemCode, linkSettings } = await import("../src/backend/services/minecraftLinks");
  const { syncMinecraftRoles } = await import("../src/backend/services/minecraftRoles");
  const { LinkAttemptLimit } = await import("../src/backend/bot/minecraftLinkHandler");
  const app = express();
  app.use(express.json(), routes);
  const server = app.listen(0, "127.0.0.1");
  if (!server.listening) await new Promise<void>(resolve => server.once("listening", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = (path: string, value: unknown, key = game, id = guild) => fetch(`${origin}/${id}/${path}`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, body: JSON.stringify(value),
  });
  try {
    for (const migration of ["20261119000000_guild_plugins", "20261223010000_minecraft_links"]) {
      const sql = readFileSync(join(__dirname, `../prisma/migrations/${migration}/migration.sql`), "utf8");
      for (const statement of sql.split(";").map(value => value.trim()).filter(Boolean)) await pluginDb.$executeRawUnsafe(statement);
    }
    const config = { ttl: 300, sync: true, staffRoles: [], mappings: [{ group: "member", role: managed }, { group: "veteran", role: existing }] };
    assert.throws(() => linkSettings({ ...config, ttl: 0 }));
    await pluginDb.guildPlugin.create({ data: { guildId: guild, pluginId: "minecraft-links", enabled: true, config: JSON.stringify(config) } });
    const uuid = randomUUID(), next = randomUUID();
    const body = { uuid, name: "FixturePlayer" };
    assert.equal((await call("game/code", body, portal)).status, 401);
    assert.equal((await call("portal/own", { discordId: user }, game)).status, 401);
    assert.equal((await call("game/code", body, game, other)).status, 401);
    const code = (await (await call("game/code", body)).json()).code;
    assert.match(code, /^[0-9A-F]{16}$/);
    assert.equal((await call("game/code", body)).status, 429);
    assert.notEqual((await pluginDb.minecraftLinkCode.findFirstOrThrow()).digest, code);
    const attempts = await Promise.allSettled([redeemCode(guild, code, user, "fixture-discord"), redeemCode(guild, code, other, "other")]);
    assert.equal(attempts.filter(result => result.status === "fulfilled").length, 1);
    const link = await pluginDb.minecraftLink.findFirstOrThrow();
    await assert.rejects(redeemCode(guild, code, other, "other"));
    const expired = (await (await call("game/code", { uuid: next, name: "ExpiredPlayer" })).json()).code;
    await pluginDb.minecraftLinkCode.update({ where: { guildId_uuid: { guildId: guild, uuid: next } }, data: { expiresAt: new Date(0) } });
    await assert.rejects(redeemCode(guild, expired, other, "other"));
    const limits = new LinkAttemptLimit();
    for (let i=0; i<5; i++) assert.ok(limits.allow(user, 1));
    assert.ok(!limits.allow(user, 2));
    assert.ok(limits.allow(user, 61_000));
    const own = (await (await call("portal/own", { discordId: link.discordId }, portal)).json()).link;
    assert.equal(own.uuid, uuid);
    assert.equal((await (await call("portal/lookup", { query: "fixtureplayer" }, portal)).json()).rows[0].uuid, uuid);
    assert.equal((await (await call("game/lookup", { query: link.discordId })).json()).rows.length, 1);
    assert.equal((await call("game/ranks", { players: [{ uuid, linkedAt: link.linkedAt.toISOString(), groups: ["member", "veteran"] }] })).status, 204);
    const mutations: string[] = [];
    let fakeGuild: Guild;
    const role = (id: string) => ({ id, managed: false, editable: true, guild: fakeGuild, permissions: { has: () => false } });
    const current = new Map<string, unknown>();
    fakeGuild = { id: guild, available: true, roles: { fetch: async () => new Map([[managed, role(managed)], [existing, role(existing)]]) },
      members: { fetch: async () => ({ roles: { cache: current,
        add: async (id: string) => { mutations.push(`add:${id}`); current.set(id, role(id)); },
        remove: async (id: string) => { mutations.push(`remove:${id}`); current.delete(id); },
      } }) } } as unknown as Guild;
    current.set(existing, role(existing));
    process.env.MINECRAFT_LINK_ROLE_WRITES = "false";
    await syncMinecraftRoles(fakeGuild);
    assert.deepEqual(mutations, []);
    process.env.MINECRAFT_LINK_ROLE_WRITES = "true";
    await syncMinecraftRoles(fakeGuild);
    assert.deepEqual(mutations, [`add:${managed}`]);
    assert.equal((await (await call("game/unlink", { uuid, actor: "console" })).json()).removed, true);
    await syncMinecraftRoles(fakeGuild);
    assert.deepEqual(mutations, [`add:${managed}`, `remove:${managed}`]);
    assert.ok(current.has(existing));
    assert.equal(await pluginDb.minecraftLinkAudit.count({ where: { action: "admin-unlink" } }), 1);
    await pluginDb.guildPlugin.updateMany({ where: { guildId: guild }, data: { enabled: false } });
    assert.equal((await call("game/code", body)).status, 409);
    assert.equal((await call("portal/own", { discordId: user }, portal)).status, 409);
    console.log("Minecraft links: bridge isolation, code expiry and replay, lookup, audit and role reconciliation passed.");
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pluginDb.$disconnect();
    for (const file of readdirSync(temp)) unlinkSync(join(temp,file));
    rmdirSync(temp);
  }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
