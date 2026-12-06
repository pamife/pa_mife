import { randomUUID } from "node:crypto";
import type { Client } from "discord.js";
import { buildChannelMessage, deployCustomMessage } from "../bot/customMessageHandler";
import { customMessageDb } from "./customMessageService";

const schedules = customMessageDb.scheduledCustomMessage;
const scheduleSummary = {
  id: true,
  channelId: true,
  name: true,
  scheduledAt: true,
  status: true,
  messageId: true,
  error: true,
} as const;

export async function listScheduledCustomMessages(guildId: string) {
  const [upcoming, history] = await customMessageDb.$transaction([
    schedules.findMany({
      where: { guildId, status: { in: ["pending", "sending"] } },
      orderBy: { scheduledAt: "asc" },
      select: scheduleSummary,
    }),
    schedules.findMany({
      where: { guildId, status: { in: ["sent", "failed"] } },
      orderBy: { scheduledAt: "desc" },
      take: 50,
      select: scheduleSummary,
    }),
  ]);
  return [...upcoming, ...history];
}

export function prepareScheduledCustomMessage(guildId: string, input: any) {
  const { channelId, scheduledAt, messageData } = input ?? {};
  if (typeof channelId !== "string" || !/^\d{17,20}$/.test(channelId)) {
    throw new Error("Wähle einen Discord-Kanal aus.");
  }
  const date = new Date(typeof scheduledAt === "string" && /Z$/.test(scheduledAt) ? scheduledAt : NaN);
  if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) {
    throw new Error("Wähle einen Versandtermin in der Zukunft.");
  }
  if (!messageData || !["plain", "embed", "components_v2"].includes(messageData.mode)) {
    throw new Error("Wähle ein Nachrichtenformat aus.");
  }
  const name = typeof messageData.name === "string" ? messageData.name.trim() : "";
  if (!name) throw new Error("Gib der Nachricht einen Namen.");

  const id = randomUUID();
  const snapshot = {
    id,
    name,
    mode: messageData.mode,
    content: messageData.content,
    accentColor: messageData.accentColor,
    spoiler: messageData.spoiler,
    containerConfig: messageData.containerConfig,
    embedConfig: messageData.embedConfig,
    componentsConfig: messageData.componentsConfig,
  };
  // Serialize now to validate Discord builders before accepting the schedule.
  JSON.stringify(buildChannelMessage(snapshot));
  return { id, guildId, channelId, name, scheduledAt: date, payload: JSON.stringify(snapshot) };
}

export async function createScheduledCustomMessage(data: ReturnType<typeof prepareScheduledCustomMessage>) {
  return schedules.create({ data, select: scheduleSummary });
}

export async function cancelScheduledCustomMessage(guildId: string, id: string) {
  const result = await schedules.deleteMany({ where: { id, guildId, status: "pending" } });
  return result.count > 0;
}

export async function sendDueCustomMessages(client: Client) {
  if (!client.isReady()) return;

  const now = new Date();
  // An interrupted process may already have posted to Discord. Do not send
  // that job again when its outcome cannot be established.
  await schedules.updateMany({
    where: { status: "sending", startedAt: { lt: new Date(now.getTime() - 15 * 60_000) } },
    data: { status: "failed", error: "Versand unterbrochen. Prüfe den Discord-Kanal vor einem erneuten Versand." },
  });
  const due = await schedules.findMany({
    where: { status: "pending", scheduledAt: { lte: now } },
    orderBy: { scheduledAt: "asc" },
    take: 20,
  });

  for (const job of due) {
    if (!client.isReady()) return;
    const claim = await schedules.updateMany({
      where: { id: job.id, status: "pending" },
      data: { status: "sending", startedAt: new Date() },
    });
    if (!claim.count) continue;

    try {
      await deployCustomMessage(client, job.guildId, JSON.parse(job.payload), job.channelId, {
        id: job.id,
        onPublished: async (messageId) => {
          await schedules.update({ where: { id: job.id }, data: { messageId } });
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[ScheduledCustomMessage] Failed to send ${job.id}:`, error);
      await schedules.update({ where: { id: job.id }, data: { status: "failed", error: message } });
      continue;
    }
    await schedules.update({ where: { id: job.id }, data: { status: "sent", error: null } });
  }
}

export function startCustomMessageScheduler(getClient: () => Client) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await sendDueCustomMessages(getClient());
    } catch (error) {
      console.error("[ScheduledCustomMessage] Scheduler failed:", error);
    } finally {
      running = false;
    }
  };

  setInterval(tick, 5_000).unref();
}
