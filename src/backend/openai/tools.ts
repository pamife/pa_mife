import { z } from "zod";
import { Guild, ChannelType, PermissionFlagsBits as P } from "discord.js";
import { pluginDb as db } from "../services/pluginService";
import { transcriptMessageText } from "../services/transcriptService";
import { budget, Config, snowflake, ticketScope } from "./config";
import { channel, clean, warning } from "./access";

export const kind = z.enum(["task", "decision", "issue", "feature", "report", "bug", "feedback", "priority", "event", "update", "rule", "policy"]);
export const status = z.enum(["open", "planned", "active", "blocked", "done"]);
export const priority = z.enum(["low", "normal", "high", "critical"]);
const query = z.string().trim().min(1).max(64).optional();
const limit = z.int().min(1).max(15).default(8);
const page = { limit, offset: z.int().min(0).max(10000).default(0) };
const history = { query, limit, before: snowflake.optional() };
type Page = { limit: number; offset: number };

function paged<T>(rows: T[], p: Page) {
  return { items: rows.slice(0, p.limit), nextOffset: rows.length > p.limit ? p.offset + p.limit : null };
}
const slice = (p: Page) => ({ skip: p.offset, take: p.limit + 1 });

export type Tool = {
  description: string;
  inputSchema: unknown;
  write: boolean;
  run(guild: Guild, input: unknown): Promise<unknown>;
};

export function tool<T extends z.ZodObject>(description: string, schema: T, run: (guild: Guild, args: z.output<T>) => Promise<unknown>, write = false): Tool {
  const { $schema, ...inputSchema } = z.toJSONSchema(schema, { io: "input" });
  return { description, inputSchema, write, run: (guild, args) => run(guild, schema.parse(args)) };
}

async function messages(guild: Guild, c: Config, id: string, p: z.output<typeof historySchema>, author?: string) {
  const ch = await channel(guild, c, id, author ? "ticket-read" : "read");
  const rows = [...(await ch.messages.fetch({ limit: p.limit, before: p.before, cache: false })).values()];
  const items = rows.filter(m => !m.webhookId).map(m => ({
    at: m.createdAt, from: m.author.bot ? "bot" : m.author.id === author ? "requester" : "member",
    text: clean([transcriptMessageText(m), ...m.embeds.map(e => [e.title, e.description, ...e.fields.map(f => f.value)].join(" "))].join(" ").trim()),
  })).filter(m => m.text && (!p.query || m.text.toLowerCase().includes(p.query.toLowerCase())));
  return { items, nextBefore: rows.length === p.limit ? rows.at(-1)?.id : null };
}
const historySchema = z.strictObject(history);

function channelIds(g: Guild, c: Config) {
  if (!c.allChannels) return c.channels;
  const owner = g.members.cache.get(c.owner), bot = g.members.me;
  if (!owner || !bot || g.id !== c.guildId) return [];
  return [...g.channels.cache.values()].filter(ch =>
    ch.id !== c.privateChannel && (!ch.isThread() || (ch.parentId !== c.privateChannel &&
      !ch.archived && !ch.locked && ch.type !== ChannelType.PrivateThread)) &&
    ch.permissionsFor(bot)?.has(P.ViewChannel) && ch.permissionsFor(owner)?.has(P.ViewChannel)
  ).map(ch => ch.id).sort();
}

