import {pmPendingDraftKeys,pmRecordReadLost} from './designScope';
import type {Handoff} from '@/lib/handoffs/api';
import {AgreementLegalReviews} from './AgreementLegalReviews';
import {HandoffEvidenceTask} from './HandoffEvidenceTask';
/** Management agreements retain the original dated-term, permission and Legal-review contracts. */
import {useEffect,useRef,useState,type ReactNode} from 'react';
import type {AgreementReview,Row} from '@/lib/propertyManagement/api';
import {AGREEMENT_STATUS,FEE_BASIS,LEGAL_OUTCOME,STATUS,HISTORY_ACTIONS,word} from '@/lib/propertyManagement/labels';
import {sar,percent} from '@/lib/commerce/format';
import {PageTop} from '@/components/ui/standard/PageTop';
import {Button} from '@/components/ui/standard/Button';
import {DataList,type DataSort,type DataColumn} from '@/components/ui/standard/DataList';
import {ListControls} from '@/components/ui/standard/ListControls';
import {StatusChip,type StatusTone} from '@/components/ui/standard/Chips';
import {icons} from '@/components/ui/standard/icons';
import {RefreshCw,Home} from 'lucide-react';
import './ContractRequestRecord.css';
import './Agreements.css';
import {useListState} from '@/components/ui/standard/useListState';
import {useNarrowScreen} from '@/components/ui/standard/responsive';
import {EmptyState,ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {TaskPage,captureTaskPageReturn,restoreTaskPageReturn,type TaskPageReturn} from '@/components/ui/standard/TaskPage';
import {PmCard,pmDay,pmMoment,usePmText} from './standardPm';
import {usePmLoad} from './parts';
import {AgreementEditor} from './AgreementEditor';
import {AgreementDecision,agreementActionAvailable,type AgreementAction} from './AgreementDecision';
import {ContractRequestEditor,ContractRequestList,ContractRequestRecord} from './ContractRequests';
import {useHas} from '@/lib/access/useAccess';
function useReturnPosition(open:boolean){const position=useRef<TaskPageReturn|null>(null);useEffect(()=>{if(open||!position.current)return;const saved=position.current;let frame=0;const restore=()=>{if(restoreTaskPageReturn(saved))position.current=null;else frame=requestAnimationFrame(restore);};frame=requestAnimationFrame(restore);return()=>cancelAnimationFrame(frame);},[open]);return ()=>{position.current=captureTaskPageReturn();};}
function useRecordLists(){const [state,set]=useState<Record<string,{limit:number;sort?:DataSort}>>({});return (key:string)=>({limit:state[key]?.limit??50,sort:state[key]?.sort,onLimitChange:(limit:number)=>set(old=>({...old,[key]:{...old[key],limit}})),onSortChange:(sort:DataSort)=>set(old=>({...old,[key]:{limit:old[key]?.limit??50,sort}}))});}
function ReadState({read,children}:{read:Pick<ReturnType<typeof usePmLoad<unknown>>,'data'|'error'|'retry'>;children:ReactNode}){const {t}=usePmText();return <>{read.data&&read.error&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة؛ أعد المحاولة.',' The last read is shown; try again.')} attempt={1} onRetry={read.retry}/>}<ScreenState status={!read.data?read.error?/permission|صلاحية/i.test(read.error)?'no-access':'failed':'loading':'ready'} loading={{variant:'record-body'}} noAccess={{message:t('لا تتوفر صلاحية قراءة هذا السجل.','Permission to read this record is unavailable.')}} failed={{message:read.error,onRetry:read.retry}}>{children}</ScreenState></>;}
export default function AgreementsPage(){
 // One read of every agreement the person sees (the same read «all» always made), so each status view carries its count (L1.1, P8.2).
 // Contract requests (pm.requests.view) are one more saved view of this list, read only for a holder of that key; for
 // anyone else the page is exactly as it was.
 const {t,isAr}=usePmText(),phone=useNarrowScreen(),state=useListState('pm-agreements',{view:'all',extras:['record','request','requesting']}),canRequests=useHas('property','pm.requests.view'),requestsView=canRequests&&state.view==='requests',status=state.view==='all'||requestsView?'':state.view,read=usePmLoad(api=>api.agreements({}),[]),requests=usePmLoad(api=>canRequests?api.contractRequests({}):Promise.resolve(null),[canRequests]),[adding,setAdding]=useState(false),[retired,setRetired]=useState(false),selected=state.extras.record,request=state.extras.request,requesting=canRequests&&state.extras.requesting==='new',pendingCreate=pmPendingDraftKeys('receipt:agreement-editor:create').length>0,capture=useReturnPosition(adding||!!selected||!!request||requesting);
 const retryRoot=async()=>{await read.retry();setRetired(false);},readView=retired?{data:null,error:t('لم تعد قراءة الاتفاقيات متاحة. أعد المحاولة.','The agreement list is no longer available. Try again.'),retry:retryRoot}:read,retire=()=>{setRetired(true);setAdding(false);void retryRoot().catch(()=>undefined);};
 const [quick,setQuick]=useState<string[]>([]),all=read.data?.agreements??[],total=all.length,counted=(value:string)=>all.filter(row=>row.status===value).length,waiting=(row:Row)=>Number(row.pending_terms)>0;
 const rows=all.filter(row=>!status||row.status===status).filter(row=>!quick.includes('waiting')||waiting(row)).filter(row=>!state.search.trim()||[row.number,(row.owner as Row)?.name].join(' ').toLocaleLowerCase().includes(state.search.trim().toLocaleLowerCase())).map(row=>({...row,id:String(row.id)}));
 const query=state.search.trim().toLocaleLowerCase(),allRequests=requests.data?.requests??[],requestRows=allRequests.filter(row=>!query||[row.number,row.owner].join(' ').toLocaleLowerCase().includes(query));
 if(adding)return <AgreementEditor onUnavailable={retire} allowed={()=>!!read.data?.can.manage||pendingCreate} onClose={()=>setAdding(false)} onSaved={id=>{setAdding(false);state.setExtra('record',id);void read.reload();}}/>;
 if(requesting)return <ContractRequestEditor allowed={()=>!!requests.data?.can.manage} onClose={()=>state.setExtra('requesting','')} onSaved={id=>{state.setExtra('requesting','');state.setExtra('request',id);void requests.reload();}}/>;
 if(selected)return <AgreementRecord key={selected} id={selected} onUnavailable={retire} onClose={()=>state.setExtra('record','')} onChanged={()=>{void read.reload();}}/>;
 if(request)return <ContractRequestRecord key={request} id={request} onClose={()=>state.setExtra('request','')} onChanged={()=>{void requests.reload();void read.reload();}} onOpenAgreement={agreement=>{state.setExtra('request','');state.setExtra('record',agreement);}}/>;
 const none=!!read.data&&!retired&&total===0;
 const canRequest=!!requests.data?.can.manage,startRequest=()=>{capture();state.setExtra('requesting','new');},noRequests=!!requests.data&&allRequests.length===0;
 // Owner decision 6 Dec 2026: «طلب تعاقد جديد» is the one way in (P1.2: the one main button).
 // S1: an empty list's own first action is the one main button, so the title row then shows none.
 const viaRequest=canRequest,emptyNow=requestsView?noRequests:none;
 const addButton=viaRequest?(!emptyNow?<Button tone="main" icon={<icons.plus/>} fullWidth={phone} onClick={startRequest}>{t('طلب تعاقد جديد','New contract request')}</Button>:undefined):undefined;
 // Owner decision 6 Dec 2026 (Saad): «اتفاقية جديدة» is gone for every role; an agreement starts only from a
 // contract request, which becomes the agreement when it is approved.
 const tools=read.data||retired?<div className="pm-standard__top-tools"><Button tone="quiet" icon={<RefreshCw aria-hidden="true"/>} busy={read.loading&&!!read.data||requests.loading&&!!requests.data} onClick={()=>{void readView.retry().catch(()=>undefined);if(canRequests)void requests.reload();}}>{t('تحديث','Refresh')}</Button>{!phone&&addButton}</div>:undefined;
 const agreementsEmpty=<EmptyState message={viaRequest?t('ستظهر هنا اتفاقيات الإدارة مع الملاك. ابدأ بطلب تعاقد جديد.','Management agreements with owners will appear here. Start with a new contract request.'):t('ستظهر هنا اتفاقيات الإدارة مع الملاك.','Management agreements with owners will appear here.')} action={viaRequest?{label:t('طلب تعاقد جديد','New contract request'),icon:<icons.plus/>,onClick:startRequest}:undefined}/>;
 return <section className="pm-standard"><PageTop phone={phone} title={t('اتفاقيات الإدارة','Management agreements')} count={read.data&&!retired?total:undefined} subtitle={t('ما يتفق عليه المكتب مع كل مالك: الوحدات، والأتعاب، وما يحق للمكتب فعله. لكل وحدة اتفاقية سارية واحدة.','What the office agrees with each owner: the units, the fee and what the office may do. Each unit has one active agreement at a time.')} action={tools}/>{phone&&tools}
 <ReadState read={readView}>{none&&!canRequests?agreementsEmpty:<>
 <ListControls views={[{key:'all',label:t('كل الاتفاقيات','All agreements'),count:total},...Object.keys(AGREEMENT_STATUS).map(value=>({key:value,label:word(AGREEMENT_STATUS,value,isAr),count:counted(value)})),...(canRequests?[{key:'requests',label:t('طلبات التعاقد','Contract requests'),count:allRequests.length}]:[])]} activeView={state.view} onViewChange={state.setView} search={state.search} onSearchChange={state.setSearch} quickFilters={requestsView?[]:[{key:'waiting',label:t('شروط بانتظار الاعتماد','Terms waiting for approval')+' · '+all.filter(waiting).length}]} activeFilters={requestsView?[]:quick} onActiveFiltersChange={setQuick} resultCount={requestsView?requestRows.length:rows.length} onClearFilters={()=>{state.setSearch('');state.setView('all');setQuick([]);}} searchLabel={requestsView?t('ابحث برقم الطلب أو المالك','Search by request number or owner'):t('ابحث برقم الاتفاقية أو المالك','Search by agreement number or owner')}/>
 {requestsView?<ReadState read={requests}>{noRequests?<EmptyState message={canRequest?t('ستظهر هنا طلبات التعاقد مع ملاك ليسوا في النظام بعد. ابدأ بطلب تعاقد جديد.','Contract requests with owners not in the system yet will appear here. Start with a new contract request.'):t('ستظهر هنا طلبات التعاقد مع ملاك ليسوا في النظام بعد.','Contract requests with owners not in the system yet will appear here.')} action={canRequest?{label:t('طلب تعاقد جديد','New contract request'),icon:<icons.plus/>,onClick:startRequest}:undefined}/>
 :<ContractRequestList rows={requestRows} filtered={!!query} onOpen={id=>{capture();state.setExtra('request',id);}} limit={state.limit||50} onLimitChange={state.setLimit} sort={state.sort} onSortChange={state.setSort} resetKey={'requests'+state.search}/>}</ReadState>:none?agreementsEmpty:<>
 {pendingCreate&&<Button tone="secondary" onClick={()=>{capture();setAdding(true);}}>{t('التحقق من مسودة الاتفاقية السابقة','Check the earlier agreement draft')}</Button>}<DataList<Row & {id:string}> rows={rows} filtered={!!state.search.trim()||!!status||quick.length>0} empty={{text:t('لا توجد اتفاقيات في هذا العرض.','There are no agreements in this view.')}} limit={state.limit||50} onLimitChange={state.setLimit} sort={state.sort} onSortChange={state.setSort} resetKey={status+state.search+quick.join()} onOpen={row=>{capture();state.setExtra('record',row.id);}} columns={[
 {key:'number',label:t('الاتفاقية','Agreement'),kind:'text',primary:true,phone:'title'},
 {key:'owner',label:t('المالك','Owner'),kind:'text',value:row=>(row.owner as Row)?.name,phone:'fact'},
 {key:'units',label:t('الوحدات','Units'),kind:'number',phone:'fact'},
 {key:'starts_on',label:t('تبدأ','Starts'),kind:'date',phone:'fact'},
 {key:'ends_on',label:t('تنتهي','Ends'),kind:'date',phone:'fact',render:row=>row.ends_on?pmDay(row.ends_on,isAr?'ar':'en'):t('مفتوحة','Open-ended')},
 {key:'version',label:t('النسخة','Version'),kind:'number',phone:false},
 {key:'status',label:t('الحالة','Status'),kind:'status',phone:'chip',value:row=>({label:word(AGREEMENT_STATUS,String(row.status),isAr),tone:agreementTone(row.status)})},
 {key:'pending_terms',label:t('شروط للاعتماد','Terms to approve'),kind:'number',phone:'fact',render:row=>Number(row.pending_terms)?<bdi>{String(row.pending_terms)}</bdi>:'—'}]}/></>}</>}</ReadState>{phone&&addButton&&<><div className="pm-standard__bottom-space" aria-hidden/><div className="standard-frame__bottom"><div className="standard-frame__phone-action">{addButton}</div></div></>}</section>;
}
function agreementTone(status:unknown):StatusTone{return status==='active'?'success':status==='draft'?'sand':'quiet';}
function legalHold(review:AgreementReview,t:(ar:string,en:string)=>string){switch(review.hold){case 'open':return t('التفعيل ينتظر رد الشؤون القانونية.','Activation waits for Legal’s answer.');case 'refused':return t('رفضت الشؤون القانونية استلام المراجعة؛ أرسلها من جديد قبل التفعيل.','Legal refused to take the review on; send it again before activating.');case 'stale':return t('تغيّرت الاتفاقية أو شروطها بعد المراجعة؛ أرسلها من جديد.','The agreement or its terms changed after review; send it again.');case 'changes_required':return t('طلبت الشؤون القانونية تعديلات؛ عدّل الاتفاقية وأرسلها من جديد.','Legal asked for changes; change the agreement and send it again.');case 'recorder':return t('سجّلتَ رد الشؤون القانونية؛ يفعّل الاتفاقية شخص آخر.','You recorded Legal’s answer; someone else activates the agreement.');default:return '';}}
type Say=(ar:string,en:string)=>string;
/** Activation needs approved terms that start on or before the agreement's start (app_pm_agreement_action 'activate'). */
function termsReady(row:Row){const starts=String(row.starts_on??'').slice(0,10);return ((row.terms as Row[])??[]).some(x=>x.status==='approved'&&String(x.effective_from??'').slice(0,10)<=starts);}
/** Where the agreement stands, on the four steps a management agreement goes through; a cancelled draft shows only its chip. */
function agreementStage(row:Row,review:AgreementReview|null,t:Say):{steps:string[];current:number;caption?:string;chip?:boolean}{
 const steps=[t('مسودة','Draft'),t('مراجعة قانونية','Legal review'),t('سارية','Active'),t('منتهية','Ended')],status=String(row.status);
 if(status==='cancelled')return {steps,current:0,chip:true};if(status==='ended')return {steps,current:3};if(status==='active')return {steps,current:2};
 // Never sent, or every review withdrawn: still a plain draft.
 if(!review?.handoffs.length||(!review.current&&!review.hold))return {steps,current:0,caption:t('المراجعة القانونية اختيارية','Legal review is optional')};
 const hold=review.hold;
 return {steps,current:1,caption:hold==='open'?t('بانتظار الرد','Waiting for the answer'):hold==='changes_required'?t('طُلبت تعديلات','Changes asked for'):hold==='stale'||hold==='refused'?t('تحتاج إرسالاً جديداً','Needs sending again'):hold==='recorder'?t('يفعّلها شخص آخر','Someone else activates'):review.current?t('ردّت على هذه النسخة','Answered on this version'):undefined};
}
/** L2.2: the one thing to do next on the agreement, and why, in plain words. */
function agreementNext(row:Row,review:AgreementReview|null,t:Say):{title:string;why:string}{
 const status=String(row.status),can=(row.can??{}) as Record<string,boolean>,reason=row.end_reason?String(row.end_reason):'';
 if(status==='cancelled')return {title:t('أُلغيت هذه المسودة','This draft was cancelled'),why:reason?t('السبب','Reason')+': '+reason:t('لا يُعمل بها، ولا خطوة أخرى عليها.','It is not in force; there is nothing more to do on it.')};
 if(status==='ended')return {title:t('انتهت هذه الاتفاقية','This agreement has ended'),why:reason?t('السبب','Reason')+': '+reason:t('لم يعد المكتب يدير وحداتها بهذه الاتفاقية.','The office no longer manages its units under this agreement.')};
 if(status==='active')return {title:t('الاتفاقية سارية','The agreement is active'),why:t('يدير المكتب وحداتها بشروطها المعتمدة. إن تغيّرت الأتعاب أو ما يحق للمكتب فعله، أضف شروطاً جديدة بتاريخ بدئها.','The office manages its units on the approved terms. If the fee or what the office may do changes, add new terms with the date they start.')};
 const hold=review?.hold??null,why=review?legalHold(review,t):'';
 if(hold==='open')return {title:t('بانتظار رد الشؤون القانونية','Waiting for Legal’s answer'),why};
 if(hold==='changes_required')return {title:t('عدّل الاتفاقية كما طلبت الشؤون القانونية','Make the changes Legal asked for'),why};
 if(hold==='stale')return {title:t('أرسل النسخة الجديدة إلى الشؤون القانونية','Send the new version to Legal'),why};
 if(hold==='refused')return {title:t('أرسلها إلى الشؤون القانونية من جديد','Send it to Legal again'),why};
 if(hold==='recorder')return {title:t('يفعّلها شخص آخر','Someone else activates it'),why};
 if(!termsReady(row))return ((row.terms as Row[])??[]).some(x=>x.status==='draft')
  ?{title:can.approve?t('اعتمد الشروط','Approve the terms'):t('الشروط بانتظار الاعتماد','The terms are waiting for approval'),why:t('لا تُفعَّل الاتفاقية قبل اعتماد الشروط التي تبدأ معها.','The agreement cannot be activated before the terms that start with it are approved.')}
  :{title:t('أضف شروطاً تبدأ مع الاتفاقية','Add terms that start with the agreement'),why:t('لا تُفعَّل الاتفاقية دون شروط معتمدة تبدأ في تاريخ بدئها أو قبله.','The agreement cannot be activated without approved terms that start on or before its start date.')};
 if(!can.approve)return {title:t('بانتظار من يعتمد الاتفاقيات','Waiting for someone who approves agreements'),why:t('الاتفاقية جاهزة؛ يفعّلها من يملك صلاحية اعتماد الاتفاقيات، وعادةً المدير.','The agreement is ready; someone allowed to approve agreements activates it, usually the manager.')};
 return {title:t('جاهزة للتفعيل','Ready to activate'),why:review?.current?t('ردّت الشؤون القانونية على هذه النسخة. فعّلها ليبدأ المكتب إدارة وحداتها.','Legal answered on this version. Activate it so the office starts managing its units.'):t('مراجعة الشؤون القانونية اختيارية: أرسل هذه النسخة إليها أولاً، أو فعّلها الآن ليبدأ المكتب إدارة وحداتها.','Legal review is optional: send this version to Legal first, or activate it now so the office starts managing its units.')};
}
/** The terms in force: the latest approved terms already started, else the latest approved, else the latest of any status. */
function currentTerms(row:Row){const all=((row.terms as Row[])??[]).slice().sort((a,b)=>String(b.effective_from).localeCompare(String(a.effective_from))),today=new Date().toISOString().slice(0,10),approved=all.filter(x=>x.status==='approved');return approved.find(x=>String(x.effective_from).slice(0,10)<=today)??approved[0]??all[0]??null;}
type Step={key:string;title:string;line:string;state:'done'|'current'|'todo'|'stopped'};
/**
 * Where the agreement stands, step by step, with who did each step and when (owner feedback 6 Dec 2026, the same
 * vertical steps as the contract request record). Who and when come from the change history and Legal's review; a
 * person without history access still sees each step's state. Who sent the version to Legal is in the Legal review card.
 */
function AgreementProgress({row,review,history,stage}:{row:Row;review:AgreementReview|null;history:Row[]|null;stage:{current:number;caption?:string;chip?:boolean}}){
 const {t,isAr,language}=usePmText(),status=String(row.status),events=history??[];
 const event=(...actions:string[])=>events.find(e=>actions.includes(String(e.action)));
 // The change history names who; without it (no history access, or not read yet) the agreement's own stamps still say when.
 const said=(e:Row|undefined,at?:unknown)=>e?pmMoment(e.at,language)+((e.actor as Row)?.name?' · '+String((e.actor as Row).name):''):at?pmMoment(at,language):'';
 const latest=review?.handoffs[0];
 const legalLine=latest?t('أُرسلت','Sent')+' '+pmMoment(latest.opened_at,language)+(latest.outcome?' · '+word(LEGAL_OUTCOME,latest.outcome,isAr):''):status==='active'||status==='ended'?t('لم تُرسل (اختيارية)','Not sent (optional)'):t('اختيارية؛ لم تُرسل بعد','Optional; not sent yet');
 const created=event('agreement_created','agreement_activated_from_request'),activated=event('agreement_activated','agreement_activated_from_request'),ended=event('agreement_ended'),cancelled=event('agreement_cancelled');
 const state=(index:number):Step['state']=>status==='cancelled'?index===0?'stopped':'todo':status==='ended'?'done':index<stage.current?'done':index===stage.current?'current':'todo';
 const steps:Step[]=[
  {key:'draft',title:status==='cancelled'?t('أُلغيت المسودة','Draft cancelled'):t('مسودة الاتفاقية','Agreement drafted'),line:status==='cancelled'?[said(cancelled,row.ended_at),row.end_reason?String(row.end_reason):''].filter(Boolean).join(' · ')||'—':said(created,row.created_at)||(stage.current===0&&stage.caption?stage.caption:'—'),state:state(0)},
  {key:'legal',title:t('مراجعة الشؤون القانونية','Legal review'),line:stage.current===1&&stage.caption?legalLine+' · '+stage.caption:legalLine,state:state(1)},
  {key:'active',title:t('سريان الاتفاقية','Agreement active'),line:said(activated,row.approved_at)||(status==='draft'?t('تبدأ','Starts')+' '+pmDay(row.starts_on,language):'—'),state:state(2)},
  {key:'ended',title:t('انتهاء الاتفاقية','Agreement ends'),line:status==='ended'?[said(ended,row.ended_at),row.end_reason?String(row.end_reason):''].filter(Boolean).join(' · ')||'—':row.ends_on?pmDay(row.ends_on,language):t('مفتوحة','Open-ended'),state:state(3)},
 ];
 return <section className="pm-standard__card" aria-labelledby={'agr-progress-'+String(row.id)}>
  <div className="pm-standard__head"><h2 id={'agr-progress-'+String(row.id)}>{t('مراحل الاتفاقية','Agreement stages')}</h2></div>
  <ol className="crr-steps">{steps.map((step,index)=><li key={step.key} className={'crr-step crr-step--'+step.state} aria-current={step.state==='current'?'step':undefined}>
   <span className="crr-step__mark" aria-hidden="true">{step.state==='done'?<icons.check/>:step.state==='stopped'?<icons.close/>:index+1}</span>
   <div className="crr-step__words"><p className="crr-step__title">{step.title}</p><p className="crr-step__line">{step.line}</p></div></li>)}</ol>
 </section>;
}
export function AgreementRecord({id,onClose,onChanged,onUnavailable}:{onUnavailable:()=>void;id:string;onClose:()=>void;onChanged:()=>void}){
 const [retired,setRetired]=useState(false),failure=useRef<unknown>(null),[termView,setTermView]=useState<Row|null>(null),[evidence,setEvidence]=useState<Handoff|null>(null);
 const {t,isAr,language}=usePmText(),read=usePmLoad(async api=>{try{const value=await api.agreement(id);failure.current=null;return value;}catch(reason){failure.current=reason;throw reason;}},[id]),review=usePmLoad(api=>api.agreementReview(id),[id]),history=usePmLoad(api=>api.history('agreement',id),[id]),lists=useRecordLists(),[task,setTask]=useState<{action:AgreementAction;target?:string;label:string}|'terms'|null>(null),capture=useReturnPosition(!!task||!!termView||!!evidence),row=retired?null:read.data,can=row?.can as Record<string,boolean>|undefined;
 const retire=()=>{setRetired(true);setTask(null);setTermView(null);setEvidence(null);onUnavailable();},readView=retired?{data:null,error:t('لم تعد هذه الاتفاقية متاحة. أعد المحاولة لقراءتها.','This agreement is no longer available. Try reading it again.'),retry:async()=>{await read.retry();setRetired(false);}}:read,currentRead=(row:Row,currentReview?:AgreementReview)=>{read.setData(row);if(currentReview)review.setData(currentReview);};
 useEffect(()=>{if(!retired&&read.error&&!read.data&&pmRecordReadLost(failure.current))retire();},[retired,read.error,read.data]);
 const changed=()=>{setTask(null);setEvidence(null);void read.reload();void review.reload();void history.reload();onChanged();},open=(action:AgreementAction,label:string,target?:string)=>{capture();setTask({action,target,label});};
 if(evidence)return <HandoffEvidenceTask handoff={evidence} onClose={()=>setEvidence(null)} onSaved={changed}/>;
 if(task==='terms'&&row)return <AgreementEditor agreement={row} onUnavailable={retire} onReadCurrent={read.setData} allowed={()=>!!can?.manage||pmPendingDraftKeys('receipt:agreement-editor:terms:'+id).length>0} onClose={()=>setTask(null)} onSaved={changed}/>;
 if(task&&task!=='terms'&&row&&review.data)return <AgreementDecision agreement={row} review={review.data} onUnavailable={retire} onReadCurrent={currentRead} {...task} onClose={()=>setTask(null)} onSaved={changed}/>;
 if(termView)return <TaskPage title={t('تفاصيل الشروط','Terms details')} onClose={()=>setTermView(null)}><div className="cr-form"><PmCard title={t('تبدأ من','Starting')+' '+pmDay(termView.effective_from,language)}><dl className="agr-facts">{[
 [t('طريقة الأتعاب','Fee basis'),word(FEE_BASIS,String(termView.fee_basis),isAr)],
 [t('الأتعاب','Fee'),termView.fee_basis==='percent_of_collected'?percent(termView.fee_percent,isAr):termView.fee_basis==='fixed_monthly'?sar(termView.fee_fixed,isAr):word(FEE_BASIS,'none',isAr)],
 [t('الضريبة','VAT'),termView.vat_percent===null?t('غير محددة','Not set'):percent(termView.vat_percent,isAr)],
 [t('حد الصيانة','Repair limit'),sar(termView.repair_limit,isAr)],
 [t('المحتجز','Reserve'),sar(termView.reserve_amount,isAr)],
 [t('تحصيل الإيجار','Collect rent'),termView.can_collect_rent?t('نعم','Yes'):t('لا','No')],
 [t('توقيع العقود','Sign leases'),termView.can_sign_leases?t('نعم','Yes'):t('لا','No')],
 [t('التسويق','Market units'),termView.can_market?t('نعم','Yes'):t('لا','No')],
 [t('الحالة','Status'),word(STATUS,String(termView.status),isAr)],
 [t('اعتمدها','Approved by'),termView.status==='draft'?t('لم تُعتمد بعد','Not approved yet'):String((termView.approver as Row)?.name??'—')]
 ].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></PmCard></div></TaskPage>;
 const pendingTerms=pmPendingDraftKeys('receipt:agreement-editor:terms:'+id).length>0,pendingActions=pmPendingDraftKeys('receipt:agreement-action:'+id+':').map(key=>key.slice(('receipt:agreement-action:'+id+':').length).split(':'));
 const activate=row&&review.data&&agreementActionAvailable('activate',row,review.data)&&termsReady(row),newTerms=can?.manage&&['draft','active'].includes(String(row?.status));
 // L2.2: one next step, then every other action this person may take on the agreement, in one place.
 const send=!!row&&!!review.data&&agreementActionAvailable('send',row,review.data),sendFirst=send&&!activate&&['stale','refused'].includes(String(review.data?.hold)),termsMain=!activate&&!sendFirst&&!!newTerms&&review.data?.hold!=='open';
 const main=activate?{label:t('تفعيل الاتفاقية','Activate'),onClick:()=>open('activate',t('تفعيل الاتفاقية','Activate'))}:sendFirst?{label:t('إرسال هذه النسخة إلى الشؤون القانونية','Send this version to Legal'),onClick:()=>open('send',t('إرسال هذه النسخة إلى الشؤون القانونية','Send this version to Legal'))}:termsMain?{label:t('شروط جديدة','New terms'),onClick:()=>{capture();setTask('terms');}}:undefined;
 const live=review.data?.handoffs.filter(h=>['open','accepted'].includes(h.status)&&review.data?.can.send)??[];
 const others=row?<>{send&&!sendFirst&&<Button tone="secondary" onClick={()=>open('send',t('إرسال هذه النسخة إلى الشؤون القانونية','Send this version to Legal'))}>{t('إرسال هذه النسخة إلى الشؤون القانونية','Send this version to Legal')}</Button>}{live.map(h=><span key={h.id} data-standard-row={h.id}><Button tone="secondary" onClick={()=>open('withdraw',t('سحب الإحالة','Withdraw'),h.id)}>{t('سحب الإحالة من الشؤون القانونية','Withdraw from Legal')} · {t('النسخة','version')} <bdi>{h.source_version}</bdi></Button></span>)}{newTerms&&!termsMain&&<Button tone="secondary" onClick={()=>{capture();setTask('terms');}}>{t('شروط جديدة','New terms')}</Button>}{can?.manage&&row.status==='draft'&&<Button tone="secondary" onClick={()=>open('cancel',t('إلغاء مسودة الاتفاقية','Cancel the draft'))}>{t('إلغاء المسودة','Cancel the draft')}</Button>}{can?.approve&&row.status==='active'&&<Button tone="secondary" onClick={()=>open('end',t('إنهاء الاتفاقية','End agreement'))}>{t('إنهاء','End')}</Button>}</>:null;
 const next=row?agreementNext(row,review.data,t):null,stage=row?agreementStage(row,review.data,t):null,terms=row?currentTerms(row):null;
 return <TaskPage title={row?String(row.number):t('الاتفاقية','Agreement')} onClose={onClose} primary={main}>
 <div className="pm-standard"><ReadState read={readView}>{row&&<>{pendingTerms&&<Button tone="secondary" onClick={()=>{capture();setTask('terms');}}>{t('التحقق من الشروط السابقة','Check the earlier terms')}</Button>}{pendingActions.map(([action,target])=><Button key={action+':'+target} tone="secondary" onClick={()=>open(action as AgreementAction,t('التحقق من الإجراء السابق','Check the earlier action'),target||undefined)}>{t('التحقق من الإجراء السابق','Check the earlier action')}</Button>)}
 {/* The agreement at a glance, like the contract request record: who, where it stands, the numbers (owner feedback 6 Dec 2026). */}
 <header className="crr-head agr-head">
  <div className="crr-head__who"><p className="crr-head__owner">{String((row.owner as Row)?.name??'—')}</p>
   <div className="pm-standard__identity"><StatusChip tone={agreementTone(row.status)}>{word(AGREEMENT_STATUS,String(row.status),isAr)}</StatusChip><span>{t('النسخة','Version')} <bdi>{String(row.version??review.data?.version??'—')}</bdi></span><Button tone="quiet" icon={<RefreshCw aria-hidden="true"/>} busy={read.loading||review.loading} onClick={()=>{void read.reload();void review.reload();void history.reload();}}>{t('تحديث','Refresh')}</Button></div></div>
  <dl className="crr-stats">
   <div><dt>{t('الوحدات','Units')}</dt><dd><bdi>{String((row.units as Row[]).length)}</bdi></dd></div>
   <div><dt>{t('تبدأ','Starts')}</dt><dd>{pmDay(row.starts_on,language)}</dd></div>
   {/* An ended agreement says when it ended, not its planned end (hand test 7 Dec 2026). */}
   {row.status==='ended'?<div><dt>{t('انتهت في','Ended on')}</dt><dd>{pmDay(row.ended_at??(history.data??[]).find(e=>e.action==='agreement_ended')?.at,language)}</dd></div>:<div><dt>{t('تنتهي','Ends')}</dt><dd>{row.ends_on?pmDay(row.ends_on,language):t('مفتوحة','Open-ended')}</dd></div>}
   <div><dt>{t('الأتعاب','Fee')}</dt><dd>{terms?<bdi>{terms.fee_basis==='percent_of_collected'?percent(terms.fee_percent,isAr):terms.fee_basis==='fixed_monthly'?sar(terms.fee_fixed,isAr):word(FEE_BASIS,'none',isAr)}</bdi>:'—'}</dd></div>
  </dl>
 </header>
 <div className="crr-body"><div className="crr-main">
 {next&&<section className="pm-standard__card pm-standard__card--next" aria-labelledby={'pm-agreement-next-'+id}><div className="pm-standard__head"><h2 id={'pm-agreement-next-'+id}>{t('الخطوة التالية','Next step')}</h2></div><p className="pm-standard__next-title">{next.title}</p><p className="pm-standard__next-why">{next.why}</p>{(send&&!sendFirst)||live.length||(newTerms&&!termsMain)||(can?.manage&&row.status==='draft')||(can?.approve&&row.status==='active')?<div className="pm-standard__actions">{others}</div>:null}</section>}
 {stage&&<AgreementProgress row={row} review={review.data} history={history.data} stage={stage}/>}
 {/* The terms in force as a compact fact grid; every dated version stays in «Terms» below. */}
 <PmCard title={t('تفاصيل الاتفاقية','Agreement details')}>
  {terms?<dl className="agr-facts">{([
   [t('طريقة الأتعاب','Fee basis'),word(FEE_BASIS,String(terms.fee_basis),isAr)],
   [t('الأتعاب','Fee'),terms.fee_basis==='percent_of_collected'?percent(terms.fee_percent,isAr):terms.fee_basis==='fixed_monthly'?sar(terms.fee_fixed,isAr):word(FEE_BASIS,'none',isAr)],
   [t('الضريبة','VAT'),terms.vat_percent===null||terms.vat_percent===undefined?t('غير محددة','Not set'):percent(terms.vat_percent,isAr)],
   [t('حد الصيانة','Repair limit'),sar(terms.repair_limit,isAr)],
   [t('المحتجز','Reserve'),sar(terms.reserve_amount,isAr)],
   [t('تحصيل الإيجار','Collect rent'),terms.can_collect_rent?t('نعم','Yes'):t('لا','No')],
   [t('توقيع العقود','Sign leases'),terms.can_sign_leases?t('نعم','Yes'):t('لا','No')],
   [t('التسويق','Market units'),terms.can_market?t('نعم','Yes'):t('لا','No')],
  ] as const).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>:<p className="pm-standard__note">{t('لا شروط بعد؛ أضف شروطاً تبدأ مع الاتفاقية.','No terms yet; add terms that start with the agreement.')}</p>}
  {terms&&<p className="agr-facts__from">{t('الشروط السارية من','Terms in force from')} {pmDay(terms.effective_from,language)} · {word(STATUS,String(terms.status),isAr)}</p>}
  {!!row.notes&&<p className="pm-standard__text">{String(row.notes)}</p>}{!!row.end_reason&&<p className="pm-standard__text">{t('سبب الإنهاء أو الإلغاء','End or cancellation reason')}: {String(row.end_reason)}</p>}</PmCard>
 <PmCard title={t('الشروط','Terms')}><DataList<Row & {id:string}> {...lists('terms')} onOpen={term=>{capture();setTermView(term);}} rows={(row.terms as Row[]).map(row=>({...row,id:String(row.id)}))} columns={([
 {key:'effective_from',label:t('تبدأ من','Starting'),kind:'date',primary:true,phone:'title'},
 {key:'fee',label:t('الأتعاب','Fee'),kind:'text',phone:'fact',value:row=>word(FEE_BASIS,String(row.fee_basis),isAr)+(row.fee_percent!==null&&row.fee_percent!==undefined?' '+percent(row.fee_percent,isAr):row.fee_fixed!==null&&row.fee_fixed!==undefined?' '+sar(row.fee_fixed,isAr):''),render:row=>{const amount=row.fee_percent!==null&&row.fee_percent!==undefined?percent(row.fee_percent,isAr):row.fee_fixed!==null&&row.fee_fixed!==undefined?sar(row.fee_fixed,isAr):'';return <>{word(FEE_BASIS,String(row.fee_basis),isAr)}{amount&&<> <bdi>{amount}</bdi></>}</>;}},
 {key:'vat',label:t('الضريبة','VAT'),kind:'text',phone:'fact',value:row=>row.vat_percent===null?t('غير محددة','Not set'):percent(row.vat_percent,isAr)},
 {key:'repair_limit',label:t('حد الصيانة','Repair limit'),kind:'money',phone:'fact',render:row=>sar(row.repair_limit,isAr)},
 {key:'reserve_amount',label:t('المحتجز','Reserve'),kind:'money',phone:'fact',render:row=>sar(row.reserve_amount,isAr)},
 {key:'authority',label:t('تفويض المكتب','Office authority'),kind:'text',phone:'fact',value:row=>([['can_collect_rent',t('تحصيل الإيجار','Collect rent')],['can_sign_leases',t('توقيع العقود','Sign leases')],['can_market',t('التسويق','Market units')]] as const).map(([key,label])=>label+': '+(row[key]?t('نعم','Yes'):t('لا','No'))).join(isAr?'، ':', ')},
 {key:'status',label:t('الحالة','Status'),kind:'status',phone:'chip',value:row=>({label:word(STATUS,String(row.status),isAr),tone:row.status==='approved'?'success':row.status==='draft'?'sand':'quiet'})},
 {key:'approver',label:t('اعتمدها','Approved by'),kind:'text',phone:'fact',value:row=>(row.approver as Row)?.name??'—'}] satisfies DataColumn<Row & {id:string}>[]).filter(column=>['effective_from','fee','status'].includes(column.key))} rowActions={term=>term.status==='draft'&&can?.approve?[{key:'approve',label:t('اعتماد','Approve'),onClick:()=>open('terms_approve',t('اعتماد الشروط','Approve terms'),term.id),next:true},{key:'reject',label:t('رفض','Reject'),onClick:()=>open('terms_reject',t('رفض الشروط','Reject terms'),term.id)}]:[]}/></PmCard>
 <PmCard title={t('سجل التغييرات','Change history')}><p className="pm-standard__note">{t('آخر 100 تغيير متاح في هذه القراءة.','This read includes up to the latest 100 changes.')}</p><ReadState read={history}>{(history.data??[]).length?<ol className="crr-timeline">{(history.data??[]).map((event,index)=><li key={String(event.id??index)}><span className="crr-timeline__dot" aria-hidden="true"/><div><p className="crr-timeline__what">{word(HISTORY_ACTIONS,String(event.action),isAr)}</p><p className="crr-timeline__meta">{pmMoment(event.at,language)}{(event.actor as Row)?.name?' · '+String((event.actor as Row).name):''}</p>{!!event.reason&&<p className="pm-standard__text">{String(event.reason)}</p>}</div></li>)}</ol>:<p className="pm-standard__note">{t('لا تغييرات مسجلة بعد.','No recorded changes yet.')}</p>}</ReadState></PmCard>
 </div>
 <aside className="crr-side">
 <PmCard title={t('مراجعة الشؤون القانونية','Legal review')}>
 <ReadState read={review}>{review.data&&<>{!review.data.handoffs.length&&<p className="pm-standard__note">{t('لم تُرسل إلى الشؤون القانونية. المراجعة اختيارية؛ إن أُرسلت، ينتظر التفعيل ردها على النسخة نفسها وشروطها.','Not sent to Legal. Review is optional; once sent, activation waits for its answer on that same version and its terms.')}</p>}<AgreementLegalReviews review={review.data} onEvidence={handoff=>{capture();setEvidence(handoff);}}/><p className="agr-facts__from">{t('النسخة الحالية','Current version')}: <bdi>{review.data.version}</bdi></p></>}</ReadState></PmCard>
 <PmCard title={t('الوحدات','Units')}><ul className="crr-papers agr-units">{(row.units as Row[]).map(unit=><li key={String(unit.id)}><span className="crr-papers__icon" aria-hidden="true"><Home/></span><div className="crr-papers__words"><strong><bdi>{String(unit.label??'—')}</bdi></strong><small>{((unit.owners as Row[])??[]).map(owner=>String(owner.name)+' '+String(owner.share)+'%').join(isAr?'، ':', ')||'—'}</small></div></li>)}</ul></PmCard>
 </aside></div>
 </>}</ReadState></div></TaskPage>;
}
