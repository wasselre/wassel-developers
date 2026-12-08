/** Existing scoped duty reads/writes, standard lists and private in-tab drafts; reminders stay in the app. */
import {useContext,useRef,useState} from 'react';
import {useLocation,useNavigate,useSearchParams} from 'react-router-dom';
import {Plus} from 'lucide-react';
import {LegalApiContext,requestKey,type Obligation} from '@/lib/legal/api';
import {OBLIGATION_STATUS,personName,riyadhToday,word} from '@/lib/legal/labels';
import {Button} from '@/components/ui/standard/Button';
import {StatusChip} from '@/components/ui/standard/Chips';
import {DataList,type DataColumn,type DataRow} from '@/components/ui/standard/DataList';
import {DatePicker} from '@/components/ui/standard/DatePicker';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {TextField,useStandardForm} from '@/components/ui/standard/Field';
import {ListControls} from '@/components/ui/standard/ListControls';
import {PageTop} from '@/components/ui/standard/PageTop';
import {ScreenState} from '@/components/ui/standard/States';
import {TaskPage} from '@/components/ui/standard/TaskPage';
import {useListState} from '@/components/ui/standard/useListState';
import {useNarrowScreen} from '@/components/ui/standard/responsive';
import {searchMatches} from '@/components/ui/standard/search';
import {UserFacingError} from '@/components/ui/standard/UserFacingError';
import {legalFailure,legalMay,useLegalAuthorityKey} from './designScope';
import {LegalCard,dayText,daysLate,lateText,momentText,readReturnState,useLegalText} from './legalStandard';
import {LegalTask} from './LegalTask';
import {LegalFileBox,type LegalUpload} from './FileBox';
import {LegalFileButton} from './FilePreview';
import {LegalIntentFailure,useLegalIntent} from './intentDesign';
import {PersonSelect,useAct,useLegalLoad,PrivacyLine} from './parts';

