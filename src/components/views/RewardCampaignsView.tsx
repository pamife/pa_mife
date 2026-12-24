"use client";

import { isAxiosError } from "axios";
import { ExternalLink, Gift, Plus } from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import { REWARDS_PLUGIN } from "@/types/plugins";
import { rewardButtonColors, type RewardCampaignForm, type RewardCampaignSummary } from "@/types/rewards";
import { button, field, label, muted, panel, primary } from "./changelog/ui";

type Choice = { id: string; name: string };
type Emoji = Choice & { url?: string; animated?: boolean };
type Listing = { enabled: boolean; campaigns: RewardCampaignSummary[]; hasMore: boolean };
type Target = Choice & { type: number };

const blank: RewardCampaignForm = {
  id: "", name: "", title: "", description: "", accent: "#5865f2",
  buttonLabel: "Claim reward", buttonEmoji: "", buttonStyle: rewardButtonColors.blue,
  rewardRoles: [], requiredRoles: [], startsAt: "", endsAt: "", claimLimit: "",
};
const colors: Record<number, string> = { 1: "bg-[#5865f2]", 2: "bg-[#4e5058]", 3: "bg-[#248046]", 4: "bg-[#da373c]" };
const errorText = (error: unknown) => isAxiosError(error) && typeof error.response?.data?.error === "string"
  ? error.response.data.error : "The request could not be completed. Please try again.";
const dateInput = (value: string) => value.replace(" ", "T");

function RolePicker({ name, choices, selected, excluded, onChange }: {
  name: string; choices: Choice[]; selected: string[]; excluded: string[]; onChange: (value: string[]) => void;
}) {
  const available = choices.filter(role => !selected.includes(role.id) && !excluded.includes(role.id));
  return <div className="space-y-2">
    <label className={label}>
      {name}
      <select className={field} value="" disabled={selected.length >= 25 || available.length === 0}
        onChange={event => { if (event.target.value) onChange([...selected, event.target.value]); }}>
        <option value="">Add a role</option>
        {available.map(role => <option key={role.id} value={role.id}>{role.name}</option>)}
      </select>
    </label>
    {selected.length > 0 && <ul className="flex flex-wrap gap-1.5">
      {selected.map(id => {
        const role = choices.find(role => role.id === id)?.name ?? id;
        return <li key={id}><button type="button" className="rounded-md border border-line px-2 py-1 text-xs hover:bg-raised"
          aria-label={`Remove ${role} from ${name.toLowerCase()}`} onClick={() => onChange(selected.filter(value => value !== id))}>
          @{role} <span aria-hidden="true">×</span>
        </button></li>;
      })}
    </ul>}
  </div>;
}

