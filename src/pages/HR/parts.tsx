/**
 * Small pieces every HR screen shares: loading and refusal lines, a reason form, state pills,
 * a file picker that uploads a named HR file, the change history, and a hook that loads one
 * database call and keeps its refusal in the person's words.
 */
import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { FileText, Loader2, Paperclip, RefreshCw } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useFrameDrawsTitle } from '@/components/layout/WorkspaceFrame';
import { Button } from '@/components/ui/standard/Button';
import { HrApiContext, type HrApi, type Row, UPLOAD_TYPE } from '@/lib/hr/api';
import { hrError } from '@/lib/hr/errors';
import { FIELD_NAMES, HISTORY_ACTION, word } from '@/lib/hr/labels';
import { momentText } from '@/lib/hr/format';

export function useIsAr(): boolean {
  return useAppStore((s) => s.language) === 'ar';
}

export function useT(): (ar: string, en: string) => string {
  const isAr = useIsAr();
  return (ar, en) => (isAr ? ar : en);
}

/** Loads one call and reloads on demand; `error` is the refusal in the person's words. */
export function useHrLoad<T>(fn: (api: HrApi) => Promise<T>, deps: unknown[]): { data: T | null; error: string; loading: boolean; reload: () => Promise<void> } {
  const api = useContext(HrApiContext);
  const isAr = useIsAr();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(async () => {
    setLoading(true);
    try { setData(await fn(api)); setError(''); } catch (e) { setError(hrError(e, isAr)); } finally { setLoading(false); }
  }, [api, isAr, ...deps]);
  useEffect(() => { void reload(); }, [reload]);
  return { data, error, loading, reload };
}

/** Runs one action, then a follow-up; keeps the refusal to show beside the button. */
export function useAct(): { busy: boolean; error: string; act: (fn: () => Promise<unknown>, after?: () => unknown) => Promise<boolean>; clear: () => void } {
  const isAr = useIsAr();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const act = async (fn: () => Promise<unknown>, after?: () => unknown) => {
    setBusy(true); setError('');
    try { await fn(); await after?.(); return true; } catch (e) { setError(hrError(e, isAr)); return false; } finally { setBusy(false); }
  };
  return { busy, error, act, clear: () => setError('') };
}

export function Heading({ title, text, onReload, loading, children }: { title: string; text?: string; onReload?: () => void; loading?: boolean; children?: ReactNode }) {
  const t = useT();
  // DB-UI-1: inside a workspace frame that draws the section's h1, the eyebrow and the title would repeat it; only
  // the line of description and the actions stay.
  const framed = useFrameDrawsTitle();
  if (framed && !text && !children && !onReload) return null;
  return <div className="app-work-heading">
    {framed ? (text ? <p className="app-work-heading__text">{text}</p> : <span />) : <div><p className="app-eyebrow">{t('الموارد البشرية', 'HR')}</p><h2>{title}</h2>{text && <p>{text}</p>}</div>}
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
  return <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{text}</p>;
}

export function Empty({ text }: { text: string }) {
  return <div className="app-empty"><p>{text}</p></div>;
}

