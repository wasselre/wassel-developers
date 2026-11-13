/**
 * Pieces every Legal screen shares: the language, a loader and an action runner that keep the
 * database's refusal in the person's words, headings, pills, reason forms, file buttons that
 * work out a fingerprint before upload, and pickers for people and parties.
 */
import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { FileUp, Loader2, Paperclip, RefreshCw } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useFrameDrawsTitle } from '@/components/layout/WorkspaceFrame';
import { Button } from '@/components/ui/standard/Button';
import { LegalApiContext, type LegalApi, type LegalFile, type PartyLabel, type Person } from '@/lib/legal/api';
import { legalError, partyName, personName, riyadhDateTime, shortSha } from '@/lib/legal/labels';

export function useIsAr(): boolean {
  return useAppStore((s) => s.language) === 'ar';
}

export function useT(): (ar: string, en: string) => string {
  const isAr = useIsAr();
  return (ar, en) => (isAr ? ar : en);
}

/** Loads one call and reloads on demand; `error` is the refusal in the person's words. */
export function useLegalLoad<T>(fn: (api: LegalApi) => Promise<T>, deps: unknown[]): { data: T | null; error: string; loading: boolean; reload: () => Promise<void>; setData: (v: T) => void } {
  const api = useContext(LegalApiContext);
  const isAr = useIsAr();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // Only the latest call's answer lands: an older reload answering last never overwrites it (R18-U-2).
  const latest = useRef(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(async () => {
    const call = ++latest.current;
    setLoading(true);
    try {
      const value = await fn(api);
      if (call === latest.current) { setData(value); setError(''); }
    } catch (e) {
      if (call === latest.current) setError(legalError(e, isAr));
    } finally {
      if (call === latest.current) setLoading(false);
    }
  }, [api, isAr, ...deps]);
  useEffect(() => { void reload(); }, [reload]);
  return { data, error, loading, reload, setData };
}

/** Runs one action, then a follow-up; keeps the refusal to show beside the button. */
export function useAct(): { busy: boolean; error: string; act: (fn: () => Promise<unknown>, after?: (result: unknown) => unknown) => Promise<boolean>; clear: () => void } {
  const isAr = useIsAr();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const act = async (fn: () => Promise<unknown>, after?: (result: unknown) => unknown) => {
    setBusy(true); setError('');
    try { const r = await fn(); await after?.(r); return true; } catch (e) { setError(legalError(e, isAr)); return false; } finally { setBusy(false); }
  };
  return { busy, error, act, clear: () => setError('') };
}

export function Heading({ eyebrow, title, text, onReload, loading, children }: { eyebrow: string; title: string; text?: string; onReload?: () => void; loading?: boolean; children?: ReactNode }) {
  const t = useT();
  // DB-UI-1: inside a workspace frame that draws the section's h1, the eyebrow and the title would repeat it; only
  // the line of description and the actions stay.
  const framed = useFrameDrawsTitle();
  if (framed && !text && !children && !onReload) return null;
  return <div className="app-work-heading">
    {framed ? (text ? <p className="app-work-heading__text">{text}</p> : <span />) : <div className="min-w-0"><p className="app-eyebrow">{eyebrow}</p><h2>{title}</h2>{text && <p>{text}</p>}</div>}
    <div className="flex flex-wrap items-center gap-2">
      {children}
      {onReload && (framed
        // Under the frame the refresh is a standard quiet button, 40 px on a computer and 44 on a phone (B3.2).
        ? <Button tone="quiet" busy={loading} icon={<RefreshCw aria-hidden="true" />} onClick={onReload}>{t('تحديث', 'Refresh')}</Button>
        : <button type="button" className="app-secondary" onClick={onReload} disabled={loading}>{loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}{t('تحديث', 'Refresh')}</button>)}
    </div>
  </div>;
}

export function Loading() {
  const t = useT();
  return <p className="flex items-center gap-2 text-sm text-charcoal/60"><Loader2 size={16} className="animate-spin" />{t('جارٍ التحميل…', 'Loading…')}</p>;
}

export function Refusal({ text }: { text: string }) {
  if (!text) return null;
  return <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{text}</p>;
}

export function Notice({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' }) {
  return <p className={`rounded-lg p-3 text-xs ${tone === 'warn' ? 'bg-amber-50 text-amber-900' : 'bg-[#f2eef9] text-[#4b3524]'}`}>{children}</p>;
}

export function Empty({ text }: { text: string }) {
  return <div className="app-empty"><p>{text}</p></div>;
}

const TONES: Record<string, string> = {
  good: 'bg-emerald-100 text-emerald-800', warn: 'bg-amber-100 text-amber-800', bad: 'bg-red-100 text-red-800',
  info: 'bg-[#f2eef9] text-[#6B4226]', quiet: 'bg-slate-100 text-slate-700',
};
export function Pill({ text, tone = 'quiet' }: { text: string; tone?: keyof typeof TONES }) {
  return <span className={`inline-flex max-w-full rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONES[tone]}`}>{text}</span>;
}

export function Section({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return <section className="min-w-0 space-y-2 rounded-xl border border-[#e3ccb866] bg-white p-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold text-[#6B4226]">{title}</h3>{actions}</div>
    {children}
  </section>;
}

/** A small inline form that asks for one text before acting. */
export function TextForm({ label, action, onSubmit, onClose, long = false, initial = '' }: {
  label: string; action: string; onSubmit: (text: string) => Promise<unknown>; onClose: () => void; long?: boolean; initial?: string;
}) {
  const t = useT();
  const isAr = useIsAr();
  const [value, setValue] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return <form className="flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-2" onSubmit={async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await onSubmit(value); onClose(); } catch (err) { setError(legalError(err, isAr)); } finally { setBusy(false); }
  }}>
    <label className="grid min-w-0 flex-1 basis-56 gap-1 text-xs">{label}
      {long ? <textarea className="form-input w-full text-xs" rows={3} value={value} maxLength={4000} onChange={(e) => setValue(e.target.value)} required />
        : <input className="form-input w-full text-xs" value={value} maxLength={500} onChange={(e) => setValue(e.target.value)} required />}
    </label>
    <button type="submit" className="app-secondary" disabled={busy}>{action}</button>
    <button type="button" className="app-secondary" onClick={onClose}>{t('تراجع', 'Back')}</button>
    {error && <p role="alert" className="w-full text-xs text-red-700">{error}</p>}
  </form>;
}

/** Picks a file, uploads it as a Legal file (named) and hands back its id and fingerprint. */
export function UploadButton({ label, onUploaded, disabled }: { label: string; onUploaded: (f: { id: string; sha256: string; name: string }) => Promise<unknown> | unknown; disabled?: boolean }) {
  const api = useContext(LegalApiContext);
  const isAr = useIsAr();
  const t = useT();
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <span className="inline-flex flex-col gap-1">
    <input ref={ref} type="file" className="hidden" onChange={async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      setBusy(true); setError('');
      try { const up = await api.upload(file); await onUploaded({ ...up, name: file.name }); }
      catch (err) { setError(legalError(err, isAr)); } finally { setBusy(false); }
    }} />
    <button type="button" className="app-secondary" disabled={disabled || busy} onClick={() => ref.current?.click()}>
      {busy ? <Loader2 size={14} className="animate-spin" /> : <FileUp size={14} />}{busy ? t('يُرفع…', 'Uploading…') : label}
    </button>
    {error && <span role="alert" className="text-xs text-red-700">{error}</span>}
  </span>;
}

