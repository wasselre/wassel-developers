import { withRiyal } from '@/components/ui/standard/format';
import {useFinanceMemoryDraft} from './memoryDraft';
/**
 * The design-standard pieces the Bills and Payments sections share (docs/finance.md, design standard SPEC L1, L4,
 * L5). The other Finance sections still use ./parts; nothing here changes what is read, saved or allowed: the
 * database decides, these only draw it.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Paperclip } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { type StatusTone } from '@/components/ui/standard/Chips';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { FailureBanner, RevealedFailureBanner } from '@/components/ui/standard/FailureBanner';
import { useAppStore } from '@/stores/appStore';
import { FinanceFileButton } from './FilePreview';
import { financeAuthoritySnapshot,financeFailure } from './designForms';
import { UploadProgress } from '@/components/ui/standard/FileList';
import { FileAdder } from '@/components/ui/standard/FileAdder';
import { StandardForm, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SearchPicker, type SearchOption } from '@/components/ui/standard/SearchPicker';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { formatDate, toDateValue } from '@/components/ui/standard/dates';
import { useStandardLanguage, type StandardLanguage } from '@/components/ui/standard/language';
import type { Amount, BillStatus, HandoffFile } from '@/lib/finance/api';
import { GROUNDWORK_ERRORS } from '@/lib/parties/errors';
import { rateText, toHalalas } from '@/lib/finance/money';
import { useFinApi } from './parts';
import './standardFinance.css';

export function useLang() {
  const lang = useStandardLanguage();
  const isAr = lang === 'ar';
  return { lang, isAr, t: (ar: string, en: string) => (isAr ? ar : en) };
}

/** B6.2: «11,500.00 ر.س» / "11,500.00 SAR": the database's amount, two decimals, Latin digits; «—» when it is none. */
export function sar(v: unknown, lang: StandardLanguage): string {
  const h = toHalalas(v);
  if (h === null) return '—';
  const text = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(h / 100);
  return withRiyal(text, lang);
}

/** The amount as a number for sorting (DataList's money column); 0 when it is none. */
export function amountNumber(v: unknown): number {
  const h = toHalalas(v);
  return h === null ? 0 : h / 100;
}

/** B6.3: «الاثنين 16 نوفمبر» for a stored day or a timestamp, the day in Riyadh. */
export function dayLine(v: unknown, lang: StandardLanguage, now = new Date()): string {
  if (!v) return '—';
  const text = String(v);
  try {
    const value = /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : toDateValue(new Date(text));
    return formatDate(value, now, lang);
  } catch {
    return '—';
  }
}

/** True when a load was refused for want of permission (the database's words), so the screen shows S4, not S3. */
export function isNoAccess(text: string): boolean {
  const words = GROUNDWORK_ERRORS.permission_required;
  return Boolean(text) && (text === words?.[0] || text === words?.[1]);
}

/** Today in Riyadh as YYYY-MM-DD. */
export function riyadhDay(now = new Date()): string {
  return toDateValue(now);
}

/**
 * Property management's approved cost for a repair whose bill was approved before it, when it differs from the bill
 * (R25-B-2), as ./parts repairCostLine words it, with the amount written the standard way (B6.2).
 */
export function costLine(bill: { repair_cost_now?: string | null; amount?: Pick<Amount, 'total'> | null } | null | undefined, lang: StandardLanguage): { below: boolean; text: string } | null {
  const now = toHalalas(bill?.repair_cost_now); const total = toHalalas(bill?.amount?.total);
  if (now === null || total === null || now === total) return null;
  const fig = sar(bill?.repair_cost_now, lang);
  return now < total
    ? { below: true, text: lang === 'ar' ? `تكلفة الصيانة المعتمدة الآن ${fig}، أقل من الفاتورة: اتفق مع المقاول على إشعار دائن، أو سدّد حتى التكلفة المعتمدة فقط.`
        : `The repair's approved cost is now ${fig}, below the bill: agree a credit note with the contractor, or pay only up to the approved cost.` }
    : { below: false, text: lang === 'ar' ? `تكلفة الصيانة المعتمدة الآن ${fig}، أعلى من الفاتورة: لا يُفوتَر الفرق في هذا الإصدار.`
        : `The repair's approved cost is now ${fig}, above the bill: the difference is not billed in this version.` };
}