export function Note({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' }) {
  return <p className={`rounded-lg p-2 text-xs ${tone === 'warn' ? 'bg-amber-50 text-amber-900' : 'bg-[#f7f2ec] text-charcoal/80'}`}>{children}</p>;
}

const TONES: Record<string, string> = {
  good: 'bg-emerald-100 text-emerald-800', warn: 'bg-amber-100 text-amber-800', bad: 'bg-red-100 text-red-800',
  info: 'bg-[#f2eef9] text-[#6B4226]', quiet: 'bg-slate-100 text-slate-700',
};
export function Pill({ text, tone = 'quiet' }: { text: string; tone?: keyof typeof TONES }) {
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONES[tone]}`}>{text}</span>;
}

export function Section({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return <section className="min-w-0 space-y-2 rounded-xl border border-[#e3ccb866] bg-white p-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold text-[#6B4226]">{title}</h3>{actions}</div>
    {children}
  </section>;
}

export function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return <label className={`grid min-w-0 gap-1 text-xs ${wide ? 'sm:col-span-2 lg:col-span-3' : ''}`}>{label}{children}</label>;
}

/** A small inline form that asks for one reason (or note) before acting. */
export function ReasonForm({ label, action, onSubmit, onClose, optional }: { label: string; action: string; onSubmit: (reason: string) => Promise<unknown>; onClose: () => void; optional?: boolean }) {
  const t = useT();
  const isAr = useIsAr();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return <form className="flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-2" onSubmit={async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await onSubmit(reason.trim()); } catch (err) { setError(hrError(err, isAr)); } finally { setBusy(false); }
  }}>
    <label className="grid min-w-[200px] flex-1 gap-1 text-xs">{label}<input className="form-input w-full text-xs" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} required={!optional} /></label>
    <button type="submit" className="app-secondary" disabled={busy}>{action}</button>
    <button type="button" className="app-secondary" onClick={onClose}>{t('إغلاق', 'Close')}</button>
    {error && <p role="alert" className="w-full text-xs text-red-700">{error}</p>}
  </form>;
}

/** Picks a file and uploads it as a named HR file; hands back its id. */
export function UploadButton({ label, type, onUploaded, disabled }: { label: string; type: keyof typeof UPLOAD_TYPE; onUploaded: (fileId: string, name: string) => Promise<unknown> | void; disabled?: boolean }) {
  const api = useContext(HrApiContext);
  const isAr = useIsAr();
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <span className="inline-flex flex-col gap-1">
    <button type="button" className="app-secondary" disabled={busy || disabled} onClick={() => ref.current?.click()}>
      {busy ? <Loader2 size={13} className="animate-spin" /> : <Paperclip size={13} />}{label}
    </button>
    <input ref={ref} type="file" className="hidden" onChange={async (e) => {
      const f = e.target.files?.[0]; e.target.value = '';
      if (!f) return;
      setBusy(true); setError('');
      try { await onUploaded(await api.upload(f, type), f.name); } catch (err) { setError(hrError(err, isAr)); } finally { setBusy(false); }
    }} />
    {error && <span role="alert" className="text-xs text-red-700">{error}</span>}
  </span>;
}

export function FileLink({ fileId, name }: { fileId: string; name: string }) {
  const api = useContext(HrApiContext);
  return <button type="button" className="inline-flex max-w-full items-center gap-1 break-all text-start text-xs text-[#6B4226] underline" onClick={() => void api.openFile(fileId)}>
    <FileText size={12} className="shrink-0" />{name}
  </button>;
}

/** Said on every screen that shows HR files (ruling 6). */
export function OwnersNote() {
  const t = useT();
  return <p className="text-[11px] text-charcoal/50">{t('ملفات الموارد البشرية محفوظة لأشخاص محددين؛ يفتحها أيضاً مالكو النظام، كما في كل التطبيق.',
    'HR files are kept for named people; system owners can open them too, as everywhere in the app.')}</p>;
}

/** The change history of one thing; values of salary, bank and ID are never in it. */
export function HistoryList({ entity, id }: { entity: string; id: string | null }) {
  const isAr = useIsAr();
  const t = useT();
  const { data, error } = useHrLoad((a) => a.history(entity, id), [entity, id]);
  if (error) return <Refusal text={error} />;
  if (!data) return <Loading />;
  if (data.length === 0) return <p className="text-xs text-charcoal/60">{t('لا تغييرات بعد.', 'No changes yet.')}</p>;
  return <ul className="space-y-1 text-xs">{data.map((h, i) => {
    const d = (h.details ?? {}) as Row;
    const fields = Array.isArray(d.fields) ? (d.fields as string[]).map((f) => word(FIELD_NAMES, f, isAr)).join(isAr ? '، ' : ', ') : '';
    const by = (h.by as Row | null);
    return <li key={i} className="flex flex-wrap gap-x-2 border-b border-[#e3ccb833] pb-1">
      <span className="text-charcoal/60">{momentText(String(h.at), isAr)}</span>
      <strong>{word(HISTORY_ACTION, String(h.action), isAr)}</strong>
      {fields && <span>{fields}</span>}
      {h.reason ? <span className="text-charcoal/70"><Quote>{String(h.reason)}</Quote></span> : null}
      {by && <span className="text-charcoal/60">{personName(by, isAr)}</span>}
    </li>;
  })}</ul>;
}

/** A code (employee or job number, a reference) kept left-to-right inside an Arabic line. */
export function Code({ children }: { children: ReactNode }) {
  return <bdi dir="ltr" className="whitespace-nowrap">{children}</bdi>;
}

/** Something a person typed, quoted and kept in its own direction. */
export function Quote({ children }: { children: ReactNode }) {
  return <span>«<bdi>{children}</bdi>»</span>;
}

export function personName(person: object | null | undefined, isAr: boolean): string {
  if (!person) return '—';
  const p = person as Row;
  return String((isAr ? p.name ?? p.name_ar ?? p.name_en : p.name_en ?? p.name ?? p.name_ar) ?? '—');
}

export function text(v: unknown): string {
  return v === null || v === undefined ? '' : String(v);
}
