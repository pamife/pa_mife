import { createHash } from "node:crypto";

const headings = {
  "Player banned|Spieler gebannt": ["create", "Ban"],
  "Player temporarily banned|Spieler temporär gebannt": ["create", "Ban"],
  "Player muted|Spieler stummgeschaltet": ["create", "Mute"],
  "Player temporarily muted|Spieler temporär stummgeschaltet": ["create", "Mute"],
  "Player shadow-muted|Spieler per Shadowmute stummgeschaltet": ["create", "Shadowmute"],
  "Player temporarily shadow-muted|Spieler temporär per Shadowmute stummgeschaltet": ["create", "Shadowmute"],
  "Player voice muted|Spieler im Voice-Chat stummgeschaltet": ["create", "Voice Mute"],
  "Player warned|Spieler verwarnt": ["create", "Warning"],
  "Player kicked|Spieler gekickt": ["create", "Kick"],
  "Player unbanned|Spieler entbannt": ["revoked", "Ban"],
  "Player unmuted|Stummschaltung aufgehoben": ["revoked"],
  "Voice mute removed|Voice-Chat-Stummschaltung aufgehoben": ["revoked", "Voice Mute"],
  "Punishment edited|Strafe bearbeitet": ["edit"],
  "Proof added|Beweis hinzugefügt": ["proofAdded"],
  "Proof removed|Beweis entfernt": ["proofRemoved"],
  "Punishment expired|Strafe abgelaufen": ["expired"],
  "Punishment replaced|Strafe ersetzt": ["replaced"],
  "Webhook test|Webhook-Test": ["test"],
} as const;

const titles = new Map(Object.entries(headings).flatMap(([names, value]) =>
  names.split("|").map(name => [name.toLowerCase(), value] as const)));
const types = { BAN: "Ban", MUTE: "Mute", SHADOWMUTE: "Shadowmute", VOICE_MUTE: "Voice Mute", WARN: "Warning", KICK: "Kick" } as const;
export type Kind = typeof types[keyof typeof types];
export type Action = Exclude<typeof headings[keyof typeof headings][0], "test">;
const labels: Record<string, string> = {
  player: "player", spieler: "player", moderator: "moderator", reason: "reason", grund: "reason",
  duration: "duration", dauer: "duration", "punishment id": "id", "straf-id": "id",
  timestamp: "timestamp", zeitpunkt: "timestamp", expires: "expires", "läuft ab": "expires",
  changed: "changed", geändert: "changed", before: "before", vorher: "before", after: "after",
  nachher: "after", "total proofs": "count", "beweise insgesamt": "count",
  "replacement punishment id": "replacement", evidence: "evidence", proof: "evidence",
};

export type CaseEvent = {
  id: string; kind: Kind; action: Action;
  message: string; slot: number; revision: number; at?: number; atText?: string; received: number;
  player?: string; moderator?: string; reason?: string; duration?: string;
  expires?: string; changed?: "reason" | "duration" | "moderator";
  before?: string; after?: string; count?: number; replacement?: string; links: string[];
};

export type SourceMessage = {
  guildId: string | null; channelId: string; webhookId: string | null; author?: { id: string };
  id: string; createdTimestamp: number; editedTimestamp: number | null;
  embeds: readonly { title: string | null; description: string | null; timestamp?: string | null;
    fields: readonly { name: string; value: string }[] }[];
  components: readonly unknown[];
  attachments: { values(): IterableIterator<{ url: string }> };
};

export function authorized(message: SourceMessage, config: { guildId: string; sourceId: string; webhookIds: string[] }, botId?: string) {
  return message.guildId === config.guildId && message.channelId === config.sourceId &&
    !!message.webhookId && config.webhookIds.includes(message.webhookId) && message.author?.id !== botId;
}

export function punishmentId(input: string) {
  const match = input.trim().toUpperCase().match(/^(BAN|MUTE|SHADOWMUTE|VOICE_MUTE|WARN|KICK)-\d{1,20}$/);
  return match ? { id: match[0], kind: types[match[1] as keyof typeof types] } : null;
}

