import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { ChannelType, Collection, DiscordAPIError, GatewayIntentBits, IntentsBitField } from "discord.js";
import { authorized, parse, summarize, type SourceMessage } from "../src/backend/services/punishmentCases/events";
import { loadConfig } from "../src/backend/services/punishmentCases/config";

const config = loadConfig({
  PUNISHMENT_CASES_ENABLED: "true",
  PUNISHMENT_CASES_CONFIG: JSON.stringify({
    guildId: "100000000000000001", sourceId: "200000000000000002", forumId: "300000000000000003",
    webhookIds: ["400000000000000004"], roleIds: [], lookupLimit: 0,
    tags: { ban: "500000000000000001", mute: "500000000000000002", active: "500000000000000003",
      expired: "500000000000000004", revoked: "500000000000000005", replaced: "500000000000000006", evidence: "500000000000000007" },
  }),
})!;
const base = 1_798_000_000_000;
const epoch = (delta: number) => base + delta * 1000;
const stamp = (delta: number) => `<t:${epoch(delta) / 1000}:F>`;

function fixture(title: string, id: string, delta: number, extra: Record<string, string> = {}, components = false): SourceMessage {
  const values = { Player: "ItzJ_-test", Moderator: "Original_mod", "Punishment ID": id, Timestamp: stamp(delta), ...extra };
  return {
    guildId: config.guildId, channelId: config.sourceId, webhookId: config.webhookIds[0], author: { id: "webhook" },
    id: String(800000000000000000n + BigInt(delta)), createdTimestamp: epoch(delta), editedTimestamp: null,
    embeds: components ? [] : [{ title, description: null, fields: Object.entries(values).map(([name, value]) => ({ name, value })) }],
    components: components ? [{ type: 17, components: [
      { type: 10, content: "## " + title }, { type: 14 },
      { type: 9, components: [{ type: 10, content: "**Player** · ItzJ\\_\\-test" }], accessory: { type: 11 } },
      { type: 10, content: Object.entries(values).filter(([key]) => key !== "Player").map(([key, value]) => `**${key}** · ${value}`).join("\n") },
    ] }] : [],
    attachments: new Map(),
  };
}
const event = (...args: Parameters<typeof fixture>) => {
  const parsed = parse(fixture(...args));
  assert.equal(parsed.events.length, 1, JSON.stringify(parsed));
  return parsed.events[0];
};

