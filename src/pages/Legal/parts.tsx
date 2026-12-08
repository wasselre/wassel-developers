import {SelectField} from '@/components/ui/standard/SelectField';
import {SearchPicker} from '@/components/ui/standard/SearchPicker';
import {LegalFileButton} from './FilePreview';
import {StatusChip,type StatusTone} from '@/components/ui/standard/Chips';
import {LoadingShapes,EmptyState} from '@/components/ui/standard/States';
import {PageTop} from '@/components/ui/standard/PageTop';
import {useNarrowScreen} from '@/components/ui/standard/responsive';
import {formatFull} from '@/components/ui/standard/dates';
import {Num} from '@/components/ui/standard/Num';
import './legalStandard.css';
import {legalAuthoritySnapshot,legalFailure,useLegalAuthorityKey} from './designScope';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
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
import { partyName, personName, riyadhDateTime, shortSha } from '@/lib/legal/labels';

export function useIsAr(): boolean {
  return useAppStore((s) => s.language) === 'ar';
}

export function useT(): (ar: string, en: string) => string {
  const isAr = useIsAr();
  return (ar, en) => (isAr ? ar : en);
}

/** Loads one call and reloads on demand; `error` is the refusal in the person's words. */
export function useLegalLoad<T>(fn:(api:LegalApi)=>Promise<T>,deps:unknown[]):{data:T|null;error:string;loading:boolean;reload:()=>Promise<void>;retry:()=>Promise<void>;setData:(value:T)=>void}{
 const api=useContext(LegalApiContext),ar=useIsAr(),authority=useLegalAuthorityKey(),scope=JSON.stringify([authority,...deps]);
 const [state,setState]=useState<{scope:string;data:T|null;error:string;loading:boolean}>(()=>({scope,data:null,error:'',loading:true}));
 const latest=useRef({scope,fn,authority}),ticket=useRef(0),mounted=useRef(true);latest.current={scope,fn,authority};
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;ticket.current++;};},[]);
 const load=useCallback(async()=>{
  if(!mounted.current)return false;
  const start=latest.current,request=++ticket.current,current=()=>mounted.current&&request===ticket.current&&latest.current.scope===start.scope&&legalAuthoritySnapshot()===start.authority;
  setState(old=>old.scope===start.scope?{...old,loading:true}:{scope:start.scope,data:null,error:'',loading:true});
  try{const value=await start.fn(api);if(!current())return false;setState({scope:start.scope,data:value,error:'',loading:false});return true;}
  catch(reason){if(current())setState(old=>({scope:start.scope,data:old.scope===start.scope&&!/42501|forbidden|permission|denied|\b40[134]\b|\bnot_found\b/i.test(String(reason))?old.data:null,error:legalFailure(reason,ar,true),loading:false}));return false;}
 },[api,ar,scope]);
 const reload=useCallback(async()=>{await load();},[load]);
 const retry=useCallback(async()=>{if(!await load())throw new UserFacingError(ar?'تعذّر تحديث التفاصيل.':'The details could not be refreshed.');},[load,ar]);
 useEffect(()=>{void reload();return()=>{ticket.current++;};},[reload]);
 const setData=(data:T)=>{if(!mounted.current||latest.current.scope!==scope||legalAuthoritySnapshot()!==authority)return;ticket.current++;setState({scope,data,error:'',loading:false});};
 return {...(state.scope===scope?state:{data:null,error:'',loading:true}),reload,retry,setData};
}

/** A synchronous once lock and current-scope callbacks keep acknowledged writes separate from follow-up reads. */
export function useAct(){
 const ar=useIsAr(),authority=useLegalAuthorityKey(),latest=useRef(authority),mounted=useRef(true),lock=useRef(false);latest.current=authority;
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[attempt,setAttempt]=useState(0),[saved,setSaved]=useState(false);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{if(!saved)return;const timer=setTimeout(()=>setSaved(false),2000);return()=>clearTimeout(timer);},[saved]);
 const current=()=>mounted.current&&latest.current===authority&&legalAuthoritySnapshot()===authority;
 const act=async(fn:()=>Promise<unknown>,after?:(result:unknown)=>unknown):Promise<boolean>=>{
  if(lock.current||!current())return false;lock.current=true;setBusy(true);setSaved(false);
  try{let value:unknown;try{value=await fn();}catch(reason){if(current()){setError(legalFailure(reason,ar));setAttempt(value=>value+1);}return false;}
   if(!current())return false;setError('');setSaved(true);try{await after?.(value);}catch{/* A read after an acknowledged write owns its failure state. */}return current();
  }finally{lock.current=false;if(current())setBusy(false);}
 };
 return {busy,error,attempt,saved,act,isCurrent:current,clear:()=>setError('')};
}

export function Heading({eyebrow,title,text,onReload,loading,children}:{eyebrow:string;title:string;text?:string;onReload?:()=>void;loading?:boolean;children?:ReactNode}){
 const t=useT(),framed=useFrameDrawsTitle(),narrow=useNarrowScreen();
 return <div className="legal-screen" aria-label={eyebrow}>{!framed&&<PageTop title={title} subtitle={text} phone={narrow}/>} {framed&&text&&<p>{text}</p>}
  {(children||onReload)&&<div className="legal-actions">{children}{onReload&&<Button tone="quiet" busy={loading} icon={<RefreshCw/>} onClick={onReload}>{t('تحديث','Refresh')}</Button>}</div>}
 </div>;
}
export function Loading(){return <LoadingShapes variant="record-body"/>;}
export function Refusal({text}:{text:string}){if(!text)return null;return <p role="alert" className="legal-note legal-note--danger">{text}</p>;}
/** Ruling 6 on every Legal page, right under its header (P13.F1: never above it). The app's own wording promises no
 * legal privilege. 14 px meta text (B2.2, UI-SI-10). */
