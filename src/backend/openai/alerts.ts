import { Client, Events, Message } from "discord.js";
import { pluginDb as db } from "../services/pluginService";
import { channel, server } from "./access";
import { Config, ticketScope } from "./config";

const minute = 60000;
const warn = () => console.warn("[OpenAI Integration] Benachrichtigung fehlgeschlagen. Rechte und Konfiguration prüfen.");
export let applicationSubmitted: ((guildId: string, number: number) => void) | undefined;
export let inspectMessage: ((message: Message) => void) | undefined;

export function alerts(client: Client, c: Config) {
  const { guildId, alerts: rules } = c;
  const next = new Map<string, number>();
  async function notify(rule: string, text: string) {
    const now = Date.now();
    if ((next.get(rule) ?? 0) > now) return;
    next.set(rule, Infinity);
    const action = "OPENAI_ALERT_" + rule;
    try {
      const last = await db.auditLog.findFirst({ where: { guildId, action }, orderBy: { timestamp: "desc" } });
      if (last) {
        const until = last.timestamp.getTime() + c.cooldown * minute;
        next.set(rule, until);
        if (until > now) return;
      }
      next.set(rule, Infinity);
      const { guild } = await server(client, c, true);
      const payload = { content: "**OpenAI Integration** · " + text, allowedMentions: { parse: [] as never[] } };
      if (c.privateChannel) await (await channel(guild, c, c.privateChannel, "alert")).send(payload);
      else await client.users.send(c.owner, payload);
      next.set(rule, Date.now() + c.cooldown * minute);
      await db.auditLog.create({ data: { guildId, action, details: "{}" } });
    } catch {
      if (next.get(rule) === Infinity) next.set(rule, now + 5 * minute);
      warn();
    }
  }

  async function check() {
    const ago = (minutes: number) => new Date(Date.now() - minutes * minute);
    if (rules.includes("tickets")) {
      const cutoff = ago(c.ticketMinutes);
      // Older DBs have no waitingSince. Only infer a missing first reply when staff counts are empty.
      const tickets = await db.ticket.findMany({ where: { ...ticketScope(c), status: { in: ["OPEN", "CLAIMED"] },
        AND: [{ OR: [{ waitingSince: { lte: cutoff } }, { waitingSince: null, staffMessageCounts: "{}", openTimestamp: { lte: cutoff } }] }] },
        orderBy: { waitingSince: "asc" }, take: 10, select: { ticketNumber: true } });
      if (tickets.length) await notify("tickets", "Warten auf Antwort – " + tickets.map(t => "#" + t.ticketNumber).join(", "));
    }
    if (rules.includes("applications")) {
      const count = await db.application.count({ where: { guildId, status: "PENDING", submittedAt: { lte: ago(c.applicationMinutes) } } });
      if (count) await notify("applications", "Unbearbeitete Bewerbungen – " + count);
    }
    for (const rule of ["tasks", "reports", "bugs"] as const) {
      if (!rules.includes(rule)) continue;
      const condition = rule === "tasks" ? { kind: "task", dueAt: { lt: new Date() } } :
        { kind: rule === "reports" ? "report" : "bug", priority: "critical" };
      const count = await db.managementItem.count({ where: { guildId, status: { not: "done" }, ...condition } });
      if (count) await notify(rule, ({ tasks: "Überfällige Aufgaben", reports: "Kritische Reports", bugs: "Kritische Bugs" })[rule] + " – " + count);
    }
  }

  async function message(m: Message) {
    if (m.guildId !== guildId || m.author.bot || m.webhookId) return;
    for (const rule of ["reports", "bugs"] as const) {
      if (!rules.includes(rule) || !c[rule].includes(m.channelId)) continue;
      if (c.keywords.some(word => m.content.toLowerCase().includes(word))) {
        await notify("channel_" + rule, (rule === "reports" ? "Dringender Report" : "Kritischer Bug") +
          " möglich – https://discord.com/channels/" + guildId + "/" + m.channelId + "/" + m.id);
      }
    }
  }
  function start() {
    if (rules.includes("applications")) applicationSubmitted = (id, number) => {
      if (id === guildId) void notify("new_application", "Neue Bewerbung #" + number);
    };
    if (rules.includes("reports") || rules.includes("bugs")) inspectMessage = m => void message(m).catch(warn);
    if (rules.includes("joins")) {
      let joins: number[] = [];
      client.on(Events.GuildMemberAdd, member => {
        if (member.guild.id !== guildId) return;
        joins = joins.filter(at => at > Date.now() - minute);
        joins.push(Date.now());
        if (joins.length >= c.joins) {
          joins = [];
          void notify("joins", "Mindestens " + c.joins + " Beitritte innerhalb einer Minute.");
        }
      });
    }
    if (rules.some(rule => rule !== "joins")) {
      const run = () => void check().catch(warn).finally(() => setTimeout(run, 10 * minute).unref());
      run();
    }
  }
  return { start, check, message };
}
