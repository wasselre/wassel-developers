import {pmAuthoritySnapshot,pmFailure,usePmAuthorityKey} from './designScope';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
/**
 * Small pieces every property management screen shares: loading and refusal lines, a
 * reason form, state pills, and a hook that loads one database call and keeps its
 * refusal in the person's words.
 */
import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useFrameDrawsTitle } from '@/components/layout/WorkspaceFrame';
import { Button } from '@/components/ui/standard/Button';
import { dayText, sar } from '@/lib/commerce/format';
import {
  EVIDENCE_BY_COLLEAGUE_WORDS, EVIDENCE_HINT_WORDS, HANDOFF_EVENT_WORDS, HANDOFF_MODE_WORDS, HANDOFF_STATUS_WORDS, RECEIVER_OFF_WORDS,
} from '@/lib/handoffs/api';
import { PmApiContext, type PmApi, type PmHandoff, type Person } from '@/lib/propertyManagement/api';
import { HANDOFF_TYPE, LEGAL_OUTCOME, REPAIR_OUTCOME, pmError, storedText, word } from '@/lib/propertyManagement/labels';

export function useIsAr(): boolean {
  return useAppStore((s) => s.language) === 'ar';
}

export function useT(): (ar: string, en: string) => string {
  const isAr = useIsAr();
  return (ar, en) => (isAr ? ar : en);
}

/** Loads one call and reloads on demand; `error` is the refusal in the person's words. */
export function usePmLoad<T>(fn:(api:PmApi)=>Promise<T>,deps:unknown[]):{data:T|null;error:string;loading:boolean;reload:()=>Promise<void>;retry:()=>Promise<void>;setData:(value:T)=>void}{
 const api=useContext(PmApiContext),ar=useIsAr(),authority=usePmAuthorityKey(),scope=JSON.stringify([authority,...deps]);
 const [state,setState]=useState<{scope:string;data:T|null;error:string;loading:boolean}>(()=>({scope,data:null,error:'',loading:true}));
 const latest=useRef({scope,fn,authority}),ticket=useRef(0),mounted=useRef(true);latest.current={scope,fn,authority};
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;ticket.current++;};},[]);
 const load=useCallback(async()=>{
  if(!mounted.current)return false;
  const start=latest.current,request=++ticket.current,current=()=>mounted.current&&request===ticket.current&&latest.current.scope===start.scope&&pmAuthoritySnapshot()===start.authority;
  setState(old=>old.scope===start.scope?{...old,loading:true}:{scope:start.scope,data:null,error:'',loading:true});
  try{const value=await start.fn(api);if(!current())return false;setState({scope:start.scope,data:value,error:'',loading:false});return true;}
  catch(reason){if(current())setState(old=>({scope:start.scope,data:old.scope===start.scope&&!/42501|forbidden|permission|denied|\b40[134]\b|\b(?:[a-z_]+_)?not_found\b/i.test(String(reason))?old.data:null,error:pmFailure(reason,ar,true),loading:false}));return false;}
 },[api,ar,scope]);
 const reload=useCallback(async()=>{await load();},[load]);
 const retry=useCallback(async()=>{if(!await load())throw new UserFacingError(ar?'تعذّر تحديث التفاصيل.':'The details could not be refreshed.');},[load,ar]);
 useEffect(()=>{void reload();return()=>{ticket.current++;};},[reload]);
 const setData=(data:T)=>{if(!mounted.current||latest.current.scope!==scope||pmAuthoritySnapshot()!==authority)return;ticket.current++;setState({scope,data,error:'',loading:false});};
 return {...(state.scope===scope?state:{data:null,error:'',loading:true}),reload,retry,setData};
}

