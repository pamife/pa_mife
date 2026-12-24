"use client";

import React, { useState, useEffect } from "react";
import {
  MessageSquareText,
  Plus,
  Trash2,
  Copy,
  Send,
  RefreshCw,
  Edit,
  Sparkles,
  Layers,
  Palette,
  Eye,
  Check,
  AlertCircle,
  Hash,
  ExternalLink,
  ChevronUp,
  ChevronDown,
  Image as ImageIcon,
  Type,
  Split,
  MousePointerClick,
  FileText,
  Bookmark,
  FolderOpen,
  Settings2,
  Shield,
  MessageCircle,
  Mail,
  Zap,
  CheckCircle2,
  Code,
  RotateCcw,
  Wand2,
  Download,
  Smile,
  CalendarClock,
  Gift,
} from "lucide-react";
import { useToast } from "../ToastContainer";
import { api } from "@/lib/api";
import { QuickImportModal } from "../QuickImportModal";
import { RewardCampaignsView } from "./RewardCampaignsView";

interface Channel {
  id: string;
  name: string;
  type: number;
}

interface Role {
  id: string;
  name: string;
  color: string;
  position: number;
}

interface GuildEmoji {
  id: string;
  name: string;
  url?: string;
  animated?: boolean;
}

export type ActionType =
  | "EPHEMERAL_REPLY"
  | "ROLE_TOGGLE"
  | "ROLE_ADD"
  | "ROLE_REMOVE"
  | "SEND_DM"
  | "LINK"
  | "CUSTOM_ID";

export interface ButtonActionItem {
  id?: string;
  actionType: ActionType | string;
  ephemeralText?: string;
  targetCustomMessageId?: string;
  roleId?: string;
  roleAddMessage?: string;
  roleRemoveMessage?: string;
  dmText?: string;
  url?: string;
  customId?: string;
}

export interface ButtonItem {
  id: string;
  style: "Primary" | "Secondary" | "Success" | "Danger" | "Link";
  label: string;
  emoji?: string;
  url?: string;
  customId?: string;
  disabled?: boolean;
  actionType?: ActionType | string;
  actionData?: ButtonActionItem;
  actions?: ButtonActionItem[];
}

export interface ComponentItem {
  id: string;
  type: "text" | "separator" | "media_gallery" | "section" | "action_row";
  content?: string;
  spacing?: number;
  divider?: boolean;
  items?: Array<{ url: string; description?: string; spoiler?: boolean }>;
  accessory?: {
    type: "thumbnail" | "button";
    url?: string;
    spoiler?: boolean;
    style?: string | number;
    label?: string;
    customId?: string;
    emoji?: string;
    disabled?: boolean;
    actionType?: ActionType | string;
    actionData?: ButtonActionItem;
    actions?: ButtonActionItem[];
  };
  buttons?: ButtonItem[];
}

export interface CustomMessageData {
  id?: string;
  guildId: string;
  name: string;
  description?: string;
  mode: "components_v2" | "embed" | "plain";
  channelId?: string;
  messageId?: string | null;
  content?: string;
  flags?: number;
  accentColor?: string | null;
  spoiler?: boolean;
  containerConfig: ComponentItem[];
  embedConfig?: {
    title?: string;
    description?: string;
    color?: string;
    url?: string;
    authorName?: string;
    authorIcon?: string;
    authorUrl?: string;
    thumbnail?: string;
    image?: string;
    footerText?: string;
    footerIcon?: string;
    showTimestamp?: boolean;
    fields?: Array<{ name: string; value: string; inline?: boolean }>;
  };
  componentsConfig?: Array<{
    buttons: ButtonItem[];
  }>;
  lastSentAt?: string;
}

interface CustomMessagesViewProps {
  channels: Channel[];
  roles?: Role[];
  emojis?: GuildEmoji[];
  selectedGuildId: string | null;
  botStatus: { ready: boolean; tag: string; ping: number } | null;
  guilds?: any[];
}

interface ScheduledMessage {
  id: string;
  name: string;
  channelId: string;
  scheduledAt: string;
  status: "pending" | "sending" | "sent" | "failed";
  messageId: string | null;
  error: string | null;
}

interface ScheduleDetail extends ScheduledMessage {
  revision: number;
  messageData: CustomMessageData;
  companionLocked: boolean;
}

