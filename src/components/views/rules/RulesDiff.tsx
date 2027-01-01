import { codeEmojis, RuleDiff, ruleDiffTitles } from "@/types/rules";

const styles = {
  add: { marker: "+", row: "bg-emerald-400/10 text-emerald-200" },
  del: { marker: "-", row: "bg-red-400/10 text-red-200" },
  same: { marker: " ", row: "text-[#b6b7c4]" },
  gap: { marker: " ", row: "text-[#b6b7c4]" },
};
const borders = { added: "#3ba55d", removed: "#ed4245", changed: "#faa61a" };

/** Shows text the way Discord does, with emojis in inline code. */
export function EmojiText({ text }: { text: string }) {
  return codeEmojis(text).split(/`([^`\n]+)`/g).map((part, index) => index % 2
    ? <code key={index} className="rounded bg-black/30 px-1 font-mono text-[0.9em]">{part}</code> : part);
}

export function RulesDiff({ diff }: { diff: RuleDiff[] }) {
  return <div className="space-y-3">
    {diff.map((part, index) => (
      <div key={index} className="min-w-0 space-y-2 rounded-lg border border-l-4 border-white/10 bg-[#282930] p-3 text-[#ebecf2]"
        style={{ borderLeftColor: borders[part.kind] }}>
        <h3 className="break-words text-sm font-semibold"><EmojiText text={`${ruleDiffTitles[part.kind]} · ${part.title}`} /></h3>
        <pre className="whitespace-pre-wrap break-words rounded bg-black/30 py-1 font-mono text-xs leading-relaxed">
          {part.lines.map((line, index) => <span key={index} className={`block px-2 ${styles[line.kind].row}`}>
            {styles[line.kind].marker} {line.text}
          </span>)}
        </pre>
      </div>
    ))}
  </div>;
}
