import {UserFacingError} from '@/components/ui/standard/UserFacingError';
/**
 * Small pieces every Finance screen shares: loading and refusal lines, a hook that loads one database
 * call and keeps its refusal in the person's words, an action runner, amounts on both parts, state
 * pills, and a file picker that uploads through the normal upload.
 */
import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, FileUp, Loader2, Paperclip, RefreshCw } from 'lucide-react';
import { financeAuthoritySnapshot, financeReadFailure, useFinanceAuthorityKey } from './designForms';
import { useAppStore } from '@/stores/appStore';
import { useFrameDrawsTitle } from '@/components/layout/WorkspaceFrame';
import { Button } from '@/components/ui/standard/Button';
import { FinApiContext, type Amount, type FinApi, type HandoffFile, type Pair } from '@/lib/finance/api';
import { finError } from '@/lib/finance/labels';
import { money, rateText, toHalalas } from '@/lib/finance/money';
import { dayText } from '@/lib/commerce/format';
import type { PersonRef } from '@/lib/parties/api';

export function useIsAr(): boolean {
  return useAppStore((s) => s.language) === 'ar';
}

export function useT(): (ar: string, en: string) => string {
  const isAr = useIsAr();
  return (ar, en) => (isAr ? ar : en);
}

export function useFinApi(): FinApi {
  return useContext(FinApiContext);
}

/** Loads one call and reloads on demand; `error` is the refusal in the person's words. */
export function useFinLoad<T>(fn:(api:FinApi)=>Promise<T>,deps:unknown[]):{data:T|null;error:string;loading:boolean;reload:()=>Promise<void>;retry:()=>Promise<void>}{
 const api=useFinApi(),ar=useIsAr(),authority=useFinanceAuthorityKey(),scope=JSON.stringify([authority,...deps]);
 const [state,setState]=useState<{scope:string;data:T|null;error:string;loading:boolean}>(()=>({scope,data:null,error:'',loading:true}));
 const latest=useRef({scope,fn,authority}),ticket=useRef(0),mounted=useRef(true);latest.current={scope,fn,authority};
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;ticket.current++;};},[]);
 const load=useCallback(async()=>{
  if(!mounted.current)return false;
  const start=latest.current,request=++ticket.current,current=()=>mounted.current&&request===ticket.current&&latest.current.scope===start.scope&&financeAuthoritySnapshot()===start.authority;
  setState(old=>old.scope===start.scope?{...old,loading:true}:{scope:start.scope,data:null,error:'',loading:true});
  try{const data=await start.fn(api);if(!current())return false;setState({scope:start.scope,data,error:'',loading:false});return true;}
  catch(reason){if(current())setState(old=>({scope:start.scope,data:old.scope===start.scope&&!/42501|permission|required.*permission|denied|forbidden|\b40[134]\b|\bnot_found\b/i.test(String(reason))?old.data:null,error:financeReadFailure(reason,ar),loading:false}));return false;}
 },[api,ar,authority,...deps]); // eslint-disable-line react-hooks/exhaustive-deps
 const reload=useCallback(async()=>{await load();},[load]);
 const retry=useCallback(async()=>{if(!await load())throw new UserFacingError(ar?'تعذّر تحديث التفاصيل.':'The details could not be refreshed.');},[load,ar]);
 useEffect(()=>{void reload();return()=>{ticket.current++;};},[reload]);
 return {...(state.scope===scope?state:{data:null,error:'',loading:true}),reload,retry};
}

