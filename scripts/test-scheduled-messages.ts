import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Client } from "discord.js";

async function exercise() {
  const { customMessageDb: db, getCustomMessageForButton } = await import("../src/backend/services/customMessageService");
  const {
    createScheduledCustomMessage, prepareScheduledCustomMessage, sendDueCustomMessages,
    getScheduledCustomMessage, updateScheduledCustomMessage, listScheduledCustomMessages,
  } = await import("../src/backend/services/scheduledCustomMessageService");
  const guildId = "111111111111111111";
  const channelId = "222222222222222222";
  const sent: any[] = [];
  const edited: Array<{ id: string; payload: any }> = [];
  const deleted: string[] = [];
  let missing = "";
  const channel = {
    guildId, id: channelId, isSendable: () => true,
    send: async (payload: any) => ({ id: String(sent.push(payload)) }),
    messages: {
      fetch: async (id: string) => {
        if (missing === id) throw Object.assign(new Error("Unknown Message"), { code: 10008 });
        return {
          flags: { has: () => false },
          edit: async (payload: any) => { edited.push({ id, payload }); return { id }; },
          delete: async () => deleted.push(id),
        };
      },
    },
  };
  const guild = {
    channels: { fetch: async (id: string) => id === channelId ? channel : null },
    emojis: { fetch: async () => new Map() },
  };
  const client = { isReady: () => true, guilds: { cache: new Map([[guildId, guild]]) } } as unknown as Client;
  const future = new Date(Date.now() + 3600000).toISOString();
  const plain = { name: "Test", mode: "plain", content: "Vorher" };
  const create = (messageData: object) => createScheduledCustomMessage(
    prepareScheduledCustomMessage(guildId, { channelId, scheduledAt: future, messageData })
  );
  const due = (id: string) => db.scheduledCustomMessage.update({ where: { id }, data: { scheduledAt: new Date(0) } });
  const read = (id: string) => getScheduledCustomMessage(guildId, id);
  const save = (id: string, input: object) => updateScheduledCustomMessage(client, guildId, id, input);
  try {
    const { id } = await create(plain);
    const changes = {
      status: "pending", revision: 0, scheduledAt: future, channelId,
      messageData: { ...plain, content: "Neu", id: "ignored", messageId: "ignored" },
    };
    await assert.rejects(updateScheduledCustomMessage(client, "other", id, changes), { status: 404 });
    await assert.rejects(save(id, { ...changes, scheduledAt: new Date(0).toISOString() }), { status: 400 });
    await save(id, changes);
    await assert.rejects(save(id, changes), { status: 409 });
    assert.equal((await read(id)).messageData.id, id);
    assert.equal(sent.length, 0);

    // Both jobs are due when the scheduler reads the batch. Reschedule the
    // second before the scheduler claims it, while the first is being sent.
    const second = await create(plain);
    await due(id);
    await db.scheduledCustomMessage.update({ where: { id: second.id }, data: { scheduledAt: new Date(1) } });
    const send = channel.send;
    channel.send = async (payload) => {
      await save(second.id, { ...changes, channelId: "333333333333333333" });
      return send(payload);
    };
    await sendDueCustomMessages(client);
    channel.send = send;
    assert.equal((await read(second.id)).scheduledAt.toISOString(), future);
    assert.equal((await read(second.id)).channelId, "333333333333333333");
    assert.equal(sent.length, 1);
    assert.equal(sent[0].content, "Neu");
    await assert.rejects(save(id, { ...changes, revision: 1 }), { status: 409 });

    const edit = { status: "sent", revision: 1, channelId, messageData: {
      mode: "embed", name: "Update", embedConfig: { title: "Test" },
      componentsConfig: [{ buttons: [{ id: "test", label: "OK" }] }],
    } };
    await assert.rejects(save(id, { ...edit, channelId: "333333333333333333" }), { status: 400 });
    await save(id, edit);
    assert.equal(edited[0].id, "1");
    assert.equal(edited[0].payload.content, null);
    assert.equal(edited[0].payload.components[0].toJSON().components[0].custom_id, `cmsg_btn:${id}:test`);
    assert.equal((await getCustomMessageForButton(id, guildId)).name, "Update");
    missing = "1";
    await assert.rejects(save(id, { ...edit, revision: 2, messageData: plain }), { status: 502 });
    assert.equal((await read(id)).name, "Update");
    assert.equal(sent.length, 1);

    const v2 = { name: "V2", mode: "components_v2", content: "Extra", containerConfig: [] };
    const rich = await create(v2);
    await due(rich.id);
    await sendDueCustomMessages(client);
    assert.equal((await read(rich.id)).companionMessageId, "3");
    const updateRich = { ...edit, revision: 0, messageData: { ...v2, content: "Bearbeitet" } };
    await save(rich.id, updateRich);
    assert.deepEqual(edited.slice(1).map(item => item.id), ["2", "3"]);
    assert.equal(edited[2].payload.content, "Bearbeitet");
    await assert.rejects(save(rich.id, edit), { status: 400 });
    await save(rich.id, { ...edit, messageData: { ...v2, content: "" } });
    assert.deepEqual(deleted, ["3"]);
    assert.equal((await read(rich.id)).companionMessageId, null);

    // Simulate a historical V2 post without a stored companion ID.
    await db.scheduledCustomMessage.update({ where: { id: rich.id }, data: { payload: JSON.stringify({ ...v2, id: rich.id }) } });
    assert.equal((await read(rich.id)).companionLocked, true);
    await assert.rejects(save(rich.id, { ...updateRich, revision: 2 }), { status: 409 });
    await save(rich.id, { ...edit, revision: 2, messageData: { ...v2, name: "Legacy" } });
    assert.equal((await read(rich.id)).name, "Legacy");
    assert.equal(sent.length, 3);

    await db.scheduledCustomMessage.createMany({
      data: Array.from({ length: 49 }, (_, index) => ({
        guildId, channelId, name: "history", scheduledAt: new Date(index + 1), status: "sent", payload: "{}",
      })),
    });
    const firstPage = await listScheduledCustomMessages(guildId);
    const nextPage = await listScheduledCustomMessages(guildId, 2);
    assert.equal(firstPage.hasMore, true);
    assert.equal(firstPage.messages[0].id, second.id);
    assert.equal(nextPage.messages.length, 1);
    assert.equal(nextPage.hasMore, false);
    assert.equal(new Set([...firstPage.messages, ...nextPage.messages].map(item => item.id)).size, 52);
    console.log("Scheduled message edits, rescheduling, Discord targets and companion handling passed.");
  } finally {
    await db.$disconnect();
  }
}

async function main() {
  const dir = mkdtempSync(join(tmpdir(), "guildpilot-schedules-"));
  try {
    const database = join(dir, "test.db");
    writeFileSync(database, "");
    process.env.DATABASE_URL = `file:${database.replaceAll("\\", "/")}`;
    execFileSync(process.execPath, [require.resolve("prisma/build/index.js"), "migrate", "deploy"]);
    await exercise();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
