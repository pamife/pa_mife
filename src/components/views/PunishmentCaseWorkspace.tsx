"use client";

import { ArrowLeft, Shield } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import {
  punishmentCaseTags, type PunishmentCaseOptions, type PunishmentCaseSettings, type PunishmentCaseTag,
} from "@/types/punishmentCases";
import { button, DestinationSelect, field, label, muted, panel, primary, requestError } from "./changelog/ui";

type SettingsResponse = { enabled: boolean; settings: PunishmentCaseSettings };
const tagNames: Record<PunishmentCaseTag, string> = {
  ban: "Ban", mute: "Mute", active: "Aktiv", expired: "Abgelaufen", revoked: "Aufgehoben",
  replaced: "Ersetzt", evidence: "Belege vorhanden",
};
const numberFields = [
  { key: "lookupLimit", title: "Nachrichten für die Suche nach fehlenden Erstellungslogs", min: 0, max: 100 },
  { key: "importLimit", title: "Standardlimit für historische Importe", min: 1, max: 1000 },
  { key: "retries", title: "Automatische Wiederholungsversuche", min: 0, max: 8 },
] as const;

export function PunishmentCaseWorkspace({ path, onBack }: { path: string; guildId: string; onBack: () => void }) {
  const [settings, setSettings] = useState<PunishmentCaseSettings>();
  const [options, setOptions] = useState<PunishmentCaseOptions>();
  const [webhooks, setWebhooks] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    void Promise.all([
      api.get<SettingsResponse>(`${path}/settings`, { signal: controller.signal }),
      api.get<PunishmentCaseOptions>(`${path}/options`, { signal: controller.signal }),
    ]).then(([saved, choices]) => {
      if (controller.signal.aborted) return;
      setSettings(saved.data.settings);
      setWebhooks(saved.data.settings.webhookIds.join("\n"));
      setEnabled(saved.data.enabled);
      setOptions(choices.data);
      setDirty(false);
    }).catch(error => {
      if (!controller.signal.aborted) setError(requestError(error));
    });
    return () => controller.abort();
  }, [path, attempt]);

  function update(change: Partial<PunishmentCaseSettings>) {
    setSettings(previous => previous ? { ...previous, ...change } : previous);
    setDirty(true);
    setNotice("");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { data } = await api.put<SettingsResponse>(`${path}/settings`, {
        ...settings, webhookIds: [...new Set(webhooks.split(/[\s,]+/).filter(Boolean))],
      });
      setSettings(data.settings);
      setEnabled(data.enabled);
      setWebhooks(data.settings.webhookIds.join("\n"));
      setDirty(false);
      setNotice("Einstellungen gespeichert.");
    } catch (error) {
      setError(requestError(error));
    } finally { setBusy(false); }
  }

  async function toggle() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { data } = await api.patch<{ enabled: boolean }>(path, { enabled: !enabled });
      setEnabled(data.enabled);
      setNotice(data.enabled ? "Minecraft-Fälle aktiviert." : "Minecraft-Fälle deaktiviert.");
    } catch (error) {
      setError(requestError(error));
    } finally { setBusy(false); }
  }

  const forum = options?.forums.find(item => item.id === settings?.forumId);
  return (
    <section className="mx-auto w-full max-w-5xl space-y-4 px-4 pb-10 pt-5 sm:px-8">
      <button type="button" className={button} onClick={onBack}><ArrowLeft size={16} aria-hidden="true" /> Plugins</button>
      <header className="gp-page-heading">
        <div>
          <h1 className="flex items-center gap-3"><Shield className="text-[var(--gp-mint)]" aria-hidden="true" /> Minecraft-Fälle</h1>
          <p>Suche in Discord mit <code>/cases name:</code> oder <code>/cases id:</code>.</p>
        </div>
        {settings && <button type="button" role="switch" aria-label="Minecraft-Fälle" aria-checked={enabled} className={button}
          disabled={busy || (!enabled && (dirty || !settings.sourceId))} onClick={() => void toggle()}>
          {enabled ? "Deaktivieren" : "Aktivieren"}
        </button>}
      </header>
      {error && <p role="alert" className="text-sm text-red-300">{error}
        {!settings && <button type="button" className="ml-2 underline" onClick={() => setAttempt(value => value + 1)}>Neu laden</button>}
      </p>}
      {notice && <p role="status" className="text-sm text-emerald-200">{notice}</p>}
      {(!settings || !options) ? !error && <p role="status">Einstellungen werden geladen …</p> : (
        <form className="space-y-4" onSubmit={save}>
          <fieldset disabled={busy} className={`${panel} space-y-4`}>
            <legend className="px-2 font-semibold">Kanäle und Webhooks</legend>
            <div className="grid gap-4 sm:grid-cols-2">
              <DestinationSelect label="TGGPunish-Log-Kanal" value={settings.sourceId} choices={options.channels}
                placeholder="Textkanal auswählen" prefix="#" onChange={sourceId => update({ sourceId: sourceId ?? "" })} />
              <DestinationSelect label="Privates Fallforum" value={settings.forumId} choices={options.forums}
                placeholder="Forum auswählen" prefix="#" onChange={forumId => {
                  const tags = options.forums.find(item => item.id === forumId)?.tags ?? [];
                  update({ forumId: forumId ?? "", tags: Object.fromEntries(punishmentCaseTags.map(key => [
                    key, tags.find(tag => tag.name.trim().toLowerCase() === key)?.id ?? "",
                  ])) as PunishmentCaseSettings["tags"] });
                }} />
              <DestinationSelect label="Privater Fehlerkanal (optional)" value={settings.errorChannelId ?? null}
                choices={options.channels} placeholder="Nur Server-Log verwenden" prefix="#"
                onChange={errorChannelId => update({ errorChannelId: errorChannelId ?? undefined })} />
              <label className={label}>Servername auf Fallbeiträgen
                <input className={field} required maxLength={64} value={settings.brand} onChange={event => update({ brand: event.target.value })} />
              </label>
            </div>
            <label className={label}>Vertrauenswürdige Webhook-IDs
              <textarea className={field} rows={3} value={webhooks} required spellCheck={false} onChange={event => {
                setWebhooks(event.target.value);
                setDirty(true);
                setNotice("");
              }} />
              <span className={`text-xs ${muted}`}>Eine numerische ID pro Zeile. Die ID steht in der Webhook-URL vor dem Token.</span>
            </label>
          </fieldset>
          <fieldset disabled={busy || !forum} className={`${panel} grid gap-4 sm:grid-cols-2`}>
            <legend className="px-2 font-semibold">Automatische Forum-Tags</legend>
            {punishmentCaseTags.map(key => <DestinationSelect key={key} label={tagNames[key]} value={settings.tags[key]}
              choices={forum?.tags ?? []} placeholder="Tag auswählen" prefix="" onChange={id => update({ tags: { ...settings.tags, [key]: id ?? "" } })} />)}
          </fieldset>
          <fieldset disabled={busy} className={`${panel} space-y-3`}>
            <legend className="px-2 font-semibold">Zusätzliche Rollen für den Fallzugriff</legend>
            <p className={`text-sm ${muted}`}>Ohne Auswahl gelten die vorhandenen Moderationsrechte und der Zugriff auf das Fallforum.</p>
            <div className="grid max-h-56 gap-2 overflow-auto sm:grid-cols-2">
              {[...options.roles, ...settings.roleIds.filter(id => !options.roles.some(role => role.id === id))
                .map(id => ({ id, name: `Nicht verfügbar (${id})` }))].map(role => <label key={role.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={settings.roleIds.includes(role.id)} onChange={event => update({
                  roleIds: event.target.checked ? [...settings.roleIds, role.id] : settings.roleIds.filter(id => id !== role.id),
                })} />
                {role.name}
              </label>)}
            </div>
          </fieldset>
          <fieldset disabled={busy} className={`${panel} grid gap-4 sm:grid-cols-3`}>
            <legend className="px-2 font-semibold">Import und Synchronisierung</legend>
            {numberFields.map(({ key, title, min, max }) => <label className={label} key={key}>{title}
              <input className={field} type="number" min={min} max={max} required value={Number.isNaN(settings[key]) ? "" : settings[key]}
                onChange={event => update({ [key]: event.target.valueAsNumber })} />
            </label>)}
          </fieldset>
          <div className="flex justify-end">
            <button type="submit" className={primary} disabled={busy || !dirty}>{busy ? "Speichert …" : "Einstellungen speichern"}</button>
          </div>
        </form>
      )}
    </section>
  );
}
