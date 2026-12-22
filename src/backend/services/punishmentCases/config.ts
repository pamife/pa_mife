import { z } from "zod";

const discordId = z.string().regex(/^\d{17,20}$/);
const tags = z.object({
  ban: discordId, mute: discordId, active: discordId, expired: discordId,
  revoked: discordId, replaced: discordId, evidence: discordId,
}).strict().refine(value => new Set(Object.values(value)).size === 7, "Tag IDs must be distinct");

const settings = z.object({
  guildId: discordId, sourceId: discordId, forumId: discordId, webhookIds: z.array(discordId).min(1),
  roleIds: z.array(discordId), errorChannelId: discordId.optional(), tags,
  brand: z.string().trim().min(1).max(64).default("Minecraft"),
  lookupLimit: z.number().int().min(0).max(100).default(50),
  importLimit: z.number().int().min(1).max(1000).default(100),
  retries: z.number().int().min(0).max(8).default(3),
}).strict();

export type Config = z.infer<typeof settings>;

export function parseConfig(input: unknown, guildId?: string): Config {
  const parsed = settings.safeParse(guildId && input && typeof input === "object" ? { ...input, guildId } : input);
  if (!parsed.success) {
    throw new Error("Check these punishment case settings: " +
      parsed.error.issues.map(issue => issue.path.join(".") || "configuration").join(", ") + ".");
  }
  if (parsed.data.sourceId === parsed.data.errorChannelId) throw new Error("The source and error channels must be different.");
  return parsed.data;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config | null {
  if (env.PUNISHMENT_CASES_ENABLED !== "true") return null;
  let input: unknown;
  try { input = JSON.parse(env.PUNISHMENT_CASES_CONFIG ?? ""); }
  catch { throw new Error("PUNISHMENT_CASES_CONFIG must contain a JSON object."); }
  return parseConfig(input);
}
