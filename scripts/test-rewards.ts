import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ChannelType, Events, MessageFlags, PermissionFlagsBits, type Client, type Guild } from "discord.js";

const guildId = "100000000000000001", channelId = "100000000000000002", messageId = "100000000000000003";
const roleA = "100000000000000004", roleB = "100000000000000005", requiredRole = "100000000000000006";
const admin = "100000000000000007", alice = "100000000000000008", bob = "100000000000000009";
const carol = "100000000000000010", david = "100000000000000011";

function discordFixture() {
  const roles = new Map([roleA, roleB, requiredRole].map(id => [id, { id, managed: false, position: 1 }]));
  const highest = { comparePositionTo: (role: { position: number }) => 5 - role.position };
  const members = new Map<string, Set<string>>();
  const getRoles = (id: string) => {
    if (!members.has(id)) members.set(id, new Set([requiredRole]));
    return members.get(id)!;
  };
  const calls: string[] = [];
  const edits: { payload: any; id: string }[] = [];
  const sends: any[] = [];
  const settings = { fail: "", manageRoles: true };
  const channel = {
    type: ChannelType.GuildText, permissionsFor: () => ({ has: () => true }),
    send: async (payload: any) => { sends.push(payload); return { id: messageId, delete: async () => {} }; },
    messages: { edit: async (id: string, payload: any) => { edits.push({ id, payload }); } },
  };
  const guild = {
    id: guildId, ownerId: admin, available: true, roles: { fetch: async () => roles },
    channels: { fetch: async () => channel },
    members: {
      fetchMe: async () => ({ permissions: { has: () => settings.manageRoles }, roles: { highest } }),
      fetch: async ({ user }: { user: string }) => ({
        roles: {
          cache: getRoles(user), highest,
          add: async (role: string) => {
            calls.push(`${user}:${role}`);
            if (role === settings.fail) throw new Error("Mock Discord role write failure");
            getRoles(user).add(role);
          },
        },
      }),
    },
  } as unknown as Guild;
  const client = Object.assign(new EventEmitter(), { guilds: { cache: new Map([[guildId, guild]]) }, isReady: () => true });
  return { guild, client, calls, sends, edits, roles, settings, getRoles };
}

async function recover() {
  const { pluginDb: db } = await import("../src/backend/services/pluginService");
  const { recoverClaims } = await import("../src/backend/services/rewards/claims");
  const fixture = discordFixture();
  try {
    // The first Discord PUT reached its destination just before the original process stopped.
    fixture.getRoles(alice).add(roleA);
    await recoverClaims(fixture.guild);
    assert.deepEqual(fixture.calls, [`${alice}:${roleB}`]);
    assert.equal(await db.rewardClaim.count({ where: { campaignId: "restart", claimedAt: { not: null } } }), 1);
    await recoverClaims(fixture.guild);
    assert.equal(fixture.calls.length, 1);
  } finally { await db.$disconnect(); }
}

