/**
 * Small pieces every property management screen shares: loading and refusal lines, a
 * reason form, state pills, and a hook that loads one database call and keeps its
 * refusal in the person's words.
 */
import { useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { PmApiContext, type PmApi } from '@/lib/propertyManagement/api';
import { pmError } from '@/lib/propertyManagement/labels';

export function useIsAr(): boolean {
  return useAppStore((s) => s.language) === 'ar';
}

export function useT(): (ar: string, en: string) => string {
  const isAr = useIsAr();
  return (ar, en) => (isAr ? ar : en);
}

/** Loads one call and reloads on demand; `error` is the refusal in the person's words. */
export function usePmLoad<T>(fn: (api: PmApi) => Promise<T>, deps: unknown[]): { data: T | null; error: string; loading: boolean; reload: () => Promise<void> } {
  const api = useContext(PmApiContext);
  const isAr = useIsAr();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(async () => {
    setLoading(true);
    try { setData(await fn(api)); setError(''); } catch (e) { setError(pmError(e, isAr)); } finally { setLoading(false); }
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
    try { await fn(); await after?.(); return true; } catch (e) { setError(pmError(e, isAr)); return false; } finally { setBusy(false); }
  };
  return { busy, error, act, clear: () => setError('') };
}

export function Heading({ eyebrow, title, text, onReload, loading, children }: { eyebrow: string; title: string; text?: string; onReload?: () => void; loading?: boolean; children?: ReactNode }) {
  const t = useT();
  return <div className="app-work-heading">
    <div><p className="app-eyebrow">{eyebrow}</p><h2>{title}</h2>{text && <p>{text}</p>}</div>
    <div className="flex flex-wrap items-center gap-2">
      {children}
      {onReload && <button type="button" className="app-secondary" onClick={onReload} disabled={loading}>{loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}{t('تحديث', 'Refresh')}</button>}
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

export function Empty({ text }: { text: string }) {
  return <div className="app-empty"><p>{text}</p></div>;
}

const TONES: Record<string, string> = {
  good: 'bg-emerald-100 text-emerald-800', warn: 'bg-amber-100 text-amber-800', bad: 'bg-red-100 text-red-800',
  info: 'bg-[#f2eef9] text-[#6B4226]', quiet: 'bg-slate-100 text-slate-700',
};
export function Pill({ text, tone = 'quiet' }: { text: string; tone?: keyof typeof TONES }) {
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONES[tone]}`}>{text}</span>;
}

/** A small inline form that asks for one reason before acting. */
export function ReasonForm({ label, action, onSubmit, onClose }: { label: string; action: string; onSubmit: (reason: string) => Promise<unknown>; onClose: () => void }) {
  const t = useT();
  const isAr = useIsAr();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return <form className="flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-2" onSubmit={async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await onSubmit(reason); } catch (err) { setError(pmError(err, isAr)); } finally { setBusy(false); }
  }}>
    <label className="grid min-w-[220px] flex-1 gap-1 text-xs">{label}<input className="form-input w-full text-xs" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} required /></label>
    <button type="submit" className="app-secondary" disabled={busy}>{action}</button>
    <button type="button" className="app-secondary" onClick={onClose}>{t('إلغاء', 'Close')}</button>
    {error && <p role="alert" className="w-full text-xs text-red-700">{error}</p>}
  </form>;
}

export function Section({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return <section className="space-y-2 rounded-xl border border-[#e3ccb866] bg-white p-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold text-[#6B4226]">{title}</h3>{actions}</div>
    {children}
  </section>;
}

/** Today in Riyadh as YYYY-MM-DD, whatever the device's zone. */
export function riyadhToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export function text(v: unknown): string {
  return v === null || v === undefined ? '' : String(v);
}
