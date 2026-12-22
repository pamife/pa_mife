export const punishmentCaseTags = ["ban", "mute", "active", "expired", "revoked", "replaced", "evidence"] as const;
export type PunishmentCaseTag = typeof punishmentCaseTags[number];

export const punishmentCaseDefaults = {
  sourceId: "", forumId: "", webhookIds: [] as string[], roleIds: [] as string[], errorChannelId: undefined as string | undefined,
  tags: { ban: "", mute: "", active: "", expired: "", revoked: "", replaced: "", evidence: "" },
  brand: "Minecraft", lookupLimit: 50, importLimit: 100, retries: 3,
};
export type PunishmentCaseSettings = typeof punishmentCaseDefaults;

type Choice = { id: string; name: string };
export type PunishmentCaseOptions = {
  channels: Choice[];
  forums: (Choice & { tags: Choice[] })[];
  roles: Choice[];
};
