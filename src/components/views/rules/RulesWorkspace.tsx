"use client";

import { ArrowLeft, ExternalLink, History, Pencil, Save, Send } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { ChangelogOptions } from "@/types/changelog";
import { diffRules, RuleChange, RulesContent, rulesPublishError, RulesState } from "@/types/rules";
import { ConfirmDialog, button, muted, panel, primary, requestError } from "../changelog/ui";
import { RulesDiff } from "./RulesDiff";
import { RulesEditor } from "./RulesEditor";
import { RulesPreview } from "./RulesPreview";

const date = (value: string) => new Date(value).toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" });

function changeStatus({ announced, deleteAt, deletedAt }: RuleChange) {
  if (!announced) return "Ohne Änderungsnachricht veröffentlicht";
  if (deletedAt) return `Änderungsnachricht gelöscht am ${date(deletedAt)}`;
  return deleteAt ? `Änderungsnachricht wird gelöscht am ${date(deleteAt)}` : "Änderungsnachricht bleibt stehen";
}

export function RulesWorkspace({ path, guildId, onBack }: { path: string; guildId: string; onBack: () => void }) {
  const [tab, setTab] = useState<"editor" | "history">("editor");
  const [state, setState] = useState<RulesState>();
  const [content, setContent] = useState<RulesContent>();
  const [channels, setChannels] = useState<ChangelogOptions["channels"]>([]);
  const [changes, setChanges] = useState<RuleChange[]>([]);
  const [dirty, setDirty] = useState(false);
  const [announce, setAnnounce] = useState(true);
  const [confirming, setConfirming] = useState<"publish" | "leave">();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const locked = useRef(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    setError("");
    try {
      const [rules, options, history] = await Promise.all([
        api.get<RulesState>(`${path}/state`, { signal }),
        api.get<ChangelogOptions>(`${path}/options`, { signal }),
        api.get<RuleChange[]>(`${path}/changes`, { signal }),
      ]);
      setState(rules.data);
      setContent(rules.data.content);
      setDirty(false);
      setChannels(options.data.channels);
      setChanges(history.data);
    } catch (error) {
      if (!signal?.aborted) setError(requestError(error));
    }
  }, [path]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const diff = useMemo(() => content && state?.published ? diffRules(state.published, content) : [], [content, state]);
  const issue = content ? rulesPublishError(content) : null;

  async function perform(action: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (error) {
      setError(requestError(error));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  async function store(current: RulesState, value: RulesContent) {
    const { data } = await api.put<RulesState>(`${path}/draft`, { revision: current.revision, content: value });
    setState(data);
    setContent(data.content);
    setDirty(false);
    return data;
  }

  const save = () => void perform(async () => {
    await store(state!, content!);
    setNotice("Entwurf gespeichert. Auf Discord ändert sich erst beim Veröffentlichen etwas.");
  });

  const publish = () => void perform(async () => {
    const saved = dirty || state!.revision === 0 ? await store(state!, content!) : state!;
    const { data } = await api.post<{ state: RulesState; warning?: string }>(`${path}/publish`, {
      confirmed: true, revision: saved.revision, announce,
    });
    setState(data.state);
    setContent(data.state.content);
    setNotice(["Regeln auf Discord veröffentlicht.", data.warning].filter(Boolean).join(" "));
    setChanges((await api.get<RuleChange[]>(`${path}/changes`)).data);
  });

  const channel = channels.find(({ id }) => id === content?.channelId)?.name ?? content?.channelId;
  const announces = announce && diff.length > 0;

  return <section className="mx-auto w-full max-w-screen-2xl px-4 pb-10 pt-5 sm:px-8" aria-busy={busy}>
    <button type="button" className={`${button} mb-2`} disabled={busy} onClick={() => dirty ? setConfirming("leave") : onBack()}>
      <ArrowLeft size={16} /> Plugins
    </button>
    <header className="gp-page-heading"><h1>Regeln</h1></header>
    {error && <p role="alert" className="mb-4 rounded-lg border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-200">{error}{" "}
      {!content && <button type="button" className="underline" onClick={() => void load()}>Neu laden</button>}
    </p>}
    {notice && <p role="status" className="mb-4 rounded-lg border border-emerald-300/20 bg-emerald-300/10 p-3 text-sm text-emerald-100">{notice}</p>}
    {!content && !error && <p role="status" className={muted}>Regeln werden geladen …</p>}
    {state && content && <>
      <nav aria-label="Regeln" className="mb-5 flex flex-wrap gap-2 border-b border-[var(--gp-border)] pb-3">
        {([["editor", "Editor", Pencil], ["history", "Verlauf", History]] as const).map(([id, name, Icon]) => (
          <button key={id} type="button" aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)}
            className={`${button} ${tab === id ? "border-emerald-300/30 bg-emerald-300/10 text-emerald-100" : ""}`}>
            <Icon size={16} aria-hidden="true" /> {name}
          </button>
        ))}
        {state.messageId && <a className={button} target="_blank" rel="noreferrer"
          href={`https://discord.com/channels/${guildId}/${state.channelId}/${state.messageId}`}><ExternalLink size={16} /> In Discord öffnen</a>}
      </nav>
      {tab === "editor" ? <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className={`text-sm ${muted}`}>{issue ?? (dirty ? "Ungespeicherte Änderungen" : state.publishedAt
            ? `Veröffentlicht am ${date(state.publishedAt)}` : "Noch nicht veröffentlicht")}</p>
          <div className="flex flex-wrap items-center gap-2">
            {state.published && <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={announce} disabled={busy} onChange={(e) => setAnnounce(e.target.checked)} /> Änderungsnachricht senden
            </label>}
            <button type="button" className={button} disabled={busy || !dirty} onClick={save}><Save size={16} /> Entwurf speichern</button>
            <button type="button" className={primary} disabled={busy || Boolean(issue)} onClick={() => setConfirming("publish")}><Send size={16} /> Veröffentlichen</button>
          </div>
        </div>
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <RulesEditor content={content} channels={channels} busy={busy} onChange={(value) => {
            setContent(value);
            setDirty(true);
            setNotice("");
          }} />
          <div className="min-w-0 space-y-4">
            <RulesPreview content={content} />
            {diff.length > 0 && <div className={`${panel} space-y-3`}>
              <h2 className="text-sm font-semibold">Änderungen seit der letzten Veröffentlichung</h2>
              <RulesDiff diff={diff} />
            </div>}
          </div>
        </div>
      </div> : <div className="max-w-3xl space-y-4">
        {changes.length === 0 && <p className={`text-sm ${muted}`}>Noch keine Regeländerungen veröffentlicht.</p>}
        {changes.map((change) => <article key={change.id} className={`${panel} space-y-3`}>
          <div>
            <h2 className="text-sm font-semibold">{date(change.createdAt)} · {change.authorName}</h2>
            <p className={`text-xs ${muted}`}>{changeStatus(change)}</p>
          </div>
          <RulesDiff diff={change.diff} />
        </article>)}
      </div>}
    </>}
    {confirming === "publish" && <ConfirmDialog heading="Regeln veröffentlichen?" action="Jetzt veröffentlichen"
      description={`Die Regel-Nachricht in #${channel} wird ${state?.messageId ? "aktualisiert" : "gesendet"}.${announces
        ? " Zusätzlich wird eine Nachricht mit den Änderungen gesendet." : ""}`}
      onCancel={() => setConfirming(undefined)} onConfirm={() => { setConfirming(undefined); publish(); }} />}
    {confirming === "leave" && <ConfirmDialog heading="Änderungen verwerfen?" action="Verwerfen" danger
      description="Deine Änderungen an den Regeln wurden noch nicht gespeichert."
      onCancel={() => setConfirming(undefined)} onConfirm={onBack} />}
  </section>;
}