function clean(input: string) {
  let value = input.trim();
  for (const wrapper of ["**", "__", "`", "~~"]) {
    if (value.startsWith(wrapper) && value.endsWith(wrapper) && value.length > wrapper.length * 2) {
      value = value.slice(wrapper.length, -wrapper.length).trim();
    }
  }
  return value.replace(/\\([\\`*_~|#\[\]()!+\-=])/g, "$1").replace(/@\u200b/g, "@");
}

function timestamp(input?: string): number | undefined {
  if (!input) return;
  const native = input.match(/^<t:(\d{1,12})(?::[tTdDfFR])?>$/);
  let millis = native ? Number(native[1]) * 1000 : NaN;
  if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d\d:\d\d)$/i.test(input)) millis = Date.parse(input);
  return Number.isFinite(millis) && millis >= 0 && millis < 253402300800000 ? millis : undefined;
}

function readLines(lines: string[], fields: Record<string, string>) {
  for (const line of lines) {
    const match = line.match(/^\s*(?:[-•]\s+)?(?:\*\*([^*]+?)(?::)?\*\*\s*(?:·|:)?\s*|([^:]{1,40}):\s*)(.*)$/);
    if (!match) continue;
    const label = labels[(match[1] ?? match[2]).trim().toLowerCase()];
    if (label) fields[label] ??= clean(match[3]);
  }
}

function componentText(component: unknown, depth = 0): string[] {
  if (!component || typeof component !== "object" || depth > 4) return [];
  let node = component as { toJSON?: () => unknown; type?: number; content?: string; components?: unknown[] };
  if (typeof node.toJSON === "function") node = node.toJSON() as typeof node;
  if (node.type === 10 && typeof node.content === "string") return [node.content];
  if ((node.type === 9 || node.type === 17) && Array.isArray(node.components)) {
    return node.components.flatMap(child => componentText(child, depth + 1));
  }
  return [];
}

function heading(value: string) {
  return clean(value.replace(/^\s*#{1,6}\s+/, "")).replace(/^[^\p{L}\p{N}]+/u, "").toLowerCase();
}

export function parse(message: SourceMessage) {
  const candidates = [
    ...message.embeds.map(embed => {
      const fields: Record<string, string> = {};
      for (const field of embed.fields) {
        const label = labels[clean(field.name).replace(/:$/, "").toLowerCase()];
        if (label) fields[label] = clean(field.value);
      }
      const lines = (embed.description ?? "").split(/\r?\n/);
      readLines(lines, fields);
      return { title: embed.title ?? lines[0], fields, timestamp: embed.timestamp };
    }),
    ...message.components.map(component => {
      const [title = "", ...parts] = componentText(component);
      const fields: Record<string, string> = {};
      readLines(parts.flatMap(part => part.split(/\r?\n/)), fields);
      return { title, fields, timestamp: null };
    }),
  ];
  const events: CaseEvent[] = [];
  let malformed = 0;
  let unknown = 0;
  const none = /^(?:—|-|n\/a|unknown|not available)$/i;
  for (const [slot, candidate] of candidates.entries()) {
    const definition = titles.get(heading(candidate.title));
    if (!definition) { unknown++; continue; }
    const [action, expected] = definition;
    if (action === "test") continue;
    const field = (name: string) => {
      const value = candidate.fields[name];
      return value && !none.test(value) ? value : undefined;
    };
    const identity = punishmentId(field("id") ?? "");
    const change = field("changed")?.toLowerCase().replace(/^staff$/, "moderator");
    const changed = change && ({ grund: "reason", dauer: "duration" } as Record<string, string>)[change] || change;
    if (!identity || (expected && identity.kind !== expected) ||
        (action === "revoked" && !expected && !["Mute", "Shadowmute"].includes(identity.kind)) ||
        (action === "edit" && changed !== "reason" && changed !== "duration" && changed !== "moderator")) {
      malformed++;
      continue;
    }
    const count = field("count");
    const expires = field("expires");
    const rawTimestamp = field("timestamp");
    const at = timestamp(rawTimestamp) ?? timestamp(candidate.timestamp ?? undefined);
    const links = [...message.attachments.values()].map(item => item.url);
    const evidence = field("evidence");
    if (evidence) links.push(...(evidence.match(/https?:\/\/[^\s<>()[\]]+/gi) ?? []));
    events.push({
      ...identity, action, message: message.id, slot, revision: message.editedTimestamp ?? message.createdTimestamp,
      at, atText: at === undefined ? rawTimestamp : undefined, received: message.createdTimestamp,
      player: field("player")?.slice(0, 80), moderator: action === "expired" ? undefined : field("moderator"),
      reason: field("reason"), duration: field("duration"), expires,
      changed: changed === "reason" || changed === "duration" || changed === "moderator" ? changed : undefined,
      before: field("before"), after: field("after"),
      count: count && /^\d{1,9}$/.test(count) ? Number(count) : undefined,
      replacement: action === "replaced" ? punishmentId(field("replacement") ??
        field("reason")?.match(/^Replaced by ([\w-]+)$/i)?.[1] ?? "")?.id : undefined,
      links: [...new Set(links.filter(url => /^https?:\/\/[^\s<>]+$/i.test(url) && url.length <= 2048))].sort().slice(0, 8),
    });
  }
  return { events, malformed, unknown };
}

export function eventTime(event: CaseEvent) { return event.at ?? event.received; }

export function fingerprint(event: CaseEvent) {
  const { message, slot, revision, received, ...data } = event;
  return createHash("sha256").update(JSON.stringify(data)).digest("hex");
}

export type CaseState = {
  player?: string; issuer?: string; moderator?: string; reason?: string; duration?: string; expires?: string;
  issued?: number; issuedText?: string; updated?: number; updatedText?: string; count?: number; evidence?: boolean;
  status?: string; original?: string;
  replacement?: string; incomplete: boolean;
};

export function compareEvents(a: CaseEvent, b: CaseEvent) {
  return eventTime(a) - eventTime(b) || a.received - b.received || a.message.localeCompare(b.message) || a.slot - b.slot;
}

export function summarize(events: CaseEvent[]): CaseState {
  const ordered = [...events].sort(compareEvents);
  const original = ordered.find(event => event.action === "create");
  const state: CaseState = {
    incomplete: !original, issuer: original?.moderator, issued: original?.at, issuedText: original?.atText, original: original?.message,
    player: original?.player ?? ordered.find(event => event.player)?.player,
  };
  for (const event of ordered) {
    if (event === original) {
      state.moderator ??= event.moderator;
      state.reason ??= event.reason;
      state.duration ??= event.duration;
      state.expires ??= event.expires;
      state.status ??= ["Warning", "Kick"].includes(event.kind) ? "Recorded" : "Active";
    }
    if (event.action === "edit") {
      if (event.changed && event.after !== undefined) state[event.changed] = event.after;
      if (event.changed === "duration" && (event.after !== undefined || event.expires !== undefined)) state.expires = event.expires;
    }
    if (event.action === "expired") state.status = "Expired";
    if (event.action === "revoked") state.status = "Revoked";
    if (event.action === "replaced") {
      state.status = "Replaced";
      state.replacement = event.replacement === event.id ? undefined : event.replacement;
    }
    if (event.count !== undefined) {
      state.count = event.count;
      state.evidence = event.count > 0;
    } else if (event.action === "proofAdded" || event.action === "proofRemoved") {
      state.count = undefined;
      state.evidence = event.action === "proofAdded" ? true : undefined;
    }
    if (event.links.length && event.action === "create") state.evidence ??= true;
    if (event === original || event.action !== "create") {
      state.updated = event.at;
      state.updatedText = event.atText;
    }
  }
  return state;
}