/** Runs one action, then a follow-up; keeps the refusal to show beside the button. */
export function useAct(): { busy: boolean; error: string; act: (fn: () => Promise<unknown>, after?: () => unknown) => Promise<boolean>; clear: () => void } {
  const isAr = useIsAr();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const act = async (fn: () => Promise<unknown>, after?: () => unknown) => {
    setBusy(true); setError('');
    try { await fn(); await after?.(); return true; } catch (e) { setError(finError(e, isAr)); return false; } finally { setBusy(false); }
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
    {framed ? (text ? <p className="app-work-heading__text">{text}</p> : <span />) : <div><p className="app-eyebrow">{eyebrow}</p><h2>{title}</h2>{text && <p>{text}</p>}</div>}
    <div className="flex flex-wrap items-center gap-2">
      {children}
      {onReload && <Button tone="quiet" busy={loading} icon={<RefreshCw aria-hidden="true" />} onClick={onReload}>{t('تحديث', 'Refresh')}</Button>}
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

export function Note({ children }: { children: ReactNode }) {
  return <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{children}</p>;
}

export function Empty({ text }: { text: string }) {
  return <p className="text-xs text-charcoal/60">{text}</p>;
}

const TONES: Record<string, string> = {
  good: 'bg-emerald-100 text-emerald-800', warn: 'bg-amber-100 text-amber-800', bad: 'bg-red-100 text-red-800',
  info: 'bg-[#f2eef9] text-[#6B4226]', quiet: 'bg-slate-100 text-slate-700',
};
export type Tone = keyof typeof TONES;
export function Pill({ text, tone = 'quiet' }: { text: string; tone?: Tone }) {
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONES[tone]}`}>{text}</span>;
}

export function Section({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return <section className="min-w-0 space-y-2 rounded-xl border border-[#e3ccb866] bg-white p-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold text-[#6B4226]">{title}</h3>{actions}</div>
    {children}
  </section>;
}

/** A labelled field; children is the input. */
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="grid min-w-0 gap-1 text-xs"><span className="font-medium text-charcoal/80">{label}</span>{children}{hint && <span className="text-[11px] text-charcoal/55">{hint}</span>}</label>;
}

/** An amount with its parts: before VAT, VAT (with the rate) and total. */
export function AmountLines({ amount }: { amount: Amount | null | undefined }) {
  const t = useT(); const isAr = useIsAr();
  if (!amount) return <span>—</span>;
  return <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
    <dt className="text-charcoal/60">{t('قبل الضريبة', 'Before VAT')}</dt><dd className="text-end tabular-nums">{money(amount.before_vat, isAr)}</dd>
    <dt className="text-charcoal/60">{t('الضريبة', 'VAT')} ({rateText(amount.vat_rate)})</dt><dd className="text-end tabular-nums">{money(amount.vat, isAr)}</dd>
    <dt className="font-semibold">{t('الإجمالي', 'Total')}</dt><dd className="text-end font-semibold tabular-nums">{money(amount.total, isAr)}</dd>
  </dl>;
}

/** One figure on both parts, side by side. */
export function PairText({ pair, strong }: { pair: Pair | null | undefined; strong?: 'before_vat' | 'total' }) {
  const isAr = useIsAr();
  if (!pair) return <span>—</span>;
  return <span className="inline-flex flex-wrap gap-x-3 tabular-nums">
    <span className={strong === 'before_vat' ? 'font-semibold' : 'text-charcoal/70'}>{money(pair.before_vat, isAr)}</span>
    <span className={strong === 'total' ? 'font-semibold' : 'text-charcoal/70'}>{money(pair.total, isAr)}</span>
  </span>;
}

export function personName(p: PersonRef | null | undefined, isAr: boolean): string {
  if (!p) return '—';
  return (isAr ? p.name || p.name_en : p.name_en || p.name) ?? '—';
}

export function nameOf(x: { name_ar?: string | null; name_en?: string | null; name?: string | null } | null | undefined, isAr: boolean): string {
  if (!x) return '—';
  return (isAr ? x.name_ar || x.name_en || x.name : x.name_en || x.name_ar || x.name) ?? '—';
}

export function day(v: unknown, isAr: boolean): string {
  return dayText(v, isAr);
}

/** Today in Riyadh as YYYY-MM-DD, whatever the device's zone. */
export function riyadhToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/** Picks a file and uploads it through the normal upload; shows its name once saved. */
export function FilePick({ label, fileId, onChange, accept }: { label: string; fileId: string | null; onChange: (id: string | null, name: string | null) => void; accept?: string }) {
  const api = useFinApi(); const t = useT(); const isAr = useIsAr();
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <div className="grid gap-1 text-xs">
    <span className="font-medium text-charcoal/80">{label}</span>
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="app-secondary" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? <Loader2 size={14} className="animate-spin" /> : <FileUp size={14} />}{fileId ? t('استبدال الملف', 'Replace file') : t('اختيار ملف', 'Choose file')}
      </button>
      {fileId && <span className="inline-flex min-w-0 items-center gap-1 truncate text-charcoal/70"><Paperclip size={12} />{name ?? t('ملف مرفق', 'File attached')}</span>}
      <input ref={input} type="file" className="hidden" accept={accept} onChange={async (e) => {
        const f = e.target.files?.[0]; e.target.value = '';
        if (!f) return;
        setBusy(true); setError('');
        try { const id = await api.upload(f); setName(f.name); onChange(id, f.name); } catch (err) { setError(finError(err, isAr)); } finally { setBusy(false); }
      }} />
    </div>
    {error && <span role="alert" className="text-red-700">{error}</span>}
  </div>;
}

/** Files another workspace named in a handoff: open the ones the reader may open, ask the sender for the rest. */
export function HandoffFiles({ files }: { files: HandoffFile[] | undefined }) {
  const api = useFinApi(); const t = useT();
  if (!files?.length) return null;
  return <ul className="flex flex-wrap gap-2 text-xs">{files.map((f) => <li key={f.file_id}>
    {f.can_open
      ? <button type="button" className="inline-flex items-center gap-1 standard-link" onClick={() => void api.openFile(f.file_id)}><Paperclip size={12} />{f.name ?? t('ملف', 'File')}</button>
      : <span className="inline-flex items-center gap-1 text-charcoal/60" title={t('اطلب من المرسِل إتاحة الملف لك', 'Ask the sender for access to this file')}>
          <Paperclip size={12} />{f.name ?? t('ملف', 'File')} · {t('اطلب الإتاحة من المرسِل', 'ask the sender for access')}</span>}
  </li>)}</ul>;
}

/** Property management's approved cost for a repair whose bill was approved before it, when it differs from the bill
 *  (R25-B-2): below the bill, Finance decides how the difference is handled; above it, the difference is not billed
 *  in this version (how it should be billed is the owner's open question). */
export function repairCostLine(bill: { repair_cost_now?: string | null; amount?: Amount | null } | null | undefined, isAr: boolean): { below: boolean; text: string } | null {
  const now = toHalalas(bill?.repair_cost_now); const total = toHalalas(bill?.amount?.total);
  if (now === null || total === null || now === total) return null;
  const fig = money(bill?.repair_cost_now, isAr);
  return now < total
    ? { below: true, text: isAr ? `تكلفة الصيانة المعتمدة الآن ${fig}، أقل من الفاتورة: اتفق مع المقاول على إشعار دائن، أو سدّد حتى التكلفة المعتمدة فقط.`
        : `The repair's approved cost is now ${fig}, below the bill: agree a credit note with the contractor, or pay only up to the approved cost.` }
    : { below: false, text: isAr ? `تكلفة الصيانة المعتمدة الآن ${fig}، أعلى من الفاتورة: لا يُفوتَر الفرق في هذا الإصدار.`
        : `The repair's approved cost is now ${fig}, above the bill: the difference is not billed in this version.` };
}

/** That line, in amber when the approved cost is below the bill. */
export function RepairCostNote({ bill }: { bill: { repair_cost_now?: string | null; amount?: Amount | null } | null | undefined }) {
  const line = repairCostLine(bill, useIsAr());
  return line ? <p className={line.below ? 'text-amber-800' : 'text-charcoal/70'}>{line.text}</p> : null;
}

/** The signed-in person's id, to tell their own items from colleagues'. */
export function useMe(): string | null {
  return useAppStore((s) => s.currentUserId) ?? null;
}

/** A second step before a step that cannot be undone: it restates what will happen (the amount, the account),
 *  then the person confirms or goes back. */
export function ConfirmStep({ text, action, busy, onConfirm, onBack }: { text: ReactNode; action: string; busy?: boolean; onConfirm: () => void; onBack: () => void }) {
  const t = useT();
  return <div role="group" aria-label={action} className="space-y-2 rounded-lg border border-[#e3ccb8] bg-cream/40 p-2 text-xs">
    <p>{text}</p>
    <div className="flex flex-wrap gap-2">
      <button type="button" className="app-button" disabled={busy} onClick={onConfirm}><Check size={14} />{action}</button>
      <button type="button" className="app-secondary" onClick={onBack}>{t('رجوع', 'Back')}</button>
    </div>
  </div>;
}

/** A small inline form that asks for one line of text (a reason, a note) before acting. */
export function ReasonForm({ label, action, onSubmit, onClose, minLength = 3 }: { label: string; action: string; onSubmit: (reason: string) => Promise<unknown>; onClose: () => void; minLength?: number }) {
  const t = useT(); const isAr = useIsAr();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return <form className="flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-2" onSubmit={async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await onSubmit(reason.trim()); } catch (err) { setError(finError(err, isAr)); } finally { setBusy(false); }
  }}>
    <label className="grid min-w-[200px] flex-1 gap-1 text-xs">{label}<input className="form-input w-full text-xs" value={reason} maxLength={500} minLength={minLength} onChange={(e) => setReason(e.target.value)} required /></label>
    <button type="submit" className="app-secondary" disabled={busy}>{action}</button>
    <button type="button" className="app-secondary" onClick={onClose}>{t('إغلاق', 'Close')}</button>
    {error && <p role="alert" className="w-full text-xs text-red-700">{error}</p>}
  </form>;
}
