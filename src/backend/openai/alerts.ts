import { Client, ContainerBuilder, Events, Message, MessageCreateOptions, MessageFlags, TextDisplayBuilder } from "discord.js";
import { getGuildPlugin, pluginDb as db, saveGuildPlugin } from "../services/pluginService";
import { channel, server } from "./access";
import { Config, ticketScope } from "./config";

const minute = 60000;
const backlogPlugin = "openai-alert-backlog";
const warn = () => console.warn("[OpenAI Integration] Benachrichtigung fehlgeschlagen. Rechte und Konfiguration prüfen.");
export let applicationSubmitted: ((guildId: string, number: number) => void) | undefined;
export let inspectMessage: ((message: Message) => void) | undefined;

export function alerts(client: Client, c: Config) {
  const { guildId, alerts: rules } = c;
  const next = new Map<string, number>();
  let backlog: string[] | undefined;
  let savedBacklog: string | undefined;
  let checking: Promise<void> | undefined;

  async function send(lines: string[], backlogSummary = false) {
    const { guild } = await server(client, c, true);
    const heading = backlogSummary ? "### OpenAI Integration · Handlungsbedarf" : "### OpenAI Integration";
    const card = new ContainerBuilder().setAccentColor(0x5865f2).addTextDisplayComponents(
      [heading, ...lines].map(content => new TextDisplayBuilder().setContent(content)),
    );
    const payload: MessageCreateOptions = {
      components: [card],
      flags: backlogSummary ? [MessageFlags.IsComponentsV2, MessageFlags.SuppressNotifications] : MessageFlags.IsComponentsV2,
      allowedMentions: { parse: [] },
    };
    if (c.privateChannel) await (await channel(guild, c, c.privateChannel, "alert")).send(payload);
    else await client.users.send(c.owner, payload);
  }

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
      await send([text]);
      next.set(rule, Date.now() + c.cooldown * minute);
      await db.auditLog.create({ data: { guildId, action, details: "{}" } });
    } catch {
      if (next.get(rule) === Infinity) next.set(rule, now + 5 * minute);
      warn();
    }
  }

  async function checkBacklog() {
    if (!rules.some(rule => rule !== "joins")) return;
    if (!backlog) {
      const last = await getGuildPlugin(guildId, backlogPlugin);
      savedBacklog = last?.config ?? "[]";
      backlog = JSON.parse(savedBacklog) as string[];
    }

    const previous = new Set(backlog);
    const current: string[] = [];
    const lines: string[] = [];
    function collect(label: string, cases: { key: string; number?: number }[]) {
      const fresh = cases.filter(item => !previous.has(item.key));
      for (const item of cases) current.push(item.key);
      if (!fresh.length) return;
      const numbers = fresh.slice(0, 10).flatMap(item => item.number === undefined ? [] : ["#" + item.number]);
      const list = numbers.length ? " (" + numbers.join(", ") + (fresh.length > numbers.length ? ", …" : "") + ")" : "";
      lines.push("**" + label + "** · " + fresh.length + list);
    }

    const ago = (minutes: number) => new Date(Date.now() - minutes * minute);
    if (rules.includes("tickets")) {
      const cutoff = ago(c.ticketMinutes);
      // Older DBs have no waitingSince. Only infer a missing first reply when staff counts are empty.
      const tickets = await db.ticket.findMany({ where: { ...ticketScope(c), status: { in: ["OPEN", "CLAIMED"] },
        AND: [{ OR: [{ waitingSince: { lte: cutoff } }, { waitingSince: null, staffMessageCounts: "{}", openTimestamp: { lte: cutoff } }] }] },
        orderBy: { ticketNumber: "asc" }, select: { id: true, ticketNumber: true, waitingSince: true, openTimestamp: true } });
      collect("Warten auf Antwort", tickets.map(ticket => ({
        key: "ticket:" + ticket.id + ":" + (ticket.waitingSince ?? ticket.openTimestamp).getTime(),
        number: ticket.ticketNumber,
      })));
    }
    if (rules.includes("applications")) {
      const applications = await db.application.findMany({
        where: { guildId, status: "PENDING", submittedAt: { lte: ago(c.applicationMinutes) } },
        orderBy: { appNumber: "asc" }, select: { id: true, appNumber: true },
      });
      collect("Unbearbeitete Bewerbungen", applications.map(app => ({ key: "application:" + app.id, number: app.appNumber })));
    }
    for (const rule of ["tasks", "reports", "bugs"] as const) {
      if (!rules.includes(rule)) continue;
      const condition = rule === "tasks" ? { kind: "task", dueAt: { lt: new Date() } } :
        { kind: rule === "reports" ? "report" : "bug", priority: "critical" };
      const items = await db.managementItem.findMany({ where: { guildId, status: { not: "done" }, ...condition }, select: { id: true } });
      collect(({ tasks: "Überfällige Aufgaben", reports: "Kritische Reports", bugs: "Kritische Bugs" })[rule],
        items.map(item => ({ key: rule + ":" + item.id })));
    }
    if (lines.length) await send(lines, true);

    // Keep successful deliveries in memory while retrying a failed database write.
    backlog = current.sort();
    const details = JSON.stringify(backlog);
    if (details !== savedBacklog) {
      await saveGuildPlugin(guildId, backlogPlugin, { config: details });
      savedBacklog = details;
    }
  }

  function check() {
    return checking ??= checkBacklog().finally(() => { checking = undefined; });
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
