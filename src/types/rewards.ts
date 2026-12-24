export const rewardButtonColors = { blue: 1, gray: 2, green: 3, red: 4 } as const;

export interface RewardCampaignForm {
  id: string;
  name: string;
  title: string;
  description: string;
  accent: string;
  buttonLabel: string;
  buttonEmoji: string;
  buttonStyle: number;
  rewardRoles: string[];
  requiredRoles: string[];
  startsAt: string;
  endsAt: string;
  claimLimit: string;
}

export interface RewardCampaignSummary extends RewardCampaignForm {
  revision: number;
  status: string;
  channelId: string | null;
  messageId: string | null;
}