function dutyTone(row:Obligation){return row.status==='open'?row.overdue?'danger' as const:'sand' as const:row.status==='done'?'success' as const:'quiet' as const;}
interface DutyRow extends DataRow{o:Obligation}
export default function ObligationsPage(){const scope=useLegalAuthorityKey();return <DutiesForAuthority key={scope}/>;}
function DutiesForAuthority(){
 const {t,language,isAr}=useLegalText(),phone=useNarrowScreen(),list=useListState('legal-duties',{view:'open'}),mine=list.filters.includes('mine'),openOnly=list.view!=='all',read=useLegalLoad(api=>api.obligations({status:openOnly?['open']:null,mine}),[openOnly,mine]);
 const [params,setParams]=useSearchParams(),location=useLocation(),navigate=useNavigate(),[adding,setAdding]=useState(false),[dismissed,setDismissed]=useState(''),[ack,setAck]=useState<{source:typeof read.data;value:Obligation}|null>(null);
 const currentRows=!read.data?[]:ack&&ack.source===read.data?[ack.value,...(read.data?.obligations??[]).filter(row=>row.id!==ack.value.id)]:read.data?.obligations??[];
 const items=currentRows.filter(row=>(!openOnly||row.status==='open')&&(!mine||row.mine)),capped=(read.data?.obligations.length??0)>=200,selected=params.get('open'),opened=currentRows.find(row=>row.id===selected),cameFrom=readReturnState(location.state);
 const open=(id:string)=>{const next=new URLSearchParams(window.location.search);next.set('open',id);setParams(next);};
 const close=()=>{if(cameFrom){navigate(-1);return;}const next=new URLSearchParams(window.location.search);next.delete('open');setParams(next,{replace:true});};
 const changed=(value?:Obligation)=>{if(value)setAck({source:read.data,value});void read.reload();};
 const rows:DutyRow[]=items.filter(row=>searchMatches(list.search,row.title,row.detail??'',personName(row.owner,isAr),row.agreement?.number??'',row.agreement?.title??'',row.matter?.number??'')).filter(row=>!list.filters.includes('late')||row.status==='open'&&row.overdue).map(o=>({id:o.id,o}));
 const columns:DataColumn<DutyRow>[]=[
  {key:'title',label:t('الالتزام','Duty'),kind:'text',primary:true,phone:'title',value:row=>row.o.title},
  {key:'due',label:t('الموعد','Due'),kind:'date',phone:'fact',value:row=>row.o.due_on,render:row=>dayText(row.o.due_on,language)},
  {key:'owner',label:t('المسؤول','Owner'),kind:'text',phone:'fact',value:row=>personName(row.o.owner,isAr)},
  {key:'context',label:t('الارتباط','Related to'),kind:'text',phone:'fact',value:row=>row.o.agreement?`${row.o.agreement.number} · ${row.o.agreement.title}`:row.o.matter?.number??'—'},
  {key:'status',label:t('الحالة','Status'),kind:'status',phone:'chip',value:row=>({label:word(OBLIGATION_STATUS,row.o.status,isAr),tone:dutyTone(row.o)})},
 ];
 // Rule 5: a filter never hides the add button or the filters. The empty state (with its own add) is for a view with
 // nothing in it; under a search or chip the list stays, with one no-results line, and so does the add button.
 const add=()=>setAdding(true),create=read.data?.can.create?{label:t('التزام','Duty'),onClick:add,icon:<Plus/>}:undefined,listShown=items.length>0||list.filtered;
 return <section className="legal-screen"><PageTop title={t('الالتزامات','Duties')} count={read.data&&!capped?items.length:undefined} phone={phone} help={{topic:t('الالتزامات','Duties'),content:<p>{t('لكل التزام مسؤول وموعد بتوقيت الرياض. التذكير داخل التطبيق فقط.','Each duty has an owner and a Riyadh due date. Reminders appear in the app only.')}</p>}} action={create&&listShown&&<Button icon={<Plus/>} onClick={add}>{create.label}</Button>}/><PrivacyLine/>
  <Button tone="quiet" busy={read.loading} onClick={read.reload}>{t('تحديث','Refresh')}</Button>
  {read.data&&read.error&&dismissed!==read.error&&<RevealedFailureBanner message={read.error} attempt={1} onRetry={read.retry} onClose={()=>setDismissed(read.error)}/>}
  {/* The filters stay above every state, so a view or chip that leaves nothing can always be undone (rule 5). */}
  {read.data&&<ListControls views={[{key:'open',label:t('المفتوحة فقط','Open only'),count:openOnly?`${capped?'+':''}${items.length}`:undefined},{key:'all',label:t('كل الحالات','All statuses'),count:!openOnly?`${capped?'+':''}${items.length}`:undefined}]} activeView={openOnly?'open':'all'} onViewChange={list.setView} search={list.search} onSearchChange={list.setSearch} searchLabel={capped?t('بحث في الالتزامات المعروضة','Search loaded duties'):t('بحث في الالتزامات','Search duties')} quickFilters={[{key:'mine',label:t('التي أنا مسؤول عنها','Mine only')},{key:'late',label:t('متأخرة','Late')}]} activeFilters={list.filters} onActiveFiltersChange={list.setFilters} resultCount={rows.length} onClearFilters={list.clear}/>}
  <ScreenState status={!read.data?read.error?/permission|صلاحية/i.test(read.error)?'no-access':'failed':'loading':listShown?'ready':'empty'} loading={{variant:'list'}} failed={{message:read.error,onRetry:read.retry}} noAccess={{message:t('تحتاج صلاحية عرض الالتزامات.','Duties viewing permission is required.')}} empty={{message:t('ستظهر هنا الالتزامات بمواعيدها ومسؤوليها.','Duties, their due dates and owners will appear here.'),action:create}}>
   {capped&&<p className="legal-note">{t('تعرض القراءة أول 200 التزام متاح لهذا العرض. الأعداد والبحث تخص المعروض؛ اختر «التي أنا مسؤول عنها» لتضييق القراءة.','This read shows the first 200 duties available in this view. Counts and search cover these rows; choose Mine only to narrow the read.')}</p>}
   <DataList rows={rows} columns={columns} onOpen={row=>open(row.id)} lateReason={row=>row.o.status==='open'&&row.o.overdue?lateText(Math.max(1,daysLate(row.o.due_on,read.data?.today??riyadhToday())),language):undefined} quietRow={row=>row.o.status!=='open'} filtered={list.filtered} resetKey={`${openOnly}:${list.resetKey}`} limit={list.limit} onLimitChange={list.setLimit} sort={list.sort} onSortChange={list.setSort}/>
  </ScreenState>
  {phone&&create&&listShown&&<><div className="legal-bottom-space"/><div className="standard-frame__bottom"><div className="standard-frame__phone-action"><Button fullWidth icon={<Plus/>} onClick={add}>{create.label}</Button></div></div></>}
  {adding&&read.data&&<ObligationForm onDone={value=>{setAdding(false);changed(value);}} onClose={()=>setAdding(false)}/>}
  {opened&&<DutyDetail o={opened} onClose={close} onChanged={changed}/>}
  {selected&&!opened&&read.data&&!read.loading&&<TaskPage title={t('الالتزام المطلوب','Requested duty')} onClose={close} primary={{label:t('عرض كل الحالات','Show all statuses'),onClick:()=>{list.setView('all');list.setFilters([]);}}}><p>{t('لا يظهر هذا الالتزام في القراءة الحالية. اعرض كل الحالات أو ارجع إلى القائمة؛ لا تعني هذه القراءة أنه غير موجود.','This duty is not in the current read. Show all statuses or return to the list; this read does not prove it does not exist.')}</p></TaskPage>}
 </section>;
}
export function DutyFacts({o}:{o:Obligation}){const {t,language,isAr}=useLegalText();return <><StatusChip tone={dutyTone(o)}>{word(OBLIGATION_STATUS,o.status,isAr)}</StatusChip><p>{t('المسؤول','Owner')}: {personName(o.owner,isAr)} · {dayText(o.due_on,language)}</p>{o.detail&&<p className="legal-text">{o.detail}</p>}{o.agreement&&<p>{o.agreement.number} · {o.agreement.title}</p>}{o.matter&&<p>{o.matter.number} · {o.matter.title}</p>}{o.status!=='open'&&<p>{personName(o.closed_by,isAr)} · {momentText(o.closed_at,language)}{o.done_note?` — ${o.done_note}`:''}</p>}{o.evidence_file_id&&<LegalFileButton fileId={o.evidence_file_id}>{t('الإثبات','Evidence')}</LegalFileButton>}</>;}
export function DutyDetail({o,onClose,onChanged}:{o:Obligation;onClose:()=>void;onChanged:(value?:Obligation)=>void}){
 const {t}=useLegalText(),[mode,setMode]=useState<'done'|'waived'|null>(null);
 if(mode)return <CloseDuty key={`${o.id}:${mode}`} o={o} outcome={mode} onClose={()=>setMode(null)} onDone={value=>{onChanged(value);onClose();}}/>;
 return <TaskPage title={o.title} onClose={onClose} primary={{label:o.can.done?t('تم','Mark done'):o.can.waive?t('إعفاء','Waive'):t('إغلاق','Close'),onClick:()=>{if(o.can.done)setMode('done');else if(o.can.waive)setMode('waived');else onClose();}}}><DutyFacts o={o}/>{o.can.done&&o.can.waive&&<Button tone="secondary" onClick={()=>setMode('waived')}>{t('إعفاء','Waive')}</Button>}</TaskPage>;
}
export function ObligationRow({o,onChanged,highlight}:{o:Obligation;onChanged:(value?:Obligation)=>void;highlight?:boolean}){const {t}=useLegalText(),[mode,setMode]=useState<'done'|'waived'|null>(null);return <li><LegalCard title={o.title}><DutyFacts o={o}/>{highlight&&<p className="legal-meta">{t('الالتزام المفتوح من الصفحة السابقة','Duty opened from the previous page')}</p>}<div className="legal-actions">{o.can.done&&<Button tone="secondary" onClick={()=>setMode('done')}>{t('تم','Mark done')}</Button>}{o.can.waive&&<Button tone="secondary" onClick={()=>setMode('waived')}>{t('إعفاء','Waive')}</Button>}</div>{mode&&<CloseDuty key={`${o.id}:${mode}`} o={o} outcome={mode} onClose={()=>setMode(null)} onDone={value=>{setMode(null);onChanged(value);}}/>}</LegalCard></li>;}
interface CloseFields{note:string;file:LegalUpload|null;expected:number}
export function CloseDuty({o,outcome,onClose,onDone}:{o:Obligation;outcome:'done'|'waived';onClose:()=>void;onDone:(value:Obligation)=>void}){
 const api=useContext(LegalApiContext),{t,isAr}=useLegalText(),form=useStandardForm(),[pending,setPending]=useState(false),pendingRef=useRef(false),allowed=()=>outcome==='done'?o.can.done:o.can.waive;
 const command=useLegalIntent<CloseFields,Obligation>(`close-duty:${o.id}:${outcome}`,()=>({note:'',file:null,expected:o.version}),allowed,async intent=>{const value=await api.closeObligation(o.id,intent.expected,outcome,intent.note.trim(),outcome==='done'?intent.file?.id??null:null);if(value?.id!==o.id||value.status!==outcome)throw new Error('Unconfirmed duty receipt');return value;},onDone);
 const inspect=useAct(),[latest,setLatest]=useState<Obligation|null>(null),inspectCurrent=()=>inspect.act(async()=>{try{const result=await api.obligations({status:null,mine:false});const current=result.obligations.find(value=>value.id===o.id);if(!current)throw new UserFacingError(t('لم تتأكد تفاصيل الالتزام في هذه القراءة. إدخالك ما زال هنا.','This read has not confirmed the duty details. Your entries are still here.'));return current;}catch(error){throw new UserFacingError(legalFailure(error,isAr,true));}},value=>setLatest(value as Obligation));
 const submit=async()=>{if(command.busy||pendingRef.current||!allowed()||!command.frozen&&!form.check())return false;return command.run();};
 return <LegalTask page title={outcome==='done'?t('إتمام الالتزام','Complete the duty'):t('إعفاء من الالتزام','Waive the duty')} form={form} saved={command.saved} onSavedEnd={()=>{void command.complete();}} busy={command.busy} pending={pending} action={outcome==='done'?t('تم','Done'):t('إعفاء','Waive')} onClose={onClose} onSubmit={submit} danger={outcome==='waived'} disabledReason={!allowed()?t('لم تعد صلاحية هذا الإجراء متاحة.','This action is no longer available.'):latest&&latest.status!=='open'?t('الالتزام مغلق؛ راجع النتيجة المسجلة.','The duty is closed; review the recorded result.'):undefined}>
  <LegalIntentFailure command={command} retry={submit}/>{(command.frozen||!!command.error)&&<Button tone="secondary" busy={inspect.busy} onClick={async()=>{await inspectCurrent();}}>{t('مراجعة الالتزام الحالي','Review the current duty')}</Button>}{inspect.error&&<RevealedFailureBanner message={inspect.error} attempt={inspect.attempt} onClose={inspect.clear} onRetry={async()=>{if(!await inspectCurrent())throw new Error('Read not confirmed');}}/>}{latest&&<LegalCard title={t('الالتزام الحالي','Current duty')}><p>{t('النسخة','Version')} <bdi>{latest.version}</bdi></p><DutyFacts o={latest}/><Button tone="secondary" disabledReason={latest.status!=='open'?t('هذا الالتزام مغلق؛ راجع النتيجة المعروضة.','This duty is closed; review the recorded result.'):undefined} onClick={()=>{command.reviewed({...command.fields,expected:latest.version});setLatest(null);}}>{t('استخدام النسخة الحالية','Use the current version')}</Button></LegalCard>}<p>{o.title}</p><p>{t('يُغلق الالتزام مع ما سُجّل عليه، ولا يعود إلى العمل هنا.','The duty closes with its recorded details and does not return to work here.')}</p>
  {command.receipt?<>{((command.receipt.done_note??'').trim()!==command.fields.note.trim()||(command.receipt.evidence_file_id??null)!==(command.fields.file?.id??null))&&<p className="legal-note">{t('سبق تسجيل النتيجة. نعرض البيانات المسجلة؛ لم تُستبدل بالإدخال الجديد.','The result was already recorded. These are the stored details; the new entries did not replace them.')}</p>}<DutyFacts o={command.receipt}/></>:<fieldset disabled={command.busy||command.frozen} className="legal-form"><TextField label={outcome==='done'?t('ما تم','What was done'):t('سبب الإعفاء','Why it is waived')} value={command.fields.note} onChange={value=>command.set('note',value)} required maxLength={500} validate={value=>outcome==='waived'&&value.trim().length<3?t('اكتب 3 أحرف على الأقل.','Write at least 3 characters.'):undefined}/>{outcome==='done'&&<LegalFileBox draftKey={'duty-evidence:'+o.id+':'+outcome} label={t('إرفاق إثبات (اختياري)','Attach evidence (optional)')} value={command.fields.file} onChange={value=>command.set('file',value)} onPending={value=>{pendingRef.current=value;setPending(value);}} disabledReason={command.busy||command.frozen?t('انتظر تأكيد النتيجة.','Wait for the result to be confirmed.'):undefined}/>}</fieldset>}
 </LegalTask>;
}
interface NewDuty{key:string;title:string;detail:string;owner_id:string;due_on:string}
export function ObligationForm({agreementId,matterId,onDone,onClose,canWrite=()=>true}:{agreementId?:string;matterId?:string;canWrite?:()=>boolean;onDone:(value?:Obligation)=>void;onClose:()=>void}){
 const api=useContext(LegalApiContext),{t}=useLegalText(),form=useStandardForm(),allowed=()=>canWrite()&&legalMay('legal.obligations.manage');
 const command=useLegalIntent<NewDuty,Obligation>(`new-duty:${agreementId??''}:${matterId??''}`,()=>({key:requestKey('legal-duty'),title:'',detail:'',owner_id:'',due_on:riyadhToday()}),allowed,async intent=>{const value=await api.saveObligation(null,null,{title:intent.title,detail:intent.detail||null,owner_id:intent.owner_id,due_on:intent.due_on,agreement_id:agreementId??null,matter_id:matterId??null},intent.key);if(!value?.id||!value.title||!value.due_on||!['open','done','waived'].includes(value.status)||!Number.isInteger(value.version))throw new Error('Unconfirmed new duty');return value;},onDone),f=command.fields;
 const submit=async()=>{if(command.busy||!allowed()||!f.owner_id||!f.due_on||!command.frozen&&!form.check())return false;return command.run();};
 return <LegalTask page title={t('التزام جديد','New duty')} form={form} action={t('حفظ','Save')} saved={command.saved} onSavedEnd={()=>{void command.complete();}} busy={command.busy} onClose={onClose} onSubmit={submit} disabledReason={!allowed()?t('تحتاج صلاحية إدارة الالتزامات.','Duties management permission is required.'):!f.owner_id?t('اختر المسؤول أولاً.','Choose the owner first.'):!f.due_on?t('اختر موعد الالتزام.','Choose the due date.'):undefined}>
  <LegalIntentFailure command={command} retry={submit}/>{command.receipt?<DutyFacts o={command.receipt}/>:<fieldset disabled={command.busy||command.frozen} className="legal-form"><TextField label={t('الالتزام','The duty')} value={f.title} onChange={value=>command.set('title',value)} required maxLength={200} validate={value=>value.trim().length<3?t('اكتب عنواناً من 3 أحرف على الأقل.','Write a title of at least 3 characters.'):undefined}/><PersonSelect purpose="anyone" value={f.owner_id} onChange={value=>command.set('owner_id',value)} label={t('المسؤول','Owner')} required/><DatePicker label={t('الموعد (الرياض)','Due (Riyadh)')} value={f.due_on} onChange={value=>command.set('due_on',value)} allowPast/><TextField label={t('التفاصيل (اختياري)','Detail (optional)')} textarea rows={3} value={f.detail} onChange={value=>command.set('detail',value)} maxLength={2000}/>{matterId&&<p className="legal-note">{t('يجب أن يكون المسؤول من الأشخاص المسمّين في القضية.','The owner must be a named person on the matter.')}</p>}</fieldset>}
 </LegalTask>;
}