/** A synchronous once lock and current-scope callbacks keep acknowledged writes separate from follow-up reads. */
export function useAct(){
 const ar=useIsAr(),authority=usePmAuthorityKey(),latest=useRef(authority),mounted=useRef(true),lock=useRef(false);latest.current=authority;
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[attempt,setAttempt]=useState(0),[saved,setSaved]=useState(false);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{if(!saved)return;const timer=setTimeout(()=>setSaved(false),2000);return()=>clearTimeout(timer);},[saved]);
 const current=()=>mounted.current&&latest.current===authority&&pmAuthoritySnapshot()===authority;
 const act=async(fn:()=>Promise<unknown>,after?:(result:unknown)=>unknown):Promise<boolean>=>{
  if(lock.current||!current())return false;lock.current=true;setBusy(true);setSaved(false);
  try{let value:unknown;try{value=await fn();}catch(reason){if(current()){setError(pmFailure(reason,ar));setAttempt(value=>value+1);}return false;}
   if(!current())return false;setError('');setSaved(true);try{await after?.(value);}catch{/* A read after an acknowledged write owns its failure state. */}return current();
  }finally{lock.current=false;if(current())setBusy(false);}
 };
 return {busy,error,attempt,saved,act,isCurrent:current,clear:()=>setError('')};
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