async function main() {
  const temp = mkdtempSync(join(tmpdir(), "guildpilot-case-test-"));
  const oldDatabase = process.env.DATABASE_URL;
  process.env.DATABASE_URL = "file:" + join(temp, "cases.db");
  const { db, ingest, keyOf } = await import("../src/backend/services/punishmentCases/store");
  const { appliedTags, getChannels, history, synchronize } = await import("../src/backend/services/punishmentCases/delivery");
  const { importScope, importDate, scanImport, stepImport } = await import("../src/backend/services/punishmentCases/backfill");
  try {
    const migration = readFileSync(join(__dirname, "../prisma/migrations/20261222010000_punishment_cases/migration.sql"), "utf8");
    for (const statement of migration.split(";").map(part => part.trim()).filter(Boolean)) await db.$executeRawUnsafe(statement);
    const ban = "BAN-000487";
    const mute = "MUTE-000488";
    const issue = event("⏳ Player temporarily banned", ban, 1, { Duration: "30d", Expires: stamp(200), Reason: "Racism" }, true);
    assert.equal(issue.player, "ItzJ_-test");
    assert.equal(issue.at, epoch(1));
    assert.equal(event("Player banned", ban, 2, { Duration: "Permanent" }).duration, "Permanent");
    assert.equal(event("Player temporarily muted", mute, 3, { Duration: "30d" }).kind, "Mute");
    const permanentMute = event("Player muted", mute, 4, { Duration: "Permanent" });

    const duration = event("Punishment edited", ban, 5, { Moderator: "Editor", Changed: "Duration", Before: "30d", After: "12h", Expires: stamp(50) });
    const reason = event("Punishment edited", ban, 6, { Changed: "Reason", Before: "Racism", After: "X-Ray **text** @everyone <@123>" });
    const staff = event("Strafe bearbeitet", ban, 7, { Changed: "Moderator", After: "New_mod" }, true);
    const added = event("Proof added", ban, 8, { "Total proofs": "4", Evidence: "https://example.test/a" });
    const removed = event("Proof removed", ban, 9, { "Total proofs": "0" }, true);
    const expired = event("Punishment expired", ban, 10, { Moderator: "—" });
    const replaced = event("Punishment replaced", ban, 11, { Reason: "Replaced by BAN-000499" });
    const revoked = event("Player unbanned", ban, 12, { Reason: "Appeal" });
    assert.equal(expired.moderator, undefined);
    assert.equal(replaced.replacement, "BAN-000499");
    assert.equal(event("Punishment replaced", ban, 13, { Reason: "Replaced by newer punishment" }, true).replacement, undefined);
    assert.equal(revoked.action, "revoked");
    assert.equal(event("Voice mute removed", "VOICE_MUTE-000333", 14).action, "revoked");
    assert.equal(event("Player shadow-muted", "SHADOWMUTE-000333", 15).kind, "Shadowmute");
    assert.equal(event("Player warned", "WARN-000333", 16).kind, "Warning");
    assert.equal(summarize([replaced, duration, issue, reason, staff, removed, expired, added]).status, "Replaced");
    const state = summarize([revoked, replaced, duration, issue, reason, staff, removed, expired, added]);
    assert.equal(state.status, "Revoked");
    assert.equal(state.duration, "12h");
    assert.equal(state.count, 0);
    assert.equal(state.issuer, "Original_mod");
    assert.equal(state.moderator, "New_mod");
    assert.equal(state.reason, reason.after);
    assert.equal(state.expires, stamp(50));
    assert.equal(summarize([added]).status, undefined);
    assert.equal(summarize([added]).incomplete, true);

    const description = fixture("Player temporarily banned", ban, 14);
    description.embeds = [{ title: null, fields: [], description: `## Player temporarily banned\n**Player:** gijs_letink\n**Punishment ID**: ${ban}\nTimestamp: 16 December 2026, 20:40\nReason: Cheating: X-ray\nDuration: 30d` }];
    const fromDescription = parse(description).events[0];
    assert.equal(fromDescription.player, "gijs_letink");
    assert.equal(fromDescription.atText, "16 December 2026, 20:40");
    assert.equal(fromDescription.reason, "Cheating: X-ray");
    assert.equal(parse(fixture("Unrecognized", ban, 15)).unknown, 1);
    assert.equal(parse(fixture("Player muted", ban, 16)).malformed, 1);
    assert.equal(parse(fixture("Player banned", "", 16)).malformed, 1);
    assert.equal(authorized(description, config, "bot"), true);
    for (const unauthorized of [{ webhookId: null }, { webhookId: "wrong" }, { channelId: "wrong" }, { guildId: "wrong" },
      { author: { id: "bot" } }]) assert.equal(authorized({ ...description, ...unauthorized }, config, "bot"), false);

    const find = (id = ban) => db.punishmentForumCase.findUniqueOrThrow({ where: keyOf(config, id) });
    await ingest(config, added);
    assert.equal(JSON.parse((await find()).state).incomplete, true);
    const simultaneous = await Promise.all([issue, { ...issue, message: "duplicate" }, staff, duration, reason, permanentMute]
      .map(value => ingest(config, value)));
    assert.deepEqual(simultaneous, ["accepted", "duplicate", "accepted", "accepted", "accepted", "accepted"]);
    assert.equal(await db.punishmentForumCase.count({ where: { playerKey: "itzj_-test" } }), 2);
    assert.equal(JSON.parse((await find()).state).incomplete, false);

    const messages = new Collection<string, any>();
    const threads = new Collection<string, any>();
    const bot = { id: "bot" };
    let creates = 0;
    let sends = 0;
    let archiveCount = 0;
    let failCreate = true;
    let failSend = false;
    const mockMessage = (id: string, payload: any) => ({
      id, author: bot, ...payload,
      async edit(next: any) { Object.assign(this, next); return this; },
    });
    let permission = true;
    const forum = {
      id: config.forumId, type: ChannelType.GuildForum, client: { user: bot },
      availableTags: Object.values(config.tags).map(id => ({ id })),
      permissionsFor: (role: unknown) => ({ has: () => role !== "everyone" && permission }),
      threads: { fetchActive: async () => ({ threads }), fetchArchived: async () => ({ threads }) },
    };
    const sourceMessages = new Collection<string, SourceMessage>();
    sourceMessages.set(description.id, description);
    const source = { type: ChannelType.GuildText, permissionsFor: () => ({ has: () => permission }),
      messages: { fetch: async () => sourceMessages } };
    const guild = { client: { user: bot }, roles: { everyone: "everyone" }, members: { fetchMe: async () => bot },
      channels: { fetch: async (id: string) => id === forum.id ? forum : id === config.sourceId ? source : threads.get(id) } };
    const client = { options: { intents: new IntentsBitField(GatewayIntentBits.MessageContent) }, guilds: { fetch: async () => guild } };
    permission = false;
    await assert.rejects(getChannels(client as never, config), /Source requires/);
    permission = true;
    await assert.rejects(getChannels({ ...client, options: { intents: new IntentsBitField() } } as never, config), /Message Content/);
    const realChannels = await getChannels(client as never, config);
    const channels = { ...realChannels, createPost: async (_forum: unknown, name: string, tags: string[], embed: unknown) => {
      const id = "thread-" + ++creates;
      messages.set(id, mockMessage(id, { embeds: [embed] }));
      const thread = {
        id, name, ownerId: "bot", parentId: forum.id, archived: false, locked: false, appliedTags: tags, client: { user: bot },
        isThread: () => true, fetchStarterMessage: async () => messages.get(id),
        messages: { fetch: async (query: { message?: string }) => query.message ? messages.get(query.message) : messages },
        async send(payload: any) {
          assert.deepEqual(payload.allowedMentions.parse, []);
          assert.equal(payload.enforceNonce, true);
          const output = mockMessage("history-" + ++sends, payload);
          messages.set(output.id, output);
          if (failSend) throw new Error("response lost after send");
          return output;
        },
        async edit(data: any) { Object.assign(this, data); return this; },
        async setArchived(value: boolean) { archiveCount++; this.archived = value; return this; },
      };
      threads.set(id, thread);
      if (failCreate) throw new Error("response lost after creation");
      return thread;
    } } as unknown as typeof realChannels;

    const run = async () => synchronize(channels, config, await find());
    await assert.rejects(run(), /response lost after creation/);
    assert.equal((await find()).sending, true);
    // Drop connections and use a separate Prisma client to confirm the persisted write-ahead marker.
    await db.$disconnect();
    const restarted = new PrismaClient();
    assert.equal((await restarted.punishmentForumCase.findUniqueOrThrow({ where: keyOf(config, ban) })).sending, true);
    await restarted.$disconnect();
    failCreate = false;
    await run();
    assert.equal(creates, 1);
    assert.equal(sends, 4);
    assert.equal((await find()).sync, "synced");
    const thread = threads.get((await find()).threadId!);
    thread.appliedTags.push("manual-review", "manual-appealed");
    thread.archived = true;
    const staffNote = mockMessage("staff-note", { author: { id: "staff" }, content: "Private review", embeds: [] });
    messages.set(staffNote.id, staffNote);

    const correction = { ...duration, after: "6h", revision: duration.revision + 500 };
    assert.equal(await ingest(config, correction), "accepted");
    assert.equal(await ingest(config, duration), "duplicate");
    assert.equal(await ingest(config, { ...correction, id: mute, revision: correction.revision + 1 }), "conflict");
    await run();
    assert.equal(sends, 4);
    assert.equal(thread.archived, true);
    assert.equal(archiveCount, 2);
    assert.equal(messages.get("staff-note").content, "Private review");

    await ingest(config, expired);
    failSend = true;
    await assert.rejects(run(), /response lost after send/);
    assert.equal(sends, 5);
    failSend = false;
    await run();
    assert.equal(sends, 5);
    assert.equal(creates, 1);
    assert.deepEqual(thread.appliedTags, ["manual-review", "manual-appealed", config.tags.expired, config.tags.ban, config.tags.evidence]);
    assert.ok(!JSON.stringify(history(config, reason, "event")).includes("@everyone"));
    assert.deepEqual(appliedTags(config, await find(), ["manual-1", "manual-2", "manual-3", "manual-4", "manual-5"]),
      ["manual-1", "manual-2", "manual-3", "manual-4", "manual-5"]);

    thread.locked = true;
    await assert.rejects(run(), /locked/);
    thread.locked = false;
    threads.delete(thread.id);
    await assert.rejects(run(), /inaccessible/);
    assert.equal(creates, 1);

    // A definitive Discord rejection clears the send marker. A later retry can create the post.
    const rejectedChannels = { ...channels, createPost: async () => {
      throw new DiscordAPIError({ message: "rate limited", code: 0 }, 0, 429, "POST", "https://discord.test", { body: {} });
    } };
    await assert.rejects(synchronize(rejectedChannels, config, await find(mute)), /rate limited/);
    assert.equal((await find(mute)).sending, false);
    await db.$executeRawUnsafe(`CREATE TRIGGER reject_thread_binding BEFORE UPDATE OF threadId ON PunishmentForumCase
      WHEN NEW.punishmentId = 'MUTE-000488' AND NEW.threadId IS NOT NULL
      BEGIN SELECT RAISE(ABORT, 'test database write failure'); END`);
    await assert.rejects(synchronize(channels, config, await find(mute)));
    assert.equal((await find(mute)).threadId, null);
    assert.equal((await find(mute)).sending, true);
    assert.equal(creates, 2);
    await db.$executeRawUnsafe("DROP TRIGGER reject_thread_binding");
    await synchronize(channels, config, await find(mute));
    assert.equal(creates, 2);

    const scope = importScope(config);
    assert.throws(() => importDate("2026-02-31"), /invalid/);
    assert.equal((await scanImport(channels, config, 1)).entries.length, 1);
    await db.punishmentCaseImport.create({ data: { scope, phase: "running", entries: JSON.stringify([issue, removed, revoked]) } });
    const rethrow = (error: unknown) => { throw error; };
    await stepImport(config, rethrow);
    await db.punishmentCaseImport.update({ where: { scope }, data: { phase: "paused" } });
    await db.$disconnect();
    await stepImport(config, rethrow);
    assert.equal((await db.punishmentCaseImport.findUniqueOrThrow({ where: { scope } })).cursor, 1);
    await db.punishmentCaseImport.update({ where: { scope }, data: { phase: "running" } });
    await stepImport(config, rethrow);
    await stepImport(config, rethrow);
    const completed = await db.punishmentCaseImport.findUniqueOrThrow({ where: { scope } });
    assert.equal(completed.phase, "complete");
    assert.equal(completed.duplicates, 1);
    assert.equal(completed.accepted, 2);
    assert.equal(completed.failures, 0);
    console.log("Punishment case parser, persistence, synchronization and import tests passed.");
  } finally {
    await db.$disconnect();
    if (oldDatabase === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = oldDatabase;
    rmSync(temp, { recursive: true, force: true });
  }
}

void main().catch(error => { console.error(error); process.exitCode = 1; });