function Preview({ draft, emojis }: { draft: RewardCampaignForm; emojis: Emoji[] }) {
  const dates = [draft.startsAt && `Opens ${draft.startsAt} UTC`, draft.endsAt && `Closes ${draft.endsAt} UTC`].filter(Boolean);
  const customId = /^<a?:\w+:(\d{17,20})>$/.exec(draft.buttonEmoji)?.[1];
  const customEmoji = customId && emojis.find(emoji => emoji.id === customId);
  return <aside className={`${panel} space-y-3 self-start`} aria-label="Discord preview">
    <h3 className="text-sm font-semibold">Discord preview</h3>
    <div className="space-y-3 break-words rounded-lg border-l-4 bg-[#282930] p-4 text-[#ebecf2]" style={{ borderLeftColor: draft.accent }}>
      <h4 className="text-lg font-semibold">{draft.title || "Announcement title"}</h4>
      {draft.description && <p className="whitespace-pre-wrap text-sm">{draft.description}</p>}
      {dates.map(date => <p key={date} className="text-xs text-[#b6b7c4]">{date}</p>)}
      <span className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-sm font-medium text-white ${colors[draft.buttonStyle]}`}>
        {customEmoji && customEmoji.url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={customEmoji.url} alt={customEmoji.name} width={16} height={16} className="h-4 w-4 object-contain" />
        ) : draft.buttonEmoji && !customId ? <span>{draft.buttonEmoji}</span> : null}
        {draft.buttonLabel || "Claim reward"}
      </span>
    </div>
  </aside>;
}

export function RewardCampaignsView({ guildId, roles, channels, emojis }: {
  guildId: string; roles: Choice[]; channels: Target[]; emojis: Emoji[];
}) {
  const path = `/guilds/${guildId}/plugins/${REWARDS_PLUGIN}`;
  const emojiList = useId();
  const [listing, setListing] = useState<Listing>();
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [draft, setDraft] = useState<RewardCampaignForm>(blank);
  const [selected, setSelected] = useState<RewardCampaignSummary>();
  const [dirty, setDirty] = useState(false);
  const [channelId, setChannelId] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const availableRoles = roles.filter(role => role.id !== guildId);
  const destinations = channels.filter(channel => channel.type === 0 || channel.type === 5);
  const destination = destinations.find(channel => channel.id === channelId);
  const ended = selected?.status === "ended";

  useEffect(() => {
    const controller = new AbortController();
    void api.get<Listing>(`${path}/campaigns`, { params: { page }, signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) setListing(data);
    }).catch(error => {
      if (!controller.signal.aborted) setError(errorText(error));
    });
    return () => controller.abort();
  }, [path, page, refresh]);

  function set<K extends keyof RewardCampaignForm>(key: K, value: RewardCampaignForm[K]) {
    setDraft(draft => ({ ...draft, [key]: value }));
    setDirty(true);
    setNotice("");
  }

  function open(row?: RewardCampaignSummary) {
    if (dirty && !window.confirm("Discard your unsaved changes?")) return;
    setSelected(row);
    setDraft(row ?? blank);
    setDirty(false);
    setChannelId("");
    setConfirm(false);
    setNotice("");
    setError("");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.rewardRoles.length) {
      setError("Choose at least one reward role.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { data } = selected
        ? await api.put<RewardCampaignSummary>(`${path}/campaigns/${selected.id}`, { ...draft, revision: selected.revision })
        : await api.post<RewardCampaignSummary>(`${path}/campaigns`, draft);
      setSelected(data);
      setDraft(data);
      setDirty(false);
      setNotice(selected ? "Campaign changes saved." : "Draft saved.");
      setRefresh(value => value + 1);
    } catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }

  async function publish() {
    if (!selected || !destination || !confirm || dirty || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { data } = await api.post<RewardCampaignSummary>(`${path}/campaigns/${selected.id}/publish`, {
        channelId, revision: selected.revision, confirmed: true,
      });
      setSelected(data);
      setDraft(data);
      setNotice("Announcement published.");
      setRefresh(value => value + 1);
    } catch (error) { setError(errorText(error)); }
    finally { setConfirm(false); setBusy(false); }
  }

  async function enable() {
    setBusy(true);
    setError("");
    try {
      await api.patch(path, { enabled: true });
      setRefresh(value => value + 1);
    } catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }

  async function reload() {
    if (!selected || (dirty && !window.confirm("Discard your unsaved changes?"))) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { data } = await api.get<RewardCampaignSummary>(`${path}/campaigns/${selected.id}`);
      setSelected(data);
      setDraft(data);
      setDirty(false);
      setConfirm(false);
      setRefresh(value => value + 1);
    } catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }

  return <section className="mx-auto w-full max-w-screen-2xl space-y-4 p-4 sm:p-6">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="flex items-center gap-2 text-xl font-semibold"><Gift size={20} className="text-[var(--gp-mint)]" /> Reward campaigns</h2>
      {listing?.enabled && <button type="button" className={primary} disabled={busy} onClick={() => open()}><Plus size={16} /> New campaign</button>}
    </header>
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    {notice && <p role="status" className="text-sm text-emerald-300">{notice}</p>}
    {!listing && !error && <p role="status" className={muted}>Loading reward campaigns…</p>}
    {listing && !listing.enabled && <div className={`${panel} space-y-3`}>
      <p>Enable Reward Claims to create campaigns for this server.</p>
      <button type="button" className={primary} disabled={busy} onClick={() => void enable()}>Enable Reward Claims</button>
    </div>}
    {listing?.enabled && <>
      {listing.campaigns.length > 0 && <div className={`${panel} flex flex-wrap items-end gap-3`}>
        <label className={`${label} min-w-48 grow`}>Campaigns
          <select className={field} disabled={busy} value={selected?.id ?? ""} onChange={event => open(listing.campaigns.find(row => row.id === event.target.value))}>
            <option value="">New campaign</option>
            {selected && !listing.campaigns.some(row => row.id === selected.id) &&
              <option value={selected.id}>{selected.name} · {selected.status}</option>}
            {listing.campaigns.map(row => <option key={row.id} value={row.id}>{row.name} · {row.status} ({row.id})</option>)}
          </select>
        </label>
        {page > 1 && <button type="button" className={button} disabled={busy} onClick={() => setPage(page - 1)}>Previous</button>}
        {listing.hasMore && <button type="button" className={button} disabled={busy} onClick={() => setPage(page + 1)}>Next</button>}
        {selected && <button type="button" className={button} disabled={busy} onClick={() => void reload()}>Reload campaign</button>}
      </div>}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
        <form className={panel} onSubmit={save}>
          <fieldset disabled={busy || ended || confirm} className="min-w-0 space-y-4 disabled:opacity-70">
            <legend className="mb-3 text-base font-semibold">{selected ? "Campaign settings" : "Create a campaign"}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={label}>Campaign ID<input className={field} required readOnly={Boolean(selected)}
                pattern="[a-z0-9][a-z0-9\-]{0,31}" maxLength={32} placeholder="example-event" value={draft.id} onChange={e => set("id", e.target.value)} /></label>
              <label className={label}>Internal name<input className={field} required maxLength={100} value={draft.name} onChange={e => set("name", e.target.value)} /></label>
            </div>
            <label className={label}>Announcement title<input className={field} required maxLength={120} value={draft.title} onChange={e => set("title", e.target.value)} /></label>
            <label className={label}>Announcement description<textarea className={field} required maxLength={3500} rows={5}
              value={draft.description} onChange={e => set("description", e.target.value)} /></label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={label}>Accent color<input type="color" className="h-10 w-full rounded-lg border border-line bg-panel p-1"
                value={draft.accent} onChange={e => set("accent", e.target.value)} /></label>
              <label className={label}>Button color<select className={field} value={draft.buttonStyle} onChange={e => set("buttonStyle", Number(e.target.value))}>
                {Object.entries(rewardButtonColors).map(([name, value]) => <option key={name} value={value}>{name}</option>)}
              </select></label>
              <label className={label}>Button text<input className={field} required maxLength={80} value={draft.buttonLabel} onChange={e => set("buttonLabel", e.target.value)} /></label>
              <label className={label}>Button emoji<input className={field} list={emojiList} maxLength={100} placeholder="Unicode or a custom server emoji"
                value={draft.buttonEmoji} onChange={e => set("buttonEmoji", e.target.value)} /></label>
              <datalist id={emojiList}>{emojis.map(emoji => <option key={emoji.id}
                value={`<${emoji.animated ? "a" : ""}:${emoji.name}:${emoji.id}>`} label={emoji.name} />)}</datalist>
              <RolePicker name="Reward roles" choices={availableRoles} selected={draft.rewardRoles} excluded={draft.requiredRoles} onChange={value => set("rewardRoles", value)} />
              <RolePicker name="Required roles (all)" choices={availableRoles} selected={draft.requiredRoles} excluded={draft.rewardRoles} onChange={value => set("requiredRoles", value)} />
              <label className={label}>Start time (UTC)<input className={field} type="datetime-local" value={dateInput(draft.startsAt)} onChange={e => set("startsAt", e.target.value.replace("T", " "))} /></label>
              <label className={label}>End time (UTC)<input className={field} type="datetime-local" value={dateInput(draft.endsAt)} onChange={e => set("endsAt", e.target.value.replace("T", " "))} /></label>
              <label className={label}>Claim limit<input className={field} type="number" min={1} max={2147483647}
                placeholder="Unlimited" value={draft.claimLimit} onChange={e => set("claimLimit", e.target.value)} /></label>
            </div>
            <button type="submit" className={primary}>{selected ? "Save changes" : "Save draft"}</button>
          </fieldset>
        </form>
        <div className="space-y-4">
          <Preview draft={draft} emojis={emojis} />
          {selected?.messageId ? <a className={button} href={`https://discord.com/channels/${guildId}/${selected.channelId}/${selected.messageId}`}
            target="_blank" rel="noreferrer">Open announcement <ExternalLink size={14} /></a>
            : selected && !ended && <div className={`${panel} space-y-3`}>
              <h3 className="font-semibold">Publish announcement</h3>
              <label className={label}>Discord channel<select className={field} value={channelId} disabled={busy || confirm} onChange={e => setChannelId(e.target.value)}>
                <option value="">Choose a channel</option>
                {destinations.map(channel => <option key={channel.id} value={channel.id}>#{channel.name}</option>)}
              </select></label>
              {dirty && <p className={`text-sm ${muted}`}>Save changes before publishing.</p>}
              {confirm && destination ? <div className="space-y-2">
                <p className="text-sm">Post this announcement in <strong>#{destination.name}</strong>?</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={primary} disabled={busy} onClick={() => void publish()}>Confirm publication</button>
                  <button type="button" className={button} disabled={busy} onClick={() => setConfirm(false)}>Cancel</button>
                </div>
              </div> : <button type="button" className={primary} disabled={busy || dirty || !destination} onClick={() => setConfirm(true)}>Publish…</button>}
            </div>}
        </div>
      </div>
    </>}
  </section>;
}
