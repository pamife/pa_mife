import type { RewardCampaign } from "@prisma/client";
import { PermissionFlagsBits } from "discord.js";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import type { RewardCampaignSummary } from "../../types/rewards";
import { discordClient } from "../bot/client";
import type { AuthenticatedRequest } from "../middleware/authMiddleware";
import { pluginDb as db } from "../services/pluginService";
import { publishReward } from "../services/rewards/announcements";
import { campaignIdPattern, campaignState, changeCampaign, createCampaign, getCampaign, RewardError,
  rewardsEnabled, roleIds, utcInput } from "../services/rewards/campaigns";
import { rewardAppearance, rewardRules, rewardText } from "../services/rewards/configuration";

const snowflake = z.string().regex(/^\d{17,20}$/);
const revision = z.number().int().min(0).max(2_147_483_647);
const form = z.object({
  id: z.string().regex(campaignIdPattern),
  name: z.string().max(100),
  title: z.string().max(120),
  description: z.string().max(3500),
  accent: z.string().max(7),
  buttonLabel: z.string().max(80),
  buttonEmoji: z.string().max(100),
  buttonStyle: z.number().int(),
  rewardRoles: z.array(snowflake).min(1).max(25),
  requiredRoles: z.array(snowflake).max(25),
  startsAt: z.string().max(16),
  endsAt: z.string().max(16),
  claimLimit: z.string().max(10),
});
const publishRequest = z.object({ channelId: snowflake, revision, confirmed: z.literal(true) });
const rowsPerPage = 20;

function parse<T>(schema: z.ZodType<T>, value: unknown, message: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new RewardError(message);
  return parsed.data;
}

function serialize(row: RewardCampaign): RewardCampaignSummary {
  return {
    id: row.id, name: row.name, title: row.title, description: row.description,
    accent: "#" + row.accentColor.toString(16).padStart(6, "0"),
    buttonLabel: row.buttonLabel, buttonEmoji: row.buttonEmoji ?? "", buttonStyle: row.buttonStyle,
    rewardRoles: roleIds(row.rewardRoles), requiredRoles: roleIds(row.requiredRoles),
    startsAt: utcInput(row.startsAt), endsAt: utcInput(row.endsAt), claimLimit: row.claimLimit?.toString() ?? "",
    revision: row.revision, status: campaignState(row), channelId: row.channelId, messageId: row.messageId,
  };
}

const router = Router({ mergeParams: true });

function request(handler: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => void handler(req, res, next).catch(next);
}

router.use(request(async (req, res, next) => {
  const guild = discordClient.guilds.cache.get(req.params.guildId);
  const member = await guild?.members.fetch({ user: req.user!.id, force: true }).catch(() => null);
  if (!guild?.available || !member?.permissions.has(PermissionFlagsBits.Administrator)) {
    throw new RewardError("Only server administrators can manage reward campaigns.", 403);
  }
  res.locals.rewardGuild = guild;
  next();
}));

router.get("/campaigns", request(async (req, res) => {
  const guildId = req.params.guildId;
  const enabled = await rewardsEnabled(guildId);
  if (!enabled) return res.json({ enabled, campaigns: [], hasMore: false });
  const page = typeof req.query.page === "string" && /^\d{1,5}$/.test(req.query.page) ? Math.max(1, Number(req.query.page)) : 1;
  const rows = await db.rewardCampaign.findMany({
    where: { guildId }, orderBy: { id: "asc" }, skip: (page - 1) * rowsPerPage, take: rowsPerPage + 1,
  });
  res.json({ enabled, campaigns: rows.slice(0, rowsPerPage).map(serialize), hasMore: rows.length > rowsPerPage });
}));

router.get("/campaigns/:id", request(async (req, res) => {
  const { guildId, id } = req.params;
  if (!await rewardsEnabled(guildId)) throw new RewardError("Reward Claims is disabled on this server.", 409);
  res.json(serialize(await getCampaign({ guildId, id })));
}));

async function prepare(req: AuthenticatedRequest, res: Response, input: z.infer<typeof form>) {
  const guild = res.locals.rewardGuild;
  const text = rewardText(input);
  const appearance = await rewardAppearance(guild, input);
  const rules = await rewardRules(guild, req.user!.id, input);
  return { ...text, ...appearance, ...rules };
}

router.use("/campaigns", (req: Request, _res, next) => {
  if (req.method === "GET") return next();
  void rewardsEnabled(req.params.guildId).then(enabled => {
    if (!enabled) throw new RewardError("Enable Reward Claims before making changes.", 409);
    next();
  }).catch(next);
});

router.post("/campaigns", request(async (req, res) => {
  const input = parse(form, req.body, "Check the campaign ID and required fields.");
  const draft = await prepare(req, res, input);
  res.status(201).json(serialize(await createCampaign({ guildId: req.params.guildId, id: input.id }, req.user!.id, draft)));
}));

async function current(req: Request, requested: number) {
  const row = await getCampaign({ guildId: req.params.guildId, id: req.params.id });
  if (requested !== row.revision) throw new RewardError("This campaign changed. Reload it and try again.", 409);
  return row;
}

router.put("/campaigns/:id", request(async (req, res) => {
  const input = parse(form.extend({ revision }), req.body, "Check the required campaign fields.");
  if (input.id !== req.params.id) throw new RewardError("A campaign ID cannot be changed.");
  const row = await current(req, input.revision);
  const changes = await prepare(req, res, input);
  res.json(serialize(await changeCampaign(row, req.user!.id, "UPDATED", changes)));
}));

router.post("/campaigns/:id/publish", request(async (req, res) => {
  const input = parse(publishRequest, req.body, "Choose a Discord channel and confirm publication.");
  const row = await current(req, input.revision);
  res.json(serialize(await publishReward(res.locals.rewardGuild, row, req.user!.id, input.channelId)));
}));

router.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof RewardError) return res.status(error.status).json({ error: error.message });
  console.error("[Rewards] Dashboard request failed:", error);
  return res.status(502).json({ error: "The reward campaign request could not be completed. Please try again." });
});

export default router;