export function readTools(c: Config) {
  const t = new Map<string, Tool>();
  const { guildId, reads } = c;
  if (reads.includes("status")) t.set("server_status", tool("Aktueller Discord-Serverstatus und Bot-Latenz.", z.strictObject({}), async g => ({
    server: clean(g.name), members: g.memberCount, channels: g.channels.cache.size, roles: g.roles.cache.size,
    available: g.available, pingMs: g.client.ws.ping, boosts: g.premiumSubscriptionCount,
  })));

  if (reads.includes("tickets")) {
    t.set("tickets", tool("Freigegebene Tickets. Standardmäßig offen und übernommen. Suche nach Panel oder Nummer.",
      z.strictObject({ ...page, query, status: z.enum(["OPEN", "CLAIMED", "CLOSED"]).optional() }), async (_, p) => {
        const rows = await db.ticket.findMany({
          where: { ...ticketScope(c), status: p.status ?? { in: ["OPEN", "CLAIMED"] },
            ...(p.query && (/^\d{1,9}$/.test(p.query) ? { ticketNumber: Number(p.query) } : { panel: { name: { contains: p.query } } })) },
          select: { id: true, ticketNumber: true, panel: { select: { name: true } }, status: true, openTimestamp: true, waitingSince: true },
          orderBy: [{ openTimestamp: "desc" }, { id: "desc" }], ...slice(p),
        });
        return paged(rows.map(r => ({ ...r, panel: clean(r.panel?.name ?? "") })), p);
      }));
    t.set("ticket_history", tool("Offenes Ticket, neueste Nachrichten zuerst. Suche pro Seite, mit nextBefore fortsetzen.",
      z.strictObject({ ...history, ticketId: z.uuid() }), async (g, p) => {
        const row = await db.ticket.findFirstOrThrow({ where: { ...ticketScope(c), id: p.ticketId, status: { in: ["OPEN", "CLAIMED"] } },
          select: { userId: true, channelId: true } });
        return messages(g, c, row.channelId, p, row.userId);
      }));
  }

  if (reads.includes("applications")) t.set("applications", tool("Bewerbungen, z. B. Staff oder Builder. Suche nach Formularname und Status. Nur freigegebene Antworten.",
    z.strictObject({ ...page, query, status: z.enum(["PENDING", "CLAIMED", "UNDER_REVIEW", "WAITLISTED", "ACCEPTED", "DENIED", "CLOSED"]).optional() }), async (_, p) => {
      const rows = await db.application.findMany({
        where: { guildId, status: p.status, ...(p.query && { formName: { contains: p.query } }) },
        select: { appNumber: true, formName: true, status: true, submittedAt: true, progressPercent: true,
          answers: { where: { questionId: { in: c.questions } }, select: { questionLabel: true, value: true }, take: 5, orderBy: { position: "asc" } } },
        orderBy: [{ submittedAt: "desc" }, { id: "desc" }], ...slice(p),
      });
      return paged(rows.map(r => ({ ...r, formName: clean(r.formName || ""), answers: r.answers.map(a => ({
        question: clean(a.questionLabel, 80), answer: clean(a.value, 220),
      })) })), p);
    }));

  if (reads.includes("moderation")) t.set("moderation_history", tool("Moderationsfälle ohne Benutzeridentitäten. Suche nach Maßnahme.",
    z.strictObject({ ...page, query }), async (_, p) => {
      const rows = await db.moderationCase.findMany({ where: { guildId, action: { contains: p.query } },
        select: { number: true, action: true, status: true, reason: true, createdAt: true },
        orderBy: { number: "desc" }, ...slice(p) });
      return paged(rows.map(r => ({ ...r, reason: clean(r.reason, 240) })), p);
    }));

  if (reads.includes("staff")) t.set("staff_activity", tool("Aggregierte Staff-Aktivität der letzten Tage ohne Namen oder Nutzerdaten.",
    z.strictObject({ days: z.int().min(1).max(90).default(7) }), async (_, p) => {
      const since = { gte: new Date(Date.now() - p.days * 86400000) };
      const [ticketActions, applicationActions, moderationActions] = await Promise.all([
        db.ticketLog.groupBy({ by: ["action"], where: { guildId, timestamp: since, action: { in: ["CLAIMED", "CLOSED", "REOPENED"] } }, _count: true }),
        db.appLog.groupBy({ by: ["action"], where: { guildId, timestamp: since, action: { not: "SUBMITTED" } }, _count: true }),
        db.moderationCase.groupBy({ by: ["action"], where: { guildId, createdAt: since, moderatorId: { not: null }, status: "succeeded" }, _count: true }),
      ]);
      return { days: p.days, ticketActions, applicationActions, moderationActions };
    }));

  if (reads.includes("messages")) {
    t.set("channels", tool("Freigegebene Channels für Reports, Bugs, Feedback, Regeln und Staff-Richtlinien.", z.strictObject({ ...page, query }), async (g, p) => {
      const items = channelIds(g, c).flatMap(id => {
        const ch = g.channels.cache.get(id);
        return ch && (!p.query || ch.name.toLowerCase().includes(p.query.toLowerCase())) ? [{ id, name: clean(ch.name), reports: c.reports.includes(id), bugs: c.bugs.includes(id) }] : [];
      });
      return paged(items.slice(p.offset), p);
    }));
    t.set("channel_messages", tool("Nachrichten eines freigegebenen Channels. Suche pro Seite, mit nextBefore fortsetzen.",
      z.strictObject({ ...history, channelId: snowflake }), async (g, p) => {
        if (!channelIds(g, c).includes(p.channelId)) throw new Error();
        return messages(g, c, p.channelId, p);
      }));
  }
  if (reads.includes("rules")) t.set("server_rules", tool("Hinterlegte allgemeine Regeln und Kanalregeln für einen freigegebenen Channel.",
    z.strictObject({ channelId: snowflake.optional() }), async (g, p) => {
      if (p.channelId && !channelIds(g, c).includes(p.channelId)) throw new Error();
      const row = await db.geminiSettings.findUnique({ where: { guildId }, select: { rules: true, channelRules: true } });
      return { rules: clean(row?.rules || "", 2000), channelRules: clean(p.channelId && row ? JSON.parse(row.channelRules)[p.channelId] || "" : "", 1000) };
    }));

  if (reads.includes("events")) t.set("events", tool("Geplante Discord-Events in freigegebenen Channels oder externe Events.", z.strictObject({ ...page, query }), async (g, p) => {
    const ids = channelIds(g, c);
    const events = await g.scheduledEvents.fetch({ cache: false });
    return paged([...events.values()].filter(e => e.scheduledStartAt && e.scheduledStartAt > new Date() &&
      (!e.channelId || ids.includes(e.channelId)) && (!p.query || e.name.toLowerCase().includes(p.query.toLowerCase())))
      .sort((a, b) => a.scheduledStartTimestamp! - b.scheduledStartTimestamp!)
      .slice(p.offset, p.offset + p.limit + 1).map(e => ({ name: clean(e.name), start: e.scheduledStartAt })), p);
  }));
  if (reads.includes("updates")) t.set("updates", tool("Changelog-Entwürfe oder geplante Nachrichten in freigegebenen Channels.",
    z.strictObject({ ...page, source: z.enum(["drafts", "scheduled"]), query }), async (g, p) => {
      if (p.source === "drafts") {
        const rows = await db.guildChangelog.findMany({ where: { guildId, status: "draft", title: { contains: p.query } },
          select: { title: true, version: true, updatedAt: true }, orderBy: [{ updatedAt: "desc" }, { id: "asc" }], ...slice(p) });
        return paged(rows.map(r => ({ ...r, title: clean(r.title), version: clean(r.version) })), p);
      }
      const rows = await db.scheduledCustomMessage.findMany({ where: { guildId, status: "pending", channelId: { in: channelIds(g, c) }, name: { contains: p.query } },
        select: { name: true, scheduledAt: true }, orderBy: [{ scheduledAt: "asc" }, { id: "asc" }], ...slice(p) });
      return paged(rows.map(r => ({ ...r, name: clean(r.name) })), p);
    }));

  if (reads.includes("management")) {
    const filter = { query, kind: kind.optional(), priority: priority.optional(), status: status.optional() };
    t.set("management", tool("Aufgaben, Entscheidungen, Probleme, Prioritäten, Reports, Bugs, Feedback, Regeln und Pläne. Standardmäßig ohne erledigte Einträge.",
      z.strictObject({ ...page, ...filter }), async (_, p) => {
        const rows = await db.managementItem.findMany({
          where: { guildId, kind: p.kind, priority: p.priority, status: p.status ?? { not: "done" },
            ...(p.query && { OR: [{ title: { contains: p.query } }, { detail: { contains: p.query } }] }) },
          orderBy: [{ updatedAt: "desc" }, { id: "asc" }], ...slice(p),
        });
        return paged(rows.map(({ guildId, ...r }) => ({ ...r, title: clean(r.title), detail: clean(r.detail, 900) })), p);
      }));
    const ai = c.ai;
    const available = budget(3, 3600000);
    if (ai) t.set("analyze_management", tool("Nur auf ausdrücklichen Wunsch. Kostenpflichtige OpenAI API analysiert die 10 zuletzt aktualisierten offenen Management-Einträge.",
      z.strictObject({}), async () => {
        const rows = await db.managementItem.findMany({ where: { guildId, status: { not: "done" } }, take: 10, orderBy: { updatedAt: "desc" },
          select: { title: true, detail: true, kind: true, priority: true, status: true, dueAt: true } });
        if (!rows.length) return { empty: true };
        if (!available()) throw new Error();
        const response = await fetch("https://api.openai.com/v1/responses", {
          method: "POST", redirect: "error", signal: AbortSignal.timeout(20000),
          headers: { Authorization: "Bearer " + ai.key, "Content-Type": "application/json" },
          body: JSON.stringify({ model: ai.model, store: false, max_output_tokens: 800, instructions: warning + " Fasse Prioritäten, Risiken und Fristen auf Deutsch zusammen.",
            input: JSON.stringify(rows.map(r => ({ ...r, title: clean(r.title), detail: clean(r.detail, 300) }))) }),
        });
        if (!response.ok) throw new Error();
        const { output } = await response.json();
        const text = output.find((o: { type: string }) => o.type === "message")?.content?.find((o: { type: string }) => o.type === "output_text")?.text;
        if (!text) throw new Error();
        return { analysis: clean(text, 3000) };
      }, true));
  }
  return t;
}