export function PrivacyLine(){const t=useT();return <p className="m-0 text-sm leading-6 text-brand-earth">{t('ملفات الشؤون القانونية وملاحظاتها لا تظهر إلا لمن يحق له، ومالكو النظام يستطيعون فتح كل شيء في التطبيق؛ لا يضمن التطبيق سرية المراسلات القانونية.',
 'Legal\'s files and notes open only to the people they are for, and system owners can open everything in the app; the app does not guarantee legal privilege.')}</p>;}
export function Notice({children,tone='info'}:{children:ReactNode;tone?:'info'|'warn'}){return <aside className="legal-note" data-tone={tone}>{children}</aside>;}
export function Empty({text}:{text:string}){return <EmptyState message={text}/>;}
const TONES:Record<string,StatusTone>={good:'success',warn:'sand',bad:'danger',info:'sand',quiet:'quiet'};
export function Pill({text,tone='quiet'}:{text:string;tone?:keyof typeof TONES}){return <StatusChip tone={TONES[tone]??'quiet'}>{text}</StatusChip>;}
export function Section({title,children,actions}:{title:string;children:ReactNode;actions?:ReactNode}){return <section className="legal-card"><div className="legal-card__head"><h2>{title}</h2>{actions}</div>{children}</section>;}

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
    try { await onSubmit(value); onClose(); } catch (err) { setError(legalFailure(err, isAr)); } finally { setBusy(false); }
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
      catch (err) { setError(legalFailure(err, isAr)); } finally { setBusy(false); }
    }} />
    <button type="button" className="app-secondary" disabled={disabled || busy} onClick={() => ref.current?.click()}>
      {busy ? <Loader2 size={14} className="animate-spin" /> : <FileUp size={14} />}{busy ? t('يُرفع…', 'Uploading…') : label}
    </button>
    {error && <span role="alert" className="text-xs text-red-700">{error}</span>}
  </span>;
}

export function FileLink({fileId,name,sha}:{fileId:string;name?:string|null;sha?:string|null}){
 const t=useT();return <span className="legal-file-link"><LegalFileButton fileId={fileId} name={name??undefined} icon={<Paperclip size={20}/>}>{name||t('فتح الملف','Open the file')}</LegalFileButton>{sha&&<bdi className="legal-meta" dir="ltr" title={sha}>{shortSha(sha)}</bdi>}</span>;
}
export function FileList({files}:{files:LegalFile[]}){
 const ar=useIsAr();return files.length?<ul className="legal-files__list">{files.map(file=><li key={file.id} className="legal-files__row"><FileLink fileId={file.file_id} name={file.name} sha={file.sha256}/><span className="legal-meta">{personName(file.added_by,ar)} · <Num>{formatFull(new Date(file.added_at),new Date(),ar?'ar':'en')}</Num></span></li>)}</ul>:null;
}

/** People who may be chosen: reviewers (for triage), or any active person. */
export function PersonSelect({purpose,value,onChange,label,required}:{purpose:'reviewer'|'anyone';value:string;onChange:(id:string)=>void;label:string;required?:boolean}){
 const ar=useIsAr(),t=useT(),read=useLegalLoad(api=>api.people(purpose),[purpose]);
 const options=[{value:'',label:t('اختر شخصاً','Choose a person')},...(read.data??[]).map((person:Person)=>({value:person.id,label:personName(person,ar)}))];
 if(value&&!options.some(option=>option.value===value))options.push({value,label:t('الشخص المختار','Selected person')});
 return <div className="legal-field"><SelectField label={`${label}${required?' *':''}`} value={value} options={options} onChange={onChange} disabled={read.loading||!!read.error}/>{read.error&&<div className="legal-inline-failure"><span role="alert">{read.error}</span><Button tone="quiet" onClick={read.retry}>{t('إعادة المحاولة','Try again')}</Button></div>}{read.loading&&<LoadingShapes variant="form" rows={1}/>}</div>;
}
export function PartySelect({value,onChange,label}:{value:string;onChange:(id:string)=>void;label:string}){
 const ar=useIsAr(),t=useT(),[typed,setTyped]=useState(''),[query,setQuery]=useState(''),selected=useRef<{value:string;label:string}|null>(null);
 useEffect(()=>{const timer=setTimeout(()=>setQuery(typed.trim()),300);return()=>clearTimeout(timer);},[typed]);
 const read=useLegalLoad(api=>api.parties(query||null),[query]),options=[{value:'',label:t('بلا طرف من القائمة','No party from the list')},...(read.data??[]).map((party:PartyLabel)=>({value:party.id,label:partyName(party,ar),description:party.cr_number??undefined}))];
 const found=options.find(option=>option.value===value);if(found&&value)selected.current=found;
 return <div className="legal-field"><SearchPicker label={label} value={value} valueLabel={found?.label??(selected.current?.value===value?selected.current.label:t('الطرف المختار','Selected party'))} options={options} noRecent onChange={onChange} onSearch={setTyped} searchPlaceholder={t('ابحث بالاسم أو السجل التجاري','Search by name or registration')}/>{read.error&&<div className="legal-inline-failure"><span role="alert">{read.error}</span><Button tone="quiet" onClick={read.retry}>{t('إعادة المحاولة','Try again')}</Button></div>}</div>;
}

export function PersonLine({ label, person, at }: { label: string; person: Person | null | undefined; at?: string | null }) {
  const isAr = useIsAr();
  if (!person) return null;
  return <p className="text-[11px] text-charcoal/60">{label}: {personName(person, isAr)}{at ? ` · ${riyadhDateTime(at, isAr)}` : ''}</p>;
}

export function text(v: unknown): string {
  return v === null || v === undefined ? '' : String(v);
}
