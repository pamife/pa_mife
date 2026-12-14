import { z } from "zod";

export const snowflake = z.string().regex(/^\d{17,20}$/);
export const actions = ["send_message", "announce", "reply_ticket", "close_ticket", "reopen_ticket", "send_dm", "create_item", "update_item"] as const;
export type Action = typeof actions[number];
const sources = ["status", "tickets", "applications", "moderation", "staff", "messages", "rules", "events", "updates", "management"] as const;
const rules = ["tickets", "applications", "reports", "bugs", "tasks", "joins"] as const;

export function readConfig(env: Record<string, string | undefined>) {
  if (env.OPENAI_ENABLED !== "true") return;
  const list = <T extends string>(key: string, schema: z.ZodType<T>, fallback = "") =>
    [...new Set(z.array(schema).max(100).parse((env["OPENAI_" + key] ?? fallback).split(",").map(x => x.trim()).filter(Boolean)))];
  const number = (key: string, fallback: number, min: number, max: number) =>
    z.coerce.number().int().min(min).max(max).parse(env["OPENAI_" + key] ?? fallback);
  const origin = env.OPENAI_MCP_ORIGIN || "";
  if (origin && (new URL(origin).origin !== origin || !origin.startsWith("https://") || !env.DISCORD_CLIENT_ID || !env.DISCORD_CLIENT_SECRET)) {
    throw new Error("Invalid OAuth configuration");
  }
  const enabled = list("ACTIONS", z.enum(actions));
  const reads = list("SOURCES", z.enum(sources), "status,management");
  const alerts = list("ALERTS", z.enum(rules));
  const channels = list("CHANNELS", snowflake);
  const allChannels = env.OPENAI_ALL_CHANNELS === "true";
  const reports = list("REPORT_CHANNELS", snowflake);
  const bugs = list("BUG_CHANNELS", snowflake);
  const privateChannel = env.OPENAI_ALERT_CHANNEL ? snowflake.parse(env.OPENAI_ALERT_CHANNEL) : undefined;
  const send = list("SEND_CHANNELS", snowflake);
  const announce = list("ANNOUNCEMENT_CHANNELS", snowflake);
  if ((!allChannels && [...reports, ...bugs].some(id => !channels.includes(id))) ||
      (privateChannel && [...channels, ...send, ...announce, ...reports, ...bugs].includes(privateChannel))) throw new Error("Invalid channel configuration");
  const ai = env.OPENAI_API_ENABLED === "true" ? {
    model: z.string().regex(/^[\w.-]{1,100}$/).parse(env.OPENAI_MODEL),
    key: z.string().min(20).parse(env.OPENAI_API_KEY),
  } : undefined;
  return {
    guildId: snowflake.parse(env.OPENAI_GUILD_ID), owner: snowflake.parse(env.ALLOWED_USER_ID),
    origin, enabled, reads, alerts, channels, allChannels, reports, bugs, privateChannel, send, announce, ai,
    panels: list("TICKET_PANELS", z.string().uuid()),
    questions: list("APPLICATION_QUESTIONS", z.string().uuid()),
    rate: number("RPM", 40, 5, 120),
    cooldown: number("COOLDOWN_MINUTES", 360, 10, 10080),
    ticketMinutes: number("TICKET_MINUTES", 240, 10, 43200),
    applicationMinutes: number("APPLICATION_MINUTES", 1440, 10, 43200),
    joins: number("JOINS_PER_MINUTE", 15, 2, 1000),
    keywords: list("URGENT_WORDS", z.string().max(48), "urgent,critical,dringend,kritisch,exploit,dupe,crash,raid").map(s => s.toLowerCase()),
  };
}
export type Config = NonNullable<ReturnType<typeof readConfig>>;

export const config = (() => {
  try { return readConfig(process.env); }
  catch { console.warn("[OpenAI Integration] Ungültige Konfiguration. Integration deaktiviert."); }
})();

export function ticketScope(c: Config) {
  if (c.allChannels) return { guildId: c.guildId, channelId: { not: c.privateChannel } };
  return { guildId: c.guildId, OR: [{ channelId: { in: c.channels } }, { panelId: { in: c.panels } }] };
}

// Fixed-size per-operation counters, independent of spoofable forwarded IP headers.
export function budget(limit: number, period = 60000) {
  let reset = 0, count = 0;
  return () => {
    if (Date.now() >= reset) { reset = Date.now() + period; count = 0; }
    return ++count <= limit;
  };
}