/** B1.6 / P11.1: red for blocked, green for done or accepted, sand while it moves, quiet when it stopped. */
export const BILL_TONE: Record<BillStatus, StatusTone> = {
  on_hold: 'danger', registered: 'sand', ready: 'sand', approved: 'success', exported: 'sand', posted: 'sand', part_paid: 'sand', paid: 'success', cancelled: 'quiet',
};
export const PAYMENT_TONE: Record<string, StatusTone> = { requested: 'sand', approved: 'sand', rejected: 'danger', paid: 'success', cancelled: 'quiet' };

/** A white card with its title (h2) and, beside it, its own controls. */
export function FinCard({ title, id, actions, children, tone }: { title: ReactNode; id?: string; actions?: ReactNode; children: ReactNode; tone?: 'danger' }) {
  return <section className={`fin-std__card${tone === 'danger' ? ' fin-std__card--danger' : ''}`} aria-labelledby={id}>
    <div className="fin-std__card-head"><h2 id={id} className="fin-std__title">{title}</h2>{actions}</div>
    {children}
  </section>;
}

/** Facts as label and value pairs. */
export function Facts({ items }: { items: Array<[ReactNode, ReactNode] | false | null | undefined | ''> }) {
  return <dl className="fin-std__facts">{items.filter(Boolean).map((item, i) => {
    const [label, value] = item as [ReactNode, ReactNode];
    return <div key={i} className="fin-std__fact"><dt>{label}</dt><dd>{value}</dd></div>;
  })}</dl>;
}

/** An amount with its parts: before VAT, VAT with its rate, and the total. */
export function AmountParts({ amount }: { amount: Pick<Amount, 'before_vat' | 'vat' | 'total'> & { vat_rate?: string } | null | undefined }) {
  const { lang, t } = useLang();
  if (!amount) return <p className="fin-std__meta">—</p>;
  return <dl className="fin-std__amount">
    <div><dt>{t('قبل الضريبة', 'Before VAT')}</dt><dd><Num>{sar(amount.before_vat, lang)}</Num></dd></div>
    <div><dt>{t('الضريبة', 'VAT')}{amount.vat_rate !== undefined && <> (<Num>{rateText(amount.vat_rate)}</Num>)</>}</dt><dd><Num>{sar(amount.vat, lang)}</Num></dd></div>
    <div className="fin-std__amount-total"><dt>{t('الإجمالي', 'Total')}</dt><dd><Num>{sar(amount.total, lang)}</Num></dd></div>
  </dl>;
}

