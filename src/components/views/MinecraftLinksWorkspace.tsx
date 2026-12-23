"use client";

import { useEffect, useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import { button, field, label, panel, primary, requestError } from "./changelog/ui";

type Settings = { ttl: number; staffRoles: string[]; sync: boolean; mappings: { group: string; role: string }[] };
type Role = { id: string; name: string; assignable: boolean };

export function MinecraftLinksWorkspace({ path, onBack }: { path: string; guildId: string; onBack: () => void }) {
  const [settings, setSettings] = useState<Settings>();
  const [roles, setRoles] = useState<Role[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([api.get<Settings>(`${path}/settings`, { signal: controller.signal }),
      api.get<Role[]>(`${path}/options`, { signal: controller.signal })]).then(([saved, choices]) => {
      setSettings(saved.data);
      setRoles(choices.data);
    }).catch(error => { if (!controller.signal.aborted) setError(requestError(error)); });
    return () => controller.abort();
  }, [path]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!settings || busy) return;
    setBusy(true); setError(""); setStatus("");
    try { setSettings((await api.put<Settings>(`${path}/settings`, settings)).data); setStatus("Gespeichert."); }
    catch (error) { setError(requestError(error)); }
    finally { setBusy(false); }
  }

  return <section className="mx-auto max-w-screen-lg space-y-4 p-6">
    <button className={button} type="button" onClick={onBack}>Zurück zu Plugins</button>
    <h1 className="text-2xl font-semibold">Minecraft-Anbindung</h1>
    {error && <p role="alert" className="text-red-300">{error}</p>}
    {status && <p role="status">{status}</p>}
    {settings && <form className={`${panel} space-y-5`} onSubmit={save}>
      <label className={label}>Code-Gültigkeit in Sekunden
        <input className={field} type="number" min="60" max="600" value={settings.ttl} required disabled={busy}
          onChange={event => setSettings({ ...settings, ttl: event.target.valueAsNumber })}/>
      </label>
      <label className={label}>Zusätzliche Rollen für Kontosuche und Fall-Lookup
        <select className={field} multiple value={settings.staffRoles} disabled={busy}
          onChange={event => setSettings({ ...settings, staffRoles: Array.from(event.target.selectedOptions).map(option => option.value) })}>
          {roles.map(role => <option key={role.id} value={role.id}>{role.name}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={settings.sync} disabled={busy}
        onChange={event => setSettings({ ...settings, sync: event.target.checked })}/> Discord-Rollen aus LuckPerms synchronisieren</label>
      <fieldset className="space-y-2" disabled={busy}>
        <legend>LuckPerms → Discord</legend>
        {settings.mappings.map((row, index) => {
          function change(update: Partial<typeof row>) {
            setSettings({ ...settings!, mappings: settings!.mappings.map((item, i) => i === index ? { ...item, ...update } : item) });
          }
          return <div key={index} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <input aria-label="LuckPerms-Gruppe" className={field} value={row.group} pattern="[a-z0-9_\-]{1,50}" required onChange={e => change({ group: e.target.value })}/>
            <select aria-label="Discord-Zielrolle" className={field} value={row.role} required onChange={e => change({ role: e.target.value })}>
              <option value="">Rolle auswählen</option>
              {roles.filter(role => role.assignable || role.id === row.role).map(role => <option key={role.id} value={role.id} disabled={!role.assignable}>{role.name}</option>)}
            </select>
            <button type="button" className={button} onClick={() => setSettings({ ...settings, mappings: settings.mappings.filter((_, i) => i !== index) })}>Entfernen</button>
          </div>;
        })}
        <button type="button" className={button} disabled={settings.mappings.length >= 30}
          onClick={() => setSettings({ ...settings, mappings: [...settings.mappings, { group: "", role: "" }] })}>Zuordnung hinzufügen</button>
      </fieldset>
      <button className={primary} type="submit" disabled={busy}>Speichern</button>
    </form>}
  </section>;
}
