export const ruleButtonStyles = { Grau: 2, Blau: 1, Grün: 3, Rot: 4 } as const;
export type RuleButtonStyle = typeof ruleButtonStyles[keyof typeof ruleButtonStyles];

export interface RuleSection {
  id: string;
  label: string;
  emoji: string;
  style: RuleButtonStyle;
  content: string;
}

export interface RulesContent {
  title: string;
  intro: string;
  banner: string;
  footer: string;
  color: string;
  channelId: string | null;
  /** Channel for change announcements. null uses the rules channel. */
  changeChannelId: string | null;
  /** 0 keeps change announcements. */
  deleteAfterMinutes: number;
  sections: RuleSection[];
}

export const rulesLimits = {
  title: 160, intro: 3000, banner: 2048, footer: 240, sections: 25,
  label: 80, emoji: 100, content: 3500, lines: 200, deleteAfterMinutes: 30 * 24 * 60,
};

export const rulesDefaults: RulesContent = {
  title: "📜 Server Rules", intro: "Choose a section below to read the rules.", banner: "", footer: "",
  color: "#5865f2", channelId: null, changeChannelId: null, deleteAfterMinutes: 24 * 60, sections: [],
};

export interface RulesState {
  content: RulesContent;
  published: RulesContent | null;
  revision: number;
  channelId: string | null;
  messageId: string | null;
  publishedAt: string | null;
}

export interface RuleDiffLine { kind: "add" | "del" | "same" | "gap"; text: string }
export interface RuleDiff { kind: "added" | "removed" | "changed"; title: string; lines: RuleDiffLine[] }

export interface RuleChange {
  id: string;
  diff: RuleDiff[];
  authorName: string;
  createdAt: string;
  announced: boolean;
  deleteAt: string | null;
  deletedAt: string | null;
}

export const ruleDiffTitles = { added: "🟢 Added", removed: "🔴 Removed", changed: "🟡 Changed" } as const;

const emojiPart = "\\p{Extended_Pictographic}[\\ufe0f\\p{Emoji_Modifier}]?[\\u{e0020}-\\u{e007f}]*";
const emojiRun = new RegExp(`(?:\\p{Regional_Indicator}{2}|[#*0-9]\\ufe0f?\\u20e3|(?![©®™](?!\\ufe0f))${emojiPart}(?:\\u200d${emojiPart})*)+`, "gu");

/**
 * Puts Unicode emojis into inline code. Existing code stays as it is, and so do custom server emojis,
 * because Discord shows those as raw text inside code.
 */
export function codeEmojis(text: string) {
  return text.split(/(```[\s\S]*?```|`[^`\n]*`)/g)
    .map((part, index) => index % 2 ? part : part.replace(emojiRun, "`$&`")).join("");
}

export function rulesPublishError(content: RulesContent): string | null {
  if (!content.title.trim()) return "Gib einen Titel ein.";
  if (!content.channelId) return "Wähle einen Kanal für die Regel-Nachricht.";
  if (!content.sections.length) return "Füge mindestens einen Regelabschnitt hinzu.";
  if (content.sections.some(({ label, content }) => !label.trim() || !content.trim())) {
    return "Jeder Abschnitt braucht einen Namen und einen Regeltext.";
  }
  // The code formatting around emojis counts towards Discord's limit of 4,000 characters per message.
  if (codeEmojis(content.title + content.intro + content.footer).length > 3900) {
    return "Titel, Einleitung und Fußzeile sind mit den Emojis zusammen zu lang für eine Discord-Nachricht.";
  }
  const long = content.sections.find((section) => codeEmojis(section.content).length > 3700);
  if (long) return `Der Abschnitt „${long.label}“ ist mit seinen Emojis zu lang für eine Discord-Nachricht.`;
  return null;
}

/** Line diff based on the longest common subsequence, with one line of context around each change. */
export function diffLines(before: string[], after: string[]): RuleDiffLine[] {
  const common = Array.from({ length: before.length + 1 }, () => new Array<number>(after.length + 1).fill(0));
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      common[i][j] = before[i] === after[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
    }
  }
  const all: RuleDiffLine[] = [];
  let i = 0, j = 0;
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) {
      all.push({ kind: "same", text: before[i++] });
      j++;
    } else if (i < before.length && (j === after.length || common[i + 1][j] >= common[i][j + 1])) {
      all.push({ kind: "del", text: before[i++] });
    } else {
      all.push({ kind: "add", text: after[j++] });
    }
  }

  const changed = (line?: RuleDiffLine) => line !== undefined && line.kind !== "same";
  const result: RuleDiffLine[] = [];
  all.forEach((line, index) => {
    if (changed(line) || changed(all[index - 1]) || changed(all[index + 1])) result.push(line);
    else if (result.at(-1)?.kind !== "gap") result.push({ kind: "gap", text: "…" });
  });
  return result;
}

const sectionTitle = ({ emoji, label }: RuleSection) => [emoji, label].filter(Boolean).join(" ");

/** Compares rule text only. Order, colors and other styling are not rule changes. */
export function diffRules(before: RulesContent, after: RulesContent): RuleDiff[] {
  const result: RuleDiff[] = [];
  const compare = (title: string, old: string[], next: string[]) => {
    const lines = diffLines(old, next);
    if (lines.some(({ kind }) => kind === "add" || kind === "del")) result.push({ kind: "changed", title, lines });
  };
  compare("Main message", [before.title, ...before.intro.split("\n")], [after.title, ...after.intro.split("\n")]);

  const previous = new Map(before.sections.map((section) => [section.id, section]));
  for (const section of after.sections) {
    const old = previous.get(section.id);
    previous.delete(section.id);
    const lines = section.content.split("\n");
    if (!old) {
      result.push({ kind: "added", title: sectionTitle(section), lines: lines.map((text) => ({ kind: "add", text })) });
      continue;
    }
    const renamed = old.label !== section.label;
    compare(sectionTitle(section), [...(renamed ? [old.label] : []), ...old.content.split("\n")],
      [...(renamed ? [section.label] : []), ...lines]);
  }
  for (const section of previous.values()) {
    result.push({ kind: "removed", title: sectionTitle(section), lines: section.content.split("\n").map((text) => ({ kind: "del", text })) });
  }
  return result;
}