/** A moment (a timestamp) as Riyadh shows it. */
export function momentText(v: unknown, isAr: boolean): string {
  if (!v) return '—';
  const when = new Date(String(v));
  return Number.isNaN(when.getTime()) ? String(v)
    : when.toLocaleString(isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh' });
}

export function personText(p: Person | null | undefined, isAr: boolean): string {
  if (!p) return '';
  return (isAr ? p.name : p.name_en ?? p.name) ?? '';
}

const LIVE_HANDOFF = ['open', 'accepted'];
const HANDOFF_TONE: Record<string, keyof typeof TONES> = { open: 'warn', accepted: 'info', answered: 'good', refused: 'bad', withdrawn: 'quiet', superseded: 'quiet' };

/**
 * The handoffs a repair or an agreement sent, newest first (part 2 of the November 2026 fixes):
 * where each went, its state, the numbers or decision that came back and, while the receiving
 * workspace is off, the dated evidence a colleague of the sender records (can.record_evidence
 * from the handoff itself). Withdrawing goes through the sending side's own action.
 */
export function HandoffList({ handoffs, receiverOn, onChanged, onWithdraw, showVersion = false }: {
  /** Whether the receiving workspace is on, for all of them or for each by its type. */
  handoffs: PmHandoff[]; receiverOn: boolean | ((h: PmHandoff) => boolean); onChanged: () => Promise<void> | void;
  onWithdraw?: (h: PmHandoff, reason: string) => Promise<unknown>; showVersion?: boolean;
}) {
  if (handoffs.length === 0) return null;
  return <ul className="space-y-2">{handoffs.map((h) =>
    <HandoffItem key={h.id} h={h} receiverOn={typeof receiverOn === 'function' ? receiverOn(h) : receiverOn} onChanged={onChanged} onWithdraw={onWithdraw} showVersion={showVersion} />)}</ul>;
}

function HandoffItem({ h, receiverOn, onChanged, onWithdraw, showVersion }: {
  h: PmHandoff; receiverOn: boolean; onChanged: () => Promise<void> | void;
  onWithdraw?: (h: PmHandoff, reason: string) => Promise<unknown>; showVersion: boolean;
}) {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  const live = LIVE_HANDOFF.includes(h.status);
  // The handoff itself, for whoever may see it: its evidence permission and its history.
  const detail = usePmLoad((a) => (h.visible ? a.handoff(h.id) : Promise.resolve(null)), [h.id, h.status, h.visible]);
  const [mode, setMode] = useState<'evidence' | 'withdraw' | null>(null);
  const done = async () => { setMode(null); await onChanged(); };
  const answer = h.answer ?? {};
  const numbers = [answer.request_number ? `${t('رقم الطلب', 'Request no.')} ${text(answer.request_number)}` : '',
    answer.order_number ? `${t('أمر الشراء', 'Order no.')} ${text(answer.order_number)}` : '',
    // Finance's earlier bill, beside the cost now approved (billed_earlier, R26-U-5).
    h.outcome === 'billed_earlier' && answer.bill_number ? `${t('فاتورة المقاول', 'Contractor\'s bill')} ${text(answer.bill_number)}` : '',
    h.outcome === 'billed_earlier' && answer.bill_total ? `${t('مبلغها', 'its total')} ${sar(answer.bill_total, isAr)}` : '',
    h.outcome === 'billed_earlier' && answer.approved_total ? `${t('التكلفة المعتمدة الآن', 'cost approved now')} ${sar(answer.approved_total, isAr)}` : ''].filter(Boolean);
  const earlierAbove = h.outcome === 'billed_earlier' && answer.below_bill !== true && Number(answer.approved_total) > Number(answer.bill_total);
  const legal = h.type === 'pm_agreement_review' || h.type === undefined;
  const canEvidence = Boolean(detail.data?.can.record_evidence) && live && !receiverOn;
  return <li className="space-y-1 rounded-lg border border-[#e3ccb866] p-2 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      {/* An agreement's reviews sit under their own heading, so only a repair's say where they went. */}
      {h.type && <strong className="text-[#6B4226]">{word(HANDOFF_TYPE, h.type, isAr)}</strong>}
      {showVersion && <strong className="text-[#6B4226]">{t('النسخة', 'Version')} {h.agreement_version ?? h.source_version}</strong>}
      <Pill tone={HANDOFF_TONE[h.status] ?? 'quiet'} text={HANDOFF_STATUS_WORDS[h.status]?.[isAr ? 0 : 1] ?? h.status} />
      {h.outcome && legal && <Pill tone={h.outcome === 'changes_required' ? 'warn' : h.outcome === 'manual_evidence' ? 'info' : 'good'} text={word(LEGAL_OUTCOME, h.outcome, isAr)} />}
      {h.outcome && !legal && REPAIR_OUTCOME[h.outcome] && <Pill tone="info" text={word(REPAIR_OUTCOME, h.outcome, isAr)} />}
      <span className="text-charcoal/60">{t('أُرسلت', 'Sent')} {momentText(h.opened_at, isAr)}{h.opened_by ? ` · ${personText(h.opened_by, isAr)}` : ''}</span>
    </div>
    {numbers.length > 0 && <p>{numbers.join(' · ')}</p>}
    {h.outcome === 'billed_earlier' && answer.below_bill === true && <p>{t('التكلفة الجديدة أقل من الفاتورة؛ تقرّر المالية معالجة الفرق.', 'The new cost is below the bill; Finance decides how the difference is handled.')}</p>}
    {earlierAbove && <p>{t('التكلفة الجديدة أعلى من الفاتورة؛ لا يُفوتر الفرق في هذه النسخة.', 'The new cost is above the bill; the difference is not billed in this version.')}</p>}
    {text(answer.conditions) && <p>{t('الشروط', 'Conditions')}: {text(answer.conditions)}</p>}
    {text(answer.notes) && <p>{t('التعديلات المطلوبة', 'Changes asked for')}: {text(answer.notes)}</p>}
    {h.status === 'answered' && h.answered_mode && <p className="text-charcoal/70">{HANDOFF_MODE_WORDS[h.answered_mode][isAr ? 0 : 1]}
      {h.evidence_by ? ` · ${t('سجّله', 'recorded by')} ${personText(h.evidence_by, isAr)}` : ''}{h.evidence_date ? ` · ${dayText(h.evidence_date, isAr)}` : ''}</p>}
    {h.reason && ['withdrawn', 'refused'].includes(h.status) && <p>{t('السبب', 'Reason')}: {storedText(h.reason, isAr)}</p>}
    {h.type && h.status === 'answered' && h.answered_mode !== 'manual' && (h.committed
      ? <p className="text-charcoal/70">{h.type === 'pm_repair_cost' ? t('اعتمدت المالية الفاتورة، فيبقى الطلب كما هو ويُكمَل.', 'Finance approved the bill, so the repair stays as it is and is completed.')
        : t('أصدرت المشتريات أمر الشراء، فيبقى الطلب كما هو ويُكمَل.', 'Procurement has ordered it, so the repair stays as it is and is completed.')}</p>
      : h.receiver_cancelled
      ? <p className="text-charcoal/70">{h.type === 'pm_repair_cost' ? t('ألغت المالية ما أنشأته منها، فلم تعد تمسك الطلب.', 'Finance cancelled what it made from it, so it no longer holds the repair.')
        : t('ألغت المشتريات ما أنشأته منها، فلم تعد تمسك الطلب.', 'Procurement cancelled what it made from it, so it no longer holds the repair.')}</p>
      : <p className="text-charcoal/70">{h.type === 'pm_repair_cost' ? t('تصرّفت فيها المالية؛ لا تُسحب، وإن لزم إلغاؤها تُلغى الفاتورة هناك.', 'Finance acted on it; it is not withdrawn: if it must be undone, the bill is cancelled there.')
        : t('تصرّفت فيها المشتريات؛ لا تُسحب، وإن لزم إلغاؤها يُلغى الطلب هناك.', 'Procurement acted on it; it is not withdrawn: if it must be undone, the request is cancelled there.')}</p>)}
    {live && !receiverOn && <p className="rounded bg-[#f2eef9] p-2 text-[#6B4226]">{RECEIVER_OFF_WORDS[isAr ? 0 : 1]}
      {h.visible && detail.data && !detail.data.can.record_evidence && <> {EVIDENCE_BY_COLLEAGUE_WORDS[isAr ? 0 : 1]}</>}</p>}
    <div className="flex flex-wrap gap-2">
      {canEvidence && <button type="button" className="app-secondary" onClick={() => setMode(mode === 'evidence' ? null : 'evidence')}>{t('سجّل ما تم خارج التطبيق', 'Record what happened outside the app')}</button>}
      {live && onWithdraw && <button type="button" className="app-secondary" onClick={() => setMode(mode === 'withdraw' ? null : 'withdraw')}>{t('سحب الإحالة', 'Withdraw')}</button>}
    </div>
    {mode === 'evidence' && <EvidenceForm onSubmit={(date, note, fileId) => api.recordEvidence(h.id, date, note, fileId)} onDone={done} onClose={() => setMode(null)} />}
    {mode === 'withdraw' && onWithdraw && <ReasonForm label={t('لماذا تُسحب؟ (رفضٌ خارج التطبيق أو خطأ)', 'Why is it withdrawn? (refused outside the app, or a mistake)')} action={t('سحب', 'Withdraw')}
      onClose={() => setMode(null)} onSubmit={async (reason) => { await onWithdraw(h, reason); await done(); }} />}
    {detail.data && detail.data.events.length > 0 && <details className="text-charcoal/70">
      <summary className="cursor-pointer">{t('سجل الإحالة', 'Handoff history')}</summary>
      <ul className="mt-1 space-y-0.5">{detail.data.events.map((e, i) => <li key={`${e.at}-${i}`}>
        {momentText(e.at, isAr)} · {HANDOFF_EVENT_WORDS[e.action]?.[isAr ? 0 : 1] ?? t('تغيير مسجّل', 'Recorded change')}{e.by ? ` · ${personText(e.by as Person, isAr)}` : ''}
      </li>)}</ul>
    </details>}
    <Refusal text={detail.error} />
  </li>;
}

/** Dated evidence of what happened outside the app: an approval or a completion, never a refusal. */
function EvidenceForm({ onSubmit, onDone, onClose }: { onSubmit: (date: string, note: string, fileId: string | null) => Promise<unknown>; onDone: () => Promise<void>; onClose: () => void }) {
  const isAr = useIsAr();
  const t = useT();
  const api = useContext(PmApiContext);
  const [date, setDate] = useState(riyadhToday());
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const { busy, error, act } = useAct();
  return <form className="grid gap-2 rounded-lg bg-cream/40 p-2 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault();
    void act(async () => { const fileId = file ? await api.upload(file) : null; await onSubmit(date, note, fileId); }, onDone); }}>
    <label className="grid gap-1 text-xs">{t('متى', 'When')}<input type="date" className="form-input text-xs" value={date} max={riyadhToday()} onChange={(e) => setDate(e.target.value)} required /></label>
    <label className="grid gap-1 text-xs sm:col-span-2">{t('ما الذي تم، ومن أين علمت', 'What happened, and how you know')}<input className="form-input text-xs" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} required /></label>
    <label className="grid gap-1 text-xs sm:col-span-3">{t('إثبات (اختياري)', 'Proof (optional)')}<input type="file" className="text-xs" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
    <p className="text-xs text-charcoal/70 sm:col-span-3">{EVIDENCE_HINT_WORDS[isAr ? 0 : 1]}</p>
    <div className="flex flex-wrap gap-2 sm:col-span-3">
      <button type="submit" className="app-secondary" disabled={busy}>{t('تسجيل', 'Record')}</button>
      <button type="button" className="app-secondary" onClick={onClose}>{t('إلغاء', 'Close')}</button>
    </div>
    <div className="sm:col-span-3"><Refusal text={error} /></div>
  </form>;
}
