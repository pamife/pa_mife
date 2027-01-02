import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChannelType, Client, DiscordAPIError, Events, MessageFlags, PermissionFlagsBits, PermissionsBitField } from "discord.js";
import { codeEmojis, diffLines, diffRules, RulesContent, rulesDefaults, rulesLimits, rulesPublishError } from "../src/types/rules";
import { RULES_PLUGIN } from "../src/types/plugins";

const guildId = "100000000000000001", rulesChannel = "100000000000000002", newsChannel = "100000000000000003";
const author = { id: "100000000000000004", username: "Admin" };
const apiError = (code: number, status: number) =>
  new DiscordAPIError({ code, message: "Test" }, code, status, "POST", "https://discord.com/api", { files: undefined, body: undefined });
const section = (number: number, label: string, content: string) =>
  ({ id: number.toString(16).padStart(16, "0"), label, emoji: "💬", style: 2 as const, content });

/** Counts nested components the way Discord's 40-component limit does. */
function count(value: any): number {
  return (value.components ?? []).reduce((sum: number, child: any) => sum + 1 + count(child), 0);
}
function textLength(value: any): number {
  return (value.content?.length ?? 0) + (value.components ?? []).reduce((sum: number, child: any) => sum + textLength(child), 0);
}
function withinLimits(message: any) {
  assert.ok(count(message) <= 40, `components: ${count(message)}`);
  assert.ok(textLength(message) <= 4000, `text: ${textLength(message)}`);
}

