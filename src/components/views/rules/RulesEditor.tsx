import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { ChangelogOptions, isBannerUrl } from "@/types/changelog";
import { RuleButtonStyle, RulesContent, RuleSection, ruleButtonStyles, rulesLimits as limits } from "@/types/rules";
import { DestinationSelect, button, field, label, muted, panel } from "../changelog/ui";

const lifetimes = [[60, "1 Stunde"], [360, "6 Stunden"], [720, "12 Stunden"], [1440, "24 Stunden"], [4320, "3 Tage"],
  [10080, "7 Tage"], [0, "Nicht löschen"]] as const;
const iconButton = `${button} !min-h-9 !px-2`;

function newSection(): RuleSection {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return { id, label: "", emoji: "", style: 2, content: "" };
}

export function RulesEditor({ content, channels, busy, onChange }: {
  content: RulesContent; channels: ChangelogOptions["channels"]; busy: boolean; onChange: (content: RulesContent) => void;
}) {
  const update = (patch: Partial<RulesContent>) => onChange({ ...content, ...patch });
  const setSection = (index: number, patch: Partial<RuleSection>) =>
    update({ sections: content.sections.map((section, current) => current === index ? { ...section, ...patch } : section) });
  const move = (index: number, offset: number) => {
    const sections = [...content.sections];
    [sections[index], sections[index + offset]] = [sections[index + offset], sections[index]];
    update({ sections });
  };

  return <fieldset disabled={busy} aria-label="Regeln bearbeiten" className="min-w-0 space-y-4">
    <div className={`${panel} space-y-4`}>
      <h2 className="font-semibold">Hauptnachricht</h2>
      <label className={label}>Titel
        <input className={field} value={content.title} maxLength={limits.title} onChange={(e) => update({ title: e.target.value })} />
      </label>
      <label className={label}>Einleitung
        <textarea className={field} rows={4} value={content.intro} maxLength={limits.intro} onChange={(e) => update({ intro: e.target.value })} />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <DestinationSelect label="Regel-Kanal" prefix="#" choices={channels} value={content.channelId}
          placeholder="Kanal wählen" onChange={(channelId) => update({ channelId })} />
        <label className={label}>Akzentfarbe
          <input type="color" className={`${field} h-11 !p-1`} value={content.color} onChange={(e) => update({ color: e.target.value })} />
        </label>
        <label className={label}>Banner-URL (optional)
          <input type="url" className={field} value={content.banner} maxLength={limits.banner} placeholder="https://…"
            aria-invalid={Boolean(content.banner) && !isBannerUrl(content.banner)} onChange={(e) => update({ banner: e.target.value })} />
        </label>
        <label className={label}>Fußzeile (optional)
          <input className={field} value={content.footer} maxLength={limits.footer} onChange={(e) => update({ footer: e.target.value })} />
        </label>
      </div>
    </div>

    <div className={`${panel} space-y-4`}>
      <h2 className="font-semibold">Änderungsnachricht</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <DestinationSelect label="Kanal" prefix="#" choices={channels} value={content.changeChannelId}
          placeholder="Wie Regel-Kanal" onChange={(changeChannelId) => update({ changeChannelId })} />
        <label className={label}>Automatisch löschen nach
          <select className={field} value={content.deleteAfterMinutes} onChange={(e) => update({ deleteAfterMinutes: Number(e.target.value) })}>
            {lifetimes.map(([minutes, name]) => <option key={minutes} value={minutes}>{name}</option>)}
          </select>
        </label>
      </div>
    </div>

    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="font-semibold">Abschnitte <span className={`text-sm font-normal ${muted}`}>{content.sections.length} / {limits.sections}</span></h2>
      <button type="button" className={button} disabled={content.sections.length >= limits.sections}
        onClick={() => update({ sections: [...content.sections, newSection()] })}><Plus size={16} /> Abschnitt hinzufügen</button>
    </div>
    {content.sections.length === 0 && <p className={`text-sm ${muted}`}>Jeder Abschnitt wird zu einem Knopf unter der Hauptnachricht.</p>}
    {content.sections.map((section, index) => {
      const name = section.label || `Abschnitt ${index + 1}`;
      return <div key={section.id} className={`${panel} space-y-4`}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="min-w-0 break-words font-medium">{name}</h3>
          <div className="flex gap-1">
            <button type="button" className={iconButton} aria-label={`${name} nach oben`} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp size={14} /></button>
            <button type="button" className={iconButton} aria-label={`${name} nach unten`} disabled={index === content.sections.length - 1} onClick={() => move(index, 1)}><ArrowDown size={14} /></button>
            <button type="button" className={`${iconButton} text-red-200`} aria-label={`${name} entfernen`}
              onClick={() => update({ sections: content.sections.filter((_, current) => current !== index) })}><Trash2 size={14} /></button>
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <label className={label}>Knopftext
            <input className={field} value={section.label} maxLength={limits.label} onChange={(e) => setSection(index, { label: e.target.value })} />
          </label>
          <label className={label}>Emoji (optional)
            <input className={field} value={section.emoji} maxLength={limits.emoji} placeholder="💬" onChange={(e) => setSection(index, { emoji: e.target.value })} />
          </label>
          <label className={label}>Knopffarbe
            <select className={field} value={section.style} onChange={(e) => setSection(index, { style: Number(e.target.value) as RuleButtonStyle })}>
              {Object.entries(ruleButtonStyles).map(([name, value]) => <option key={value} value={value}>{name}</option>)}
            </select>
          </label>
        </div>
        <label className={label}>Regeltext
          <textarea className={field} rows={7} value={section.content} maxLength={limits.content}
            placeholder={"1. Sei respektvoll.\n2. Kein Spam."} onChange={(e) => setSection(index, { content: e.target.value })} />
          <span className={`text-xs font-normal ${muted}`}>Discord-Formatierung ist möglich. {section.content.length} / {limits.content} Zeichen</span>
        </label>
      </div>;
    })}
  </fieldset>;
}