function localScheduleTime(iso: string) {
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

const messageModes = {
  components_v2: "Components V2",
  embed: "Embed",
  plain: "Nur Text",
} as const;

const scheduleStatuses: Record<ScheduledMessage["status"], string> = {
  pending: "Geplant",
  sending: "Wird gesendet",
  sent: "Gesendet",
  failed: "Fehlgeschlagen",
};

function toDiscordEmojiMarkup(emoji: GuildEmoji): string {
  return `<${emoji.animated ? "a" : ""}:${emoji.name}:${emoji.id}>`;
}

function GuildEmojiPicker({
  emojis,
  onSelect,
}: {
  emojis: GuildEmoji[];
  onSelect: (emoji: string) => void;
}) {
  if (emojis.length === 0) return null;

  return (
    <details className="relative shrink-0">
      <summary
        className="list-none p-1.5 rounded-lg bg-panel border border-line text-zinc-400 hover:text-white hover:border-discord-brand cursor-pointer"
        title="Server-Emoji auswählen"
      >
        <Smile className="w-3.5 h-3.5" />
      </summary>
      <div className="absolute right-0 top-full mt-1 z-50 w-64 max-h-44 overflow-y-auto rounded-xl border border-[#34343a] bg-[#111218] p-2 shadow-2xl">
        <p className="px-1 pb-2 text-[10px] font-bold uppercase tracking-wider text-zinc-500">Servereigene Emojis</p>
        <div className="grid grid-cols-8 gap-1">
          {emojis.map((emoji) => (
            <button
              key={emoji.id}
              type="button"
              onClick={(event) => {
                onSelect(toDiscordEmojiMarkup(emoji));
                event.currentTarget.closest("details")?.removeAttribute("open");
              }}
              className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-[#27272a]"
              title={`:${emoji.name}:`}
            >
              {emoji.url ? (
                <img src={emoji.url} alt={`:${emoji.name}:`} className="h-5 w-5 object-contain" />
              ) : (
                <span className="text-[9px] text-zinc-300">:{emoji.name.slice(0, 2)}:</span>
              )}
            </button>
          ))}
        </div>
      </div>
    </details>
  );
}

const PRESET_TEMPLATES = [
  {
    name: "Server Rules & Guidelines",
    description: "Modern Discord Components V2 server rules layout with sections and links.",
    mode: "components_v2" as const,
    accentColor: "#5865F2",
    spoiler: false,
    containerConfig: [
      {
        id: "block-1",
        type: "section" as const,
        content: "# 📜 Server Rules & Code of Conduct\nWelcome to our community! Please follow these guidelines to keep our server friendly and safe for everyone.",
        accessory: {
          type: "thumbnail" as const,
          url: "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=150",
        },
      },
      { id: "block-2", type: "separator" as const, divider: true },
      {
        id: "block-3",
        type: "text" as const,
        content: "### 1. Be Respectful\nTreat all members with respect. No harassment, hate speech, sexism, or discrimination.\n\n### 2. No Spam or Self-Promotion\nDo not post unsolicited advertisement, mass pings, or excessive message spam.\n\n### 3. Follow Discord TOS\nAll members must strictly abide by [Discord's Terms of Service](https://discord.com/terms).",
      },
      { id: "block-4", type: "separator" as const, divider: false },
      {
        id: "block-5",
        type: "action_row" as const,
        buttons: [
          {
            id: "btn-1",
            style: "Link" as const,
            label: "Discord Guidelines",
            url: "https://discord.com/guidelines",
            emoji: "🔗",
            actionType: "LINK" as const,
          },
          {
            id: "btn-2",
            style: "Success" as const,
            label: "I Agree to Rules",
            emoji: "✅",
            actions: [
              {
                actionType: "EPHEMERAL_REPLY",
                ephemeralText: "🎉 Thank you {user}! You have accepted the server rules.",
              },
            ],
          },
        ],
      },
    ],
  },
  {
    name: "Role Notification / Ping Hub",
    description: "Buttons with instant Self-Role toggle actions and combined ephemeral feedback.",
    mode: "components_v2" as const,
    accentColor: "#9B59B6",
    spoiler: false,
    containerConfig: [
      {
        id: "block-1",
        type: "text" as const,
        content: "# 🔔 Notification Role Selector\nClick the buttons below to receive or remove announcement pings.",
      },
      { id: "block-2", type: "separator" as const, divider: true },
      {
        id: "block-3",
        type: "action_row" as const,
        buttons: [
          {
            id: "btn-pings",
            style: "Primary" as const,
            label: "Announcements Ping",
            emoji: "📢",
            actions: [
              {
                actionType: "EPHEMERAL_REPLY",
                ephemeralText: "🔔 Notification role preference updated for {user}!",
              },
            ],
          },
          {
            id: "btn-events",
            style: "Success" as const,
            label: "Events & Giveaways",
            emoji: "🎉",
            actions: [
              {
                actionType: "EPHEMERAL_REPLY",
                ephemeralText: "🎁 Events & Giveaway pings enabled for {user}!",
              },
            ],
          },
        ],
      },
    ],
  },
  {
    name: "Support & Help Desk",
    description: "Structured hub with contact sections and direct support action buttons.",
    mode: "components_v2" as const,
    accentColor: "#F0B232",
    spoiler: false,
    containerConfig: [
      {
        id: "block-1",
        type: "section" as const,
        content: "# 🎫 Help & Support Center\nNeed assistance or have questions? Our support team is here for you 24/7.",
        accessory: {
          type: "button" as const,
          style: "Primary",
          label: "Ticket Info",
          customId: "support_info",
          emoji: "📩",
          actions: [
            {
              actionType: "EPHEMERAL_REPLY",
              ephemeralText: "🎫 Please visit our `#tickets` channel or open a support session to reach out to our staff team.",
            },
          ],
        },
      },
      { id: "block-2", type: "separator" as const, divider: true },
      {
        id: "block-3",
        type: "text" as const,
        content: "### Frequently Asked Questions\n- **How do I verify?** Check `#verification` to unlock all channels.\n- **How do I report a player?** Open a ticket using our support system.\n- **Where are server announcements?** Keep an eye on `#announcements`.",
      },
    ],
  },
];

export const PRESET_COLORS = [
  { name: "Neutral Dark (Invisible Border)", hex: "#242429" },
  { name: "Discord Blurple", hex: "#5865F2" },
  { name: "Emerald Green", hex: "#23A55A" },
  { name: "Crimson Red", hex: "#F23F43" },
  { name: "Amber Gold", hex: "#F0B232" },
  { name: "Deep Violet", hex: "#9B59B6" },
  { name: "Cyan Teal", hex: "#1ABC9C" },
  { name: "OLED Dark", hex: "#111214" },
];

export function CustomMessagesView({
  channels,
  roles = [],
  emojis = [],
  selectedGuildId,
  botStatus,
  guilds = [],
}: CustomMessagesViewProps) {
  const { showToast } = useToast();

  const [savedMessages, setSavedMessages] = useState<CustomMessageData[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<"editor" | "library" | "scheduled" | "rewards">("editor");
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduledAt, setScheduledAt] = useState("");
  const [schedules, setSchedules] = useState<ScheduledMessage[] | null>(null);
  const [schedulePage, setSchedulePage] = useState(1);
  const [hasOlderSchedules, setHasOlderSchedules] = useState(false);
  const [scheduleError, setScheduleError] = useState("");
  const [scheduleEdit, setScheduleEdit] = useState<{
    job: ScheduleDetail;
    draft: CustomMessageData;
    draftTime: string;
  } | null>(null);
  const editingSent = scheduleEdit?.job.status === "sent";
  const lockedV2 = editingSent && scheduleEdit.job.messageData.mode === "components_v2";
  const [memberQuery, setMemberQuery] = useState("");
  const [mentionMembers, setMentionMembers] = useState<Array<{ id: string; displayName: string; user: { username: string } }>>([]);
  const [previewTab, setPreviewTab] = useState<"visual" | "json">("visual");
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);

  // JSON Raw Editor State
  const [rawJsonText, setRawJsonText] = useState("");
  const [jsonError, setJsonError] = useState<string | null>(null);

  // State for Multi-Action Config Modal
  const [actionModalOpen, setActionModalOpen] = useState(false);
  const [activeButtonTarget, setActiveButtonTarget] = useState<{
    blockIndex?: number;
    buttonIndex?: number;
    isSectionAccessory?: boolean;
    buttonData: ButtonItem | any;
    actions: ButtonActionItem[];
  } | null>(null);

  // Current active message being edited
  const [currentMessage, setCurrentMessage] = useState<CustomMessageData>({
    guildId: selectedGuildId || "",
    name: "New Announcement",
    description: "",
    mode: "components_v2",
    channelId: channels.find((c) => c.type === 0)?.id || "",
    messageId: null,
    content: "",
    accentColor: "#242429",
    spoiler: false,
    containerConfig: [
      {
        id: "b-" + Date.now(),
        type: "text",
        content: "# 🎉 Hello Discord!\nThis is a custom message crafted with **Discord Components V2**.",
      },
    ],
    embedConfig: {
      title: "Classic Embed Title",
      description: "Embed description formatted in markdown.",
      color: "#242429",
      showTimestamp: true,
      fields: [],
    },
    componentsConfig: [],
  });

  const textChannels = channels.filter((channel) => channel.type === 0 || channel.type === 5);
  const schedulesPath = `/guilds/${selectedGuildId}/custom-messages/schedules`;

  useEffect(() => {
    if (!selectedGuildId || activeTab !== "scheduled") return;
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const { data } = await api.get<{ messages: ScheduledMessage[]; hasMore: boolean }>(schedulesPath, {
          params: { page: schedulePage }, signal: controller.signal,
        });
        setSchedules(data.messages);
        setHasOlderSchedules(data.hasMore);
        setScheduleError("");
      } catch {
        if (!controller.signal.aborted) setScheduleError("Geplante Nachrichten konnten nicht geladen werden.");
      }
    };
    void refresh();
    const interval = window.setInterval(refresh, 5_000);
    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, [activeTab, schedulesPath, selectedGuildId, schedulePage]);

  const changeSchedulePage = (page: number) => {
    setSchedules(null);
    setHasOlderSchedules(false);
    setSchedulePage(page);
  };

  useEffect(() => {
    if (!selectedGuildId || memberQuery.trim().length < 2) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      try {
        const { data } = await api.get(`/guilds/${selectedGuildId}/members`, {
          params: { q: memberQuery.trim(), limit: 10 },
          signal: controller.signal,
        });
        setMentionMembers(data.slice(0, 10));
      } catch {
        if (!controller.signal.aborted) setMentionMembers([]);
      }
    }, 250);
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [memberQuery, selectedGuildId]);

  const insertMention = (mention: string) => {
    const content = [currentMessage.content?.trimEnd(), mention].filter(Boolean).join(" ");
    if (content.length > 2000) {
      showToast("Discord erlaubt maximal 2.000 Zeichen im Nachrichtentext.", "error");
      return;
    }
    setCurrentMessage({ ...currentMessage, content });
  };

  const editSchedule = async (id: string) => {
    try {
      setLoading(true);
      const { data: job } = await api.get<ScheduleDetail>(`${schedulesPath}/${id}`);
      if (job.status !== "pending" && !(job.status === "sent" && job.messageId)) {
        showToast("Diese Nachricht kann derzeit nicht bearbeitet werden.", "error");
        return;
      }
      loadMessageIntoEditor({ ...job.messageData, guildId: selectedGuildId, channelId: job.channelId, messageId: job.messageId });
      setScheduleEdit({ job, draft: currentMessage, draftTime: scheduledAt });
      setScheduledAt(localScheduleTime(job.scheduledAt));
    } catch (error: any) {
      showToast(error.response?.data?.error || "Nachricht konnte nicht geladen werden.", "error");
    } finally {
      setLoading(false);
    }
  };

  const closeScheduleEdit = () => {
    if (!scheduleEdit) return;
    setCurrentMessage(scheduleEdit.draft);
    setScheduledAt(scheduleEdit.draftTime);
    setScheduleEdit(null);
    setActiveTab("scheduled");
  };

  const handleSchedule = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedGuildId || !currentMessage.channelId) return;
    const job = scheduleEdit?.job;
    const date = new Date(job && localScheduleTime(job.scheduledAt) === scheduledAt ? job.scheduledAt : scheduledAt);
    if (!editingSent && (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now())) {
      showToast("Wähle einen Versandtermin in der Zukunft.", "error");
      return;
    }
    try {
      setLoading(true);
      const data = {
        channelId: currentMessage.channelId,
        messageData: currentMessage,
        scheduledAt: editingSent ? undefined : date.toISOString(),
      };
      if (job) {
        await api.put(`${schedulesPath}/${job.id}`, { ...data, status: job.status, revision: job.revision });
        closeScheduleEdit();
        showToast(editingSent ? "Discord-Post aktualisiert." : "Planung gespeichert.", "success");
        return;
      }
      await api.post(schedulesPath, data);
      setScheduledAt("");
      setScheduleOpen(false);
      changeSchedulePage(1);
      setActiveTab("scheduled");
      showToast("Nachricht eingeplant.", "success");
    } catch (error: any) {
      showToast(error.response?.data?.error || "Nachricht konnte nicht gespeichert werden.", "error");
    } finally {
      setLoading(false);
    }
  };

  const cancelSchedule = async (id: string) => {
    try {
      setLoading(true);
      await api.delete(`${schedulesPath}/${id}`);
      setSchedules((previous) => previous?.filter((schedule) => schedule.id !== id) ?? null);
      showToast("Versand abgesagt.", "success");
    } catch (error: any) {
      showToast(error.response?.data?.error || "Versand konnte nicht abgesagt werden.", "error");
    } finally {
      setLoading(false);
    }
  };

  const renderButtonEmoji = (emoji?: string) => {
    if (!emoji) return null;
    const customEmoji = /^<a?:([a-zA-Z0-9_]+):(\d{17,20})>$/.exec(emoji.trim());
    if (!customEmoji) return <span>{emoji}</span>;

    const guildEmoji = emojis.find((item) => item.id === customEmoji[2]);
    return (
      <img
        src={guildEmoji?.url || `https://cdn.discordapp.com/emojis/${customEmoji[2]}.webp?size=48&quality=lossless`}
        alt={`:${customEmoji[1]}:`}
        className="h-4 w-4 object-contain"
      />
    );
  };

  const renderTextWithGuildEmojis = (text: string) => {
    const displayText = text
      .replace(/`:([a-zA-Z0-9_]{2,32}):`/g, (match, name: string) => {
        return emojis.some((item) => item.name.toLowerCase() === name.toLowerCase()) ? `:${name}:` : match;
      })
      .replace(/`(<a?:[a-zA-Z0-9_]+:\d{17,20}>)`/g, "$1");
    const parts: React.ReactNode[] = [];
    const emojiPattern = /<(a?):([a-zA-Z0-9_]+):(\d{17,20})>|:([a-zA-Z0-9_]{2,32}):/g;
    let cursor = 0;
    let match: RegExpExecArray | null;

    while ((match = emojiPattern.exec(displayText)) !== null) {
      if (match.index > cursor) parts.push(displayText.slice(cursor, match.index));

      const emojiId = match[3];
      const emojiName = match[2] || match[4];
      const guildEmoji = emojiId
        ? emojis.find((item) => item.id === emojiId)
        : emojis.find((item) => item.name.toLowerCase() === emojiName.toLowerCase());

      if (guildEmoji || emojiId) {
        const resolvedId = guildEmoji?.id || emojiId;
        const animated = guildEmoji?.animated || match[1] === "a";
        parts.push(
          <img
            key={`${match.index}-${resolvedId}`}
            src={guildEmoji?.url || `https://cdn.discordapp.com/emojis/${resolvedId}.${animated ? "gif" : "webp"}?size=48&quality=lossless`}
            alt={`:${emojiName}:`}
            title={`:${emojiName}:`}
            className="mx-0.5 inline-block h-5 w-5 align-text-bottom object-contain"
          />
        );
      } else {
        parts.push(match[0]);
      }

      cursor = emojiPattern.lastIndex;
    }

    if (cursor < displayText.length) parts.push(displayText.slice(cursor));
    return parts.length > 0 ? parts : displayText;
  };

  // Keep Raw JSON text synced when currentMessage changes (if not editing JSON directly)
  useEffect(() => {
    try {
      setRawJsonText(JSON.stringify(currentMessage, null, 2));
      setJsonError(null);
    } catch (e) {
      // Ignore
    }
  }, [currentMessage]);

  // Fetch saved custom messages
  const fetchMessages = async () => {
    if (!selectedGuildId) return;
    try {
      setLoading(true);
      const res = await api.get(`/guilds/${selectedGuildId}/custom-messages`);
      const parsed = (res.data || []).map((m: any) => ({
        ...m,
        containerConfig: typeof m.containerConfig === "string" ? JSON.parse(m.containerConfig || "[]") : m.containerConfig,
        embedConfig: typeof m.embedConfig === "string" ? JSON.parse(m.embedConfig || "{}") : m.embedConfig,
        componentsConfig: typeof m.componentsConfig === "string" ? JSON.parse(m.componentsConfig || "[]") : m.componentsConfig,
      }));
      setSavedMessages(parsed);
    } catch (err: any) {
      console.error("Error loading custom messages:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchMessages();
  }, [selectedGuildId]);

  // Apply JSON Changes from the Raw Editor to the Designer State
  const handleApplyJsonChanges = () => {
    try {
      const parsed = JSON.parse(rawJsonText);
      if (!parsed || typeof parsed !== "object") {
        throw new Error("JSON must be a valid object.");
      }
      if (parsed.content != null && typeof parsed.content !== "string") {
        throw new Error("Der Nachrichtentext muss aus Text bestehen.");
      }
      if (parsed.mode !== undefined && !Object.hasOwn(messageModes, parsed.mode)) {
        throw new Error("Ungültiges Nachrichtenformat.");
      }
      if (lockedV2 && parsed.mode !== undefined && parsed.mode !== "components_v2") {
        throw new Error("Ein veröffentlichter Components-V2-Post muss dieses Format behalten.");
      }

      setCurrentMessage({
        ...currentMessage,
        ...parsed,
        ...(editingSent && {
          channelId: scheduleEdit.job.channelId,
          messageId: scheduleEdit.job.messageId,
          ...(scheduleEdit.job.companionLocked && { content: currentMessage.content }),
        }),
        containerConfig: Array.isArray(parsed.containerConfig) ? parsed.containerConfig : (currentMessage.containerConfig || []),
        embedConfig: typeof parsed.embedConfig === "object" ? parsed.embedConfig : (currentMessage.embedConfig || {}),
        componentsConfig: Array.isArray(parsed.componentsConfig) ? parsed.componentsConfig : (currentMessage.componentsConfig || []),
      });
      setJsonError(null);
      showToast("✅ JSON payload successfully applied to Designer!", "success");
    } catch (err: any) {
      setJsonError(err.message || "Invalid JSON syntax.");
      showToast("Invalid JSON syntax: " + err.message, "error");
    }
  };

  // Format JSON text
  const handleFormatJson = () => {
    try {
      const parsed = JSON.parse(rawJsonText);
      setRawJsonText(JSON.stringify(parsed, null, 2));
      setJsonError(null);
      showToast("JSON formatted.", "info");
    } catch (e: any) {
      setJsonError(e.message);
    }
  };

  // Handle saving message to DB
  const handleSaveMessage = async () => {
    if (!selectedGuildId) return;
    if (!currentMessage.name.trim()) {
      showToast("Please provide a name for this custom message.", "error");
      return;
    }

    try {
      setLoading(true);
      if (currentMessage.id) {
        const res = await api.put(`/guilds/${selectedGuildId}/custom-messages/${currentMessage.id}`, currentMessage);
        showToast("Custom message updated in database!", "success");
        setCurrentMessage({
          ...res.data,
          containerConfig: typeof res.data.containerConfig === "string" ? JSON.parse(res.data.containerConfig || "[]") : res.data.containerConfig,
          embedConfig: typeof res.data.embedConfig === "string" ? JSON.parse(res.data.embedConfig || "{}") : res.data.embedConfig,
          componentsConfig: typeof res.data.componentsConfig === "string" ? JSON.parse(res.data.componentsConfig || "[]") : res.data.componentsConfig,
        });
      } else {
        const res = await api.post(`/guilds/${selectedGuildId}/custom-messages`, {
          ...currentMessage,
          guildId: selectedGuildId,
        });
        showToast("Custom message saved successfully!", "success");
        setCurrentMessage({
          ...res.data,
          containerConfig: typeof res.data.containerConfig === "string" ? JSON.parse(res.data.containerConfig || "[]") : res.data.containerConfig,
          embedConfig: typeof res.data.embedConfig === "string" ? JSON.parse(res.data.embedConfig || "{}") : res.data.embedConfig,
          componentsConfig: typeof res.data.componentsConfig === "string" ? JSON.parse(res.data.componentsConfig || "[]") : res.data.componentsConfig,
        });
      }
      fetchMessages();
    } catch (err: any) {
      showToast(err.response?.data?.error || "Failed to save custom message.", "error");
    } finally {
      setLoading(false);
    }
  };

  // Handle Deploy / Send to Discord
  const handleDeployToDiscord = async () => {
    if (!selectedGuildId) return;
    if (!currentMessage.channelId) {
      showToast("Please select a target channel before sending.", "error");
      return;
    }
    if (!botStatus?.ready) {
      showToast("Discord bot is offline. Please start the bot first.", "error");
      return;
    }

    try {
      setLoading(true);
      // Auto-save first if not saved yet
      let messageToDeployId = currentMessage.id;
      if (!messageToDeployId) {
        const saveRes = await api.post(`/guilds/${selectedGuildId}/custom-messages`, {
          ...currentMessage,
          guildId: selectedGuildId,
        });
        messageToDeployId = saveRes.data.id;
        setCurrentMessage({
          ...saveRes.data,
          containerConfig: typeof saveRes.data.containerConfig === "string" ? JSON.parse(saveRes.data.containerConfig || "[]") : saveRes.data.containerConfig,
          embedConfig: typeof saveRes.data.embedConfig === "string" ? JSON.parse(saveRes.data.embedConfig || "{}") : saveRes.data.embedConfig,
          componentsConfig: typeof saveRes.data.componentsConfig === "string" ? JSON.parse(saveRes.data.componentsConfig || "[]") : saveRes.data.componentsConfig,
        });
      }

      const res = await api.post(`/guilds/${selectedGuildId}/custom-messages/${messageToDeployId}/send`, {
        channelId: currentMessage.channelId,
        data: currentMessage,
      });

      showToast(`✅ Successfully deployed message to #${res.data.channelName || "channel"}!`, "success");
      if (res.data.messageId) {
        setCurrentMessage((prev) => ({ ...prev, messageId: res.data.messageId }));
      }
      fetchMessages();
    } catch (err: any) {
      showToast(err.response?.data?.error || "Failed to send message to Discord.", "error");
    } finally {
      setLoading(false);
    }
  };

  // Handle Delete message
  const handleDeleteMessage = async (id: string) => {
    if (!selectedGuildId) return;
    if (!confirm("Are you sure you want to delete this custom message?")) return;

    try {
      setLoading(true);
      await api.delete(`/guilds/${selectedGuildId}/custom-messages/${id}`);
      showToast("Message deleted.", "success");
      if (currentMessage.id === id) {
        handleNewMessage();
      }
      fetchMessages();
    } catch (err: any) {
      showToast("Failed to delete message.", "error");
    } finally {
      setLoading(false);
    }
  };

  // Handle Duplicate message
  const handleDuplicateMessage = async (id: string) => {
    if (!selectedGuildId) return;
    try {
      setLoading(true);
      const res = await api.post(`/guilds/${selectedGuildId}/custom-messages/${id}/duplicate`);
      showToast("Message duplicated!", "success");
      fetchMessages();
      loadMessageIntoEditor(res.data);
    } catch (err: any) {
      showToast("Failed to duplicate message.", "error");
    } finally {
      setLoading(false);
    }
  };

  const loadMessageIntoEditor = (msg: any) => {
    setCurrentMessage({
      ...msg,
      containerConfig: typeof msg.containerConfig === "string" ? JSON.parse(msg.containerConfig || "[]") : (msg.containerConfig || []),
      embedConfig: typeof msg.embedConfig === "string" ? JSON.parse(msg.embedConfig || "{}") : (msg.embedConfig || {}),
      componentsConfig: typeof msg.componentsConfig === "string" ? JSON.parse(msg.componentsConfig || "[]") : (msg.componentsConfig || []),
    });
    setActiveTab("editor");
    showToast(`„${msg.name}“ im Designer geöffnet.`, "info");
  };

  const handleNewMessage = () => {
    setCurrentMessage({
      guildId: selectedGuildId || "",
      name: "New Custom Announcement",
      description: "",
      mode: "components_v2",
      channelId: textChannels[0]?.id || "",
      messageId: null,
      content: "",
      accentColor: "#5865F2",
      spoiler: false,
      containerConfig: [
        {
          id: "b-" + Date.now(),
          type: "text",
          content: "# 📢 Server Announcement\nYour formatted text here...",
        },
      ],
      embedConfig: {
        title: "Embed Title",
        description: "Embed description here...",
        color: "#5865F2",
        showTimestamp: true,
        fields: [],
      },
      componentsConfig: [],
    });
    setActiveTab("editor");
  };

  const applyPreset = (preset: typeof PRESET_TEMPLATES[0]) => {
    setCurrentMessage((prev) => ({
      ...prev,
      name: preset.name,
      description: preset.description,
      mode: preset.mode,
      accentColor: preset.accentColor,
      spoiler: preset.spoiler,
      containerConfig: JSON.parse(JSON.stringify(preset.containerConfig)),
    }));
    setActiveTab("editor");
    showToast(`Applied preset: ${preset.name}`, "info");
  };

  // Component Block Handlers for V2 Container
  const addComponentBlock = (type: ComponentItem["type"]) => {
    if (currentMessage.containerConfig.length >= 10) {
      showToast("Discord limit reached: A container can hold up to 10 component blocks.", "info");
      return;
    }

    const newId = "block-" + Date.now();
    let newBlock: ComponentItem;

    if (type === "text") {
      newBlock = { id: newId, type: "text", content: "### New Text Section\nWrite your rich markdown text here." };
    } else if ((type as any) === "text_button") {
      newBlock = {
        id: newId,
        type: "section",
        content: "### Special Announcement / Feature\nClick the button on the right to interact.",
        accessory: {
          type: "button",
          style: "Primary",
          label: "Click Here",
          actions: [
            {
              id: "act-1",
              actionType: "EPHEMERAL_REPLY",
              ephemeralText: "✅ Button clicked by {user}!",
            },
          ],
        },
      };
    } else if ((type as any) === "text_thumbnail" || type === "section") {
      newBlock = {
        id: newId,
        type: "section",
        content: "### Featured Section\nHighlight important information with a thumbnail image on the right.",
        accessory: {
          type: "thumbnail",
          url: "https://images.unsplash.com/photo-1550745165-9bc0b252726f?w=150",
        },
      };
    } else if (type === "separator") {
      newBlock = { id: newId, type: "separator", divider: true };
    } else if (type === "media_gallery") {
      newBlock = {
        id: newId,
        type: "media_gallery",
        items: [{ url: "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=600", description: "" }],
      };
    } else {
      newBlock = {
        id: newId,
        type: "action_row",
        buttons: [
          {
            id: "btn-" + Date.now(),
            style: "Primary",
            label: "Button",
            actions: [
              {
                id: "act-1",
                actionType: "EPHEMERAL_REPLY",
                ephemeralText: "✅ You clicked the button, {user}!",
              },
            ],
          },
        ],
      };
    }

    setCurrentMessage((prev) => ({
      ...prev,
      containerConfig: [...prev.containerConfig, newBlock],
    }));
  };

  const removeComponentBlock = (index: number) => {
    setCurrentMessage((prev) => ({
      ...prev,
      containerConfig: prev.containerConfig.filter((_, i) => i !== index),
    }));
  };

  const moveComponentBlock = (index: number, direction: "up" | "down") => {
    const list = [...currentMessage.containerConfig];
    const targetIndex = direction === "up" ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= list.length) return;
    const temp = list[index];
    list[index] = list[targetIndex];
    list[targetIndex] = temp;
    setCurrentMessage((prev) => ({ ...prev, containerConfig: list }));
  };

  const updateBlock = (index: number, patch: Partial<ComponentItem>) => {
    setCurrentMessage((prev) => {
      const next = [...prev.containerConfig];
      next[index] = { ...next[index], ...patch };
      return { ...prev, containerConfig: next };
    });
  };

  // Open Multi-Action Configurator Modal
  const openButtonActionModal = (
    blockIndex: number,
    buttonIndex?: number,
    isSectionAccessory?: boolean,
    buttonData?: any
  ) => {
    // Normalise existing actions list
    let existingActions: ButtonActionItem[] = [];
    if (Array.isArray(buttonData?.actions) && buttonData.actions.length > 0) {
      existingActions = JSON.parse(JSON.stringify(buttonData.actions));
    } else if (buttonData?.actionData) {
      existingActions = [JSON.parse(JSON.stringify(buttonData.actionData))];
    } else if (buttonData?.actionType) {
      existingActions = [
        {
          id: "act-1",
          actionType: buttonData.actionType,
          ephemeralText: buttonData.responseMessage || "✅ Action processed for {user}!",
          url: buttonData.url,
          customId: buttonData.customId,
        },
      ];
    } else {
      existingActions = [
        {
          id: "act-1",
          actionType: "EPHEMERAL_REPLY",
          ephemeralText: "✅ Action processed for {user}!",
        },
      ];
    }

    setActiveButtonTarget({
      blockIndex,
      buttonIndex,
      isSectionAccessory,
      buttonData: { ...buttonData },
      actions: existingActions,
    });
    setActionModalOpen(true);
  };

  // Save Multi-Actions back to Button
  const saveButtonActions = () => {
    if (!activeButtonTarget) return;
    const { blockIndex, buttonIndex, isSectionAccessory, buttonData, actions } = activeButtonTarget;

    const linkActions = actions.filter((action) => action.actionType === "LINK");
    if (linkActions.length > 0 && actions.length > 1) {
      showToast("Ein Link-Button kann nicht mit weiteren Aktionen kombiniert werden.", "error");
      return;
    }

    if (linkActions.length === 1) {
      try {
        const url = new URL(linkActions[0].url || "");
        if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error();
      } catch {
        showToast("Bitte gib für den Link-Button eine gültige HTTP- oder HTTPS-URL ein.", "error");
        return;
      }
    }

    const updatedBtn = {
      ...buttonData,
      actions: actions,
      // For backwards compatibility, set primary action
      actionType: actions[0]?.actionType || "EPHEMERAL_REPLY",
      actionData: actions[0] || undefined,
      // Discord link buttons use a URL instead of an interaction custom_id.
      style: linkActions.length === 1 ? "Link" : (buttonData.style === "Link" ? "Primary" : buttonData.style),
      url: linkActions.length === 1 ? linkActions[0].url?.trim() : (buttonData.style === "Link" ? undefined : buttonData.url),
    };

    if (blockIndex !== undefined) {
      if (isSectionAccessory) {
        updateBlock(blockIndex, {
          accessory: {
            ...currentMessage.containerConfig[blockIndex]?.accessory,
            ...updatedBtn,
          },
        });
      } else if (buttonIndex !== undefined) {
        const nextButtons = [...(currentMessage.containerConfig[blockIndex]?.buttons || [])];
        nextButtons[buttonIndex] = {
          ...nextButtons[buttonIndex],
          ...updatedBtn,
        };
        updateBlock(blockIndex, { buttons: nextButtons });
      }
    }
    setActionModalOpen(false);
    showToast("Button actions saved!", "success");
  };

  // Markdown quick toolbar helper
  const insertMarkdown = (blockIndex: number, before: string, after: string = "") => {
    const block = currentMessage.containerConfig[blockIndex];
    if (!block || block.type !== "text") return;
    const current = block.content || "";
    updateBlock(blockIndex, { content: `${current}\n${before}Highlighted Text${after}` });
  };

  return (
    <div className="flex-1 flex flex-col h-screen overflow-hidden bg-canvas text-slate-200">
      {/* Top Header Bar */}
      <header className="z-20 flex min-h-16 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line bg-canvas px-4 py-2 sm:px-6">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-400">
            <MessageSquareText className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold text-white tracking-tight">Benutzerdefinierte Nachrichten & Ankündigungen</h1>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 flex items-center gap-1">
                <Sparkles className="w-3 h-3" /> Discord V2 Komponenten
              </span>
            </div>
            <p className="text-xs text-slate-400">
              {scheduleEdit
                ? (editingSent ? "Gesendete Nachricht bearbeiten" : "Geplante Nachricht bearbeiten")
                : activeTab === "rewards" ? "Create reward campaigns and publish claim announcements"
                : "Discord-Nachrichten gestalten, sofort senden oder für später planen"}
            </p>
          </div>
        </div>

        {scheduleEdit ? (
          <div className="flex items-center gap-2.5">
            <button type="button" disabled={loading} onClick={closeScheduleEdit}
              className="rounded-lg border border-line px-3 py-2 text-xs font-semibold hover:bg-raised disabled:opacity-50">
              Abbrechen
            </button>
            <button type="submit" form="schedule-form"
              disabled={loading || !currentMessage.channelId || (currentMessage.mode === "plain" && !currentMessage.content?.trim())}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-50">
              {editingSent ? "Discord-Post aktualisieren" : "Planung speichern"}
            </button>
          </div>
        ) : <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          {/* Top View Toggle: Designer vs Saved Library */}
          <div className="flex max-w-full items-center overflow-x-auto whitespace-nowrap rounded-xl border border-line bg-panel p-1">
            <button
              disabled={loading}
              aria-pressed={activeTab === "editor"}
              onClick={() => setActiveTab("editor")}
              className={`flex shrink-0 items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === "editor"
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Edit className="w-3.5 h-3.5" />
              <span>Designer</span>
            </button>
            <button
              disabled={loading}
              aria-pressed={activeTab === "library"}
              onClick={() => setActiveTab("library")}
              className={`flex shrink-0 items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === "library"
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Gespeicherte ({savedMessages.length})</span>
            </button>
            <button
              disabled={loading}
              aria-pressed={activeTab === "scheduled"}
              onClick={() => setActiveTab("scheduled")}
              className={`flex shrink-0 items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold ${activeTab === "scheduled" ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-white"}`}
            >
              <CalendarClock className="w-3.5 h-3.5" />
              Geplante
            </button>
            {selectedGuildId && <button type="button" disabled={loading} aria-pressed={activeTab === "rewards"} onClick={() => setActiveTab("rewards")}
              className={`flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold ${activeTab === "rewards" ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-white"}`}>
              <Gift className="w-3.5 h-3.5" /> Reward Claims
            </button>}
          </div>

          {activeTab !== "rewards" && <>
          {/* Preset Templates Dropdown */}
          <div className="relative group">
            <button className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-panel hover:bg-raised text-slate-300 text-xs font-semibold border border-line transition-all cursor-pointer">
              <Bookmark className="w-3.5 h-3.5 text-amber-400" />
              <span>Vorlagen</span>
              <ChevronDown className="w-3 h-3 text-slate-500" />
            </button>
            <div className="absolute right-0 top-full mt-1 w-64 bg-[#0f1626] border border-line rounded-xl shadow-2xl p-1.5 hidden group-hover:block z-50 animate-in fade-in duration-100">
              <div className="text-[10px] font-bold uppercase text-slate-400 px-2 py-1">Schnellvorlagen</div>
              {PRESET_TEMPLATES.map((p, idx) => (
                <button
                  key={idx}
                  onClick={() => applyPreset(p)}
                  className="w-full text-left p-2 rounded-lg hover:bg-[#182338] transition-colors cursor-pointer"
                >
                  <p className="text-xs font-bold text-white">{p.name}</p>
                  <p className="text-[10px] text-slate-400 line-clamp-1">{p.description}</p>
                </button>
              ))}
            </div>
          </div>

          {/* New Message Button */}
          <button
            disabled={loading}
            onClick={handleNewMessage}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-panel hover:bg-raised text-slate-300 text-xs font-semibold border border-line transition-all cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 text-emerald-400" />
            <span>Neu</span>
          </button>

          {/* Save Button */}
          <button
            onClick={handleSaveMessage}
            disabled={loading}
            className="flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold shadow-md shadow-indigo-600/25 transition-all disabled:opacity-50 cursor-pointer"
          >
            <Bookmark className="w-3.5 h-3.5" />
            <span>{currentMessage.id ? "Änderungen speichern" : "Nachricht speichern"}</span>
          </button>
          </>}
        </div>}
      </header>

      {/* Main Content Area */}
      {activeTab === "rewards" && selectedGuildId ? (
        <div className="flex-1 overflow-y-auto">
          <RewardCampaignsView guildId={selectedGuildId} roles={roles} channels={channels} emojis={emojis} />
        </div>
      ) : activeTab === "scheduled" ? (
        <div className="flex-1 overflow-y-auto p-6">
          <div className="max-w-4xl mx-auto space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-bold text-white">Geplante Nachrichten</h2>
              {(schedulePage > 1 || hasOlderSchedules) && (
                <nav aria-label="Nachrichtenverlauf" className="flex items-center gap-3 text-xs text-slate-300">
                  <button disabled={loading || schedulePage === 1} onClick={() => changeSchedulePage(schedulePage - 1)}
                    className="rounded-lg border border-line px-3 py-1.5 hover:bg-raised disabled:opacity-40">Neuere</button>
                  Seite {schedulePage}
                  <button disabled={loading || !hasOlderSchedules} onClick={() => changeSchedulePage(schedulePage + 1)}
                    className="rounded-lg border border-line px-3 py-1.5 hover:bg-raised disabled:opacity-40">Ältere</button>
                </nav>
              )}
            </div>
            {scheduleError && <p role="alert" className="text-sm text-rose-400">{scheduleError}</p>}
            {!selectedGuildId && <p className="text-sm text-slate-400">Wähle einen Server aus.</p>}
            {selectedGuildId && !schedules && !scheduleError && <p className="text-sm text-slate-400">Lädt …</p>}
            {schedules?.length === 0 && <p className="text-sm text-slate-400">Für diesen Server sind keine Nachrichten eingeplant.</p>}
            {schedules?.map((schedule) => (
              <article key={schedule.id} className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-line bg-panel p-4">
                <div className="min-w-0 space-y-1">
                  <h3 className="break-words text-sm font-bold text-white">{schedule.name}</h3>
                  <p className="text-xs text-slate-400">
                    #{channels.find((channel) => channel.id === schedule.channelId)?.name || schedule.channelId}
                    {" · "}
                    <time dateTime={schedule.scheduledAt}>{new Date(schedule.scheduledAt).toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" })}</time>
                    {" · "}{scheduleStatuses[schedule.status]}
                  </p>
                  {schedule.error && <p className="break-words text-xs text-rose-400">{schedule.error}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  {(schedule.status === "pending" || (schedule.status === "sent" && schedule.messageId)) && (
                    <button disabled={loading} onClick={() => editSchedule(schedule.id)}
                      className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50">
                      <Edit className="h-3.5 w-3.5" /> Bearbeiten
                    </button>
                  )}
                  {schedule.status === "pending" && (
                    <button disabled={loading} onClick={() => cancelSchedule(schedule.id)} className="rounded-lg border border-line px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-raised disabled:opacity-50">
                      Absagen
                    </button>
                  )}
                  {schedule.messageId && (
                    <a href={`https://discord.com/channels/${selectedGuildId}/${schedule.channelId}/${schedule.messageId}`} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs text-indigo-300 hover:text-white">
                      In Discord öffnen <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </article>
            ))}
          </div>
        </div>
      ) : activeTab === "library" ? (
        /* SAVED MESSAGES LIBRARY VIEW */
        <div className="flex-1 p-8 overflow-y-auto bg-canvas space-y-6">
          <div className="flex items-center justify-between max-w-6xl mx-auto">
            <div>
              <h2 className="text-xl font-bold text-white flex items-center gap-2">
                <FolderOpen className="w-5 h-5 text-discord-brand" /> Saved Custom Messages & Drafts
              </h2>
              <p className="text-xs text-zinc-400">All your saved Discord message templates, announcements, and interactive V2 panels.</p>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                onClick={() => setIsImportModalOpen(true)}
                className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#141419] hover:bg-[#1f1f28] text-zinc-300 hover:text-white text-xs font-semibold border border-line shadow-md transition-all cursor-pointer"
                title="Import custom messages from another server"
              >
                <Download className="w-4 h-4 text-indigo-400" />
                <span>Import from Server</span>
              </button>
              <button
                onClick={handleNewMessage}
                className="flex items-center gap-2 px-4 py-2 rounded-xl bg-discord-brand hover:bg-discord-brand/90 text-white text-xs font-bold shadow-lg shadow-discord-brand/25 transition-all cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Create New Message</span>
              </button>
            </div>
          </div>

          <div className="max-w-6xl mx-auto grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {savedMessages.length === 0 ? (
              <div className="col-span-full py-16 text-center text-zinc-500 text-xs bg-panel rounded-2xl border border-line p-8 space-y-3">
                <MessageSquareText className="w-10 h-10 mx-auto text-zinc-600" />
                <p className="text-sm font-bold text-zinc-400">No saved custom messages found.</p>
                <p className="text-xs text-zinc-500 max-w-md mx-auto">
                  Create a message in the Designer tab and click &quot;Save Message&quot; to keep it here for future editing and re-dispatching.
                </p>
                <button
                  onClick={handleNewMessage}
                  className="mt-2 px-4 py-2 rounded-xl bg-discord-brand text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" /> Start Designing
                </button>
              </div>
            ) : (
              savedMessages.map((msg) => (
                <div
                  key={msg.id}
                  className="bg-panel border border-line hover:border-discord-brand/60 rounded-2xl p-5 flex flex-col justify-between space-y-4 shadow-xl transition-all group"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-1 min-w-0">
                        <h3 className="text-sm font-bold text-white truncate">{msg.name}</h3>
                        <p className="text-xs text-zinc-400 line-clamp-2">{msg.description || "No description provided."}</p>
                      </div>
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-full font-bold shrink-0 ${
                          msg.mode === "components_v2"
                            ? "bg-discord-brand/20 text-discord-brand border border-discord-brand/30"
                            : "bg-zinc-800 text-zinc-400"
                        }`}
                      >
                        {messageModes[msg.mode]}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 pt-1 flex-wrap">
                      {msg.channelId && (
                        <span className="text-[11px] text-zinc-400 bg-panel px-2 py-0.5 rounded-md border border-line flex items-center gap-1">
                          <Hash className="w-3 h-3 text-discord-brand" />
                          {channels.find((c) => c.id === msg.channelId)?.name || "channel"}
                        </span>
                      )}
                      {msg.messageId ? (
                        <span className="text-[10px] bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 px-2 py-0.5 rounded-full font-mono flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" /> Live Active
                        </span>
                      ) : (
                        <span className="text-[10px] bg-zinc-800 text-zinc-400 px-2 py-0.5 rounded-full">
                          Draft
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-[#18181b]">
                    <button
                      onClick={() => loadMessageIntoEditor(msg)}
                      className="px-3.5 py-1.5 bg-discord-brand hover:bg-discord-brand/90 text-white text-xs font-bold rounded-xl transition-all shadow-sm flex items-center gap-1.5"
                    >
                      <Edit className="w-3.5 h-3.5" />
                      <span>Edit in Designer</span>
                    </button>

                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => handleDuplicateMessage(msg.id!)}
                        className="p-1.5 text-zinc-400 hover:text-white rounded-lg hover:bg-panel transition-colors"
                        title="Duplicate"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => handleDeleteMessage(msg.id!)}
                        className="p-1.5 text-zinc-400 hover:text-rose-400 rounded-lg hover:bg-panel transition-colors"
                        title="Delete"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      ) : (
        /* DESIGNER SPLIT VIEW */
        <div className="flex-1 flex overflow-hidden">
          {/* Left Column: Config & Components Builder */}
          <div className="w-1/2 flex flex-col border-r border-[#18181b] bg-canvas overflow-y-auto">
            {/* Secondary Subheader / Message Name Bar */}
            <div className="p-4 border-b border-[#18181b] bg-[#0c0d12] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={currentMessage.name}
                  onChange={(e) => setCurrentMessage({ ...currentMessage, name: e.target.value })}
                  placeholder="Message Title / Reference Name"
                  className="bg-panel border border-line focus:border-discord-brand px-3 py-1.5 rounded-lg text-sm font-bold text-white outline-none w-64 transition-all"
                />
              </div>

              {/* Mode Switcher */}
              <div className="flex items-center p-1 bg-panel rounded-xl border border-line">
                {(Object.keys(messageModes) as CustomMessageData["mode"][]).map((mode) => (
                  <button
                    key={mode}
                    disabled={lockedV2 && mode !== "components_v2"}
                    onClick={() => setCurrentMessage({ ...currentMessage, mode })}
                    aria-pressed={currentMessage.mode === mode}
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition-all disabled:cursor-not-allowed disabled:opacity-40 ${
                      currentMessage.mode === mode ? "bg-discord-brand text-white shadow-sm" : "text-zinc-400 hover:text-white"
                    }`}
                  >
                    {messageModes[mode]}
                  </button>
                ))}
              </div>
            </div>

            {/* Builder Body */}
            <div className="p-6 space-y-6 flex-1 overflow-y-auto">
              {/* Target Channel Selector & Deployment Box */}
              <div className="p-4 rounded-xl bg-panel border border-line space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-zinc-300 flex items-center gap-1.5">
                    <Hash className="w-4 h-4 text-discord-brand" /> Discord-Kanal
                  </label>
                  {currentMessage.messageId && (
                    <span className="text-[10px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 px-2 py-0.5 rounded-full font-mono flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" /> Live ID: {currentMessage.messageId}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <select
                    disabled={editingSent}
                    value={currentMessage.channelId || ""}
                    onChange={(e) => setCurrentMessage({ ...currentMessage, channelId: e.target.value })}
                    className="flex-1 bg-panel border border-line focus:border-discord-brand px-3 py-2 rounded-lg text-xs font-semibold text-white outline-none"
                  >
                    <option value="">Kanal auswählen</option>
                    {currentMessage.channelId && !textChannels.some(ch => ch.id === currentMessage.channelId) && (
                      <option value={currentMessage.channelId}>#{currentMessage.channelId}</option>
                    )}
                    {textChannels.map((ch) => (
                      <option key={ch.id} value={ch.id}>
                        #{ch.name}
                      </option>
                    ))}
                  </select>

                  {!scheduleEdit && <>
                    <button
                      onClick={handleDeployToDiscord}
                      disabled={loading || !currentMessage.channelId || (currentMessage.mode === "plain" && !currentMessage.content?.trim())}
                      className="flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-lg shadow-emerald-600/20 transition-all disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{currentMessage.messageId ? "Discord-Post aktualisieren" : "Jetzt senden"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setScheduleOpen(!scheduleOpen)}
                      aria-expanded={scheduleOpen}
                      className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-xs font-bold text-white hover:bg-raised"
                    >
                      <CalendarClock className="h-3.5 w-3.5" /> Versand planen
                    </button>
                  </>}
                </div>
                {(scheduleOpen || scheduleEdit) && (
                  <form id="schedule-form" onSubmit={handleSchedule} className="flex flex-wrap items-end gap-3 border-t border-line pt-3">
                    {editingSent ? (
                      <p className="text-xs text-indigo-300">Änderungen werden direkt am vorhandenen Discord-Post gespeichert.</p>
                    ) : (
                      <label className="grid gap-1.5 text-xs font-semibold text-slate-300">
                        Versandtermin ({Intl.DateTimeFormat().resolvedOptions().timeZone})
                        <input
                          type="datetime-local"
                          required
                          value={scheduledAt}
                          onChange={(event) => setScheduledAt(event.target.value)}
                          className="rounded-lg border border-line bg-canvas px-3 py-2 text-white [color-scheme:dark]"
                        />
                      </label>
                    )}
                    {!scheduleEdit && <button
                      type="submit"
                      disabled={loading || !selectedGuildId || !currentMessage.channelId || (currentMessage.mode === "plain" && !currentMessage.content?.trim())}
                      className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-50"
                    >
                      Einmalig einplanen
                    </button>}
                  </form>
                )}
              </div>

              <fieldset disabled={scheduleEdit?.job.companionLocked} className="rounded-xl border border-line bg-panel p-4 space-y-3">
                <label htmlFor="custom-message-content" className="text-xs font-bold text-slate-200">
                  {currentMessage.mode === "plain" ? "Nachrichtentext" : "Text außerhalb des Layouts"}
                </label>
                <textarea
                  id="custom-message-content"
                  value={currentMessage.content || ""}
                  maxLength={2000}
                  rows={3}
                  onChange={(event) => setCurrentMessage({ ...currentMessage, content: event.target.value })}
                  placeholder="Schreib deine Nachricht oder füge eine Erwähnung ein …"
                  className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-white outline-none focus:border-discord-brand"
                />
                {currentMessage.mode === "components_v2" && (
                  <p className="text-xs text-slate-400">
                    {scheduleEdit?.job.companionLocked
                      ? "Bei diesem älteren Post fehlt die Discord-ID des Begleittexts. Du kannst nur den Hauptbeitrag bearbeiten."
                      : editingSent && scheduleEdit.job.messageData.mode === "components_v2" && scheduleEdit.job.messageData.content?.trim()
                        ? "Wenn du das Feld leerst, wird der separate Begleittext in Discord gelöscht."
                        : "Dieser Text wird als separate Discord-Nachricht gesendet."}
                  </p>
                )}
                <div className="flex flex-wrap items-start gap-2">
                  <div className="relative min-w-36 flex-1">
                    <input
                      type="search"
                      aria-label="Mitglied für Erwähnung suchen"
                      placeholder="Mitglied suchen"
                      value={memberQuery}
                      onChange={(event) => {
                        setMemberQuery(event.target.value);
                        setMentionMembers([]);
                      }}
                      className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-white"
                    />
                    {mentionMembers.length > 0 && (
                      <ul className="absolute z-10 mt-1 max-h-52 w-full overflow-y-auto rounded-lg border border-line bg-canvas p-1 shadow-xl">
                        {mentionMembers.map((member) => (
                          <li key={member.id}>
                            <button
                              type="button"
                              onClick={() => {
                                insertMention(`<@${member.id}>`);
                                setMemberQuery("");
                                setMentionMembers([]);
                              }}
                              className="w-full rounded px-2 py-1.5 text-left text-xs hover:bg-raised"
                            >
                              {member.displayName} <span className="text-slate-400">@{member.user.username}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <select
                    aria-label="Rolle erwähnen"
                    value=""
                    onChange={(event) => insertMention(`<@&${event.target.value}>`)}
                    className="min-w-36 flex-1 rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-white"
                  >
                    <option value="" disabled>Rolle erwähnen</option>
                    {roles.filter((role) => role.id !== selectedGuildId).map((role) => (
                      <option key={role.id} value={role.id}>{role.name}</option>
                    ))}
                  </select>
                </div>
              </fieldset>

              {/* Mode-Specific Settings: Components V2 vs Classic Embed */}
              {currentMessage.mode === "components_v2" ? (
                <>
                  {/* Root Container Options (Accent Color & Spoiler) */}
                  <div className="p-4 rounded-xl bg-panel border border-line space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-zinc-300 flex items-center gap-2">
                        <Palette className="w-4 h-4 text-discord-brand" /> Root Container Style
                      </span>
                      <label className="flex items-center gap-2 cursor-pointer text-xs text-zinc-400">
                        <input
                          type="checkbox"
                          checked={!!currentMessage.spoiler}
                          onChange={(e) => setCurrentMessage({ ...currentMessage, spoiler: e.target.checked })}
                          className="rounded border-line bg-panel text-discord-brand focus:ring-0"
                        />
                        <span>Spoiler Container (Blur)</span>
                      </label>
                    </div>

                    {/* Accent Color Palette */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <label className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block">Accent Border Color</label>
                        <label className="flex items-center gap-2 cursor-pointer text-[11px] text-zinc-400">
                          <input
                            type="checkbox"
                            checked={currentMessage.accentColor !== null}
                            onChange={(e) =>
                              setCurrentMessage({
                                ...currentMessage,
                                accentColor: e.target.checked ? "#5865F2" : null,
                              })
                            }
                            className="rounded border-line bg-panel text-discord-brand focus:ring-0"
                          />
                          <span>Accent-Farbe anzeigen</span>
                        </label>
                      </div>
                      <div className={`flex items-center gap-2 flex-wrap transition-opacity ${currentMessage.accentColor === null ? "opacity-40 pointer-events-none" : ""}`}>
                        {PRESET_COLORS.map((c) => (
                          <button
                            key={c.hex}
                            onClick={() => setCurrentMessage({ ...currentMessage, accentColor: c.hex })}
                            className={`w-7 h-7 rounded-lg transition-transform flex items-center justify-center ${
                              currentMessage.accentColor?.toLowerCase() === c.hex.toLowerCase()
                                ? "scale-110 ring-2 ring-white ring-offset-2 ring-offset-[#0e0f15]"
                                : "hover:scale-105"
                            }`}
                            style={{ backgroundColor: c.hex }}
                            title={c.name}
                          >
                            {currentMessage.accentColor?.toLowerCase() === c.hex.toLowerCase() && (
                              <Check className="w-3.5 h-3.5 text-white drop-shadow" />
                            )}
                          </button>
                        ))}

                        {/* Custom Hex input */}
                        <div className="flex items-center gap-1.5 ml-2 bg-panel border border-line px-2 py-1 rounded-lg">
                          <span className="text-xs text-zinc-500 font-mono">#</span>
                          <input
                            type="text"
                            value={(currentMessage.accentColor || "").replace("#", "")}
                            onChange={(e) => setCurrentMessage({ ...currentMessage, accentColor: `#${e.target.value}` })}
                            maxLength={6}
                            placeholder="5865F2"
                            className="w-16 bg-transparent text-xs font-mono text-white outline-none"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* V2 Component Blocks Builder */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <h3 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
                          <Layers className="w-4 h-4 text-discord-brand" /> Container Components ({currentMessage.containerConfig.length}/10)
                        </h3>
                        <p className="text-[11px] text-zinc-400">Add and arrange markdown texts, media galleries, sections, dividers & multi-action buttons</p>
                      </div>

                      {/* Add Component Menu */}
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          onClick={() => addComponentBlock("text")}
                          className="px-2.5 py-1 rounded-lg bg-panel hover:bg-[#27272a] text-zinc-300 text-xs font-semibold border border-line flex items-center gap-1 transition-all"
                          title="Add Rich Text Display Block"
                        >
                          <Type className="w-3.5 h-3.5 text-sky-400" />
                          <span>Text</span>
                        </button>
                        <button
                          onClick={() => addComponentBlock("text_button" as any)}
                          className="px-2.5 py-1 rounded-lg bg-panel hover:bg-[#27272a] text-zinc-300 text-xs font-semibold border border-discord-brand/40 text-discord-brand hover:text-white flex items-center gap-1 transition-all shadow-sm"
                          title="Add Row with Left Text and Right Action Button"
                        >
                          <MousePointerClick className="w-3.5 h-3.5 text-discord-brand" />
                          <span>Text + Right Button</span>
                        </button>
                        <button
                          onClick={() => addComponentBlock("text_thumbnail" as any)}
                          className="px-2.5 py-1 rounded-lg bg-panel hover:bg-[#27272a] text-zinc-300 text-xs font-semibold border border-line flex items-center gap-1 transition-all"
                          title="Add Row with Left Text and Right Thumbnail Image"
                        >
                          <Split className="w-3.5 h-3.5 text-violet-400" />
                          <span>Text + Right Thumbnail</span>
                        </button>
                        <button
                          onClick={() => addComponentBlock("media_gallery")}
                          className="px-2.5 py-1 rounded-lg bg-panel hover:bg-[#27272a] text-zinc-300 text-xs font-semibold border border-line flex items-center gap-1 transition-all"
                          title="Add Media Gallery Grid"
                        >
                          <ImageIcon className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Media</span>
                        </button>
                        <button
                          onClick={() => addComponentBlock("separator")}
                          className="px-2.5 py-1 rounded-lg bg-panel hover:bg-[#27272a] text-zinc-300 text-xs font-semibold border border-line flex items-center gap-1 transition-all"
                          title="Add Divider / Spacing"
                        >
                          <span className="text-zinc-400 font-bold">—</span>
                          <span>Divider</span>
                        </button>
                        <button
                          onClick={() => addComponentBlock("action_row")}
                          className="px-2.5 py-1 rounded-lg bg-panel hover:bg-[#27272a] text-zinc-300 text-xs font-semibold border border-line flex items-center gap-1 transition-all"
                          title="Add Interactive Button Row"
                        >
                          <MousePointerClick className="w-3.5 h-3.5 text-amber-400" />
                          <span>Button Row</span>
                        </button>
                      </div>
                    </div>

                    {/* Active Components List */}
                    <div className="space-y-3 pt-2">
                      {currentMessage.containerConfig.map((block, idx) => (
                        <div
                          key={block.id || idx}
                          className="p-4 rounded-xl bg-panel border border-line space-y-3 group hover:border-[#3f3f46] transition-all"
                        >
                          {/* Block Header */}
                          <div className="flex items-center justify-between border-b border-[#1c1d25] pb-2">
                            <div className="flex items-center gap-2">
                              <span className="w-5 h-5 rounded-md bg-panel text-zinc-400 text-[11px] font-bold flex items-center justify-center">
                                {idx + 1}
                              </span>
                              <span className="text-xs font-bold text-zinc-200 capitalize flex items-center gap-1.5">
                                {block.type === "text" && <Type className="w-3.5 h-3.5 text-sky-400" />}
                                {block.type === "section" && <Split className="w-3.5 h-3.5 text-violet-400" />}
                                {block.type === "media_gallery" && <ImageIcon className="w-3.5 h-3.5 text-emerald-400" />}
                                {block.type === "separator" && <span className="text-zinc-400 font-bold">—</span>}
                                {block.type === "action_row" && <MousePointerClick className="w-3.5 h-3.5 text-amber-400" />}
                                {block.type.replace("_", " ")} Block
                              </span>
                            </div>

                            <div className="flex items-center gap-1">
                              <button
                                onClick={() => moveComponentBlock(idx, "up")}
                                disabled={idx === 0}
                                className="p-1 text-zinc-400 hover:text-white disabled:opacity-20 transition-colors"
                                title="Move Up"
                              >
                                <ChevronUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => moveComponentBlock(idx, "down")}
                                disabled={idx === currentMessage.containerConfig.length - 1}
                                className="p-1 text-zinc-400 hover:text-white disabled:opacity-20 transition-colors"
                                title="Move Down"
                              >
                                <ChevronDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => removeComponentBlock(idx)}
                                className="p-1 text-zinc-400 hover:text-rose-400 transition-colors ml-1"
                                title="Delete Block"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {/* Block Editors */}
                          {/* 1. Text Display Editor */}
                          {block.type === "text" && (
                            <div className="space-y-2">
                              {/* Markdown helper toolbar */}
                              <div className="flex items-center gap-1 text-[11px] text-zinc-400 bg-panel p-1 rounded-lg border border-line">
                                <button onClick={() => insertMarkdown(idx, "# ")} className="px-1.5 py-0.5 hover:bg-[#27272a] rounded font-bold">H1</button>
                                <button onClick={() => insertMarkdown(idx, "### ")} className="px-1.5 py-0.5 hover:bg-[#27272a] rounded font-bold">H3</button>
                                <button onClick={() => insertMarkdown(idx, "**", "**")} className="px-1.5 py-0.5 hover:bg-[#27272a] rounded font-bold">B</button>
                                <button onClick={() => insertMarkdown(idx, "*", "*")} className="px-1.5 py-0.5 hover:bg-[#27272a] rounded italic font-serif">I</button>
                                <button onClick={() => insertMarkdown(idx, "> ")} className="px-1.5 py-0.5 hover:bg-[#27272a] rounded">Quote</button>
                                <button onClick={() => insertMarkdown(idx, "- ")} className="px-1.5 py-0.5 hover:bg-[#27272a] rounded">List</button>
                                <button onClick={() => insertMarkdown(idx, "||", "||")} className="px-1.5 py-0.5 hover:bg-[#27272a] rounded">Spoiler</button>
                              </div>
                              <textarea
                                rows={4}
                                value={block.content || ""}
                                onChange={(e) => updateBlock(idx, { content: e.target.value })}
                                placeholder="Type markdown formatted message content..."
                                className="w-full bg-panel border border-line focus:border-discord-brand p-3 rounded-lg text-xs font-mono text-white outline-none resize-y"
                              />
                            </div>
                          )}

                          {/* 2. Section Editor */}
                          {block.type === "section" && (
                            <div className="space-y-3">
                              <div>
                                <label className="text-[11px] font-bold text-zinc-400 block mb-1">Section Content (Left)</label>
                                <textarea
                                  rows={3}
                                  value={block.content || ""}
                                  onChange={(e) => updateBlock(idx, { content: e.target.value })}
                                  placeholder="Section text description..."
                                  className="w-full bg-panel border border-line focus:border-discord-brand p-2.5 rounded-lg text-xs text-white outline-none"
                                />
                              </div>

                              <div className="p-3 bg-panel rounded-lg border border-line space-y-3">
                                <div className="flex items-center justify-between">
                                  <label className="text-[11px] font-bold text-zinc-300">Right Side Accessory</label>
                                  <div className="flex items-center gap-2">
                                    <button
                                      onClick={() =>
                                        updateBlock(idx, {
                                          accessory: {
                                            type: "button",
                                            style: "Primary",
                                            label: block.accessory?.label || "Action",
                                            actions: [
                                              {
                                                id: "act-1",
                                                actionType: "EPHEMERAL_REPLY",
                                                ephemeralText: "✅ Button clicked by {user}!",
                                              },
                                            ],
                                          },
                                        })
                                      }
                                      className={`px-2 py-0.5 text-[10px] font-bold rounded flex items-center gap-1 transition-all ${
                                        block.accessory?.type === "button" || !block.accessory?.type
                                          ? "bg-discord-brand text-white shadow-sm"
                                          : "text-zinc-400 hover:text-white"
                                      }`}
                                    >
                                      <MousePointerClick className="w-3 h-3" />
                                      <span>Right Action Button</span>
                                    </button>
                                    <button
                                      onClick={() =>
                                        updateBlock(idx, {
                                          accessory: {
                                            type: "thumbnail",
                                            url: block.accessory?.url || "https://images.unsplash.com/photo-1550745165-9bc0b252726f?w=150",
                                          },
                                        })
                                      }
                                      className={`px-2 py-0.5 text-[10px] font-bold rounded flex items-center gap-1 transition-all ${
                                        block.accessory?.type === "thumbnail"
                                          ? "bg-discord-brand text-white shadow-sm"
                                          : "text-zinc-400 hover:text-white"
                                      }`}
                                    >
                                      <Split className="w-3 h-3" />
                                      <span>Right Thumbnail Image</span>
                                    </button>
                                  </div>
                                </div>

                                {block.accessory?.type === "thumbnail" ? (
                                  <div className="space-y-2">
                                    <div className="flex items-center gap-2">
                                      {block.accessory.url && (
                                        <img
                                          src={block.accessory.url}
                                          alt="Thumbnail"
                                          className="w-10 h-10 rounded-lg object-cover border border-line shrink-0"
                                        />
                                      )}
                                      <input
                                        type="text"
                                        value={block.accessory.url || ""}
                                        onChange={(e) =>
                                          updateBlock(idx, {
                                            accessory: { ...block.accessory, type: "thumbnail", url: e.target.value },
                                          })
                                        }
                                        placeholder="Top-Right Thumbnail URL (https://...)"
                                        className="flex-1 bg-panel border border-line focus:border-discord-brand px-3 py-1.5 rounded-lg text-xs text-white outline-none"
                                      />
                                      {block.accessory.url && (
                                        <button
                                          onClick={() => updateBlock(idx, { accessory: { ...block.accessory, type: "thumbnail", url: "" } })}
                                          className="p-1.5 text-zinc-400 hover:text-rose-400 rounded hover:bg-[#1f2028]"
                                          title="Clear Thumbnail"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </div>
                                    <label className="flex items-center gap-2 text-[11px] text-zinc-400 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={!!block.accessory.spoiler}
                                        onChange={(e) =>
                                          updateBlock(idx, {
                                            accessory: { ...block.accessory, type: "thumbnail", spoiler: e.target.checked },
                                          })
                                        }
                                        className="rounded bg-panel border-line text-discord-brand"
                                      />
                                      <span>Mark thumbnail as spoiler (blur)</span>
                                    </label>
                                  </div>
                                ) : (
                                  <div className="space-y-2.5">
                                    <div className="grid grid-cols-12 gap-2 items-center">
                                      <div className="col-span-5">
                                        <input
                                          type="text"
                                          value={block.accessory?.label || ""}
                                          onChange={(e) =>
                                            updateBlock(idx, {
                                              accessory: { ...block.accessory, type: "button", label: e.target.value },
                                            })
                                          }
                                          placeholder="Right Button Label"
                                          className="w-full bg-panel border border-line px-2.5 py-1.5 rounded-lg text-xs text-white outline-none"
                                        />
                                      </div>
                                      <div className="col-span-4">
                                        <select
                                          value={block.accessory?.style || "Primary"}
                                          onChange={(e) =>
                                            updateBlock(idx, {
                                              accessory: { ...block.accessory, type: "button", style: e.target.value as any },
                                            })
                                          }
                                          className="w-full bg-panel border border-line px-2 py-1.5 rounded-lg text-xs text-white outline-none"
                                        >
                                          <option value="Primary">Primary (Blue)</option>
                                          <option value="Secondary">Secondary (Gray)</option>
                                          <option value="Success">Success (Green)</option>
                                          <option value="Danger">Danger (Red)</option>
                                          <option value="Link">Link (URL)</option>
                                        </select>
                                      </div>
                                      <div className="col-span-3">
                                        <div className="flex items-center gap-1">
                                          <input
                                            type="text"
                                            value={block.accessory?.emoji || ""}
                                            onChange={(e) =>
                                              updateBlock(idx, {
                                                accessory: { ...block.accessory, type: "button", emoji: e.target.value },
                                              })
                                            }
                                            placeholder="Emoji 😀"
                                            className="min-w-0 flex-1 bg-panel border border-line px-2 py-1.5 rounded-lg text-xs text-center text-white outline-none"
                                          />
                                          <GuildEmojiPicker
                                            emojis={emojis}
                                            onSelect={(emoji) =>
                                              updateBlock(idx, {
                                                accessory: { ...block.accessory, type: "button", emoji },
                                              })
                                            }
                                          />
                                        </div>
                                      </div>
                                    </div>

                                    {block.accessory?.style === "Link" && (
                                      <input
                                        type="text"
                                        value={block.accessory?.url || ""}
                                        onChange={(e) =>
                                          updateBlock(idx, {
                                            accessory: { ...block.accessory, type: "button", url: e.target.value },
                                          })
                                        }
                                        placeholder="https://example.com (Link URL)"
                                        className="w-full bg-panel border border-line px-3 py-1.5 rounded-lg text-xs text-white outline-none"
                                      />
                                    )}

                                    <div className="flex items-center justify-between pt-1">
                                      <span className="text-[11px] text-zinc-400">Aligned on the far right of this row</span>
                                      <button
                                        onClick={() => openButtonActionModal(idx, undefined, true, block.accessory)}
                                        className={`px-3 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1.5 transition-all ${
                                          block.accessory?.actions && block.accessory.actions.length > 1
                                            ? "bg-emerald-600/20 text-emerald-300 border-emerald-500/40"
                                            : "bg-discord-brand/20 text-discord-brand border-discord-brand/40"
                                        }`}
                                      >
                                        <Settings2 className="w-3.5 h-3.5" />
                                        <span>
                                          {block.accessory?.actions && block.accessory.actions.length > 1
                                            ? `${block.accessory.actions.length} Actions Configured`
                                            : "Configure Actions"}
                                        </span>
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            </div>
                          )}

                          {/* 3. Media Gallery Editor */}
                          {block.type === "media_gallery" && (
                            <div className="space-y-2.5">
                              <label className="text-[11px] font-bold text-zinc-400 block">Media Gallery URLs (Images/Videos)</label>
                              {(block.items || []).map((m, mIdx) => (
                                <div key={mIdx} className="flex items-center gap-2">
                                  <input
                                    type="text"
                                    value={m.url || ""}
                                    onChange={(e) => {
                                      const nextItems = [...(block.items || [])];
                                      nextItems[mIdx] = { ...nextItems[mIdx], url: e.target.value };
                                      updateBlock(idx, { items: nextItems });
                                    }}
                                    placeholder="https://example.com/image.png"
                                    className="flex-1 bg-panel border border-line px-3 py-1.5 rounded-lg text-xs text-white outline-none"
                                  />
                                  <button
                                    onClick={() => {
                                      const nextItems = (block.items || []).filter((_, i) => i !== mIdx);
                                      updateBlock(idx, { items: nextItems });
                                    }}
                                    className="p-1.5 text-zinc-400 hover:text-rose-400"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ))}
                              {(block.items || []).length < 4 && (
                                <button
                                  onClick={() => {
                                    const nextItems = [...(block.items || []), { url: "", description: "" }];
                                    updateBlock(idx, { items: nextItems });
                                  }}
                                  className="text-xs text-discord-brand hover:underline font-bold flex items-center gap-1"
                                >
                                  <Plus className="w-3 h-3" /> Add another image
                                </button>
                              )}
                            </div>
                          )}

                          {/* 4. Separator Editor */}
                          {block.type === "separator" && (
                            <div className="flex items-center justify-between p-2 bg-panel rounded-lg text-xs">
                              <label className="flex items-center gap-2 cursor-pointer text-zinc-300">
                                <input
                                  type="checkbox"
                                  checked={block.divider !== false}
                                  onChange={(e) => updateBlock(idx, { divider: e.target.checked })}
                                  className="rounded bg-panel border-line text-discord-brand"
                                />
                                <span>Draw Visual Divider Line</span>
                              </label>
                              <span className="text-[10px] text-zinc-500 font-mono">Type 14</span>
                            </div>
                          )}

                          {/* 5. Action Row Buttons Editor */}
                          {block.type === "action_row" && (
                            <div className="space-y-3">
                              <div className="space-y-2">
                                {(block.buttons || []).map((btn, bIdx) => (
                                  <div key={btn.id || bIdx} className="grid grid-cols-12 gap-2 items-center bg-panel p-2.5 rounded-lg border border-line">
                                    <div className="col-span-3">
                                      <input
                                        type="text"
                                        value={btn.label}
                                        onChange={(e) => {
                                          const nextBtns = [...(block.buttons || [])];
                                          nextBtns[bIdx] = { ...nextBtns[bIdx], label: e.target.value };
                                          updateBlock(idx, { buttons: nextBtns });
                                        }}
                                        placeholder="Button Label"
                                        className="w-full bg-panel border border-line px-2.5 py-1.5 rounded-lg text-xs text-white outline-none"
                                      />
                                    </div>
                                    <div className="col-span-3">
                                      <select
                                        value={btn.style}
                                        onChange={(e) => {
                                          const nextBtns = [...(block.buttons || [])];
                                          nextBtns[bIdx] = { ...nextBtns[bIdx], style: e.target.value as any };
                                          updateBlock(idx, { buttons: nextBtns });
                                        }}
                                        className="w-full bg-panel border border-line px-2 py-1.5 rounded-lg text-xs text-white outline-none"
                                      >
                                        <option value="Primary">Primary (Blue)</option>
                                        <option value="Secondary">Secondary (Gray)</option>
                                        <option value="Success">Success (Green)</option>
                                        <option value="Danger">Danger (Red)</option>
                                        <option value="Link">Link (URL)</option>
                                      </select>
                                    </div>
                                    <div className="col-span-2 flex items-center gap-1">
                                      <input
                                        type="text"
                                        value={btn.emoji || ""}
                                        onChange={(e) => {
                                          const nextBtns = [...(block.buttons || [])];
                                          nextBtns[bIdx] = { ...nextBtns[bIdx], emoji: e.target.value };
                                          updateBlock(idx, { buttons: nextBtns });
                                        }}
                                        placeholder="😀"
                                        className="min-w-0 flex-1 bg-panel border border-line px-1 py-1.5 rounded-lg text-xs text-center text-white outline-none"
                                        title="Emoji"
                                      />
                                      <GuildEmojiPicker
                                        emojis={emojis}
                                        onSelect={(emoji) => {
                                          const nextBtns = [...(block.buttons || [])];
                                          nextBtns[bIdx] = { ...nextBtns[bIdx], emoji };
                                          updateBlock(idx, { buttons: nextBtns });
                                        }}
                                      />
                                    </div>
                                    <div className="col-span-3">
                                      <button
                                        onClick={() => openButtonActionModal(idx, bIdx, false, btn)}
                                        className={`w-full py-1.5 px-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1 border transition-all ${
                                          btn.actions && btn.actions.length > 1
                                            ? "bg-emerald-600/20 text-emerald-300 border-emerald-500/40"
                                            : "bg-discord-brand/20 text-discord-brand border-discord-brand/40"
                                        }`}
                                      >
                                        <Settings2 className="w-3 h-3 shrink-0" />
                                        <span className="truncate">
                                          {btn.actions && btn.actions.length > 1
                                            ? `${btn.actions.length} Actions`
                                            : btn.actionType === "ROLE_TOGGLE" || btn.actions?.[0]?.actionType === "ROLE_TOGGLE"
                                            ? "Toggle Role"
                                            : btn.actionType === "SEND_DM" || btn.actions?.[0]?.actionType === "SEND_DM"
                                            ? "Send DM"
                                            : btn.actionType === "LINK" || btn.actions?.[0]?.actionType === "LINK"
                                            ? "Open Link"
                                            : "Actions"}
                                        </span>
                                      </button>
                                    </div>
                                    <div className="col-span-1 flex justify-end">
                                      <button
                                        onClick={() => {
                                          const nextBtns = (block.buttons || []).filter((_, i) => i !== bIdx);
                                          updateBlock(idx, { buttons: nextBtns });
                                        }}
                                        className="p-1.5 text-zinc-400 hover:text-rose-400 rounded-lg hover:bg-[#27272a]"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  </div>
                                ))}
                              </div>

                              {(block.buttons || []).length < 5 && (
                                <button
                                  onClick={() => {
                                    const nextBtns = [
                                      ...(block.buttons || []),
                                      {
                                        id: "btn-" + Date.now(),
                                        style: "Primary" as const,
                                        label: "New Button",
                                        actions: [
                                          {
                                            id: "act-1",
                                            actionType: "EPHEMERAL_REPLY",
                                            ephemeralText: "✅ Button clicked by {user}!",
                                          },
                                        ],
                                      },
                                    ];
                                    updateBlock(idx, { buttons: nextBtns });
                                  }}
                                  className="text-xs text-discord-brand hover:underline font-bold flex items-center gap-1"
                                >
                                  <Plus className="w-3 h-3" /> Add Button (max 5 per row)
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              ) : currentMessage.mode === "embed" && (
                /* Classic Embed Form */
                <div className="p-4 rounded-xl bg-panel border border-line space-y-4">
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
                    <FileText className="w-4 h-4 text-discord-brand" /> Classic Embed Settings
                  </h3>

                  <div className="space-y-3">
                    <div>
                      <label className="text-[11px] font-bold text-zinc-400 block mb-1">Embed Title</label>
                      <input
                        type="text"
                        value={currentMessage.embedConfig?.title || ""}
                        onChange={(e) =>
                          setCurrentMessage({
                            ...currentMessage,
                            embedConfig: { ...currentMessage.embedConfig, title: e.target.value },
                          })
                        }
                        placeholder="Embed Title"
                        className="w-full bg-panel border border-line px-3 py-2 rounded-lg text-xs text-white outline-none"
                      />
                    </div>

                    <div>
                      <label className="text-[11px] font-bold text-zinc-400 block mb-1">Embed Description</label>
                      <textarea
                        rows={4}
                        value={currentMessage.embedConfig?.description || ""}
                        onChange={(e) =>
                          setCurrentMessage({
                            ...currentMessage,
                            embedConfig: { ...currentMessage.embedConfig, description: e.target.value },
                          })
                        }
                        placeholder="Markdown description..."
                        className="w-full bg-panel border border-line p-3 rounded-lg text-xs text-white outline-none"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="text-[11px] font-bold text-zinc-400 block mb-1">🖼️ Top-Right Thumbnail URL</label>
                        <div className="flex items-center gap-2">
                          {currentMessage.embedConfig?.thumbnail && (
                            <img
                              src={currentMessage.embedConfig.thumbnail}
                              alt=""
                              className="w-7 h-7 rounded object-cover border border-line shrink-0"
                            />
                          )}
                          <input
                            type="text"
                            value={currentMessage.embedConfig?.thumbnail || ""}
                            onChange={(e) =>
                              setCurrentMessage({
                                ...currentMessage,
                                embedConfig: { ...currentMessage.embedConfig, thumbnail: e.target.value },
                              })
                            }
                            placeholder="https://..."
                            className="w-full bg-panel border border-line px-3 py-1.5 rounded-lg text-xs text-white outline-none"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="text-[11px] font-bold text-zinc-400 block mb-1">Banner Image URL</label>
                        <input
                          type="text"
                          value={currentMessage.embedConfig?.image || ""}
                          onChange={(e) =>
                            setCurrentMessage({
                              ...currentMessage,
                              embedConfig: { ...currentMessage.embedConfig, image: e.target.value },
                            })
                          }
                          placeholder="https://..."
                          className="w-full bg-panel border border-line px-3 py-1.5 rounded-lg text-xs text-white outline-none"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="text-[11px] font-bold text-zinc-400 block mb-1">Footer Text</label>
                        <input
                          type="text"
                          value={currentMessage.embedConfig?.footerText || ""}
                          onChange={(e) =>
                            setCurrentMessage({
                              ...currentMessage,
                              embedConfig: { ...currentMessage.embedConfig, footerText: e.target.value },
                            })
                          }
                          placeholder="Footer note"
                          className="w-full bg-panel border border-line px-3 py-1.5 rounded-lg text-xs text-white outline-none"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-bold text-zinc-400 block mb-1">Embed Color</label>
                        <input
                          type="text"
                          value={currentMessage.embedConfig?.color || currentMessage.accentColor || "#5865F2"}
                          onChange={(e) =>
                            setCurrentMessage({
                              ...currentMessage,
                              embedConfig: { ...currentMessage.embedConfig, color: e.target.value },
                            })
                          }
                          placeholder="#5865F2"
                          className="w-full bg-panel border border-line px-3 py-1.5 rounded-lg text-xs text-white outline-none"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Real-Time Discord Client Simulator & Live JSON Code Editor */}
          <div className="w-1/2 flex flex-col bg-[#050507] overflow-hidden">
            {/* Preview Header */}
            <div className="p-4 border-b border-[#18181b] bg-[#0c0d12] flex items-center justify-between">
              <div className="flex items-center gap-2">
                {previewTab === "visual" ? (
                  <Eye className="w-4 h-4 text-discord-brand" />
                ) : (
                  <Code className="w-4 h-4 text-emerald-400" />
                )}
                <span className="text-xs font-bold uppercase tracking-wider text-zinc-300">
                  {previewTab === "visual" ? "Live Discord Client Simulator" : "Direct JSON Editor (Live Sync)"}
                </span>
              </div>

              <div className="flex items-center gap-1 bg-panel p-1 rounded-lg border border-line">
                <button
                  onClick={() => setPreviewTab("visual")}
                  className={`px-3 py-1 text-xs font-bold rounded-md transition-all ${
                    previewTab === "visual" ? "bg-discord-brand text-white" : "text-zinc-400 hover:text-white"
                  }`}
                >
                  Visual Preview
                </button>
                <button
                  onClick={() => setPreviewTab("json")}
                  className={`px-3 py-1 text-xs font-bold rounded-md transition-all ${
                    previewTab === "json" ? "bg-discord-brand text-white" : "text-zinc-400 hover:text-white"
                  }`}
                >
                  Direct JSON Editor
                </button>
              </div>
            </div>

            {/* Preview Body */}
            <div className="flex-1 p-6 overflow-y-auto flex items-start justify-center bg-[#313338]/30">
              {previewTab === "visual" ? (
                <div className="w-full max-w-xl bg-[#313338] rounded-xl p-4 shadow-2xl border border-[#242429] space-y-3 font-sans">
                  {/* Discord Message Author Row */}
                  <div className="flex items-start gap-3 select-none">
                    <div className="w-10 h-10 rounded-full bg-discord-brand flex items-center justify-center font-bold text-white text-xs shrink-0 shadow">
                      GP
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-white hover:underline cursor-pointer">
                          {botStatus?.tag?.split("#")[0] || "pa_mife"}
                        </span>
                        <span className="bg-[#5865F2] text-[10px] text-white px-1 py-0.2 rounded font-bold uppercase tracking-wide">
                          APP
                        </span>
                        <span className="text-[11px] text-zinc-400">Today at 12:00 PM</span>
                      </div>

                      {currentMessage.mode !== "components_v2" && currentMessage.content?.trim() && (
                        <p className="mt-1 whitespace-pre-wrap break-words text-sm text-zinc-200">
                          {renderTextWithGuildEmojis(currentMessage.content)}
                        </p>
                      )}
                      {/* RENDER DISCORD COMPONENTS V2 CONTAINER */}
                      {currentMessage.mode === "components_v2" ? (
                        <div
                          className={`mt-2 rounded-lg bg-[#242429] p-3 shadow-md space-y-3 transition-all ${
                            currentMessage.accentColor === null ? "" : "border-l-4"
                          }`}
                          style={currentMessage.accentColor === null ? undefined : { borderColor: currentMessage.accentColor || "#5865F2" }}
                        >
                          {currentMessage.containerConfig.map((block, bIdx) => (
                            <div key={block.id || bIdx} className="space-y-2">
                              {/* Text Display */}
                              {block.type === "text" && (
                                <div className="text-sm text-zinc-200 whitespace-pre-wrap leading-relaxed">
                                  {block.content?.split("\n").map((line, lIdx) => {
                                    if (line.startsWith("# ")) {
                                      return <h1 key={lIdx} className="text-lg font-bold text-white my-1">{renderTextWithGuildEmojis(line.replace("# ", ""))}</h1>;
                                    }
                                    if (line.startsWith("### ")) {
                                      return <h3 key={lIdx} className="text-sm font-bold text-white my-1">{renderTextWithGuildEmojis(line.replace("### ", ""))}</h3>;
                                    }
                                    if (line.startsWith("> ")) {
                                      return <blockquote key={lIdx} className="border-l-2 border-zinc-500 pl-2 text-zinc-400 italic my-1">{renderTextWithGuildEmojis(line.replace("> ", ""))}</blockquote>;
                                    }
                                    return <p key={lIdx}>{renderTextWithGuildEmojis(line)}</p>;
                                  })}
                                </div>
                              )}

                              {/* Section Block (Left Text + Right Accessory) */}
                              {block.type === "section" && (
                                <div className="w-full flex items-center justify-between gap-4 bg-[#1e1f22]/50 p-2.5 rounded-lg border border-[#242429]">
                                  <div className="text-sm text-zinc-200 whitespace-pre-wrap leading-relaxed flex-1 min-w-0 pr-2">
                                    {renderTextWithGuildEmojis(block.content || "")}
                                  </div>
                                  {block.accessory && (
                                    <div className="ml-auto shrink-0 flex items-center justify-end">
                                      {block.accessory.type === "thumbnail" && block.accessory.url && (
                                        <img
                                          src={block.accessory.url}
                                          alt="Top-Right Thumbnail"
                                          className="w-14 h-14 rounded-lg object-cover border border-[#242429] shadow-sm"
                                        />
                                      )}
                                      {block.accessory.type === "button" && (
                                        <button
                                          className={`px-3.5 py-1.5 rounded text-xs font-semibold shadow transition-all flex items-center gap-1.5 whitespace-nowrap ${
                                            block.accessory.style === "Success"
                                              ? "bg-[#23A55A] text-white"
                                              : block.accessory.style === "Danger"
                                              ? "bg-[#F23F43] text-white"
                                              : block.accessory.style === "Secondary"
                                              ? "bg-[#4e5058] text-white"
                                              : block.accessory.style === "Link"
                                              ? "bg-[#4e5058] text-white"
                                              : "bg-[#5865F2] text-white"
                                          }`}
                                        >
                                          {renderButtonEmoji(block.accessory.emoji)}
                                          <span>{block.accessory.label || "Action"}</span>
                                          {block.accessory.style === "Link" && <ExternalLink className="w-3 h-3 ml-0.5 opacity-70" />}
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>
                              )}

                              {/* Media Gallery */}
                              {block.type === "media_gallery" && block.items && block.items.length > 0 && (
                                <div className={`grid gap-2 my-2 ${block.items.length === 1 ? "grid-cols-1" : "grid-cols-2"}`}>
                                  {block.items.map((m, mIdx) => (
                                    m.url && (
                                      <img
                                        key={mIdx}
                                        src={m.url}
                                        alt=""
                                        className="rounded-lg object-cover w-full max-h-52 border border-[#242429]"
                                      />
                                    )
                                  ))}
                                </div>
                              )}

                              {/* Separator */}
                              {block.type === "separator" && (
                                <div className={`my-2 ${block.divider !== false ? "border-b border-[#3f4147]" : "h-2"}`} />
                              )}

                              {/* Action Row Buttons */}
                              {block.type === "action_row" && block.buttons && block.buttons.length > 0 && (
                                <div className="flex items-center gap-2 flex-wrap pt-1">
                                  {block.buttons.map((btn, bIdx) => (
                                    <button
                                      key={btn.id || bIdx}
                                      className={`px-3.5 py-1.5 rounded text-xs font-semibold shadow transition-all flex items-center gap-1.5 ${
                                        btn.style === "Success"
                                          ? "bg-[#23A55A] hover:bg-[#23A55A]/90 text-white"
                                          : btn.style === "Danger"
                                          ? "bg-[#F23F43] hover:bg-[#F23F43]/90 text-white"
                                          : btn.style === "Secondary"
                                          ? "bg-[#4e5058] hover:bg-[#4e5058]/90 text-white"
                                          : btn.style === "Link"
                                          ? "bg-[#4e5058] hover:bg-[#4e5058]/90 text-white"
                                          : "bg-[#5865F2] hover:bg-[#5865F2]/90 text-white"
                                      }`}
                                    >
                                      {renderButtonEmoji(btn.emoji)}
                                      <span>{btn.label || "Button"}</span>
                                      {btn.style === "Link" && <ExternalLink className="w-3 h-3 ml-0.5 opacity-70" />}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : currentMessage.mode === "embed" && (
                        /* RENDER CLASSIC EMBED */
                        <div
                          className="mt-2 rounded-lg bg-[#242429] p-4 border-l-4 shadow-md space-y-2.5 font-sans"
                          style={{ borderColor: currentMessage.embedConfig?.color || currentMessage.accentColor || "#242429" }}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="space-y-1 flex-1 min-w-0">
                              {currentMessage.embedConfig?.title && (
                                <h2 className="text-base font-bold text-white">{currentMessage.embedConfig.title}</h2>
                              )}
                              {currentMessage.embedConfig?.description && (
                                <p className="text-sm text-zinc-300 whitespace-pre-wrap">{currentMessage.embedConfig.description}</p>
                              )}
                            </div>
                            {currentMessage.embedConfig?.thumbnail && (
                              <img
                                src={currentMessage.embedConfig.thumbnail}
                                alt="Top-Right Thumbnail"
                                className="w-16 h-16 rounded-lg object-cover border border-[#3f4147] shrink-0 shadow"
                              />
                            )}
                          </div>
                          {currentMessage.embedConfig?.image && (
                            <img
                              src={currentMessage.embedConfig.image}
                              alt=""
                              className="rounded-lg object-cover w-full max-h-60 mt-2"
                            />
                          )}
                          {currentMessage.embedConfig?.footerText && (
                            <p className="text-[11px] text-zinc-400 pt-2 border-t border-[#3f4147]">
                              {currentMessage.embedConfig.footerText}
                            </p>
                          )}
                        </div>
                      )}
                      {currentMessage.mode === "components_v2" && currentMessage.content?.trim() && (
                        <p className="mt-3 whitespace-pre-wrap break-words border-t border-[#45474d] pt-2 text-sm text-zinc-200">
                          {renderTextWithGuildEmojis(currentMessage.content)}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                /* LIVE DIRECT JSON CODE EDITOR */
                <div className="w-full h-full flex flex-col bg-panel border border-line rounded-xl overflow-hidden shadow-2xl">
                  <div className="flex items-center justify-between p-3 bg-[#050507] border-b border-line">
                    <div className="flex items-center gap-2">
                      <Code className="w-4 h-4 text-emerald-400" />
                      <span className="text-xs font-mono text-zinc-300">Message Payload JSON</span>
                      {jsonError ? (
                        <span className="text-[10px] bg-rose-500/20 text-rose-400 px-2 py-0.5 rounded font-mono">
                          Syntax Error
                        </span>
                      ) : (
                        <span className="text-[10px] bg-emerald-500/20 text-emerald-400 px-2 py-0.5 rounded font-mono">
                          Valid JSON
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={handleFormatJson}
                        className="px-2.5 py-1 rounded bg-panel hover:bg-[#27272a] text-zinc-300 text-xs font-semibold flex items-center gap-1 border border-line"
                        title="Format JSON"
                      >
                        <Wand2 className="w-3 h-3 text-amber-400" />
                        <span>Format</span>
                      </button>
                      <button
                        onClick={() => {
                          navigator.clipboard.writeText(rawJsonText);
                          showToast("JSON copied to clipboard!", "success");
                        }}
                        className="px-2.5 py-1 rounded bg-panel hover:bg-[#27272a] text-zinc-300 text-xs font-semibold flex items-center gap-1 border border-line"
                        title="Copy JSON"
                      >
                        <Copy className="w-3 h-3 text-sky-400" />
                        <span>Copy</span>
                      </button>
                      <button
                        onClick={handleApplyJsonChanges}
                        className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-md shadow-emerald-600/20"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Apply JSON Changes</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex-1 p-3 relative flex flex-col">
                    <textarea
                      value={rawJsonText}
                      onChange={(e) => {
                        setRawJsonText(e.target.value);
                        try {
                          JSON.parse(e.target.value);
                          setJsonError(null);
                        } catch (err: any) {
                          setJsonError(err.message);
                        }
                      }}
                      placeholder="Paste or edit Custom Message JSON here..."
                      className="w-full flex-1 bg-canvas text-emerald-400 font-mono text-xs p-3 rounded-lg border border-line focus:border-emerald-500 outline-none resize-none leading-relaxed"
                      spellCheck={false}
                    />
                    {jsonError && (
                      <div className="mt-2 p-2 bg-rose-950/40 border border-rose-800/60 rounded-lg text-rose-300 text-[11px] font-mono">
                        {jsonError}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Button Multi-Action Configurator Modal */}
      {actionModalOpen && activeButtonTarget && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-6 animate-in fade-in duration-150">
          <div className="bg-panel border border-line rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden flex flex-col">
            <div className="p-4 border-b border-[#18181b] flex items-center justify-between bg-[#050507]">
              <div className="flex items-center gap-2">
                <Settings2 className="w-5 h-5 text-discord-brand" />
                <h2 className="text-sm font-bold text-white">Configure Button Actions Sequence</h2>
              </div>
              <button
                onClick={() => setActionModalOpen(false)}
                className="text-zinc-400 hover:text-white p-1"
              >
                ✕
              </button>
            </div>

            <div className="p-6 space-y-4 overflow-y-auto max-h-[75vh]">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold text-zinc-200">Actions Triggered on Button Click</h4>
                  <p className="text-[11px] text-zinc-400">Combine multiple actions like adding a role, sending a private ephemeral confirmation, and sending a DM all in one click!</p>
                </div>
                <button
                  onClick={() => {
                    const newAct: ButtonActionItem = {
                      id: "act-" + Date.now(),
                      actionType: "EPHEMERAL_REPLY",
                      ephemeralText: "✅ Done!",
                    };
                    setActiveButtonTarget({
                      ...activeButtonTarget,
                      actions: [...activeButtonTarget.actions, newAct],
                    });
                  }}
                  className="px-3 py-1.5 rounded-lg bg-discord-brand/20 hover:bg-discord-brand/30 border border-discord-brand/40 text-discord-brand text-xs font-bold flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Action</span>
                </button>
              </div>

              {/* Actions List */}
              <div className="space-y-3 pt-2">
                {activeButtonTarget.actions.map((act, actIdx) => (
                  <div
                    key={act.id || actIdx}
                    className="p-3.5 bg-panel rounded-xl border border-line space-y-3"
                  >
                    <div className="flex items-center justify-between border-b border-[#1c1d25] pb-2">
                      <span className="text-xs font-bold text-zinc-300 flex items-center gap-1.5">
                        <span className="w-4 h-4 rounded bg-[#1f2028] text-[10px] flex items-center justify-center font-mono">
                          {actIdx + 1}
                        </span>
                        <span>Action Step</span>
                      </span>

                      {activeButtonTarget.actions.length > 1 && (
                        <button
                          onClick={() => {
                            const next = activeButtonTarget.actions.filter((_, i) => i !== actIdx);
                            setActiveButtonTarget({
                              ...activeButtonTarget,
                              actions: next,
                            });
                          }}
                          className="p-1 text-zinc-400 hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {/* Action Type */}
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-zinc-400">Action Type</label>
                      <select
                        value={act.actionType}
                        onChange={(e) => {
                          const next = [...activeButtonTarget.actions];
                          next[actIdx] = {
                            ...next[actIdx],
                            actionType: e.target.value as ActionType,
                          };
                          setActiveButtonTarget({
                            ...activeButtonTarget,
                            actions: next,
                          });
                        }}
                        className="w-full bg-panel border border-line focus:border-discord-brand px-3 py-1.5 rounded-lg text-xs font-semibold text-white outline-none"
                      >
                        <option value="EPHEMERAL_REPLY">💬 Send Ephemeral Reply (Private message to user)</option>
                        <option value="ROLE_TOGGLE">🛡️ Toggle Role (Self-Role Add/Remove)</option>
                        <option value="ROLE_ADD">➕ Add Role to User</option>
                        <option value="ROLE_REMOVE">➖ Remove Role from User</option>
                        <option value="SEND_DM">📩 Send Direct Message (DM)</option>
                        <option value="LINK">🔗 Open External URL (Link Button)</option>
                        <option value="CUSTOM_ID">⚡ Custom ID Event</option>
                      </select>
                    </div>

                    {/* Action Type Specific Inputs */}
                    {(act.actionType === "EPHEMERAL_REPLY" || act.actionType === "REPLY") && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="text-[11px] font-bold text-zinc-400">Response Mode</label>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => {
                                const next = [...activeButtonTarget.actions];
                                next[actIdx] = { ...next[actIdx], targetCustomMessageId: undefined };
                                setActiveButtonTarget({ ...activeButtonTarget, actions: next });
                              }}
                              className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all ${
                                !act.targetCustomMessageId ? "bg-discord-brand text-white" : "text-zinc-400 hover:text-white"
                              }`}
                            >
                              Custom Text
                            </button>
                            <button
                              onClick={() => {
                                const next = [...activeButtonTarget.actions];
                                next[actIdx] = {
                                  ...next[actIdx],
                                  targetCustomMessageId: savedMessages[0]?.id || "",
                                };
                                setActiveButtonTarget({ ...activeButtonTarget, actions: next });
                              }}
                              className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all ${
                                act.targetCustomMessageId ? "bg-discord-brand text-white" : "text-zinc-400 hover:text-white"
                              }`}
                            >
                              Link Saved Message ({savedMessages.length})
                            </button>
                          </div>
                        </div>

                        {act.targetCustomMessageId !== undefined ? (
                          <div className="space-y-1">
                            <label className="text-[11px] font-bold text-emerald-400 flex items-center gap-1">
                              <Bookmark className="w-3 h-3" /> Select Saved Message to Send Ephemerally
                            </label>
                            <select
                              value={act.targetCustomMessageId || ""}
                              onChange={(e) => {
                                const next = [...activeButtonTarget.actions];
                                next[actIdx] = { ...next[actIdx], targetCustomMessageId: e.target.value };
                                setActiveButtonTarget({ ...activeButtonTarget, actions: next });
                              }}
                              className="w-full bg-panel border border-line focus:border-discord-brand px-3 py-2 rounded-lg text-xs font-semibold text-white outline-none"
                            >
                              <option value="">-- Select Saved Custom Message --</option>
                              {savedMessages.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.name} ({messageModes[m.mode]})
                                </option>
                              ))}
                            </select>
                            <p className="text-[10px] text-zinc-500">
                              When clicked, the bot sends this full rich custom message (Components V2 or Embed) as a private ephemeral reply!
                            </p>
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <label className="text-[11px] font-bold text-zinc-400">Ephemeral Reply Message</label>
                            <textarea
                              rows={2}
                              value={act.ephemeralText || ""}
                              onChange={(e) => {
                                const next = [...activeButtonTarget.actions];
                                next[actIdx] = { ...next[actIdx], ephemeralText: e.target.value };
                                setActiveButtonTarget({ ...activeButtonTarget, actions: next });
                              }}
                              placeholder="🎉 Thanks {user}! Action successful."
                              className="w-full bg-panel border border-line p-2 rounded-lg text-xs text-white outline-none"
                            />
                          </div>
                        )}
                      </div>
                    )}

                    {(act.actionType === "ROLE_TOGGLE" || act.actionType === "ROLE_ADD" || act.actionType === "ROLE_REMOVE") && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="text-[11px] font-bold text-zinc-400">Target Server Role</label>
                          <span className="text-[10px] text-emerald-400 font-medium">Auto-removes if user already has it</span>
                        </div>
                        <select
                          value={act.roleId || ""}
                          onChange={(e) => {
                            const next = [...activeButtonTarget.actions];
                            next[actIdx] = { ...next[actIdx], roleId: e.target.value };
                            setActiveButtonTarget({ ...activeButtonTarget, actions: next });
                          }}
                          className="w-full bg-panel border border-line px-3 py-1.5 rounded-lg text-xs text-white outline-none"
                        >
                          <option value="">-- Select a Role --</option>
                          {roles.map((r) => (
                            <option key={r.id} value={r.id}>
                              @{r.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {act.actionType === "SEND_DM" && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="text-[11px] font-bold text-zinc-400">DM Content</label>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => {
                                const next = [...activeButtonTarget.actions];
                                next[actIdx] = { ...next[actIdx], targetCustomMessageId: undefined };
                                setActiveButtonTarget({ ...activeButtonTarget, actions: next });
                              }}
                              className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all ${
                                !act.targetCustomMessageId ? "bg-discord-brand text-white" : "text-zinc-400 hover:text-white"
                              }`}
                            >
                              Custom Text
                            </button>
                            <button
                              onClick={() => {
                                const next = [...activeButtonTarget.actions];
                                next[actIdx] = {
                                  ...next[actIdx],
                                  targetCustomMessageId: savedMessages[0]?.id || "",
                                };
                                setActiveButtonTarget({ ...activeButtonTarget, actions: next });
                              }}
                              className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all ${
                                act.targetCustomMessageId ? "bg-discord-brand text-white" : "text-zinc-400 hover:text-white"
                              }`}
                            >
                              Link Saved Message
                            </button>
                          </div>
                        </div>

                        {act.targetCustomMessageId !== undefined ? (
                          <select
                            value={act.targetCustomMessageId || ""}
                            onChange={(e) => {
                              const next = [...activeButtonTarget.actions];
                              next[actIdx] = { ...next[actIdx], targetCustomMessageId: e.target.value };
                              setActiveButtonTarget({ ...activeButtonTarget, actions: next });
                            }}
                            className="w-full bg-panel border border-line focus:border-discord-brand px-3 py-2 rounded-lg text-xs font-semibold text-white outline-none"
                          >
                            <option value="">-- Select Saved Custom Message --</option>
                            {savedMessages.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.name} ({messageModes[m.mode]})
                              </option>
                            ))}
                          </select>
                        ) : (
                          <textarea
                            rows={2}
                            value={act.dmText || ""}
                            onChange={(e) => {
                              const next = [...activeButtonTarget.actions];
                              next[actIdx] = { ...next[actIdx], dmText: e.target.value };
                              setActiveButtonTarget({ ...activeButtonTarget, actions: next });
                            }}
                            placeholder="Hello {user}, here is your private info..."
                            className="w-full bg-panel border border-line p-2 rounded-lg text-xs text-white outline-none"
                          />
                        )}
                      </div>
                    )}

                    {act.actionType === "LINK" && (
                      <div className="space-y-1">
                        <label className="text-[11px] font-bold text-zinc-400">Website URL</label>
                        <input
                          type="text"
                          value={act.url || ""}
                          onChange={(e) => {
                            const next = [...activeButtonTarget.actions];
                            next[actIdx] = { ...next[actIdx], url: e.target.value };
                            setActiveButtonTarget({ ...activeButtonTarget, actions: next });
                          }}
                          placeholder="https://example.com"
                          className="w-full bg-panel border border-line px-3 py-1.5 rounded-lg text-xs text-white outline-none"
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="p-4 border-t border-[#18181b] bg-[#050507] flex items-center justify-end gap-2">
              <button
                onClick={() => setActionModalOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-zinc-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                onClick={saveButtonActions}
                className="px-4 py-2 rounded-xl bg-discord-brand hover:bg-discord-brand/90 text-white text-xs font-bold shadow-lg shadow-discord-brand/20 transition-all"
              >
                Save All Actions
              </button>
            </div>
          </div>
        </div>
      )}

      {/* QUICK IMPORT MODAL */}
      <QuickImportModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        targetGuildId={selectedGuildId}
        guilds={guilds}
        moduleType="custom-messages"
        onImportComplete={fetchMessages}
      />
    </div>
  );
}