async function exercise() {
  const { pluginDb: db, saveGuildPlugin } = await import("../src/backend/services/pluginService");
  const { buildRuleChangeMessages, buildRuleSection, buildRulesMessage } = await import("../src/backend/bot/rulesComponents");
  const { setupRules } = await import("../src/backend/bot/rulesHandler");
  const { parseRules } = await import("../src/backend/services/rulesValidation");
  const { cleanUpRuleChanges, getRules, listRuleChanges, publishRules, saveRulesDraft } = await import("../src/backend/services/rulesService");

  assert.deepEqual(diffLines(["a", "b", "c", "d", "e"], ["a", "b", "c", "x", "e"]).map(({ kind, text }) => `${kind}:${text}`),
    ["gap:…", "same:c", "del:d", "add:x", "same:e"]);

  for (const [input, expected] of [
    ["📜 Rules ⚠️ 1️⃣ 👨‍👩‍👧 👍🏽 🇩🇪", "`📜` Rules `⚠️` `1️⃣` `👨‍👩‍👧` `👍🏽` `🇩🇪`"], ["📜🎉", "`📜🎉`"], ["`📜` x ```🎉```", "`📜` x ```🎉```"],
    ["1. No spam #2 * © <:pepe:123456789012345678>", "1. No spam #2 * © <:pepe:123456789012345678>"],
  ]) assert.equal(codeEmojis(input), expected);
  const emojiRules = { ...rulesDefaults, channelId: rulesChannel, sections: [section(1, "Chat", "📜 ".repeat(1100))] };
  assert.match(rulesPublishError(emojiRules) ?? "", /zu lang/);

  // Discord limits at maximum size.
  const big: RulesContent = { ...rulesDefaults, title: "T".repeat(rulesLimits.title), intro: "i".repeat(rulesLimits.intro),
    footer: "f".repeat(rulesLimits.footer), banner: "https://example.com/a.png",
    sections: Array.from({ length: rulesLimits.sections }, (_, i) => section(i, "L".repeat(80), "`".repeat(rulesLimits.content))) };
  withinLimits(buildRulesMessage(big));
  withinLimits(buildRuleSection(big, big.sections[0], new Date()));
  const options = { url: "https://discord.com", deleteAt: new Date(), readable: (text: string) => text };
  const many = buildRuleChangeMessages(diffRules({ ...big, sections: [] }, big), options);
  assert.equal(many.length, 5);
  many.forEach(withinLimits);
  assert.match(JSON.stringify(many[4]), /more changes/);
  const small = buildRuleChangeMessages(diffRules({ ...big, sections: [] },
    { ...big, sections: big.sections.map((value) => ({ ...value, content: "x" })) }), options);
  small.forEach(withinLimits);

  // Formatting characters disappear unless they are the change itself.
  const change = (before: string, after: string) => JSON.stringify(buildRuleChangeMessages(diffRules(
    { ...big, sections: [section(1, "A", before)] }, { ...big, sections: [section(1, "A", after)] }), options));
  assert.match(change("**§1** Old", "**§1** New"), /- §1 Old.*\+ §1 New/);
  assert.match(change("**§1** Rule", "§1 Rule"), /- \*\*§1\*\* Rule.*\+ §1 Rule/);
  const lines = (word: string) => Array.from({ length: 100 }, (_, i) => `same ${i}\n${word} ${i}`).join("\n");
  const scattered = buildRuleChangeMessages(diffRules({ ...big, sections: [section(1, "L".repeat(80), lines("old"))] },
    { ...big, sections: [section(1, "L".repeat(80), lines("new"))] }), options);
  assert.equal(scattered.length, 5);
  scattered.forEach(withinLimits);

  const content = parseRules({ ...rulesDefaults, channelId: rulesChannel, changeChannelId: newsChannel, deleteAfterMinutes: 60,
    sections: [section(1, "Chat", "Sei nett.\nKein Spam."), section(2, "Voice", "Nicht schreien.")] });
  for (const bad of [{ color: "red" }, { deleteAfterMinutes: -1 }, { banner: "http://example.com" }, { channelId: "1" },
    { sections: [content.sections[0], content.sections[0]] }, { sections: [{ ...content.sections[0], emoji: "ab" }] },
    { sections: [{ ...content.sections[0], style: 5 }] }]) {
    assert.throws(() => parseRules({ ...content, ...bad }), JSON.stringify(bad));
  }

  // Fake Discord.
  const client = new Client({ intents: [] });
  Object.defineProperty(client, "isReady", { value: () => true });
  const messages = new Map<string, { channel: string; body: any }>();
  let next = 200000000000000000n;
  let failSend: ((channel: string) => boolean) | undefined;
  let failDelete = false;
  const channel = (id: string) => ({
    id, guildId, name: id === rulesChannel ? "regeln" : "news", type: ChannelType.GuildText,
    permissionsFor: () => new PermissionsBitField([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]),
    async send(body: any) {
      withinLimits(body);
      if (failSend?.(id)) throw apiError(50035, 400);
      const messageId = String(next++);
      messages.set(messageId, { channel: id, body });
      return { id: messageId };
    },
    messages: {
      async edit(messageId: string, body: any) {
        if (!messages.has(messageId)) throw apiError(10008, 404);
        messages.set(messageId, { channel: id, body });
      },
      async delete(messageId: string) {
        if (failDelete) throw apiError(50001, 403);
        if (!messages.delete(messageId)) throw apiError(10008, 404);
      },
    },
  });
  const channels = new Map([rulesChannel, newsChannel].map((id) => [id, channel(id)]));
  const fetch = async (id: string) => channels.get(id) ?? null;
  Object.defineProperty(client, "channels", { value: { fetch } });
  const guild = { id: guildId, client, channels: { fetch, cache: channels }, roles: { cache: new Map() }, members: { fetchMe: async () => ({}) } } as any;
  const posted = (id: string) => [...messages].filter(([, value]) => value.channel === id);
  const save = async (value: RulesContent) => (await saveRulesDraft(guildId, (await getRules(guildId)).revision, value)).revision;

  // First publication: one message, no change announcement.
  await assert.rejects(publishRules(guild, 0, true, author), /zwischenzeitlich/);
  const first = await save(content);
  await assert.rejects(saveRulesDraft(guildId, 0, content), /zwischenzeitlich/);
  await assert.rejects(publishRules(guild, first + 1, true, author), /zwischenzeitlich/);
  await publishRules(guild, first, true, author);
  assert.equal(posted(rulesChannel).length, 1);
  assert.equal(posted(newsChannel).length, 0);
  const mainId = posted(rulesChannel)[0][0];
  assert.match(JSON.stringify(messages.get(mainId)!.body), /rules:0000000000000001/);

  // Buttons answer privately with the published text.
  setupRules(client);
  async function click(id: string) {
    let reply: any;
    await (client.listeners(Events.InteractionCreate)[0] as any)({ isButton: () => true, guildId, customId: id,
      replied: false, reply: async (value: any) => { reply = value; } });
    return reply;
  }
  const chat = `rules:${content.sections[0].id}`;
  assert.match((await click(chat)).content, /disabled/);
  await saveGuildPlugin(guildId, RULES_PLUGIN, { enabled: true });
  const answer = await click(chat);
  assert.equal(answer.flags, MessageFlags.Ephemeral | MessageFlags.IsComponentsV2);
  assert.match(JSON.stringify(answer), /Kein Spam/);
  assert.match((await click("rules:ffffffffffffffff")).content, /no longer/);
  assert.equal(await click("ticket_open:1"), undefined);

  // A change: same main message, red and green lines, scheduled deletion.
  const changed = { ...content, sections: [section(1, "Chat", `Sei nett.\nKein Spam in <#${newsChannel}>.`), section(3, "Werbung", "Keine ```Werbung```.")] };
  const second = await save(changed);
  assert.match(JSON.stringify(await click(chat)), /Kein Spam\."/, "drafts must stay private");

  // A failed announcement leaves the published rules unchanged and can be retried.
  failSend = (id) => id === newsChannel;
  await assert.rejects(publishRules(guild, second, true, author), /abgelehnt/);
  failSend = undefined;
  assert.match(JSON.stringify(messages.get(mainId)!.body), /Voice/);
  assert.equal(await db.guildRuleChange.count(), 0);

  await publishRules(guild, second, true, author);
  assert.equal(posted(rulesChannel)[0][0], mainId);
  const [[, news]] = posted(newsChannel);
  assert.equal(news.body.flags, MessageFlags.IsComponentsV2);
  assert.deepEqual(news.body.allowedMentions, { parse: [] });
  const text = news.body.components.flatMap((part: any) => part.components ?? [part]).map((part: any) => part.content).join("\n");
  assert.match(text, /### `🟡` Changed · `💬` Chat\n\*\*`🔴` Removed\*\*\n```diff\n- Kein Spam\.\n```\n\*\*`🟢` Added\*\*\n```diff\n\+ Kein Spam in #news\.\n```/);
  assert.match(text, /Added · `💬` Werbung\n```diff\n\+ Keine/);
  assert.match(text, /Removed · `💬` Voice\n```diff\n- Nicht schreien\.\n```/);
  const colors = news.body.components.filter((part: any) => part.accent_color).map((part: any) => part.accent_color);
  assert.deepEqual(colors, [0xed4245, 0x3ba55d, 0x3ba55d, 0xed4245], "phones only show the container colors");
  assert.equal(text.match(/```/g)?.length, 8, "rule text must not close the code block");
  assert.match(JSON.stringify(news.body), new RegExp(`channels/${guildId}/${rulesChannel}/${mainId}`));
  assert.match(text, /<t:\d+:R>/);

  // Deletion waits for its time, retries after a failure and is stored in the database.
  await cleanUpRuleChanges(client);
  assert.equal(posted(newsChannel).length, 1);
  const due = () => db.guildRuleChange.updateMany({ where: { deletedAt: null }, data: { deleteAt: new Date(Date.now() - 1000) } });
  await due();
  failDelete = true;
  await cleanUpRuleChanges(client);
  failDelete = false;
  assert.equal((await db.guildRuleChange.findFirstOrThrow()).attempts, 1);
  await cleanUpRuleChanges(client);
  assert.equal(posted(newsChannel).length, 1, "retry waits");
  await due();
  await cleanUpRuleChanges(client);
  assert.equal(posted(newsChannel).length, 0);
  assert.equal(posted(rulesChannel).length, 1);
  const [entry] = await listRuleChanges(guildId);
  assert.ok(entry.deletedAt && entry.announced);

  // Style-only and unannounced changes stay silent.
  await publishRules(guild, await save({ ...changed, color: "#ff0000", sections: [...changed.sections].reverse() }), true, author);
  await publishRules(guild, await save({ ...changed, intro: "Neu" }), false, author);
  assert.equal(posted(newsChannel).length, 0);
  assert.equal((await listRuleChanges(guildId)).length, 2);

  // A deleted main message is posted again, and moving the rules removes the old one.
  messages.delete(mainId);
  await publishRules(guild, (await getRules(guildId)).revision, true, author);
  assert.equal(posted(rulesChannel).length, 1);
  await publishRules(guild, await save({ ...changed, intro: "Neu", channelId: newsChannel }), true, author);
  assert.equal(posted(rulesChannel).length, 0);
  assert.equal(posted(newsChannel).length, 1);

  // An interrupted publication is removed without waiting for its deletion time.
  const orphan = await channels.get(newsChannel)!.send({});
  await db.guildRuleChange.create({ data: { guildId, diff: "[]", authorId: "1", authorName: "x", channelId: newsChannel,
    messageIds: JSON.stringify([orphan.id]), createdAt: new Date(Date.now() - 3_600_000) } });
  await cleanUpRuleChanges(client);
  assert.equal(messages.has(orphan.id), false);
  await client.destroy();
  await db.$disconnect();
}

if (process.argv.includes("--exercise")) {
  exercise().catch((error) => { console.error(error); process.exitCode = 1; });
} else {
  const directory = mkdtempSync(join(tmpdir(), "guildpilot-rules-"));
  const database = join(directory, "test.db");
  const env = { ...process.env, DATABASE_URL: `file:${database.replace(/\\/g, "/")}` };
  try {
    writeFileSync(database, "");
    for (const args of [
      [require.resolve("prisma/build/index.js"), "migrate", "deploy"],
      [require.resolve("tsx/cli"), __filename, "--exercise"],
    ]) {
      const result = spawnSync(process.execPath, args, { env, stdio: "inherit", timeout: 60_000 });
      if (result.error) throw result.error;
      assert.equal(result.status, 0);
    }
    console.log("Rules plugin checks passed.");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