async function main() {
  const dir = mkdtempSync(join(tmpdir(), "guildpilot-rewards-"));
  const database = join(dir, "test.db");
  writeFileSync(database, "");
  process.env.DATABASE_URL = "file:" + database.replaceAll("\\", "/");
  const { pluginDb: db } = await import("../src/backend/services/pluginService");
  const { activateRewards, changeCampaign, claimCounts, claimsCsv, claimsPage, createCampaign, getCampaign, parseUtc,
    resetClaim } = await import("../src/backend/services/rewards/campaigns");
  const { deliverClaim, reserveClaim } = await import("../src/backend/services/rewards/claims");
  const { announcement, publishReward } = await import("../src/backend/services/rewards/announcements");
  const { setupRewards, rewardCommand } = await import("../src/backend/bot/rewardHandler");
  const fixture = discordFixture();
  const client = fixture.client as unknown as Client;
  const key = (id: string) => ({ guildId, id });
  const request = (id: string, userId: string) => ({ ...key(id), userId, channelId, messageId });
  const create = (id: string) => createCampaign(key(id), admin, { name: id, title: "Test reward", description: "Test event announcement." });
  const rules = { rewardRoles: JSON.stringify([roleA, roleB]), requiredRoles: JSON.stringify([requiredRole]) };
  const configure = async (id: string, change = {}) => changeCampaign(await create(id), admin, "RULES_UPDATED", { ...rules, ...change });
  const publish = (row: Parameters<typeof publishReward>[1]) => publishReward(fixture.guild, row, admin, channelId);
  const claim = async (id: string, user: string) => deliverClaim(fixture.guild, await reserveClaim(request(id, user)));
  const component = (payload: ReturnType<typeof announcement>) => payload.components[0].toJSON().components.at(-1) as {
    components: { custom_id: string; disabled: boolean }[];
  };
  try {
    execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { stdio: "inherit" });
    assert.equal(rewardCommand.toJSON().name, "rewards");
    await assert.rejects(create("disabled"), /disabled/);
    await activateRewards(guildId, admin, true);
    assert.throws(() => parseUtc("2027-02-29 12:00"), /UTC/);
    assert.equal(parseUtc("2028-02-29 12:00")?.toISOString(), "2028-02-29T12:00:00.000Z");
    const draft = await configure("limited", { claimLimit: 1 });
    assert.equal(fixture.sends.length, 0);
    const limited = await publish(draft);
    assert.equal(limited.status, "active");
    assert.equal(fixture.sends[0].flags, MessageFlags.IsComponentsV2);
    assert.equal(component(fixture.sends[0]).components[0].disabled, true);
    assert.equal(component(announcement(limited, new Date(), true, 0)).components[0].custom_id, "rw:claim:limited");
    await assert.rejects(reserveClaim({ ...request("limited", alice), messageId: "wrong-post" }), /no longer available/);
    const race = await Promise.allSettled([alice, alice, bob, carol, david].map(user => claim("limited", user)));
    assert.equal(race.filter(result => result.status === "fulfilled").length, 1);
    for (const result of race) if (result.status === "rejected") assert.match(String(result.reason), /already|places/);
    assert.equal(fixture.calls.length, 2);
    const [winner] = await claimsPage(limited, 10);
    await assert.rejects(claim("limited", winner.userId), /already claimed/);
    await resetClaim(limited, admin, winner.userId);
    assert.equal(fixture.getRoles(winner.userId).has(roleA), true);
    await claim("limited", winner.userId);
    assert.deepEqual(await claimCounts(limited), { active: 1, pending: 0, reset: 1, failed: 0 });
    const [latest] = await claimsPage(limited, 1);
    const nextPage = await claimsPage(limited, 1, latest.id);
    assert.equal(nextPage.length, 1);
    assert.ok(nextPage[0].resetAt);
    assert.match(claimsCsv(nextPage), /user_id,reserved_at_utc,claimed_at_utc,failed_at_utc,reset_at_utc,reward_role_ids\r\n/);

    const failure = await publish(await configure("failure", { claimLimit: 1 }));
    fixture.getRoles(carol).delete(requiredRole);
    await assert.rejects(claim("failure", carol), /required roles/);
    fixture.getRoles(carol).add(requiredRole);
    fixture.settings.manageRoles = false;
    await assert.rejects(claim("failure", carol), /Manage Roles/);
    fixture.settings.manageRoles = true;
    fixture.roles.get(roleA)!.position = 10;
    await assert.rejects(claim("failure", carol), /too high/);
    fixture.roles.get(roleA)!.position = 1;
    fixture.getRoles(carol).delete(roleA); fixture.getRoles(carol).delete(roleB);
    fixture.settings.fail = roleB;
    await assert.rejects(claim("failure", carol), /could not give you every reward role/);
    assert.deepEqual(await claimCounts(failure), { active: 0, pending: 0, reset: 0, failed: 4 });
    assert.ok(fixture.getRoles(carol).has(roleA));
    fixture.settings.fail = "";
    await claim("failure", carol);

    const first = new Date(Date.now() + 60_000), last = new Date(first.getTime() + 60_000);
    const timed = await publish(await configure("timed", { startsAt: first, endsAt: last }));
    await assert.rejects(reserveClaim(request(timed.id, bob), () => new Date(first.getTime() - 1)), /not started/);
    await assert.rejects(reserveClaim(request(timed.id, bob), () => last), /ended/);
    const onTime = await reserveClaim(request(timed.id, bob), () => first);
    await deliverClaim(fixture.guild, onTime);
    assert.equal(component(announcement(timed, last, true, 0)).components[0].disabled, true);
    const paused = await changeCampaign(timed, admin, "PAUSED", { status: "paused" });
    await assert.rejects(reserveClaim(request(timed.id, david), () => first), /not open/);
    await changeCampaign(paused, admin, "RESUMED", { status: "active" });
    await assert.rejects(changeCampaign(paused, admin, "ENDED", { status: "ended" }), /changed/);
    const copy = await createCampaign(key("copy"), admin, { name: "Copy", title: timed.title, description: timed.description }, timed);
    assert.deepEqual([copy.startsAt, copy.endsAt, copy.messageId, copy.status, copy.rewardRoles], [null, null, null, "draft", timed.rewardRoles]);

    await publish(await configure("restart"));
    await reserveClaim(request("restart", alice));
    await db.$disconnect();
    execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", __filename, "--recover"], { stdio: "inherit" });
    await assert.rejects(claim("restart", alice), /already claimed/);

    const expiring = await publish(await configure("scheduler", { endsAt: new Date(Date.now() + 1300) }));
    setupRewards(client);
    fixture.client.emit(Events.ClientReady);
    let ended = await getCampaign(expiring);
    for (let attempt = 0; ended.status !== "ended" && attempt < 75; attempt++) {
      await delay(50);
      ended = await getCampaign(expiring);
    }
    assert.equal(ended.status, "ended");
    assert.ok(fixture.edits.some(edit => component(edit.payload).components[0].custom_id === "rw:claim:scheduler" &&
      component(edit.payload).components[0].disabled));

    const handle = fixture.client.listeners(Events.InteractionCreate)[0];
    let response: string | undefined;
    await handle({
      inCachedGuild: () => true, isChatInputCommand: () => false, isButton: () => true,
      guild: fixture.guild, guildId, channelId, message: { id: messageId }, user: { id: david },
      customId: "rw:claim:restart",
      deferReply: async ({ flags }: { flags: number }) => { assert.equal(flags, MessageFlags.Ephemeral); },
      editReply: async ({ content }: { content: string }) => { response = content; },
    });
    assert.match(response ?? "", /claimed the reward/);
    for (const action of ["new", "text", "appearance", "rules", "publish", "duplicate", "reset"]) {
      let modal;
      await handle({
        inCachedGuild: () => true, isChatInputCommand: () => false, isButton: () => true,
        isModalSubmit: () => false, isStringSelectMenu: () => false,
        memberPermissions: { has: (permission: bigint) => permission === PermissionFlagsBits.Administrator },
        guildId, customId: `rw:admin:${action}:${action === "new" ? "" : "copy"}:`,
        showModal: async (value: { toJSON: () => unknown }) => { modal = value.toJSON(); },
      });
      assert.ok(modal, action);
    }
    await handle({
      inCachedGuild: () => true, isChatInputCommand: () => false, isButton: () => true,
      isModalSubmit: () => false, memberPermissions: { has: () => false }, guildId, customId: "rw:admin:new::",
      reply: async (reply: { content: string; flags: number }) => {
        assert.match(reply.content, /administrators/); assert.equal(reply.flags, MessageFlags.Ephemeral);
      },
    });
    await activateRewards(guildId, admin, false);
    await assert.rejects(claim("restart", bob), /disabled/);
    for (let attempt = 0; attempt < 75; attempt++) {
      if (!await db.rewardCampaign.count({ where: { refreshAt: { lte: new Date() } } })) break;
      await delay(50);
    }
    assert.equal(await db.rewardCampaign.count({ where: { refreshAt: { lte: new Date() } } }), 0);
    assert.equal(await db.auditLog.count({ where: { guildId, action: "REWARDS_CLAIM_RESET" } }), 1);
    assert.equal(await db.auditLog.count({ where: { guildId, action: "REWARDS_PUBLISHED" } }), 5);
    assert.deepEqual(await db.$queryRawUnsafe("PRAGMA foreign_key_check"), []);
    console.log("Reward campaign, concurrency, restart recovery, deadlines, role failures, admin controls and audit checks passed.");
  } finally {
    fixture.client.emit("invalidated");
    await db.$disconnect();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

(process.argv.includes("--recover") ? recover() : main()).catch(error => { console.error(error); process.exitCode = 1; });
