import { compareEvents, authorized, CaseEvent, parse } from "./events";
import type { Config } from "./config";
import type { Channels } from "./delivery";
import { CaseIssue } from "./delivery";
import { db, ingest, scopeOf } from "./store";

export const importScope = (config: Config) =>
  [config.guildId, config.sourceId, config.forumId, ...[...config.webhookIds].sort()].join(":");

export function importDate(value: string | null, end = false) {
  if (!value) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new CaseIssue("Use UTC dates in YYYY-MM-DD format.");
  const date = new Date(value + "T00:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new CaseIssue("The import date is invalid.");
  }
  return date.getTime() + (end ? 86400000 : 0);
}

export async function scanImport(channels: Channels, config: Config, limit: number, from?: number, to?: number) {
  if (from !== undefined && to !== undefined && from >= to) throw new CaseIssue("The start date follows the end date.");
  const entries: CaseEvent[] = [];
  let before = to === undefined ? undefined : ((BigInt(to) - 1420070400000n) << 22n).toString();
  if (to !== undefined && to <= 1420070400000) return { entries, scanned: 0, rejected: 0 };
  let scanned = 0;
  let rejected = 0;
  while (scanned < limit) {
    const page = await channels.source.messages.fetch({ limit: Math.min(100, limit - scanned), before, cache: false });
    if (!page.size) break;
    const messages = [...page.values()].sort((a, b) => b.id.localeCompare(a.id));
    scanned += messages.length;
    for (const message of messages) {
      if (from !== undefined && message.createdTimestamp < from) break;
      if (to !== undefined && message.createdTimestamp >= to) continue;
      if (!authorized(message, config, channels.guild.client.user.id)) continue;
      const parsed = parse(message);
      rejected += parsed.malformed + parsed.unknown;
      entries.push(...parsed.events);
      if (entries.length > 2000) throw new CaseIssue("Too many events in the preview. Narrow the date range or message limit.");
    }
    const last = messages[messages.length - 1];
    if (from !== undefined && last.createdTimestamp < from) break;
    before = last.id;
  }
  return { entries: entries.sort(compareEvents), scanned, rejected };
}

export async function previewImport(config: Config, entries: CaseEvent[], scanned: number, rejected: number) {
  const identities = [...new Set(entries.map(event => event.id))];
  let existing = 0;
  for (let start = 0; start < identities.length; start += 100) {
    existing += await db.punishmentForumCase.count({
      where: { ...scopeOf(config), punishmentId: { in: identities.slice(start, start + 100) } },
    });
  }
  const types = Object.entries(entries.reduce<Record<string, number>>((counts, event) => {
    counts[event.action] = (counts[event.action] ?? 0) + 1;
    return counts;
  }, {})).map(([type, count]) => `${type} ${count}`).join(", ");
  return [
    `Messages scanned · ${scanned}\nCandidate events · ${entries.length}\nPunishment IDs · ${identities.length} (${existing} already mapped)\nUnrecognized or malformed payloads · ${rejected}`,
    types && `Types · ${types}`,
    identities.length ? `IDs · ${identities.slice(0, 12).join(", ")}${identities.length > 12 ? ", …" : ""}` : "",
  ].filter(Boolean).join("\n");
}

export async function stepImport(config: Config, onFailure: (error: unknown) => void, database = db) {
  const scope = importScope(config);
  const job = await database.punishmentCaseImport.findUnique({ where: { scope } });
  if (job?.phase !== "running") return;
  const entries = JSON.parse(job.entries) as CaseEvent[];
  let accepted = 0;
  let duplicates = 0;
  let failures = 0;
  const event = entries[job.cursor];
  if (event) {
    try {
      const result = await ingest(config, event, database);
      if (result === "accepted") accepted++;
      else if (result === "duplicate") duplicates++;
      else failures++;
    } catch (error) {
      // Retain the cursor when persistence is unavailable. Replaying a committed event is safe.
      onFailure(error);
      return;
    }
  }
  await database.punishmentCaseImport.updateMany({ where: { scope, cursor: job.cursor }, data: {
    cursor: { increment: event ? 1 : 0 }, accepted: { increment: accepted },
    duplicates: { increment: duplicates }, failures: { increment: failures },
  } });
  if (!event || job.cursor + 1 >= entries.length) {
    await database.punishmentCaseImport.updateMany({ where: { scope, phase: "running" }, data: { phase: "complete", entries: "[]" } });
  }
}
