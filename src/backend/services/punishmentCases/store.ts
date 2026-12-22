import type { PrismaClient } from "@prisma/client";
import { pluginDb } from "../pluginService";
import type { Config } from "./config";
import { CaseEvent, eventTime, fingerprint, summarize } from "./events";

export const db = pluginDb;
export const scopeOf = (config: Config) => ({ guildId: config.guildId, sourceId: config.sourceId });

export function keyOf(config: Config, punishmentId: string) {
  return { guildId_sourceId_punishmentId: { ...scopeOf(config), punishmentId } };
}

let writeQueue: Promise<unknown> = Promise.resolve();

export function ingest(config: Config, event: CaseEvent, database: PrismaClient = db) {
  const result = writeQueue.then(() => saveEvent(config, event, database));
  writeQueue = result.catch(() => undefined);
  return result;
}

function sameStream(a: CaseEvent, b: CaseEvent) {
  if (a.action === "proofAdded" || a.action === "proofRemoved") {
    return b.action === "proofAdded" || b.action === "proofRemoved";
  }
  return a.action === b.action && (a.action !== "edit" || a.changed === b.changed);
}

function saveEvent(config: Config, event: CaseEvent, database: PrismaClient) {
  return database.$transaction(async tx => {
    const source = { ...scopeOf(config), sourceMessage: event.message, slot: event.slot };
    const previous = await tx.punishmentSourceReceipt.findUnique({
      where: { guildId_sourceId_sourceMessage_slot: source }, include: { event: { include: { case: true } } },
    });
    const signature = fingerprint(event);
    let caseId: string;
    if (previous) {
      const row = previous.event;
      const old = JSON.parse(row.payload) as CaseEvent;
      if (row.case.punishmentId !== event.id || old.action !== event.action) return "conflict";
      if (row.sourceMessage !== event.message || row.revision.getTime() >= event.revision) return "duplicate";
      if (signature === row.fingerprint) {
        await tx.punishmentSourceEvent.update({ where: { id: row.id }, data: { revision: new Date(event.revision) } });
        return "duplicate";
      }
      caseId = row.caseId;
      await tx.punishmentSourceEvent.update({ where: { id: row.id }, data: {
        fingerprint: signature, payload: JSON.stringify(event), revision: new Date(event.revision), eventAt: new Date(eventTime(event)),
      } });
    } else {
      const record = await tx.punishmentForumCase.upsert({
        where: keyOf(config, event.id),
        create: { ...scopeOf(config), punishmentId: event.id, forumId: config.forumId, kind: event.kind }, update: {},
      });
      caseId = record.id;
      let duplicate = await tx.punishmentSourceEvent.findFirst({
        where: { caseId, fingerprint: signature }, orderBy: { eventAt: "desc" },
      });
      if (duplicate && event.at === undefined && event.action !== "create") {
        const intervening = await tx.punishmentSourceEvent.findMany({
          where: { caseId, eventAt: { gt: duplicate.eventAt, lte: new Date(eventTime(event)) } }, select: { payload: true },
        });
        if (intervening.some(item => sameStream(event, JSON.parse(item.payload) as CaseEvent))) duplicate = null;
      }
      const row = duplicate ?? await tx.punishmentSourceEvent.create({ data: {
        caseId, fingerprint: signature, sourceMessage: event.message, slot: event.slot, revision: new Date(event.revision),
        eventAt: new Date(eventTime(event)), payload: JSON.stringify(event),
      } });
      await tx.punishmentSourceReceipt.create({ data: { ...source, eventId: row.id } });
      if (duplicate) return "duplicate";
    }
    const current = await tx.punishmentForumCase.findUniqueOrThrow({ where: { id: caseId } });
    const rows = await tx.punishmentSourceEvent.findMany({ where: { caseId }, select: { payload: true } });
    const events = rows.map(row => JSON.parse(row.payload) as CaseEvent);
    const state = summarize(events);
    const authoritative = events.reduce<number | undefined>((latest, item) =>
      item.at === undefined ? latest : Math.max(latest ?? 0, item.at), undefined);
    await tx.punishmentForumCase.update({ where: { id: caseId }, data: {
      state: JSON.stringify(state), player: state.player ?? null, playerKey: state.player?.toLowerCase() ?? null,
      sourceMessage: state.original ?? null, replacementId: state.replacement ?? null, authoritative: authoritative === undefined ? null : new Date(authoritative),
      revision: { increment: 1 },
    } });
    await tx.punishmentForumCase.updateMany({ where: { id: caseId, sync: { not: "recovery" } }, data: {
      sync: "pending", attempts: 0, nextRun: new Date(),
    } });
    if (current.replacementId !== (state.replacement ?? null)) {
      const related = [current.replacementId, state.replacement].filter((id): id is string => !!id);
      await tx.punishmentForumCase.updateMany({ where: { ...scopeOf(config), punishmentId: { in: related }, sync: "synced" },
        data: { sync: "pending", nextRun: new Date(), revision: { increment: 1 } } });
    }
    return "accepted";
  });
}
