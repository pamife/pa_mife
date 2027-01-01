import { useState } from "react";
import { isBannerUrl } from "@/types/changelog";
import { RulesContent } from "@/types/rules";
import { EmojiText } from "./RulesDiff";
import { muted, panel } from "../changelog/ui";

const colors = { 1: "bg-[#5865f2]", 2: "bg-[#4e5058]", 3: "bg-[#248046]", 4: "bg-[#da373c]" };
const card = "space-y-3 break-words rounded-lg border border-l-4 border-white/10 bg-[#282930] p-4 text-[#ebecf2]";

export function RulesPreview({ content }: { content: RulesContent }) {
  const [selected, setSelected] = useState<string>();
  const section = content.sections.find(({ id }) => id === selected);
  return <aside className={`${panel} space-y-3`} aria-label="Discord-Vorschau">
    <h2 className="text-sm font-semibold">Discord-Vorschau</h2>
    <div className={card} style={{ borderLeftColor: content.color }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {isBannerUrl(content.banner) && <img src={content.banner} alt="Banner" referrerPolicy="no-referrer" className="max-h-60 w-full rounded-md object-contain" />}
      <h3 className="text-xl font-bold leading-tight"><EmojiText text={content.title || "Titel"} /></h3>
      {content.intro && <p className="whitespace-pre-wrap text-sm leading-relaxed"><EmojiText text={content.intro} /></p>}
      <hr className="border-white/15" />
      <div className="flex flex-wrap gap-2">
        {content.sections.map(({ id, emoji, label, style }) => <button key={id} type="button" aria-pressed={id === selected}
          className={`max-w-full break-words rounded px-3 py-1.5 text-sm font-medium text-white ${colors[style]}`}
          onClick={() => setSelected(id === selected ? undefined : id)}>{emoji} {label || "Knopftext"}</button>)}
      </div>
      {content.footer && <p className="text-xs text-[#b6b7c4]"><EmojiText text={content.footer} /></p>}
    </div>
    {section ? <div className={card} style={{ borderLeftColor: content.color }}>
      <h3 className="text-lg font-bold"><EmojiText text={`${section.emoji} ${section.label}`} /></h3>
      <hr className="border-white/15" />
      <p className="whitespace-pre-wrap text-sm leading-relaxed"><EmojiText text={section.content} /></p>
      <p className="text-xs text-[#b6b7c4]">Nur für die Person sichtbar, die den Knopf drückt</p>
    </div> : content.sections.length > 0 && <p className={`text-xs ${muted}`}>Klicke auf einen Knopf, um die private Antwort zu sehen.</p>}
  </aside>;
}
