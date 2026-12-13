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

export async function listScheduledCustomMessages(guildId: string, page = 1) {
  const pageSize = 50;
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(page * pageSize)) {
    throw new ScheduleEditError(400, "Ungültige Seitenzahl.");
  }
  const [upcoming, history] = await customMessageDb.$transaction([
    schedules.findMany({
      where: { guildId, status: { in: ["pending", "sending"] } },
      take: page === 1 ? undefined : 0,
      orderBy: { scheduledAt: "asc" },
      select: scheduleSummary,
    }),
    schedules.findMany({
      where: { guildId, status: { in: ["sent", "failed"] } },
      orderBy: [{ scheduledAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize + 1,
      select: scheduleSummary,
    }),
  ]);
  return { messages: [...upcoming, ...history.slice(0, pageSize)], hasMore: history.length > pageSize };
}

export function prepareScheduledCustomMessage(guildId: string, input: any, id: string = randomUUID()) {
  const { channelId, scheduledAt, messageData } = input ?? {};
  if (typeof channelId !== "string" || !/^\d{17,20}$/.test(channelId)) {
    throw new Error("Wähle einen Discord-Kanal aus.");
  }
  const date = new Date(typeof scheduledAt === "string" && /Z$/.test(scheduledAt) ? scheduledAt : NaN);
  if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) {
    throw new Error("Wähle einen Versandtermin in der Zukunft.");
  }
  const snapshot = prepareSnapshot(id, messageData);
  return { id, guildId, channelId, scheduledAt: date, name: snapshot.name, payload: JSON.stringify(snapshot) };
}

function prepareSnapshot(id: string, messageData: any) {
  if (!messageData || !["plain", "embed", "components_v2"].includes(messageData.mode)) {
    throw new Error("Wähle ein Nachrichtenformat aus.");
  }
  const name = typeof messageData.name === "string" ? messageData.name.trim() : "";
  if (!name) throw new Error("Gib der Nachricht einen Namen.");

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
  return snapshot;
}

export async function createScheduledCustomMessage(data: ReturnType<typeof prepareScheduledCustomMessage>) {
  return schedules.create({ data, select: scheduleSummary });
}

export class ScheduleEditError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

export async function getScheduledCustomMessage(guildId: string, id: string) {
  const row = await schedules.findUnique({
    where: { guildId, id },
    select: { ...scheduleSummary, payload: true, revision: true, companionMessageId: true },
  });
  if (!row) throw new ScheduleEditError(404, "Die geplante Nachricht wurde nicht gefunden.");
  const { payload, companionMessageId, ...schedule } = row;
  const messageData = JSON.parse(payload);
  // Older V2 posts did not record the ID of the separately posted text.
  const companionLocked = schedule.status === "sent" && messageData.mode === "components_v2"
    && !!messageData.content?.trim() && !companionMessageId;
  return { ...schedule, messageData, companionLocked, companionMessageId };
}

const editing = new Set<string>();

function validateEdit<T>(prepare: () => T): T {
  try {
    return prepare();
  } catch (error) {
    throw new ScheduleEditError(400, error instanceof Error ? error.message : "Ungültige Nachricht.");
  }
}

export async function updateScheduledCustomMessage(client: Client, guildId: string, id: string, input: any) {
  const conflict = () => new ScheduleEditError(409, "Die Nachricht wurde inzwischen geändert oder versendet. Öffne sie erneut.");
  if (editing.has(id)) throw conflict();
  editing.add(id);
  try {
    const job = await getScheduledCustomMessage(guildId, id);
    if (job.status !== input?.status || job.revision !== input?.revision) throw conflict();
    const where = { id, guildId, status: job.status, revision: job.revision };
    if (job.status === "pending") {
      const data = validateEdit(() => prepareScheduledCustomMessage(guildId, input, id));
      const result = await schedules.updateMany({ where, data: { ...data, revision: { increment: 1 } } });
      if (!result.count) throw conflict();
      return;
    }

    if (job.status !== "sent" || !job.messageId) throw conflict();
    if (!client.isReady()) throw new ScheduleEditError(503, "Der Discord-Bot ist offline.");
    if (input.channelId !== job.channelId || input.scheduledAt !== undefined) {
      throw new ScheduleEditError(400, "Bei gesendeten Nachrichten bleiben Kanal und Versandzeit unverändert.");
    }
    const snapshot = validateEdit(() => prepareSnapshot(id, input.messageData));
    if (job.messageData.mode === "components_v2" && snapshot.mode !== "components_v2") {
      throw new ScheduleEditError(400, "Ein veröffentlichter Components-V2-Post muss dieses Format behalten.");
    }
    const previousText = job.messageData.mode === "components_v2" ? job.messageData.content : "";
    const changeCompanion = snapshot.mode === "components_v2" && (previousText || "").trim() !== (snapshot.content || "").trim();
    if (changeCompanion && job.companionLocked) {
      throw new ScheduleEditError(409, "Die Discord-ID des ursprünglichen Begleittexts wurde nicht gespeichert.");
    }

    try {
      const result = await deployCustomMessage(client, guildId, {
        ...snapshot, channelId: job.channelId, messageId: job.messageId, companionMessageId: job.companionMessageId,
      }, job.channelId, {
        id,
        editOnly: true,
        skipCompanion: !changeCompanion,
        onPublished: async () => {
          // Keep button actions in sync even if a separate text edit fails.
          await schedules.update({
            where,
            data: {
              name: snapshot.name,
              payload: JSON.stringify(changeCompanion ? { ...snapshot, content: previousText } : snapshot),
              revision: { increment: 1 },
            },
          });
        },
      });
      if (changeCompanion) {
        await schedules.update({
          where: { id, guildId },
          data: { payload: JSON.stringify(snapshot), companionMessageId: result.companionMessageId },
        });
      }
    } catch (error) {
      throw new ScheduleEditError(502, error instanceof Error ? error.message : "Discord-Post konnte nicht aktualisiert werden.");
    }
  } finally {
    editing.delete(id);
  }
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
      where: { id: job.id, status: "pending", revision: job.revision },
      data: { status: "sending", startedAt: new Date() },
    });
    if (!claim.count) continue;

    try {
      const result = await deployCustomMessage(client, job.guildId, JSON.parse(job.payload), job.channelId, {
        id: job.id,
        onPublished: async (messageId) => {
          await schedules.update({ where: { id: job.id }, data: { messageId } });
        },
      });
      await schedules.update({
        where: { id: job.id },
        data: { status: "sent", error: null, companionMessageId: result.companionMessageId },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[ScheduledCustomMessage] Failed to send ${job.id}:`, error);
      await schedules.update({ where: { id: job.id }, data: { status: "failed", error: message } });
      continue;
    }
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