/** A refusal from the database, in the person's words, above what it is about (P5.3). */
export function Refused({ text, attempt, onClose, onRetry, reveal = false }: { text: string; attempt: number; onClose: () => void; onRetry?: () => Promise<void>; reveal?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  // C3: on a long form the save sits far below; a new failure is scrolled into view and focused so it is seen.
  useEffect(() => {
    if (!reveal || !text || !box.current) return;
    box.current.scrollIntoView?.({ block: 'center' });
    box.current.focus({ preventScroll: true });
  }, [reveal, text, attempt]);
  if (!text) return null;
  return <div ref={box} tabIndex={-1} className="fin-std__failure"><FailureBanner message={text} attempt={attempt} onClose={onClose} onRetry={onRetry} /></div>;
}

/** C2: a record or form opened inside the section puts focus on its page title. */
export function useFocusTitle(ready: boolean) {
  useEffect(() => {
    if (!ready || typeof document === 'undefined') return;
    const title = document.querySelector<HTMLElement>('.fin-std .standard-page-top h1');
    if (!title) return;
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
  }, [ready]);
}

/** The value once it has stayed the same for `ms` (a server search waits for typing to pause). */
export function useSettled<T>(value: T, ms = 300): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** Runs one database action and keeps its refusal (with a count, so the same refusal is announced again). */
export function useAction(){
 const authority=financeAuthoritySnapshot(),{isAr}=useLang(),actor=useAppStore(state=>`${state.currentUserId}:${state.authUid??''}`),latest=useRef(actor),mounted=useRef(true),lock=useRef(false);latest.current=actor;
 const [busy,setBusy]=useState(false),[failure,setFailure]=useState({text:'',attempt:0});
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const current=()=>mounted.current&&latest.current===actor&&`${useAppStore.getState().currentUserId}:${useAppStore.getState().authUid??''}`===actor&&financeAuthoritySnapshot()===authority;
 const run=async(fn:()=>Promise<unknown>,after?:()=>unknown):Promise<boolean>=>{
  if(lock.current||!current())return false;lock.current=true;setBusy(true);
  try{
   try{await fn();}catch(reason){if(current())setFailure(old=>({text:financeFailure(reason,isAr),attempt:old.attempt+1}));return false;}
   if(current()){setFailure(old=>({text:'',attempt:old.attempt}));
    // A read after an acknowledged write owns its failure; it cannot make the write repeatable.
    try{await after?.();}catch{/* The existing read or navigation can be retried separately. */}
   }
   return current();
  }finally{lock.current=false;if(current())setBusy(false);}
 };
 const must=async(fn:()=>Promise<unknown>)=>{
  if(lock.current||!current())throw new UserFacingError(isAr?'انتظر اكتمال الإجراء.':'Wait for the action to finish.');lock.current=true;setBusy(true);
  try{await fn();if(!current())throw new UserFacingError(isAr?'تغيّرت الصفحة؛ افتح السجل للتحقق من النتيجة.':'The page changed; reopen the record to check the result.');}catch(reason){throw new UserFacingError(financeFailure(reason,isAr));}finally{lock.current=false;if(current())setBusy(false);}
 };
 return {busy,failure,run,must,clear:()=>setFailure(old=>({text:'',attempt:old.attempt}))};
}

const MAX_BUTTONS = 7;

/** P4: up to 7 choices as buttons with the current one filled, more as a search picker. */
export function Pick({ label, options, value, onChange, recentKey, searchPlaceholder, error, hint }: {
  label: string; options: SearchOption[]; value: string; onChange: (value: string) => void; recentKey: string; searchPlaceholder?: string; error?: string; hint?: ReactNode;
}) {
  return <div className="fin-std__pick">
    {options.length > MAX_BUTTONS
      ? <SearchPicker label={label} options={options} value={value} onChange={(v) => onChange(v)} recentKey={recentKey} searchPlaceholder={searchPlaceholder} />
      : <>
        <span className="fin-std__pick-label">{label}</span>
        <ChoiceButtons label={label} options={options.map((o) => ({ value: o.value, label: o.description ? `${o.label} · ${o.description}` : o.label }))} value={value} onChange={onChange} />
      </>}
    {hint && <p className="fin-std__meta">{hint}</p>}
    {error && <p className="standard-field__error" role="alert">{error}</p>}
  </div>;
}

/** P9.2: adds one file through the normal upload and shows its name once saved; «استبدال الملف» adds another. */
export function FileBox({label,fileId,fileName,onChange,required,error,disabledReason,onBusy,hideLabel=false}:{label:string;fileId:string|null;fileName?:string|null;onChange:(id:string|null,name?:string|null)=>void;required?:boolean;error?:string;disabledReason?:string;onBusy?:(busy:boolean)=>void;hideLabel?:boolean}){
 const api=useFinApi(),{isAr,t}=useLang(),[name,setName]=useState<string|null>(fileName??null),[replacing,setReplacing]=useState(false),[upload,setUpload]=useState<{file:File;phase:'uploading'|'failed';message:string;attempt:number}|null>(null),mounted=useRef(true),ticket=useRef(0),lock=useRef(false),latest=useRef({onChange,onBusy,disabledReason});latest.current={onChange,onBusy,disabledReason};
 const busy=upload?.phase==='uploading',pending=!!upload;
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;ticket.current++;latest.current.onBusy?.(false);};},[]);
 useEffect(()=>{latest.current.onBusy?.(pending);},[pending]);
 useEffect(()=>{if(!fileId){setName(null);setReplacing(false);}},[fileId]);
 const add=async(file:File,attempt:number)=>{
  if(lock.current||latest.current.disabledReason)return false;
  const actor=useAppStore.getState(),identity=`${actor.currentUserId}:${actor.authUid??''}`,request=++ticket.current,current=()=>mounted.current&&request===ticket.current&&`${useAppStore.getState().currentUserId}:${useAppStore.getState().authUid??''}`===identity&&!latest.current.disabledReason;
  lock.current=true;latest.current.onBusy?.(true);setUpload({file,phase:'uploading',message:'',attempt});
  try{const id=await api.upload(file);if(!current())return false;setName(file.name);setReplacing(false);setUpload(null);latest.current.onChange(id,file.name);latest.current.onBusy?.(false);return true;}
  catch(reason){if(current())setUpload({file,phase:'failed',message:financeFailure(reason,isAr),attempt});return false;}
  finally{lock.current=false;}
 };
 return <div className="fin-std__file">{!hideLabel&&<span className="fin-std__pick-label">{label}{required&&<span aria-hidden="true"> *</span>}</span>}
 {upload?<><bdi>{upload.file.name}</bdi>{busy?<><UploadProgress label={t('جارٍ الرفع','Uploading')}/><p role="status">{t('جارٍ رفع الملف…','Uploading the file…')}</p></>:<RevealedFailureBanner message={`${t('لم يتأكد رفع الملف؛ ما زال هنا.','The upload was not confirmed; the file is still here.')} ${upload.message}`} attempt={upload.attempt} onClose={()=>{setUpload(null);setReplacing(false);latest.current.onBusy?.(false);}} closeLabel={t('إزالة الملف المختار','Remove chosen file')} onRetry={async()=>{if(!await add(upload.file,upload.attempt+1))throw new UserFacingError(t('تعذر رفع الملف.','The file could not be uploaded.'));}}/>}</>
 :fileId&&!replacing?<div className="fin-std__file-row"><span className="fin-std__file-name"><Paperclip aria-hidden="true" size={20}/><FinanceFileButton fileId={fileId} name={fileName??name??undefined}>{fileName??name??t('ملف مرفق','File attached')}</FinanceFileButton></span><Button tone="quiet" disabledReason={disabledReason} onClick={()=>setReplacing(true)}>{t('استبدال الملف','Replace file')}</Button></div>
 :<FileAdder disabledReason={disabledReason} multiple={false} accept="" label={label} hint={t('ملف واحد: صورة أو PDF','One file: a photo or a PDF')} onAdd={files=>{if(files[0])void add(files[0],1);}}/>}
 {error&&!fileId&&<p className="standard-field__error" role="alert">{error}</p>}</div>;
}

