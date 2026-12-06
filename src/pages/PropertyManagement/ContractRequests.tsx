/**
 * Contract requests (طلبات التعاقد; migration 20261205140000): an owner who is not in the system yet asks the office to
 * manage their property. One request holds the would-be owner, the buildings, the units, the agreement's terms, the
 * responsible employee and an assessment note; nothing reaches People or Properties until the Manager approves it.
 * Every save is a numbered version that goes to Legal by itself; after Legal clears the current version the signed copy
 * is uploaded, then the Manager approves (owner, buildings, units and an active agreement are created) or the owner
 * declines. The responsible employee then marks the management started from Today.
 *
 * Every write names the version the person read (expected_version) and a create carries a request key, so a repeat
 * after a dropped reply changes nothing twice; a failed reply is checked against a fresh read before it is reported.
 */
import {useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import {Link,useNavigate} from 'react-router-dom';
import {ArrowLeft,ArrowRight,RefreshCw} from 'lucide-react';
import {printContractVersion} from '@/lib/propertyManagement/contractDocument';
import {companyLogoUrl,useCompanyProfile,useCompanyStore} from '@/lib/companyProfile/client';
import {PmApiContext,type Person,type PmHandoff,type Row} from '@/lib/propertyManagement/api';
import {HANDOFF_STATUS_WORDS,RECEIVER_OFF_WORDS,type Handoff} from '@/lib/handoffs/api';
import {FEE_BASIS,HISTORY_ACTIONS,LEGAL_OUTCOME,storedText,word} from '@/lib/propertyManagement/labels';
import {refusalCode} from '@/lib/parties/errors';
import {sar,percent} from '@/lib/commerce/format';
import {useHas} from '@/lib/access/useAccess';
import {useAppStore} from '@/stores/appStore';
import {Button} from '@/components/ui/standard/Button';
import {StatusChip,type StatusTone} from '@/components/ui/standard/Chips';
import {DataList,type DataSort} from '@/components/ui/standard/DataList';
import {DatePicker} from '@/components/ui/standard/DatePicker';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {StandardForm,TextField,Tick,useStandardForm} from '@/components/ui/standard/Field';
import {FilePreview} from '@/components/ui/standard/FilePreview';
import {downloadFile,type StandardFile} from '@/components/ui/standard/files';
import {phone as phoneText} from '@/components/ui/standard/format';
import {Num} from '@/components/ui/standard/Num';
import {Overlay} from '@/components/ui/standard/Overlay';
import {ScreenState} from '@/components/ui/standard/States';
import {TaskPage} from '@/components/ui/standard/TaskPage';
import {usePmMemoryDraft} from './designScope';
import {personText,text,useAct,usePmLoad} from './parts';
import {PmCard,pmDay,pmMoment,usePmText} from './standardPm';
import {PmFileBox,type PmUpload} from './PmFileBox';
import {HandoffEvidenceTask} from './HandoffEvidenceTask';
import {ContractRequestEditor} from './ContractRequestEditor';
import {ID_TYPE,UNIT_STATE as UNIT_STATE_WORDS} from './contractRequestWords';
import {placeOf,placeText} from './PmPlaceField';
import {PmPapersContext} from './papersDesign';
import {icons} from '@/components/ui/standard/icons';
import './ContractRequestRecord.css';

type Say=(ar:string,en:string)=>string;
type W=[string,string];
type Can=Record<string,boolean>;
type ListRow=Row&{id:string};

const STAGE:Record<string,W>={under_legal_review:['تحت مراجعة الشؤون القانونية','Under legal review'],awaiting_owner:['بانتظار اعتماد المالك','Awaiting owner approval'],approved:['معتمد','Approved'],owner_declined:['رفض المالك','Owner declined']};
export const UNIT_STATE:Record<string,W>=UNIT_STATE_WORDS;
const PAPER_KIND:Record<string,W>={contract:['عقد','Contract'],photo:['صورة','Photo'],document:['مستند','Document']};
const MISSING:Record<string,W>={owner_phone:['جوال المالك','The owner’s mobile number'],owner_identity:['هوية المالك','The owner’s identity'],unit_details:['تفاصيل الوحدات المنشأة من الأعداد (الاسم والمساحة والحالة)','The details of the units made from the counts (name, area, state)'],unit_lease:['عقد الإيجار الحالي (الوحدة مؤجرة)','The current lease (the unit is leased)'],unit_ready:['تسجيلها جاهزة بعد استلام المفاتيح','Marking it ready once the keys are with the office']};

const say=(words:Record<string,W>,key:unknown,isAr:boolean)=>words[String(key)]?.[isAr?0:1]??'—';
const can=(row:Row|null|undefined):Can=>(row?.can??{}) as Can;
const list=(value:unknown)=>(Array.isArray(value)?value:[]) as Row[];
const dataOf=(row:Row)=>(row.data??{}) as Row;
const termsOf=(row:Row)=>(dataOf(row).terms??{}) as Row;
const day=(value:unknown)=>text(value).slice(0,10);
export function requestStageTone(stage:unknown):StatusTone{return stage==='approved'?'success':stage==='owner_declined'?'quiet':'sand';}
export function requestStageWord(row:Row,isAr:boolean){return say(STAGE,row.stage,isAr);}
function buildingName(b:Row,isAr:boolean){return (isAr?text(b.name_ar)||text(b.name_en):text(b.name_en)||text(b.name_ar))||'—';}
function areaLabel(c:Row,isAr:boolean){return isAr?text(c.label_ar)||text(c.label_en):text(c.label_en)||text(c.label_ar);}
function ownerName(row:Row,isAr:boolean){const o=(dataOf(row).owner??{}) as Row;return (isAr?text(o.name_ar)||text(o.name_en):text(o.name_en)||text(o.name_ar))||text(row.owner)||'—';}
/** The handoffs Legal holds or answered for one version of the request, newest first. */
function reviewsOf(row:Row,version:number){return (list(row.handoffs) as unknown as PmHandoff[]).filter(h=>Number(h.agreement_version??h.source_version)===version);}
function legalWords(h:PmHandoff|undefined,t:Say,isAr:boolean){
 if(!h)return t('لم تُرسل','Not sent');
 const notes=text(h.answer?.notes),conditions=text(h.answer?.conditions),reason=h.reason&&['withdrawn','refused'].includes(h.status)?storedText(h.reason,isAr):'';
 return [HANDOFF_STATUS_WORDS[h.status]?.[isAr?0:1]??'—',h.outcome?word(LEGAL_OUTCOME,h.outcome,isAr):'',conditions?t('الشروط','Conditions')+': '+conditions:'',notes?t('التعديلات المطلوبة','Changes asked for')+': '+notes:'',reason?t('السبب','Reason')+': '+reason:''].filter(Boolean).join(' · ');
}

/** A read shown in its five states, the last good read kept under a failed refresh (S2-S4). */
function RequestRead({read,children,noAccess}:{read:{data:unknown;error:string;retry:()=>Promise<void>};children:ReactNode;noAccess?:string}){
 const {t}=usePmText();
 return <>{!!read.data&&read.error&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة؛ أعد المحاولة.',' The last read is shown; try again.')} attempt={1} onRetry={read.retry}/>}
 <ScreenState status={!read.data?read.error?/permission|صلاحية/i.test(read.error)?'no-access':'failed':'loading':'ready'} loading={{variant:'record-body'}} noAccess={{message:noAccess??t('لا تتوفر صلاحية قراءة طلبات التعاقد.','Permission to read contract requests is unavailable.')}} failed={{message:read.error,onRetry:read.retry}}>{children}</ScreenState></>;
}

// ---------------------------------------------------------------- the list

/** The requests as the Agreements page lists them in its «Contract requests» view (L1, P10). */
export function ContractRequestList({rows,filtered,onOpen,limit,onLimitChange,sort,onSortChange,resetKey}:{rows:Row[];filtered:boolean;onOpen:(id:string)=>void;limit:number;onLimitChange:(limit:number)=>void;sort?:DataSort;onSortChange:(sort:DataSort)=>void;resetKey:string}){
 const {t,isAr,language}=usePmText();
 return <DataList<ListRow> rows={rows.map(row=>({...row,id:String(row.id)}))} filtered={filtered} empty={{text:t('لا توجد طلبات تعاقد في هذا العرض.','There are no contract requests in this view.')}} limit={limit||50} onLimitChange={onLimitChange} sort={sort} onSortChange={onSortChange} resetKey={resetKey} onOpen={row=>onOpen(row.id)} columns={[
  {key:'number',label:t('الطلب','Request'),kind:'text',primary:true,phone:'title'},
  {key:'owner',label:t('المالك','Owner'),kind:'text',phone:'fact',value:row=>text(row.owner)||'—'},
  {key:'buildings',label:t('المباني','Buildings'),kind:'number',phone:false},
  {key:'units',label:t('الوحدات','Units'),kind:'number',phone:'fact'},
  {key:'starts_on',label:t('تبدأ','Starts'),kind:'date',phone:'fact',render:row=>pmDay(row.starts_on,language)},
  {key:'responsible',label:t('الموظف المسؤول','Responsible employee'),kind:'text',phone:'fact',value:row=>personText(row.responsible as Person|null,isAr)||'—'},
  {key:'version',label:t('النسخة','Version'),kind:'number',phone:false},
  {key:'stage',label:t('المرحلة','Stage'),kind:'status',phone:'chip',value:row=>({label:requestStageWord(row,isAr),tone:requestStageTone(row.stage)})}]}/>;
}

// ---------------------------------------------------------------- the editor

// The form lives in ContractRequestEditor.tsx (redesigned 6 Dec 2026); the record opens it for a new version.
export {ContractRequestEditor} from './ContractRequestEditor';

// ---------------------------------------------------------------- short tasks

export type RequestTaskKind='withdraw'|'sign'|'decline'|'approve'|'start';
const TASK_TITLE:Record<RequestTaskKind,W>={withdraw:['سحب الإحالة','Withdraw'],sign:['رفع العقد الموقّع','Upload the signed copy'],decline:['رفض المالك','Owner declined'],approve:['اعتماد العقد','Approve contract'],start:['تسجيل بدء الإدارة','Mark management started']};

/**
 * One short decision on a request (P3.5, L5): withdraw from Legal, the signed copy, the owner's refusal, approval and
 * the start of management. A failed reply is read again before it is reported, so an action that went through is not
 * repeated and one that did not is safe to try again (the version the person read travels with it).
 */
export function RequestDecision({row,kind,handoff,onClose,onDone,onStale}:{row:Row;kind:RequestTaskKind;handoff?:string;onClose:()=>void;onDone:()=>void;onStale?:()=>void}){
 const {t,isAr,language}=usePmText(),api=useContext(PmApiContext),form=useStandardForm(),id=String(row.id),title=t(...TASK_TITLE[kind]);
 const [f,set,clear]=usePmMemoryDraft('contract-request-action:'+id+':'+kind+':'+(handoff??''),()=>({reason:'',file:null as PmUpload|null,date:day(termsOf(row).starts_on)||day(row.starts_on),done:false}));
 const act=useAct(),once=useRef(false),finished=useRef(false),[uploading,setUploading]=useState(false),[message,setMessage]=useState(''),busy=act.busy,frozen=busy||f.done;
 const effect=(fresh:Row)=>{const me=useAppStore.getState().currentUserId,by=(key:string)=>(fresh[key] as Person|null)?.id===me;
  if(kind==='start')return !!fresh.started_at;
  if(kind==='approve')return fresh.status==='approved'&&by('approved_by');
  if(kind==='decline')return fresh.status==='owner_declined'&&by('declined_by')&&text(fresh.decline_reason).trim()===f.reason.trim();
  if(kind==='sign')return Number(fresh.signed_version)===Number(row.version)&&by('signed_by')&&day(fresh.responsibility_starts_on)===f.date;
  return list(fresh.handoffs).some(h=>h.id===handoff&&h.status==='withdrawn');};
 const submit=async()=>{
  if(once.current||f.done)return;
  if(!form.check())return;
  if(kind==='sign'&&!f.file){setMessage(t('أرفق النسخة الموقّعة من المالك.','Attach the copy the owner signed.'));return;}
  if(kind==='sign'&&!f.date){setMessage(t('اختر تاريخ بدء مسؤولية المكتب.','Choose the date the office takes responsibility.'));return;}
  once.current=true;setMessage('');
  try{
   const body:Row={id,...(kind==='start'||kind==='withdraw'?{}:{expected_version:row.version}),...(kind==='withdraw'?{handoff_id:handoff,reason:f.reason.trim()}:{}),...(kind==='decline'?{reason:f.reason.trim()}:{}),...(kind==='sign'?{file_id:f.file?.id,responsibility_starts_on:f.date}:{})};
   const ok=await act.act(async()=>{
    try{return await api.contractRequestAction(kind,body);}
    catch(reason){
     let fresh:Row;try{fresh=await api.contractRequest(id);}catch{throw reason;}
     if(effect(fresh))return {ok:true};
     if(refusalCode(reason)==='stale')onStale?.();
     throw reason;
    }
   });
   if(ok)set(old=>({...old,done:true}));
  }finally{once.current=false;}
 };
 const finish=()=>{if(!f.done||finished.current)return;finished.current=true;clear();onDone();};
 const units=Number(row.units??list(dataOf(row).units).length),listed=list(dataOf(row).buildings),registeredCount=listed.filter(b=>text(b.building_id)).length,buildings=listed.length?listed.length-registeredCount:Number(row.buildings??0),onFile=!!row.owner_party_id;
 const disabledReason=f.done?undefined:uploading?t('انتظر اكتمال رفع الملف.','Wait for the file to finish uploading.'):kind==='approve'&&!units?t('أضف وحدة واحدة على الأقل في نسخة جديدة أولاً.','Add at least one unit in a new version first.'):kind==='withdraw'&&!handoff?t('لا توجد إحالة لدى الشؤون القانونية الآن.','Nothing is with Legal now.'):undefined;
 return <Overlay open title={title} closeBlocked={busy} onClose={()=>{if(!busy){if(f.done)finish();else onClose();}}} primary={{label:title,tone:kind==='decline'?'danger':'main',busy,result:f.done?'saved':undefined,onResultEnd:finish,disabledReason,onClick:async()=>{await submit();}}}>
 <StandardForm form={form} className="pm-standard__form" onSubmit={()=>{void submit();}}>
 {act.error&&<RevealedFailureBanner message={act.error} attempt={act.attempt} onClose={act.clear} onRetry={async()=>{await submit();}}/>}
 {message&&<RevealedFailureBanner placement="in-place" message={message} attempt={1}/>}
 <p>{text(row.number)} · {ownerName(row,isAr)}{kind!=='start'&&<> · {t('النسخة','Version')} <bdi>{text(row.version)}</bdi></>}</p>
 {kind==='withdraw'&&<p className="pm-standard__note">{t('تُسحب النسخة من الشؤون القانونية قبل أن تجيب، ويُحفظ السبب في السجل. يمكن إرسالها من جديد بعد ذلك.','Takes the version back from Legal before it answers; the reason is recorded. It can be sent again afterwards.')}</p>}
 {kind==='sign'&&<><p className="pm-standard__note">{t('ارفع نسخة العقد التي وقّعها المالك لهذه النسخة، واختر من أي يوم يتحمل المكتب مسؤولية العقار.','Upload the copy of this version the owner signed, and choose the day from which the office is responsible for the property.')}</p>
  <PmFileBox draftKey={'contract-request-sign:'+id+':'+text(row.version)} label={t('النسخة الموقّعة','Signed copy')} hint={t('ملف واحد مطلوب.','One file, required.')} value={f.file} onChange={file=>set(old=>({...old,file}))} onPending={setUploading} disabledReason={frozen?t('انتظر اكتمال الحفظ.','Wait for the save to finish.'):undefined}/>
  <DatePicker label={t('تاريخ بدء المسؤولية','Responsibility start date')} value={f.date} onChange={date=>{if(!frozen)set(old=>({...old,date}));}} allowPast/></>}
 {kind==='decline'&&<p className="pm-standard__note">{t('يُغلق الطلب ولا يُنشأ منه شيء، وتُسحب أي مراجعة ما زالت لدى الشؤون القانونية. لا يمكن التراجع عن ذلك.','Closes the request: nothing is created from it, and any review still with Legal is withdrawn. This cannot be undone.')}</p>}
 {kind==='approve'&&<><p>{t('يُنشأ عند الاعتماد:','Approving creates:')}</p><ul className="pm-standard__form">
  <li>{onFile?t('يُستخدم المالك المسجل','The owner on file is used')+': '+(text(row.owner)||'—'):t('المالك','The owner')+' '+ownerName(row,isAr)+' '+t('في الأشخاص','in People')}</li>
  <li><bdi>{buildings}</bdi> {t('مبنى جديد','new building(s)')}{registeredCount?<> · {t('وتُضاف الوحدات إلى','and units are added to')} <bdi>{registeredCount}</bdi> {t('مبنى مسجّل','registered building(s)')}</>:null}</li>
  <li><bdi>{units}</bdi> {t('وحدة بحالتها: مؤجرة أو شاغرة أو تحتاج تجهيز','unit(s), each with its state: leased, vacant or needing preparation')}</li>
  <li>{t('اتفاقية إدارة سارية','An active management agreement')} <bdi>{text(row.number)}</bdi> {t('تبدأ','starting')} {pmDay(termsOf(row).starts_on??row.starts_on,language)}{row.responsibility_starts_on?' · '+t('المسؤولية من','responsibility from')+' '+pmDay(row.responsibility_starts_on,language):''}</li></ul>
  <p className="pm-standard__note">{t('تنتقل العقود والنسخة الموقّعة إلى الاتفاقية، ويرى الموظف المسؤول «جاهزية بدء الإدارة». لا يمكن التراجع عن الاعتماد.','The contracts and the signed copy move to the agreement, and the responsible employee sees “Ready to start management”. Approval cannot be undone.')}</p></>}
 {kind==='start'&&<p className="pm-standard__note">{t('يُسجَّل أن المكتب بدأ إدارة هذا العقار فعلاً، فيختفي من «جاهزية بدء الإدارة».','Records that the office has actually started managing this property, so it leaves “Ready to start management”.')}</p>}
 {(kind==='withdraw'||kind==='decline')&&<TextField label={t('السبب','Reason')} value={f.reason} onChange={reason=>{if(!frozen)set(old=>({...old,reason}));}} required textarea maxLength={1000} disabled={frozen} validate={value=>value.trim().length>=3?undefined:t('اكتب السبب في ثلاثة أحرف على الأقل.','Write the reason in at least three characters.')}/>}
 {f.done&&<p role="status">{t('تم.','Done.')}</p>}
 </StandardForm></Overlay>;
}

// ---------------------------------------------------------------- the record

type PlanAction='edit'|'send'|'evidence'|'download'|RequestTaskKind;
interface Plan{title:string;why:string;notes?:string;main?:PlanAction;others:PlanAction[]}
const ACTION_LABEL:Record<PlanAction,W>={edit:['تعديل (نسخة جديدة)','Edit (new version)'],send:['إرسال إلى الشؤون القانونية','Send to Legal'],evidence:['سجّل ما تم خارج التطبيق','Record what happened outside the app'],download:['تنزيل العقد لإرساله للمالك','Download the contract for the owner'],...TASK_TITLE};

/** What the office checks before it starts managing an approved request; each tick saves at once (start_step). */
type StartStepKey='keys'|'inspection'|'leases'|'rent';
const START_STEPS:Array<{key:StartStepKey;label:W;section:string;link:W}>=[
 {key:'keys',label:['استلام المفاتيح','Keys received'],section:'properties',link:['افتح الأملاك','Open Properties']},
 {key:'inspection',label:['فحص الوحدات','Units inspected'],section:'properties',link:['افتح الأملاك','Open Properties']},
 {key:'leases',label:['إدخال عقود الإيجار الحالية','Current leases entered'],section:'leasing',link:['افتح التأجير','Open Leasing']},
 {key:'rent',label:['تجهيز التحصيل','Rent collection set up'],section:'rent',link:['افتح التحصيل','Open Rent']}];
export function startStepsDone(steps:unknown){const done=(steps&&typeof steps==='object'?steps:{}) as Record<string,unknown>;return START_STEPS.filter(step=>done[step.key]===true).length;}
function StartStepsText({done}:{done:number}){const {t}=usePmText();return <>{t('تمت','Done:')} <Num>{done}</Num> {t('من','of')} <Num>{START_STEPS.length}</Num></>;}

/** L2.2: the one thing to do next on the request, why, and every other action the person may take on it. */
export function requestPlan(row:Row,t:Say,isAr:boolean,language:'ar'|'en',evidence=false):Plan{
 const c=can(row),v=text(row.version),legal=text(row.legal),stage=text(row.stage),allow=(...keys:PlanAction[])=>keys.filter(key=>key==='evidence'?evidence:!!c[key]);
 if(stage==='owner_declined')return {title:t('رفض المالك التعاقد','The owner declined'),why:t('السبب','Reason')+': '+(text(row.decline_reason)||'—')+(row.declined_at?' · '+pmMoment(row.declined_at,language):'')+(row.declined_by?' · '+personText(row.declined_by as Person,isAr):''),others:[]};
 if(stage==='approved'){
  if(row.started_at)return {title:t('بدأت الإدارة','Management started'),why:t('سُجّل بدء الإدارة','Management was marked started')+' '+pmMoment(row.started_at,language)+'.',others:[]};
  const done=startStepsDone(row.start_steps);
  return {title:t('جاهز لبدء الإدارة','Ready to start management'),why:t('اعتُمد العقد وأُنشئ المالك والمباني والوحدات واتفاقية إدارة سارية. يسجّل الموظف المسؤول بدء الإدارة حين يبدأ المكتب العمل فعلاً.','The contract is approved: the owner, the buildings, the units and an active management agreement were created. The responsible employee marks the management started when the office actually starts.')+' '+t('خطوات البدء: تمت','Start steps: done')+' '+done+' '+t('من','of')+' '+START_STEPS.length+'.',main:c.start?'start':undefined,others:[]};
 }
 if(stage==='awaiting_owner'){
  const others=allow('edit','decline');
  // The officer's step before the signature: the contract of the cleared version goes to the owner (read only, for anyone who sees the request).
  if(!row.signed)return {title:c.sign?t('ارفع العقد الموقّع من المالك','Upload the owner’s signed copy'):t('بانتظار النسخة الموقّعة','Waiting for the signed copy'),why:t('أجازت الشؤون القانونية النسخة','Legal cleared version')+' '+v+t('. نزّل العقد وأرسله للمالك، ثم يُرفع العقد الذي وقّعه مع تاريخ بدء مسؤولية المكتب.','. Download the contract and send it to the owner; then the copy they signed is uploaded with the date the office takes responsibility.'),main:c.sign?'sign':undefined,others:['download',...others]};
  if(legal==='recorder')return {title:t('يعتمده شخص آخر','Someone else approves it'),why:t('سجّلتَ رد الشؤون القانونية خارج التطبيق، فيعتمد العقد شخص آخر.','You recorded Legal’s answer outside the app, so someone else approves the contract.'),others};
  if(!c.approve)return {title:t('بانتظار اعتماد المدير','Waiting for the manager to approve'),why:t('رُفعت النسخة الموقّعة. يعتمد العقد من يملك صلاحية اعتماد الاتفاقيات، وعادةً المدير.','The signed copy is uploaded. Someone allowed to approve agreements approves the contract, usually the manager.'),others};
  return {title:t('اعتمد العقد','Approve the contract'),why:t('أجازت الشؤون القانونية النسخة','Legal cleared version')+' '+v+t(' ورُفعت نسختها الموقّعة. الاعتماد ينشئ المالك والمباني والوحدات واتفاقية إدارة سارية.',' and its signed copy is uploaded. Approving creates the owner, the buildings, the units and an active management agreement.'),main:'approve',others};
 }
 const latest=reviewsOf(row,Number(row.version))[0];
 if(legal==='open')return {title:t('بانتظار رد الشؤون القانونية على النسخة','Waiting for Legal’s answer on version')+' '+v,why:row.receiver_on===false?RECEIVER_OFF_WORDS[isAr?0:1]:t('تجيب الشؤون القانونية من مساحتها. يمكنك حتى ذلك حفظ نسخة جديدة، أو سحب الإحالة، أو تسجيل رفض المالك.','Legal answers in its own workspace. Meanwhile you can save a new version, withdraw it, or record that the owner declined.'),others:allow('evidence','edit','withdraw','decline')};
 if(legal==='changes_required')return {title:t('عدّل الطلب كما طلبت الشؤون القانونية','Make the changes Legal asked for'),why:t('احفظ نسخة جديدة؛ تُرسل إلى الشؤون القانونية تلقائياً.','Save a new version; it goes to Legal by itself.'),notes:text(latest?.answer?.notes),main:c.edit?'edit':undefined,others:allow('decline')};
 const why=legal==='refused'?t('رفضت الشؤون القانونية استلام المراجعة؛ أرسلها من جديد.','Legal refused to take the review on; send it again.'):legal==='stale'?t('آخر رد للشؤون القانونية كان على نسخة أقدم؛ أرسل النسخة الحالية.','Legal’s last answer was on an older version; send the current version.'):t('هذه النسخة ليست لدى الشؤون القانونية: سُحبت أو لم تصلها.','This version is not with Legal: it was withdrawn or never reached it.');
 return {title:t('أرسل النسخة','Send version')+' '+v+' '+t('إلى الشؤون القانونية','to Legal'),why,notes:legal==='refused'&&latest?.reason?storedText(latest.reason,isAr):undefined,main:c.send?'send':undefined,others:allow('edit','decline')};
}
function useRecordLists(){const [state,setState]=useState<Record<string,{limit:number;sort?:DataSort}>>({});return (key:string)=>({limit:state[key]?.limit??50,sort:state[key]?.sort,onLimitChange:(limit:number)=>setState(old=>({...old,[key]:{...old[key],limit}})),onSortChange:(sort:DataSort)=>setState(old=>({...old,[key]:{limit:old[key]?.limit??50,sort}}))});}

function SectionLink({section,label}:{section:string;label:string}){const {isAr}=usePmText(),Arrow=isAr?ArrowLeft:ArrowRight;return <Link className="standard-button standard-button--quiet" to={'/property-management/'+section}><span className="standard-button__content"><span>{label}</span><Arrow size={20} aria-hidden="true"/></span></Link>;}
/** One start step: the tick saves at once (P3.1: it can be unticked), shows «Saved» for a moment, and a failure stays under it. */
function StartStep({id,step,done,allowed,description,onSaved}:{id:string;step:(typeof START_STEPS)[number];done:boolean;allowed:boolean;description?:string;onSaved:(steps:Row)=>void}){
 const {t}=usePmText(),api=useContext(PmApiContext),act=useAct(),[pending,setPending]=useState<boolean|null>(null),intent=useRef(done);
 const save=async(next:boolean)=>{intent.current=next;setPending(next);try{await act.act(()=>api.contractRequestAction('start_step',{id,step:step.key,done:next}),value=>onSaved(((value as Row|null)?.start_steps??{}) as Row));}finally{setPending(null);}};
 return <div className="pm-standard__form" data-standard-row={'start-'+step.key}>
  <Tick label={t(...step.label)} description={description} checked={pending??done} disabled={!allowed||act.busy} onChange={next=>{void save(next);}}/>
  <div className="pm-standard__actions"><SectionLink section={step.section} label={t(...step.link)}/>{act.busy?<span role="status">{t('جارٍ الحفظ…','Saving…')}</span>:act.saved?<span role="status">{t('حُفظ','Saved')}</span>:null}</div>
  {act.error&&<RevealedFailureBanner message={act.error+' '+t('بقيت الخطوة كما كانت.','The step stays as it was.')} attempt={act.attempt} onClose={act.clear} onRetry={async()=>{await save(intent.current);}}/>}
 </div>;
}
/** The four start steps of an approved request, on its record; «Mark management started» never waits for them. */
function StartChecklist({row,onSaved}:{row:Row;onSaved:(steps:Row)=>void}){
 const {t,isAr}=usePmText(),allowed=!!can(row).start,steps=(row.start_steps&&typeof row.start_steps==='object'?row.start_steps:{}) as Record<string,unknown>;
 const leased=list((row.result as Row|null)?.missing).filter(item=>item.item==='unit_lease').map(item=>text(item.label)).filter(Boolean);
 // Units made from counts (owner decision 6 Dec 2026) get their real names, areas and states at inspection.
 const counted=list((row.result as Row|null)?.missing).filter(item=>item.item==='unit_details').map(item=>text(item.label)).filter(Boolean);
 return <div className="pm-standard__form" role="group" aria-label={t('خطوات بدء الإدارة','Start steps')}>
  <p>{t('خطوات بدء الإدارة','Start steps')} · <StartStepsText done={startStepsDone(steps)}/></p>
  {!allowed&&<p className="pm-standard__note">{t('يضع هذه العلامات الموظف المسؤول أو مسؤول التعاقد.','The responsible employee or a contracts officer ticks these steps.')}</p>}
  {START_STEPS.map(step=><StartStep key={step.key} id={String(row.id)} step={step} done={steps[step.key]===true} allowed={allowed} onSaved={onSaved}
   description={step.key==='inspection'&&counted.length?t('أكمل تفاصيل الوحدات المنشأة من الأعداد (الاسم والمساحة والحالة)','Complete the units made from the counts (name, area, state)')+': '+counted.join(isAr?'، ':', '):step.key==='leases'?leased.length?t('الوحدات المؤجرة','Leased units')+': '+leased.join(isAr?'، ':', '):t('لا وحدات مؤجرة في هذا الطلب.','No leased units in this request.'):undefined}/>)}
 </div>;
}
/** Today's «2 من 4»: from the row when the list carries the steps, otherwise from the request itself. */
function StartProgress({row}:{row:Row}){
 const listed=row.start_steps&&typeof row.start_steps==='object',read=usePmLoad(client=>listed?Promise.resolve(null):client.contractRequest(String(row.id)),[row.id,listed]);
 if(listed)return <StartStepsText done={startStepsDone(row.start_steps)}/>;
 return read.data?<StartStepsText done={startStepsDone(read.data.start_steps)}/>:<>—</>;
}

/**
 * Where the request stands, step by step, with who did each step and when (owner feedback 6 Dec 2026; after 21st.dev
 * «Steps», vertical with descriptions). Done steps are ticked, the current one is ringed, later ones are quiet.
 */
function RequestProgress({row}:{row:Row}){
 const {t,isAr,language}=usePmText(),stage=text(row.stage),legal=text(row.legal),versions=list(row.versions),first=versions[versions.length-1];
 const latest=reviewsOf(row,Number(row.version))[0],who=(p:unknown)=>personText(p as Person|null,isAr);
 const cleared=stage==='awaiting_owner'||stage==='approved',signed=!!row.signed||stage==='approved',declined=stage==='owner_declined',started=!!row.started_at;
 type Step={key:string;title:string;line:string;state:'done'|'current'|'todo'|'stopped'};
 const steps:Step[]=[
  {key:'issued',title:t('صدر الطلب وأُرسل للشؤون القانونية','Request issued and sent to Legal'),line:first?pmMoment(first.created_at,language)+(first.created_by?' · '+who(first.created_by):''):'—',state:'done'},
  {key:'legal',title:t('مراجعة الشؤون القانونية','Legal review'),line:cleared?t('أجازت النسخة','Cleared version')+' '+text(row.version):legal==='changes_required'?t('طلبت تعديلات','Asked for changes'):latest?legalWords(latest,t,isAr):t('لم تُرسل بعد','Not sent yet'),state:cleared?'done':declined?'stopped':'current'},
  {key:'signed',title:t('توقيع المالك','Owner signs'),line:signed&&row.signed_at?pmMoment(row.signed_at,language)+(row.signed_by?' · '+who(row.signed_by):'')+(row.responsibility_starts_on?' · '+t('المسؤولية من','responsibility from')+' '+pmDay(row.responsibility_starts_on,language):''):t('بانتظار النسخة الموقّعة','Waiting for the signed copy'),state:signed?'done':declined?'stopped':cleared?'current':'todo'},
  declined?{key:'declined',title:t('رفض المالك','Owner declined'),line:(row.declined_at?pmMoment(row.declined_at,language):'')+(text(row.decline_reason)?' · '+text(row.decline_reason):''),state:'stopped'}
   :{key:'approved',title:t('اعتماد المدير','Manager approves'),line:stage==='approved'&&row.approved_at?pmMoment(row.approved_at,language)+(row.approved_by?' · '+who(row.approved_by):''):t('بعد رفع النسخة الموقّعة','After the signed copy'),state:stage==='approved'?'done':signed?'current':'todo'},
  ...(declined?[]:[{key:'started',title:t('بدء الإدارة','Management starts'),line:started?pmMoment(row.started_at,language):stage==='approved'?t('خطوات البدء: تمت','Start steps: done')+' '+startStepsDone(row.start_steps)+' '+t('من','of')+' 4':t('بعد الاعتماد','After approval'),state:(started?'done':stage==='approved'?'current':'todo') as Step['state']}]),
 ];
 return <section className="pm-standard__card" aria-labelledby={'crr-progress-'+text(row.id)}>
  <div className="pm-standard__head"><h2 id={'crr-progress-'+text(row.id)}>{t('مراحل الطلب','Progress')}</h2></div>
  <ol className="crr-steps">{steps.map((step,index)=><li key={step.key} className={'crr-step crr-step--'+step.state} aria-current={step.state==='current'?'step':undefined}>
   <span className="crr-step__mark" aria-hidden="true">{step.state==='done'?<icons.check/>:step.state==='stopped'?<icons.close/>:index+1}</span>
   <div className="crr-step__words"><p className="crr-step__title">{step.title}</p><p className="crr-step__line">{step.line}</p></div></li>)}</ol>
 </section>;
}

/** The request's record (L2): who and what it is, the next step, then the owner, property, terms, versions and papers. */
export function ContractRequestRecord({id,onClose,onChanged,onOpenAgreement}:{id:string;onClose:()=>void;onChanged:()=>void;onOpenAgreement?:(id:string)=>void}){
 const {t,isAr,language}=usePmText(),api=useContext(PmApiContext),files=useContext(PmPapersContext),lists=useRecordLists();
 const read=usePmLoad(client=>client.contractRequest(id),[id]),canHistory=useHas('property','pm.history.view'),history=usePmLoad(client=>canHistory?client.history('contract_request',id):Promise.resolve([] as Row[]),[id,canHistory]);
 const [task,setTask]=useState<{kind:RequestTaskKind;handoff?:string}|null>(null),[editing,setEditing]=useState(false),[evidence,setEvidence]=useState<Handoff|null>(null),[preview,setPreview]=useState<StandardFile|null>(null),send=useAct();
 // The contract prints the office's standard clauses; without a settings read it prints the marked placeholder.
 const settings=usePmLoad(client=>client.settings(),[]),profile=useCompanyProfile(),company=useCompanyStore(s=>s.status),[printFailure,setPrintFailure]=useState<{where:'next'|'versions';message:string;attempt:number}|null>(null);
 const row=read.data,live=row?(list(row.handoffs) as unknown as PmHandoff[]).find(h=>['open','accepted'].includes(h.status)):undefined;
 const outside=usePmLoad(client=>live&&live.visible&&row?.receiver_on===false?client.handoff(live.id):Promise.resolve(null),[live?.id,live?.status,live?.visible,row?.receiver_on]);
 const refresh=()=>{void read.reload();void history.reload();};
 const changed=()=>{setTask(null);setEditing(false);setEvidence(null);refresh();onChanged();};
 if(editing&&row)return <ContractRequestEditor request={row} allowed={()=>!!can(read.data??row).edit} onClose={()=>setEditing(false)} onSaved={changed}/>;
 if(evidence)return <HandoffEvidenceTask handoff={evidence} onClose={()=>setEvidence(null)} onSaved={changed}/>;
 const plan=row?requestPlan(row,t,isAr,language,!!outside.data?.can.record_evidence):null;
 const sendNow=async()=>{if(!row)return;const version=row.version;await send.act(async()=>{try{return await api.contractRequestAction('send',{id,expected_version:version});}catch(reason){let fresh:Row;try{fresh=await api.contractRequest(id);}catch{throw reason;}if(fresh.legal==='open'&&Number(fresh.version)===Number(version))return {ok:true};throw reason;}},()=>{refresh();onChanged();});};
 const preparing=!settings.data&&!settings.error||company==='idle'||company==='loading';
 // The print window opens inside the click itself (a pop-up blocker allows nothing later), so the clauses and the company are read beforehand.
 const printVersion=(version:Row,where:'next'|'versions')=>{
  if(!row)return;
  const fail=(message:string)=>setPrintFailure(old=>({where,message,attempt:(old?.attempt??0)+1}));
  // A row's action is the list's compact button (a busy one would not fit the column), so a click while the clauses and
  // company details are still read says so instead of printing a half-made contract.
  if(preparing){fail(t('ما زال العقد يُجهَّز؛ أعد المحاولة بعد لحظة.','The contract is still being prepared; try again in a moment.'));return;}
  if(company==='error'){void useCompanyStore.getState().load();fail(t('تعذرت قراءة بيانات الشركة، فلم يُجهَّز العقد. أعد المحاولة.','The company details could not be read, so the contract was not prepared. Try again.'));return;}
  if(!printContractVersion({request:row,version,clauses:text(settings.data?.contract_clauses),profile,logoUrl:companyLogoUrl(profile)}))fail(t('منع المتصفح فتح نافذة العقد. اسمح بالنوافذ المنبثقة لهذا الموقع ثم أعد المحاولة.','The browser blocked the contract window. Allow pop-ups for this site, then try again.'));
  else setPrintFailure(null);
 };
 const currentVersion=()=>row?list(row.versions).find(version=>Number(version.version)===Number(row.version))??{version:row.version,data:row.data,owner_party_id:row.owner_party_id}:{};
 const run=(action:PlanAction)=>{if(action==='edit')setEditing(true);else if(action==='send')void sendNow();else if(action==='download')printVersion(currentVersion(),'next');else if(action==='evidence'){if(outside.data)setEvidence(outside.data);}else setTask({kind:action,handoff:action==='withdraw'?live?.id:undefined});};
 const printBanner=(where:'next'|'versions')=>printFailure?.where===where?<RevealedFailureBanner message={printFailure.message} attempt={printFailure.attempt} onClose={()=>setPrintFailure(null)}/>:null;
 const label=(action:PlanAction)=>t(...ACTION_LABEL[action]);
 const primary=plan?.main?{label:label(plan.main),busy:plan.main==='send'&&send.busy,onClick:()=>{if(plan.main)run(plan.main);}}:undefined;
 const open=(file:{id:string;name:string})=>setPreview({id:file.id,name:file.name,status:'done'});
 const d:Row=row?dataOf(row):{},o=(d.owner??{}) as Row,terms=(d.terms??{}) as Row,buildings=list(d.buildings),missing=list((row?.result as Row|null)?.missing),agreement=row?.agreement as {id:string;number:string}|null|undefined;
 const facts=(pairs:Array<[string,ReactNode]>)=><dl className="pm-standard__grid">{pairs.map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;
 const yes=(value:unknown)=>value===false?t('لا','No'):t('نعم','Yes');
 return <TaskPage title={row?text(row.number):t('طلب التعاقد','Contract request')} onClose={onClose} primary={primary}>
 <div className="pm-standard"><RequestRead read={read} noAccess={t('لا تتوفر صلاحية قراءة هذا الطلب.','Permission to read this request is unavailable.')}>{row&&plan&&<>
 {send.error&&<RevealedFailureBanner message={send.error} attempt={send.attempt} onClose={send.clear} onRetry={sendNow}/>}
 {/* The request at a glance (owner feedback 6 Dec 2026, after PandaDoc's document summary): who, where it stands, the numbers. */}
 <header className="crr-head">
  <div className="crr-head__who"><p className="crr-head__owner">{ownerName(row,isAr)}</p>
   <div className="pm-standard__identity"><StatusChip tone={requestStageTone(row.stage)}>{requestStageWord(row,isAr)}</StatusChip><span>{t('النسخة','Version')} <bdi>{text(row.version)}</bdi></span><Button tone="quiet" icon={<RefreshCw aria-hidden="true"/>} busy={read.loading} onClick={refresh}>{t('تحديث','Refresh')}</Button></div></div>
  <dl className="crr-stats">
   <div><dt>{t('المباني','Buildings')}</dt><dd><Num>{text(row.buildings)||String(buildings.length)}</Num></dd></div>
   <div><dt>{t('الوحدات','Units')}</dt><dd><Num>{text(row.units)||String(list(d.units).length)}</Num></dd></div>
   <div><dt>{t('تبدأ','Starts')}</dt><dd>{pmDay(terms.starts_on??row.starts_on,language)}</dd></div>
   <div><dt>{t('الموظف المسؤول','Responsible employee')}</dt><dd>{personText(row.responsible as Person|null,isAr)||t('لم يُحدد','Not chosen')}</dd></div>
  </dl>
 </header>
 <div className="crr-body"><div className="crr-main">
 <section className="pm-standard__card pm-standard__card--next" aria-labelledby={'pm-request-next-'+id}><div className="pm-standard__head"><h2 id={'pm-request-next-'+id}>{t('الخطوة التالية','Next step')}</h2></div>
  <p className="pm-standard__next-title">{plan.title}</p><p className="pm-standard__next-why">{plan.why}</p>
  {!!plan.notes&&<p className="pm-standard__text">{text(row.legal)==='refused'?t('السبب','Reason'):t('ما طلبته الشؤون القانونية','What Legal asked for')}: {plan.notes}</p>}
  {row.stage==='approved'&&agreement?.id&&<p>{t('الاتفاقية','Agreement')}: {onOpenAgreement?<Button tone="quiet" onClick={()=>onOpenAgreement(agreement.id)}>{t('فتح الاتفاقية','Open agreement')} <bdi>{agreement.number}</bdi></Button>:<bdi>{agreement.number}</bdi>}</p>}
  {row.stage==='approved'&&missing.length>0&&<><p>{t('أدخلها لاحقاً (يدوياً أو بالاستيراد):','Enter later (manually or by import):')}</p><ul className="pm-standard__form">{missing.map((item,index)=><li key={index}>{item.label?<><bdi>{text(item.label)}</bdi>: </>:null}{say(MISSING,item.item,isAr)}</li>)}</ul></>}
  {row.stage==='approved'&&!row.started_at&&<StartChecklist row={row} onSaved={steps=>{read.setData({...row,start_steps:steps});void history.reload();}}/>}
  {printBanner('next')}
  {plan.others.length>0&&<div className="pm-standard__actions">{plan.others.map(action=><Button key={action} tone="secondary" busy={action==='send'&&send.busy||action==='download'&&preparing} onClick={()=>run(action)}>{label(action)}</Button>)}</div>}
 </section>
 <RequestProgress row={row}/>
 <PmCard title={t('المالك','Owner')}>{row.owner_party_id&&!text(o.name_ar)&&!text(o.name_en)?<p>{t('مالك مسجل في الأشخاص','Owner on file in People')}: {text(row.owner)||'—'}</p>:facts([
  [t('الاسم','Name'),[text(o.name_ar),text(o.name_en)].filter(Boolean).join(' / ')||'—'],[t('النوع','Kind'),o.kind==='organisation'?t('جهة','Organisation'):t('شخص','Person')],
  [t('الجوال','Mobile'),o.phone?<bdi>{phoneText(text(o.phone))}</bdi>:'—'],[t('البريد','Email'),o.email?<bdi>{text(o.email)}</bdi>:'—'],
  [t('الهوية','Identity'),o.id_type?<>{say(ID_TYPE,o.id_type,isAr)} <bdi>{text(o.id_number)}</bdi></>:'—'],[t('تاريخ الميلاد','Date of birth'),o.birth_date?pmDay(o.birth_date,language):'—']])}
  {!!text(d.note)&&<p className="pm-standard__text">{t('ملاحظة التقييم','Assessment note')}: {text(d.note)}</p>}</PmCard>
 <PmCard title={t('المباني والوحدات','Buildings and units')}>
  <DataList<ListRow> {...lists('buildings')} rows={buildings.map((b,index)=>({...b,id:text(b.key)||String(index)}))} empty={{text:t('لا مباني في هذه النسخة.','No buildings in this version.')}} columns={[
   {key:'name',label:t('المبنى','Building'),kind:'text',primary:true,phone:'title',value:b=>buildingName(b,isAr)},
   {key:'building_number',label:t('رقم المبنى','Building number'),kind:'text',phone:'fact',value:b=>text(b.building_number)||'—'},
   {key:'kind',label:t('النوع','Kind'),kind:'text',phone:'fact',value:b=>text(b.building_id)?t('مبنى مسجّل','Registered building'):t('مبنى جديد','New building')},
   {key:'place',label:t('المكان','Place'),kind:'text',phone:'fact',value:b=>[placeText(placeOf(b),isAr),text(b.address)].filter(Boolean).join(isAr?' · ':' · ')||'—'},
   {key:'pin',label:t('على الخريطة','On the map'),kind:'text',phone:false,value:b=>text(b.latitude)&&text(b.longitude)?t('نعم','Yes'):'—'},
   {key:'areas',label:t('المرافق المشتركة','Shared facilities'),kind:'text',phone:'fact',value:b=>list(b.common_areas).map(c=>areaLabel(c,isAr)).filter(Boolean).join(isAr?'، ':', ')||'—'}]}/>
  {list(d.existing_units).length>0&&<DataList<ListRow> {...lists('onfile')} rows={list(d.existing_units).map((u,index)=>({...u,id:text(u.pm_unit_id)||String(index)}))} empty={{text:''}} columns={[
   {key:'label',label:t('وحدات مسجّلة (تجديد)','Units on file (renewal)'),kind:'text',primary:true,phone:'title',value:u=>[text(u.label),text(u.unit_number)?'#'+text(u.unit_number):''].filter(Boolean).join(' ')||'—'},
   {key:'building',label:t('المبنى','Building'),kind:'text',phone:'fact',value:u=>text(u.building)||'—'}]}/>}
  {list(d.unit_counts).length>0&&<DataList<ListRow> {...lists('counts')} rows={list(d.unit_counts).map((c,index)=>({...c,id:text(c.key)||String(index)}))} empty={{text:''}} columns={[
   {key:'unit_type',label:t('أعداد الوحدات','Unit counts'),kind:'text',primary:true,phone:'title',value:c=>text(c.unit_type)||'—'},
   {key:'count',label:t('العدد','Count'),kind:'number',phone:'fact'},
   {key:'area',label:t('المساحة م²','Area m²'),kind:'text',phone:'fact',value:c=>text(c.area_from)&&text(c.area_to)&&text(c.area_from)!==text(c.area_to)?text(c.area_from)+' – '+text(c.area_to):text(c.area_from)||text(c.area_to)||'—'},
   {key:'building',label:t('المبنى','Building'),kind:'text',phone:'fact',value:c=>{const b=buildings.find(x=>x.key===c.building_key);return b?buildingName(b,isAr):'—';}},
   {key:'notes',label:t('ملاحظات','Notes'),kind:'text',phone:false,value:c=>text(c.notes)||'—'}]}/>}
  {(!list(d.unit_counts).length&&!list(d.existing_units).length||list(d.units).length>0)&&<DataList<ListRow> {...lists('units')} rows={list(d.units).map((u,index)=>({...u,id:text(u.key)||String(index)}))} empty={{text:t('لا وحدات في هذه النسخة؛ يحتاج الاعتماد وحدة واحدة على الأقل.','No units in this version; approval needs at least one.')}} columns={[
   {key:'label',label:t('الوحدة','Unit'),kind:'text',primary:true,phone:'title',value:u=>text(u.label)||'—'},
   {key:'building',label:t('المبنى','Building'),kind:'text',phone:'fact',value:u=>{const b=buildings.find(x=>x.key===u.building_key);return b?buildingName(b,isAr):t('بلا مبنى','No building');}},
   {key:'unit_number',label:t('رقم الوحدة','Unit number'),kind:'text',phone:false,value:u=>text(u.unit_number)||'—'},
   {key:'floor',label:t('الدور','Floor'),kind:'text',phone:'fact',value:u=>text(u.floor)||'—'},
   {key:'area',label:t('المساحة م²','Area m²'),kind:'number',phone:'fact'},
   {key:'bedrooms',label:t('غرف النوم','Bedrooms'),kind:'number',phone:false},
   {key:'unit_type',label:t('النوع','Type'),kind:'text',phone:false,value:u=>text(u.unit_type)||'—'},
   {key:'state',label:t('الحالة','State'),kind:'status',phone:'chip',value:u=>({label:say(UNIT_STATE,u.state,isAr),tone:u.state==='vacant_ready'?'success':'sand'})}]}/>}
 </PmCard>
 <PmCard title={t('شروط الاتفاقية','Agreement terms')}>{facts([
  [t('تبدأ','Starts'),pmDay(terms.starts_on,language)],[t('تنتهي','Ends'),terms.ends_on?pmDay(terms.ends_on,language):t('مفتوحة','Open-ended')],
  [t('طريقة الأتعاب','Fee basis'),word(FEE_BASIS,text(terms.fee_basis),isAr)],
  [t('الأتعاب','Fee'),terms.fee_basis==='percent_of_collected'?percent(terms.fee_percent,isAr):terms.fee_basis==='fixed_monthly'?sar(terms.fee_fixed,isAr):word(FEE_BASIS,'none',isAr)],
  [t('الضريبة','VAT'),terms.vat_percent===null||terms.vat_percent===undefined||terms.vat_percent===''?t('غير محددة','Not set'):percent(terms.vat_percent,isAr)],
  [t('حد الصيانة','Repair limit'),sar(terms.repair_limit??0,isAr)],[t('المحتجز','Reserve'),sar(terms.reserve_amount??0,isAr)],
  [t('تحصيل الإيجار','Collect rent'),yes(terms.can_collect_rent)],[t('توقيع العقود','Sign leases'),yes(terms.can_sign_leases)],[t('التسويق','Market units'),yes(terms.can_market)]])}</PmCard>
 <PmCard title={t('النسخ','Versions')}>
  {printBanner('versions')}
  <DataList<ListRow> {...lists('versions')} rows={list(row.versions).map(version=>({...version,id:text(version.version)}))} empty={{text:t('لا نسخ في هذه القراءة.','No versions in this read.')}} columns={[
   {key:'version',label:t('النسخة','Version'),kind:'text',primary:true,phone:'title',value:version=>t('النسخة','Version')+' '+text(version.version)},
   {key:'change_note',label:t('ما الذي تغيّر','What changed'),kind:'text',phone:'fact',value:version=>text(version.change_note)||(Number(version.version)===1?t('النسخة الأولى','First version'):'—')},
   {key:'created_at',label:t('حُفظت','Saved'),kind:'date',phone:'fact',render:version=>pmMoment(version.created_at,language)+(version.created_by?' · '+personText(version.created_by as Person,isAr):'')},
   // The file name opens the uploaded contract; the row's one action downloads the contract the app writes.
   {key:'contract',label:t('ملف العقد','Contract file'),kind:'text',phone:'fact',value:version=>text((version.contract_file as Row|null)?.name)||t('بلا ملف','No file'),
    render:version=>{const file=version.contract_file as {id:string;name:string}|null;return file?.id?<Button tone="quiet" aria-haspopup="dialog" aria-label={t('فتح ملف العقد','Open the contract file')+' '+t('النسخة','version')+' '+text(version.version)} onClick={()=>open(file)}><bdi>{file.name}</bdi></Button>:t('بلا ملف','No file');}},
   {key:'legal',label:t('رد الشؤون القانونية','Legal’s answer'),kind:'text',phone:'fact',value:version=>legalWords(reviewsOf(row,Number(version.version))[0],t,isAr)}]}
   rowActions={version=>{const download=t('تنزيل العقد · النسخة','Download contract · version')+' '+text(version.version);return [{key:'download',label:download,text:t('تنزيل العقد','Download contract'),onClick:()=>printVersion(version,'versions')}];}}/>
 </PmCard>
 <PmCard title={t('سجل التغييرات','Change history')}>{!canHistory?<p className="pm-standard__note">{t('سجل التغييرات يحتاج صلاحية قراءة السجل.','Change history needs the permission to read history.')}</p>:<RequestRead read={history} noAccess={t('لا تتوفر صلاحية قراءة سجل التغييرات.','Permission to read change history is unavailable.')}>
  {(history.data??[]).length?<ol className="crr-timeline">{(history.data??[]).map((event,index)=><li key={text(event.id)||index}><span className="crr-timeline__dot" aria-hidden="true"/><div><p className="crr-timeline__what">{word(HISTORY_ACTIONS,text(event.action),isAr)}</p><p className="crr-timeline__meta">{pmMoment(event.at,language)}{event.actor?' · '+personText(event.actor as Person|null,isAr):''}</p>{!!text(event.reason)&&<p className="pm-standard__text">{text(event.reason)}</p>}</div></li>)}</ol>:<p className="pm-standard__note">{t('لا تغييرات مسجلة بعد.','No recorded changes yet.')}</p>}</RequestRead>}</PmCard>
 </div>
 <aside className="crr-side">
 <PmCard title={t('الأوراق','Papers')}>
  {list(row.papers).length?<ul className="crr-papers">{list(row.papers).map(paper=>{const role=text(paper.role),signedV=/^signed_v(d+)$/.exec(role),versionV=/^v(d+)$/.exec(role),what=signedV?t('النسخة الموقّعة · النسخة','Signed copy · version')+' '+signedV[1]:versionV?t('العقد · النسخة','Contract · version')+' '+versionV[1]:role==='inspection'?t('المعاينة','Inspection'):say(PAPER_KIND,paper.kind,isAr);return <li key={text(paper.id)}><span className="crr-papers__icon" aria-hidden="true"><icons.file/></span><div className="crr-papers__words">{text(paper.file_id)?<Button tone="quiet" aria-haspopup="dialog" onClick={()=>open({id:text(paper.file_id),name:text(paper.name)})}><bdi>{text(paper.name)||'—'}</bdi></Button>:<bdi>{text(paper.name)||'—'}</bdi>}<small>{what} · {pmMoment(paper.added_at,language)}</small></div></li>;})}</ul>:<p className="pm-standard__note">{t('ستظهر هنا العقود والنسخة الموقّعة وأوراق المعاينة.','The contracts, the signed copy and the inspection papers will appear here.')}</p>}
 </PmCard>
 </aside></div>
 {task&&<RequestDecision row={row} kind={task.kind} handoff={task.handoff} onClose={()=>setTask(null)} onDone={changed} onStale={refresh}/>}
 <FilePreview file={preview} onClose={()=>setPreview(null)} resolveUrl={async file=>(await files.view(file.id)).url} download={async file=>{downloadFile((await files.download(file.id)).url,file.name);}}/>
 </>}</RequestRead></div></TaskPage>;
}

// ---------------------------------------------------------------- Today

/**
 * Today's «Ready to start management» card: approved requests whose management the person starts (no view key
 * needed). It draws nothing while there is nothing to start; a failed read stays inside the card.
 */
export function ContractRequestsReady({reloadKey=0}:{reloadKey?:number}){
 const {t,language}=usePmText(),read=usePmLoad(client=>client.contractRequests({ready:'me'}),[]),[starting,setStarting]=useState<Row|null>(null),state=useRecordLists()('ready'),navigate=useNavigate(),canOpen=useHas('property','pm.agreements.view');
 // Today's Refresh reads this card again too, keeping the rows on screen while it reads.
 useEffect(()=>{if(reloadKey)void read.reload();},[reloadKey]);
 const rows=(read.data?.requests??[]).map(row=>({...row,id:String(row.id)}));
 if(!rows.length&&!read.error)return null;
 return <PmCard title={t('جاهزية بدء الإدارة','Ready to start management')} actions={rows.length?<StatusChip tone="sand"><Num>{rows.length}</Num></StatusChip>:undefined}>
  {read.error&&<RevealedFailureBanner placement="in-place" message={read.error+(read.data?t(' آخر قراءة ظاهرة.',' The last read is shown.'):'')} attempt={1} onRetry={read.retry}/>}
  {rows.length>0&&<><p className="pm-standard__note">{t('اعتُمدت هذه العقود وأنت الموظف المسؤول عنها. خطوات البدء (المفاتيح، والفحص، وعقود الإيجار، والتحصيل) في صفحة كل طلب؛ سجّل بدء الإدارة حين يبدأ المكتب العمل فعلاً.','These contracts are approved and you are their responsible employee. The start steps (keys, inspection, leases, rent) are on each request’s page; mark the management started when the office actually starts.')}</p>
  {/* L6.1: compact rows; the row opens the request, whose record holds the start steps. */}
  <DataList<ListRow> {...state} rows={rows} onOpen={canOpen?row=>navigate('/property-management/agreements?pm-agreements-x-request='+encodeURIComponent(row.id)):undefined} columns={[
   {key:'number',label:t('الطلب','Request'),kind:'text',primary:true,phone:'title'},
   {key:'owner',label:t('المالك','Owner'),kind:'text',phone:'fact',value:row=>text(row.owner)||'—'},
   {key:'units',label:t('الوحدات','Units'),kind:'number',phone:'fact'},
   {key:'agreement',label:t('الاتفاقية','Agreement'),kind:'text',phone:'fact',value:row=>text((row.agreement as Row|null)?.number)||'—'},
   {key:'progress',label:t('خطوات البدء','Start steps'),kind:'text',phone:'fact',value:row=>row.start_steps?startStepsDone(row.start_steps):'',render:row=><StartProgress row={row}/>},
   {key:'starts_on',label:t('تبدأ','Starts'),kind:'date',phone:false,render:row=>pmDay(row.starts_on,language)}]}
   rowActions={row=>[{key:'start',label:t('تسجيل البدء','Mark started')+' '+text(row.number),text:t('تسجيل البدء','Mark started'),opensDialog:true,next:true,onClick:()=>setStarting(row)}]} rowActionsLabel={t('الإجراء','Action')}/></>}
  {starting&&<RequestDecision row={starting} kind="start" onClose={()=>setStarting(null)} onDone={()=>{setStarting(null);void read.reload();}}/>}
 </PmCard>;
}
