import { randomUUID } from "node:crypto";
import { ActionRowBuilder, ButtonBuilder, ButtonInteraction, ButtonStyle, ChannelType, Guild, PermissionFlagsBits as P } from "discord.js";
import { z } from "zod";
import { pluginDb as db } from "../services/pluginService";
import { channel, clean, server } from "./access";
import { Action, budget, Config, snowflake, ticketScope } from "./config";
import { kind, priority, status, tool, Tool } from "./tools";

const safe = (max: number) => z.string().trim().min(1).max(max).refine(s => clean(s, max) === s && !s.includes("\x60"));
const text = safe(1200);
const fields = { kind, title: safe(120), detail: safe(900), priority, status, dueAt: z.iso.datetime({ offset: true }).nullable() };
const update = z.strictObject(fields).partial().extend({ id: z.uuid(), revision: z.int().min(0) });
const create = z.strictObject(fields).partial().required({ kind: true, title: true });
const destination = z.strictObject({ channelId: snowflake, text });
const reply = z.strictObject({ ticketId: z.uuid(), text });
const ticket = reply.omit({ text: true });

type Execution = (guild: Guild) => Promise<unknown>;
type Proposal = { action: Action; target: string; expires: number; execute: Execution; messageId?: string };

export function approvals(c: Config, tools: Map<string, Tool>) {
  const { guildId, owner } = c;
  const pending = new Map<string, Proposal>();
  const allowed = budget(5, 600000);
  async function audit(id: string, p: Proposal, state: string) {
    await db.auditLog.create({ data: { guildId, action: "OPENAI_" + state,
      details: JSON.stringify({ id, actor: owner, action: p.action, target: p.target }) } });
  }

  function register<T extends z.ZodObject>(action: Action, description: string, schema: T,
    prepare: (g: Guild, args: z.output<T>) => Promise<{ target: string; execute: Execution }>) {
    if (!c.enabled.includes(action)) return;
    tools.set(action, tool(description + " Nur auf direkten Nutzerwunsch anfordern. Ausführung erst nach separater Freigabe per Discord-DM.", schema, async (g, args) => {
      if (g.id !== guildId || !allowed()) throw new Error();
      const plan = await prepare(g, args);
      const id = randomUUID();
      const p: Proposal = { ...plan, action, expires: Date.now() + 300000 };
      const content = "**OpenAI Integration** · " + action + "\nZiel " + p.target + "\nGültig bis <t:" + Math.floor(p.expires / 1000) +
        ":T>. Nur selbst beauftragte Änderungen freigeben.\n" + "\x60\x60\x60json\n" + JSON.stringify(args, null, 2) + "\n\x60\x60\x60";
      if (content.length > 2000) throw new Error();
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId("openai:yes:" + id).setLabel("Freigeben").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId("openai:no:" + id).setLabel("Ablehnen").setStyle(ButtonStyle.Secondary));
      await audit(id, p, "REQUESTED");
      try {
        const sent = await g.client.users.send(owner, { content, components: [row], allowedMentions: { parse: [] } });
        p.messageId = sent.id;
      } catch {
        await audit(id, p, "DELIVERY_FAILED");
        throw new Error();
      }
      pending.set(id, p);
      setTimeout(() => pending.delete(id), 300000).unref();
      return { requestId: id, status: "pending_discord_approval", expires: new Date(p.expires) };
    }, true));
  }

  register("create_item", "Management-Eintrag oder Aufgabe anlegen.", create, async (_, args) => ({
    target: "Management", execute: () => db.managementItem.create({ data: { guildId, ...args } }),
  }));
  register("update_item", "Management-Eintrag ändern. Aktuelle id und revision aus management verwenden.", update, async (_, { id, revision, ...changes }) => {
    if (!Object.keys(changes).length) throw new Error();
    await db.managementItem.findUniqueOrThrow({ where: { guildId, id, revision }, select: { id: true } });
    return { target: id, execute: () => db.managementItem.update({ where: { guildId, id, revision }, data: { ...changes, revision: { increment: 1 } } }) };
  });
  const payload = (content: string) => ({ content, allowedMentions: { parse: [] as never[] } });
  register("send_dm", "Dem Eigentümer eine DM senden.", z.strictObject({ text }), async (_, args) => ({
    target: "Eigene DM", execute: g => g.client.users.send(owner, payload(args.text)),
  }));
  for (const action of ["send_message", "announce"] as const) {
    const ids = action === "announce" ? c.announce : c.send;
    const all = c.allChannels && action === "send_message";
    if (!all && !ids.length) continue;
    register(action, (action === "announce" ? "Ankündigung veröffentlichen" : "Nachricht senden") + " in " + (all ? "zugänglichen Serverkanälen" : ids.join(", ")) + ".", destination, async (g, args) => {
      if (!all && !ids.includes(args.channelId)) throw new Error();
      await channel(g, c, args.channelId, "write");
      return { target: "<#" + args.channelId + ">", execute: async guild => (await channel(guild, c, args.channelId, "write")).send(payload(args.text)) };
    });
  }

  async function ticketPlan(g: Guild, action: "reply_ticket" | "close_ticket" | "reopen_ticket", ticketId: string, content?: string) {
    const where = { ...ticketScope(c), id: ticketId, status: action === "reopen_ticket" ? "CLOSED" : { in: ["OPEN", "CLAIMED"] } };
    const t = await db.ticket.findFirstOrThrow({ where, select: { ticketNumber: true, channelId: true, updatedAt: true } });
    const { lastMessageId } = await channel(g, c, t.channelId, "ticket-write");
    return { target: "Ticket #" + t.ticketNumber + " <#" + t.channelId + ">", execute: async (guild: Guild) => {
      const ch = await channel(guild, c, t.channelId, "ticket-write");
      if (ch.type !== ChannelType.GuildText || ch.lastMessageId !== lastMessageId) throw new Error();
      const member = await guild.members.fetch(owner);
      if (action !== "reply_ticket" && !ch.permissionsFor(member).has([P.ManageChannels, P.ManageRoles])) throw new Error();
      const current = await db.ticket.findFirstOrThrow({ where: { ...where, channelId: t.channelId, updatedAt: t.updatedAt }, include: { panel: true } });
      if (current.userId === owner) throw new Error();
      if (action === "reply_ticket") {
        const counts = JSON.parse(current.staffMessageCounts || "{}");
        counts[owner] = (counts[owner] || 0) + 1;
        await ch.send(payload(content!));
        await db.ticket.updateMany({ where: { id: ticketId, guildId, updatedAt: t.updatedAt },
          data: { waitingSince: null, staffMessageCounts: JSON.stringify(counts) } });
        return;
      }
      const { closeTicket, reopenTicket } = await import("../bot/ticketHandler");
      if (action === "close_ticket") {
        if (!await closeTicket(current, ch, member.user, "OpenAI Integration")) throw new Error();
      } else {
        await reopenTicket(current, ch, member.user);
      }
    } };
  }
  register("reply_ticket", "Im offenen Ticket antworten.", reply, (g, a) => ticketPlan(g, "reply_ticket", a.ticketId, a.text));
  register("close_ticket", "Ticket schließen und in die geschlossene Kategorie verschieben.", ticket, (g, a) => ticketPlan(g, "close_ticket", a.ticketId));
  register("reopen_ticket", "Geschlossenes Ticket wieder öffnen.", ticket, (g, a) => ticketPlan(g, "reopen_ticket", a.ticketId));

  return async (i: ButtonInteraction) => {
    const match = /^openai:(yes|no):([a-f0-9-]+)$/.exec(i.customId);
    if (!match || i.inGuild() || i.user.id !== owner || i.message.author.id !== i.client.user.id) return;
    const [, choice, id] = match;
    const p = pending.get(id);
    if (!p || p.expires <= Date.now() || p.messageId !== i.message.id) {
      await i.reply({ content: "Freigabe abgelaufen oder bereits verarbeitet." });
      return;
    }
    pending.delete(id);
    await i.deferUpdate();
    let result = "Abgelehnt";
    try {
      if (choice === "yes") {
        const { guild } = await server(i.client, c, true);
        await audit(id, p, "APPROVED");
        await p.execute(guild);
        await audit(id, p, "EXECUTED");
        result = "Ausgeführt";
      } else await audit(id, p, "REJECTED");
    } catch {
      result = "Ausführung nicht bestätigt. Bitte vor erneutem Auftrag prüfen.";
      await audit(id, p, "FAILED").catch(() => console.warn("[OpenAI Integration] Audit fehlgeschlagen."));
    }
    await i.editReply({ content: "OpenAI Integration · " + p.action + " · " + result, components: [] });
  };
}