export function FileLink({ fileId, name, sha }: { fileId: string; name?: string | null; sha?: string | null }) {
  const api = useContext(LegalApiContext);
  const isAr = useIsAr();
  const t = useT();
  const [error, setError] = useState('');
  return <span className="inline-flex min-w-0 flex-wrap items-center gap-1 text-xs">
    <button type="button" className="inline-flex min-w-0 items-center gap-1 text-[#6B4226] underline" onClick={() => {
      setError(''); api.openFile(fileId).catch((e) => setError(legalError(e, isAr)));
    }}><Paperclip size={12} className="shrink-0" /><span className="break-all">{name || t('فتح الملف', 'Open the file')}</span></button>
    {sha && <span className="font-mono text-[10px] text-charcoal/60" title={sha} dir="ltr">{shortSha(sha)}</span>}
    {error && <span role="alert" className="text-red-700">{error}</span>}
  </span>;
}

export function FileList({ files }: { files: LegalFile[] }) {
  const isAr = useIsAr();
  if (!files.length) return null;
  return <ul className="grid gap-1">{files.map((f) => <li key={f.id} className="flex flex-wrap items-center gap-2">
    <FileLink fileId={f.file_id} name={f.name} sha={f.sha256} />
    <span className="text-[11px] text-charcoal/60">{personName(f.added_by, isAr)} · {riyadhDateTime(f.added_at, isAr)}</span>
  </li>)}</ul>;
}

/** People who may be chosen: reviewers (for triage), or any active person. */
export function PersonSelect({ purpose, value, onChange, label, required }: { purpose: 'reviewer' | 'anyone'; value: string; onChange: (id: string) => void; label: string; required?: boolean }) {
  const isAr = useIsAr();
  const { data, error } = useLegalLoad((api) => api.people(purpose), [purpose]);
  return <label className="grid min-w-0 gap-1 text-xs">{label}
    <select className="form-input text-xs" value={value} onChange={(e) => onChange(e.target.value)} required={required}>
      <option value="">—</option>
      {(data ?? []).map((p: Person) => <option key={p.id} value={p.id}>{personName(p, isAr)}</option>)}
    </select>
    {error && <span role="alert" className="text-red-700">{error}</span>}
  </label>;
}

/** A party of the shared list, found by name or registration. */
export function PartySelect({ value, onChange, label }: { value: string; onChange: (id: string) => void; label: string }) {
  const isAr = useIsAr();
  const t = useT();
  const [q, setQ] = useState('');
  const { data } = useLegalLoad((api) => api.parties(q.trim() || null), [q]);
  return <div className="grid min-w-0 gap-1 text-xs">
    <label className="grid gap-1">{label}<input className="form-input text-xs" value={q} placeholder={t('ابحث بالاسم أو السجل التجاري', 'Search by name or registration')} onChange={(e) => setQ(e.target.value)} /></label>
    <select className="form-input text-xs" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      <option value="">{t('بلا طرف من القائمة', 'No party from the list')}</option>
      {(data ?? []).map((p: PartyLabel) => <option key={p.id} value={p.id}>{partyName(p, isAr)}{p.cr_number ? ` · ${p.cr_number}` : ''}</option>)}
    </select>
  </div>;
}

export function PersonLine({ label, person, at }: { label: string; person: Person | null | undefined; at?: string | null }) {
  const isAr = useIsAr();
  if (!person) return null;
  return <p className="text-[11px] text-charcoal/60">{label}: {personName(person, isAr)}{at ? ` · ${riyadhDateTime(at, isAr)}` : ''}</p>;
}

export function text(v: unknown): string {
  return v === null || v === undefined ? '' : String(v);
}