/** Files another workspace named in a handoff: open the ones the reader may open, ask the sender for the rest. */
export function HandoffFileButtons({ files }: { files: HandoffFile[] | undefined }) {
  const { t } = useLang();
  if (!files?.length) return null;
  return <ul className="fin-std__files">{files.map((f) => <li key={f.file_id}>
    {f.can_open
      ? <FinanceFileButton fileId={f.file_id} name={f.name??undefined} icon={<Paperclip />}>{f.name ?? t('ملف', 'File')}</FinanceFileButton>
      : <span className="fin-std__meta"><bdi>{f.name ?? t('ملف', 'File')}</bdi> · {t('اطلب الإتاحة من المرسِل', 'ask the sender for access')}</span>}
  </li>)}</ul>;
}

/**
 * L5 / P3.6: a pop-up that asks for one line of text (a reason) before an action. Its one main button names the
 * action; `consequence` says what cannot be undone (P3.2). A refusal stays in the pop-up with what was typed.
 */
export function ReasonDialog({ open, title, label, actionLabel, consequence, onSubmit, onDone, onClose, scopeKey, minLength = 3 }: {
  open: boolean; title: string; label: string; actionLabel: string; consequence?: string; onSubmit: (reason: string) => Promise<unknown>; onDone?:()=>Promise<unknown>|void; onClose: () => void; scopeKey?:string; minLength?: number;
}) {
  const { t } = useLang(),form=useStandardForm();
  const [reason,setReason,clearReason]=useFinanceMemoryDraft(`reason:${scopeKey??title}`,()=>''),command=useAction(),{busy,failure}=command;
  const submit=async()=>{if(busy||!form.check())return false;return command.run(()=>onSubmit(reason.trim()),async()=>{clearReason();await onDone?.();});};
  const close=()=>{if(!busy)onClose();};
  return <Overlay open={open} onClose={close} title={title} closeBlocked={busy} primary={{label:actionLabel,busy,onClick:async()=>{await submit();}}} secondary={{label:t('إغلاق','Close'),onClick:close,disabledReason:busy?t('انتظر اكتمال الإجراء.','Wait for the action to finish.'):undefined}}>
    <StandardForm form={form} className="fin-std__dialog" onSubmit={()=>{void submit();}}>
      {consequence&&<p className="fin-std__body">{consequence}</p>}
      <Refused text={failure.text} attempt={failure.attempt} onClose={command.clear} onRetry={async()=>{if(!await submit())throw new UserFacingError('');}}/>
      <fieldset disabled={busy} className="fin-std__fieldset"><TextField label={label} value={reason} onChange={setReason} maxLength={500} required validate={value=>value.trim().length>=minLength?undefined:t(`اكتب ${minLength} أحرف على الأقل.`,`Write at least ${minLength} characters.`)}/></fieldset>
    </StandardForm>
  </Overlay>;
}

/** A line of warning (amber is not in the standard: earth text on sand). */
export function NoteLine({ children, tone }: { children: ReactNode; tone?: 'danger' }) {
  return <p className={`fin-std__note${tone === 'danger' ? ' fin-std__note--danger' : ''}`}>{children}</p>;
}
