import {pmPendingDraftKeys,pmRecordReadLost} from './designScope';
import type {Handoff} from '@/lib/handoffs/api';
import {AgreementLegalReviews} from './AgreementLegalReviews';
import {HandoffEvidenceTask} from './HandoffEvidenceTask';
/** Management agreements retain the original dated-term, permission and Legal-review contracts. */
import {Children,useEffect,useRef,useState,type ReactNode} from 'react';
import type {AgreementReview,Row} from '@/lib/propertyManagement/api';
import {AGREEMENT_STATUS,FEE_BASIS,STATUS,HISTORY_ACTIONS,word} from '@/lib/propertyManagement/labels';
import {sar,percent} from '@/lib/commerce/format';
import {PageTop} from '@/components/ui/standard/PageTop';
import {Button} from '@/components/ui/standard/Button';
import {DataList,type DataSort,type DataColumn} from './PmDataList';
import {PmTwoLines,usePmCards} from './pmRoom';
import {ListControls} from '@/components/ui/standard/ListControls';
import {StatusChip,type StatusTone} from '@/components/ui/standard/Chips';
import {StageStrip,type StageStripStep} from '@/components/ui/standard/StageBar';
import {KeyFigures,type KeyFigureItem} from '@/components/ui/standard/KeyFigure';
import {ShortList} from '@/components/ui/standard/ShortList';
import {EmptyLine} from '@/components/ui/standard/EmptyLine';
import {toDateValue} from '@/components/ui/standard/dates';
import {icons} from '@/components/ui/standard/icons';
import {RefreshCw} from 'lucide-react';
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
import {RecordPaperCard} from './RecordPaperList';
import {PlaceCard,PlaceRefresh} from './placesParts';
function useReturnPosition(open:boolean){const position=useRef<TaskPageReturn|null>(null);useEffect(()=>{if(open||!position.current)return;const saved=position.current;let frame=0;const restore=()=>{if(restoreTaskPageReturn(saved))position.current=null;else frame=requestAnimationFrame(restore);};frame=requestAnimationFrame(restore);return()=>cancelAnimationFrame(frame);},[open]);return ()=>{position.current=captureTaskPageReturn();};}
function useRecordLists(){const [state,set]=useState<Record<string,{limit:number;sort?:DataSort}>>({});return (key:string)=>({limit:state[key]?.limit??50,sort:state[key]?.sort,onLimitChange:(limit:number)=>set(old=>({...old,[key]:{...old[key],limit}})),onSortChange:(sort:DataSort)=>set(old=>({...old,[key]:{limit:old[key]?.limit??50,sort}}))});}
function ReadState({read,children}:{read:Pick<ReturnType<typeof usePmLoad<unknown>>,'data'|'error'|'retry'>;children:ReactNode}){const {t}=usePmText();return <>{read.data&&read.error&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة؛ أعد المحاولة.',' The last read is shown; try again.')} attempt={1} onRetry={read.retry}/>}<ScreenState status={!read.data?read.error?/permission|صلاحية/i.test(read.error)?'no-access':'failed':'loading':'ready'} loading={{variant:'record-body'}} noAccess={{message:t('لا تتوفر صلاحية قراءة هذا السجل.','Permission to read this record is unavailable.')}} failed={{message:read.error,onRetry:read.retry}}>{children}</ScreenState></>;}
export default function AgreementsPage(){
 // One read of every agreement the person sees (the same read «all» always made), so each status view carries its count (L1.1, P8.2).
 // Contract requests (pm.requests.view) are one more saved view of this list, read only for a holder of that key; for
 // anyone else the page is exactly as it was.
 const {t,isAr}=usePmText(),phone=useNarrowScreen(),cards=usePmCards(),state=useListState('pm-agreements',{view:'all',extras:['record','request','requesting']}),canRequests=useHas('property','pm.requests.view'),requestsView=canRequests&&state.view==='requests',status=state.view==='all'||requestsView?'':state.view,read=usePmLoad(api=>api.agreements({}),[]),requests=usePmLoad(api=>canRequests?api.contractRequests({}):Promise.resolve(null),[canRequests]),[adding,setAdding]=useState(false),[retired,setRetired]=useState(false),selected=state.extras.record,request=state.extras.request,requesting=canRequests&&state.extras.requesting==='new',pendingCreate=pmPendingDraftKeys('receipt:agreement-editor:create').length>0,capture=useReturnPosition(adding||!!selected||!!request||requesting);
 const retryRoot=async()=>{await read.retry();setRetired(false);},readView=retired?{data:null,error:t('لم تعد قراءة الاتفاقيات متاحة. أعد المحاولة.','The agreement list is no longer available. Try again.'),retry:retryRoot}:read,retire=()=>{setRetired(true);setAdding(false);void retryRoot().catch(()=>undefined);};
 const [quick,setQuick]=useState<string[]>([]),all=read.data?.agreements??[],total=all.length,counted=(value:string)=>all.filter(row=>row.status===value).length,waiting=(row:Row)=>Number(row.pending_terms)>0;
 const rows=all.filter(row=>!status||row.status===status).filter(row=>!quick.includes('waiting')||waiting(row)).filter(row=>!state.search.trim()||[row.number,(row.owner as Row)?.name].join(' ').toLocaleLowerCase().includes(state.search.trim().toLocaleLowerCase())).map(row=>({...row,id:String(row.id)}));
 const query=state.search.trim().toLocaleLowerCase(),allRequests=requests.data?.requests??[],requestRows=allRequests.filter(row=>!query||[row.number,row.owner].join(' ').toLocaleLowerCase().includes(query));
 if(adding)return <AgreementEditor onUnavailable={retire} allowed={()=>!!read.data?.can.manage||pendingCreate} onClose={()=>setAdding(false)} onSaved={id=>{setAdding(false);state.setExtra('record',id);void read.reload();}}/>;
 if(requesting)return <ContractRequestEditor allowed={()=>!!requests.data?.can.manage} onClose={()=>state.setExtra('requesting','')} onSaved={id=>{state.setExtra('requesting','');state.setExtra('request',id);void requests.reload();}}/>;
 if(selected)return <AgreementRecord key={selected} id={selected} onUnavailable={retire} onClose={()=>state.setExtra('record','')} onChanged={()=>{void read.reload();}}/>;
 if(request)return <ContractRequestRecord key={request} id={request} onClose={()=>state.setExtra('request','')} onChanged={()=>{void requests.reload();void read.reload();}} onOpenAgreement={agreement=>{state.setExtra('request','');state.setExtra('record',agreement);}}/>;
 const canAdd=!retired&&!!read.data?.can.manage,start=()=>{capture();setAdding(true);},none=!!read.data&&!retired&&total===0;
 const canRequest=!!requests.data?.can.manage,startRequest=()=>{capture();state.setExtra('requesting','new');},noRequests=!!requests.data&&allRequests.length===0;
 // S1: with no agreement at all, the empty state's own «اتفاقية جديدة» is the one main button.
 // P1.2: in the requests view «طلب تعاقد جديد» is the one main button and «اتفاقية جديدة» a secondary one; in every agreement view the other way round.
 const addButton=requestsView?canRequest&&!noRequests?<Button tone="main" icon={<icons.plus/>} fullWidth={phone} onClick={startRequest}>{t('طلب تعاقد جديد','New contract request')}</Button>:undefined:canAdd&&!none?<Button tone="main" icon={<icons.plus/>} fullWidth={phone} onClick={start}>{t('اتفاقية جديدة','New agreement')}</Button>:undefined;
 const otherAdd=requestsView?canAdd?<Button tone="secondary" icon={<icons.plus/>} onClick={start}>{t('اتفاقية جديدة','New agreement')}</Button>:undefined:canRequest?<Button tone="secondary" icon={<icons.plus/>} onClick={startRequest}>{t('طلب تعاقد جديد','New contract request')}</Button>:undefined;
 const tools=read.data||retired?<div className="pm-standard__top-tools"><Button tone="quiet" icon={<RefreshCw aria-hidden="true"/>} busy={read.loading&&!!read.data||requests.loading&&!!requests.data} onClick={()=>{void readView.retry().catch(()=>undefined);if(canRequests)void requests.reload();}}>{t('تحديث','Refresh')}</Button>{otherAdd}{!phone&&addButton}</div>:undefined;
 const agreementsEmpty=<EmptyState message={canAdd?t('ستظهر هنا اتفاقيات الإدارة مع الملاك. ابدأ باتفاقية جديدة.','Management agreements with owners will appear here. Start with a new agreement.'):t('ستظهر هنا اتفاقيات الإدارة مع الملاك.','Management agreements with owners will appear here.')} action={canAdd?{label:t('اتفاقية جديدة','New agreement'),icon:<icons.plus/>,onClick:start}:undefined}/>;
 return <section className="pm-standard"><PageTop phone={phone} title={t('اتفاقيات الإدارة','Management agreements')} count={read.data&&!retired?total:undefined} subtitle={t('ما يتفق عليه المكتب مع كل مالك: الوحدات، والأتعاب، وما يحق للمكتب فعله. لكل وحدة اتفاقية سارية واحدة.','What the office agrees with each owner: the units, the fee and what the office may do. Each unit has one active agreement at a time.')} action={tools}/>{phone&&tools}
 <ReadState read={readView}>{none&&!canRequests?agreementsEmpty:<>
 <ListControls views={[{key:'all',label:t('كل الاتفاقيات','All agreements'),count:total},...Object.keys(AGREEMENT_STATUS).map(value=>({key:value,label:word(AGREEMENT_STATUS,value,isAr),count:counted(value)})),...(canRequests?[{key:'requests',label:t('طلبات التعاقد','Contract requests'),count:allRequests.length}]:[])]} activeView={state.view} onViewChange={state.setView} search={state.search} onSearchChange={state.setSearch} quickFilters={requestsView?[]:[{key:'waiting',label:t('شروط بانتظار الاعتماد','Terms waiting for approval')+' · '+all.filter(waiting).length}]} activeFilters={requestsView?[]:quick} onActiveFiltersChange={setQuick} resultCount={requestsView?requestRows.length:rows.length} onClearFilters={()=>{state.setSearch('');state.setView('all');setQuick([]);}} searchLabel={requestsView?t('ابحث برقم الطلب أو المالك','Search by request number or owner'):t('ابحث برقم الاتفاقية أو المالك','Search by agreement number or owner')}/>
 {requestsView?<ReadState read={requests}>{noRequests?<EmptyState message={canRequest?t('ستظهر هنا طلبات التعاقد مع ملاك ليسوا في النظام بعد. ابدأ بطلب تعاقد جديد.','Contract requests with owners not in the system yet will appear here. Start with a new contract request.'):t('ستظهر هنا طلبات التعاقد مع ملاك ليسوا في النظام بعد.','Contract requests with owners not in the system yet will appear here.')} action={canRequest?{label:t('طلب تعاقد جديد','New contract request'),icon:<icons.plus/>,onClick:startRequest}:undefined}/>
 :<ContractRequestList rows={requestRows} filtered={!!query} onOpen={id=>{capture();state.setExtra('request',id);}} limit={state.limit||50} onLimitChange={state.setLimit} sort={state.sort} onSortChange={state.setSort} resetKey={'requests'+state.search}/>}</ReadState>:none?agreementsEmpty:<>
 {pendingCreate&&<Button tone="secondary" onClick={start}>{t('التحقق من مسودة الاتفاقية السابقة','Check the earlier agreement draft')}</Button>}<div className="pm-room__fit"><DataList<Row & {id:string}> rows={rows} filtered={!!state.search.trim()||!!status||quick.length>0} empty={{text:t('لا توجد اتفاقيات في هذا العرض.','There are no agreements in this view.')}} limit={state.limit||50} onLimitChange={state.setLimit} sort={state.sort} onSortChange={state.setSort} resetKey={status+state.search+quick.join()} onOpen={row=>{capture();state.setExtra('record',row.id);}} columns={[
 // A computer's page beside the side menu has no room for eight columns: the version stands under the number and the
 // waiting terms under the status, as second lines (P13.S5.1). Cards keep their own facts.
 {key:'number',label:t('الاتفاقية','Agreement'),kind:'text',primary:true,phone:'title',render:row=>cards?String(row.number??'—'):<PmTwoLines second={row.version?t('النسخة','Version')+' '+String(row.version):''}>{String(row.number??'—')}</PmTwoLines>},
 {key:'owner',label:t('المالك','Owner'),kind:'text',value:row=>(row.owner as Row)?.name,phone:'fact'},
 {key:'units',label:t('الوحدات','Units'),kind:'number',phone:'fact'},
 {key:'starts_on',label:t('تبدأ','Starts'),kind:'date',phone:'fact'},
 {key:'ends_on',label:t('تنتهي','Ends'),kind:'date',phone:'fact',render:row=>row.ends_on?pmDay(row.ends_on,isAr?'ar':'en'):t('مفتوحة','Open-ended')},
 {key:'status',label:t('الحالة','Status'),kind:'status',phone:'chip',value:row=>({label:word(AGREEMENT_STATUS,String(row.status),isAr),tone:agreementTone(row.status)}),...(cards?{}:{render:(row:Row)=><PmTwoLines second={waiting(row)?t('شروط بانتظار الاعتماد','Terms waiting for approval')+': '+String(row.pending_terms):''}><StatusChip tone={agreementTone(row.status)}>{word(AGREEMENT_STATUS,String(row.status),isAr)}</StatusChip></PmTwoLines>})},
 ...(cards?[{key:'pending_terms',label:t('شروط بانتظار الاعتماد','Terms waiting for approval'),kind:'number' as const,phone:'fact' as const,render:(row:Row)=>Number(row.pending_terms)?<bdi>{String(row.pending_terms)}</bdi>:'—'}]:[])]}/></div></>}</>}</ReadState>{phone&&addButton&&<><div className="pm-standard__bottom-space" aria-hidden/><div className="standard-frame__bottom"><div className="standard-frame__phone-action">{addButton}</div></div></>}</section>;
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
export function AgreementRecord({id,onClose,onChanged,onUnavailable}:{onUnavailable:()=>void;id:string;onClose:()=>void;onChanged:()=>void}){
 const [retired,setRetired]=useState(false),failure=useRef<unknown>(null),[termView,setTermView]=useState<Row|null>(null),[evidence,setEvidence]=useState<Handoff|null>(null);
 const {t,isAr,language}=usePmText(),read=usePmLoad(async api=>{try{const value=await api.agreement(id);failure.current=null;return value;}catch(reason){failure.current=reason;throw reason;}},[id]),review=usePmLoad(api=>api.agreementReview(id),[id]),history=usePmLoad(api=>api.history('agreement',id),[id]),lists=useRecordLists(),[task,setTask]=useState<{action:AgreementAction;target?:string;label:string}|'terms'|null>(null),capture=useReturnPosition(!!task||!!termView||!!evidence),row=retired?null:read.data,can=row?.can as Record<string,boolean>|undefined;
 const retire=()=>{setRetired(true);setTask(null);setTermView(null);setEvidence(null);onUnavailable();},readView=retired?{data:null,error:t('لم تعد هذه الاتفاقية متاحة. أعد المحاولة لقراءتها.','This agreement is no longer available. Try reading it again.'),retry:async()=>{await read.retry();setRetired(false);}}:read,currentRead=(row:Row,currentReview?:AgreementReview)=>{read.setData(row);if(currentReview)review.setData(currentReview);};
 useEffect(()=>{if(!retired&&read.error&&!read.data&&pmRecordReadLost(failure.current))retire();},[retired,read.error,read.data]);
 const changed=()=>{setTask(null);setEvidence(null);void read.reload();void review.reload();void history.reload();onChanged();},open=(action:AgreementAction,label:string,target?:string)=>{capture();setTask({action,target,label});};
 if(evidence)return <HandoffEvidenceTask handoff={evidence} onClose={()=>setEvidence(null)} onSaved={changed}/>;
 if(task==='terms'&&row)return <AgreementEditor agreement={row} onUnavailable={retire} onReadCurrent={read.setData} allowed={()=>!!can?.manage||pmPendingDraftKeys('receipt:agreement-editor:terms:'+id).length>0} onClose={()=>setTask(null)} onSaved={changed}/>;
 if(task&&task!=='terms'&&row&&review.data)return <AgreementDecision agreement={row} review={review.data} onUnavailable={retire} onReadCurrent={currentRead} {...task} onClose={()=>setTask(null)} onSaved={changed}/>;
 if(termView)return <TaskPage title={t('تفاصيل الشروط','Terms details')} onClose={()=>setTermView(null)}><PmCard title={pmDay(termView.effective_from,language)}><dl className="pm-standard__form">{[
 [t('طريقة الأتعاب','Fee basis'),word(FEE_BASIS,String(termView.fee_basis),isAr)],
 [t('الأتعاب','Fee'),termView.fee_basis==='percent_of_collected'?percent(termView.fee_percent,isAr):termView.fee_basis==='fixed_monthly'?sar(termView.fee_fixed,isAr):word(FEE_BASIS,'none',isAr)],
 [t('الضريبة','VAT'),termView.vat_percent===null?t('غير محددة','Not set'):percent(termView.vat_percent,isAr)],
 [t('حد الصيانة','Repair limit'),sar(termView.repair_limit,isAr)],
 [t('المحتجز','Reserve'),sar(termView.reserve_amount,isAr)],
 [t('تحصيل الإيجار','Collect rent'),termView.can_collect_rent?t('نعم','Yes'):t('لا','No')],
 [t('توقيع العقود','Sign leases'),termView.can_sign_leases?t('نعم','Yes'):t('لا','No')],
 [t('التسويق','Market units'),termView.can_market?t('نعم','Yes'):t('لا','No')],
 [t('الحالة','Status'),word(STATUS,String(termView.status),isAr)],
 [t('اعتمدها','Approved by'),String((termView.approver as Row)?.name??'—')]
 ].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></PmCard></TaskPage>;
 const pendingTerms=pmPendingDraftKeys('receipt:agreement-editor:terms:'+id).length>0,pendingActions=pmPendingDraftKeys('receipt:agreement-action:'+id+':').map(key=>key.slice(('receipt:agreement-action:'+id+':').length).split(':'));
 const activate=row&&review.data&&agreementActionAvailable('activate',row,review.data)&&termsReady(row),newTerms=can?.manage&&['draft','active'].includes(String(row?.status));
 // L2.2: one next step, then every other action this person may take on the agreement, in one place.
 const send=!!row&&!!review.data&&agreementActionAvailable('send',row,review.data),sendFirst=send&&!activate&&['stale','refused'].includes(String(review.data?.hold)),termsMain=!activate&&!sendFirst&&!!newTerms&&review.data?.hold!=='open';
 const main=activate?{label:t('تفعيل الاتفاقية','Activate'),onClick:()=>open('activate',t('تفعيل الاتفاقية','Activate'))}:sendFirst?{label:t('إرسال هذه النسخة إلى الشؤون القانونية','Send this version to Legal'),onClick:()=>open('send',t('إرسال هذه النسخة إلى الشؤون القانونية','Send this version to Legal'))}:termsMain?{label:t('شروط جديدة','New terms'),onClick:()=>{capture();setTask('terms');}}:undefined;
 const live=review.data?.handoffs.filter(h=>['open','accepted'].includes(h.status)&&review.data?.can.send)??[];
 const next=row?agreementNext(row,review.data,t):null,stage=row?agreementStage(row,review.data,t):null,status=String(row?.status??'');
 const refresh=<PlaceRefresh busy={read.loading||review.loading} onClick={()=>{void read.reload();void review.reload();void history.reload();}}/>;
 // P13.S4.6: each action sits on the stage it belongs to, in the one stages box; the main one stays in the header.
 const termsButton=newTerms&&!termsMain?<Button tone="secondary" onClick={()=>{capture();setTask('terms');}}>{t('شروط جديدة','New terms')}</Button>:null;
 const sendButton=send&&!sendFirst?<Button tone="secondary" onClick={()=>open('send',t('إرسال هذه النسخة إلى الشؤون القانونية','Send this version to Legal'))}>{t('إرسال هذه النسخة إلى الشؤون القانونية','Send this version to Legal')}</Button>:null;
 const withdrawButtons=live.map(h=><span key={h.id} data-standard-row={h.id}><Button tone="secondary" onClick={()=>open('withdraw',t('سحب الإحالة','Withdraw'),h.id)}>{t('سحب الإحالة','Withdraw')} · <bdi>{h.source_version}</bdi></Button></span>);
 const cancelButton=can?.manage&&status==='draft'?<Button tone="secondary" onClick={()=>open('cancel',t('إلغاء مسودة الاتفاقية','Cancel the draft'))}>{t('إلغاء المسودة','Cancel the draft')}</Button>:null;
 const endButton=can?.approve&&status==='active'?<Button tone="secondary" onClick={()=>open('end',t('إنهاء الاتفاقية','End agreement'))}>{t('إنهاء','End')}</Button>:null;
 const actions=(...buttons:ReactNode[])=>buttons.some(Boolean)?<div className="pm-standard__actions">{Children.toArray(buttons)}</div>:undefined;
 const stages:StageStripStep[]=stage&&!stage.chip?[
  {key:'draft',name:stage.steps[0]!,action:status==='draft'?actions(termsButton,cancelButton):undefined},
  {key:'legal',name:stage.steps[1]!,status:stage.caption,action:actions(sendButton,...withdrawButtons)},
  {key:'active',name:stage.steps[2]!,action:status==='active'?actions(termsButton):undefined},
  {key:'ended',name:stage.steps[3]!,action:actions(endButton)}]:[];
 // A cancelled draft has no stages box: the header's status tag says where it stands, and any action left stays under the next step.
 const loose=stage?.chip?actions(sendButton,...withdrawButtons,termsButton,cancelButton,endButton):undefined;
 const units=((row?.units as Row[]|undefined)??[]).map((unit):Row&{id:string}=>({...unit,id:String(unit.id)})),terms=((row?.terms as Row[]|undefined)??[]).map((term):Row&{id:string}=>({...term,id:String(term.id)})),handoffs=!!review.data?.handoffs.length;
 const fee=(term:Row)=>word(FEE_BASIS,String(term.fee_basis),isAr)+(term.fee_percent!==null&&term.fee_percent!==undefined?' '+percent(term.fee_percent,isAr):term.fee_fixed!==null&&term.fee_fixed!==undefined?' '+sar(term.fee_fixed,isAr):'');
 // P13.K1 boxes: the dates, and what the office may do today under the terms in force (the latest approved terms that have started, while the agreement is active).
 const today=toDateValue(new Date()),inForce=status==='active'?terms.filter(term=>term.status==='approved'&&String(term.effective_from??'').slice(0,10)<=today).sort((a,b)=>String(b.effective_from).localeCompare(String(a.effective_from)))[0]:undefined;
 const powers=inForce?([['can_collect_rent',t('التحصيل','Rent')],['can_sign_leases',t('العقود','Leases')],['can_market',t('التسويق','Marketing')]] as const).filter(([key])=>inForce[key]).map(([,label])=>label):[];
 const notInForce=status==='active'?t('لا شروط سارية','No terms in force'):t('الاتفاقية ليست سارية','Not in force');
 const figures:KeyFigureItem[]=row?[
  {key:'starts',label:t('تبدأ','Starts'),...dayFigure(row.starts_on,language)},
  {key:'ends',label:t('تنتهي','Ends'),...(row.ends_on?dayFigure(row.ends_on,language):{value:t('مفتوحة','Open-ended')})},
  {key:'fee',label:t('الأتعاب الآن','Fee now'),value:inForce?fee(inForce):undefined,hint:inForce?(inForce.vat_percent===null?t('الضريبة غير محددة','VAT not set'):t('الضريبة','VAT')+' '+percent(inForce.vat_percent,isAr)):notInForce,kind:'text'},
  {key:'authority',label:t('تفويض المكتب الآن','Office authority now'),value:inForce?(powers.length?powers.join(' · '):t('لا تفويض','None')):undefined,hint:inForce?t('من شروط','Terms of')+' '+dayText(inForce.effective_from,language):notInForce,kind:'text'}]:[];
 // P13.S1.1/S1.5 (TaskPage header row): the kind beside the number and the agreement's status as its tag; the version stays in the details card.
 return <TaskPage title={row?String(row.number):t('الاتفاقية','Agreement')} kind={t('اتفاقية إدارة','Management agreement')} tags={row?[{key:'status',label:word(AGREEMENT_STATUS,status,isAr),tone:agreementTone(row.status)}]:[]} onClose={onClose} primary={main}>
 <div className="pm-standard"><ReadState read={readView}>{row&&<div className="pm-record">{pendingTerms&&<Button tone="secondary" onClick={()=>{capture();setTask('terms');}}>{t('التحقق من الشروط السابقة','Check the earlier terms')}</Button>}{pendingActions.map(([action,target])=><Button key={action+':'+target} tone="secondary" onClick={()=>open(action as AgreementAction,t('التحقق من الإجراء السابق','Check the earlier action'),target||undefined)}>{t('التحقق من الإجراء السابق','Check the earlier action')}</Button>)}
 <KeyFigures label={t('أرقام الاتفاقية','Agreement figures')} items={figures}/>
 <div className="pm-record__cols"><div className="pm-record__col">
 {next&&<section className="pm-standard__card pm-standard__card--next" aria-labelledby={'pm-agreement-next-'+id}><div className="pm-standard__head"><h2 id={'pm-agreement-next-'+id}>{t('الخطوة التالية','Next step')}</h2>{refresh}</div><p className="pm-standard__next-title">{next.title}</p><p className="pm-standard__next-why">{next.why}</p>
  {stages.length?<StageStrip compact label={t('مراحل الاتفاقية','Agreement stages')} steps={stages} current={stage!.current}/>:loose}</section>}
 <PmCard title={t('الشروط','Terms')}><DataList<Row & {id:string}> {...lists('terms')} onOpen={term=>{capture();setTermView(term);}} rows={terms} columns={([
 {key:'effective_from',label:t('تبدأ من','Starting'),kind:'date',primary:true,phone:'title'},
 {key:'fee',label:t('الأتعاب','Fee'),kind:'text',phone:'fact',value:fee},
 {key:'vat',label:t('الضريبة','VAT'),kind:'text',phone:'fact',value:row=>row.vat_percent===null?t('غير محددة','Not set'):percent(row.vat_percent,isAr)},
 {key:'repair_limit',label:t('حد الصيانة','Repair limit'),kind:'money',phone:'fact',render:row=>sar(row.repair_limit,isAr)},
 {key:'reserve_amount',label:t('المحتجز','Reserve'),kind:'money',phone:'fact',render:row=>sar(row.reserve_amount,isAr)},
 {key:'authority',label:t('تفويض المكتب','Office authority'),kind:'text',phone:'fact',value:row=>([['can_collect_rent',t('تحصيل الإيجار','Collect rent')],['can_sign_leases',t('توقيع العقود','Sign leases')],['can_market',t('التسويق','Market units')]] as const).map(([key,label])=>label+': '+(row[key]?t('نعم','Yes'):t('لا','No'))).join(isAr?'، ':', ')},
 {key:'status',label:t('الحالة','Status'),kind:'status',phone:'chip',value:row=>({label:word(STATUS,String(row.status),isAr),tone:row.status==='approved'?'success':row.status==='draft'?'sand':'quiet'})},
 {key:'approver',label:t('اعتمدها','Approved by'),kind:'text',phone:'fact',value:row=>(row.approver as Row)?.name??'—'}] satisfies DataColumn<Row & {id:string}>[]).filter(column=>['effective_from','fee','status'].includes(column.key))} rowActions={term=>term.status==='draft'&&can?.approve?[{key:'approve',label:t('اعتماد','Approve'),onClick:()=>open('terms_approve',t('اعتماد الشروط','Approve terms'),term.id),next:true},{key:'reject',label:t('رفض','Reject'),onClick:()=>open('terms_reject',t('رفض الشروط','Reject terms'),term.id)}]:[]}/></PmCard>
 <PmCard title={t('الوحدات','Units')}><DataList<Row & {id:string}> {...lists('units')} rows={units} columns={[{key:'label',label:t('الوحدة','Unit'),kind:'text',primary:true,phone:'title'},{key:'owners',label:t('الملاك وحصصهم','Owners and shares'),kind:'text',phone:'fact',value:row=>(row.owners as Row[]).map(owner=>String(owner.name)+' '+String(owner.share)+'%').join(isAr?'، ':', ')}]}/></PmCard>
 {/* Once Legal has handoffs, its table needs the main column's width (RV-D1); until then it is one line in the side column. */}
 {handoffs&&<LegalReviewCard review={review} row={row} onEvidence={handoff=>{capture();setEvidence(handoff);}}/>}
 </div><div className="pm-record__col">
 <PlaceCard title={t('تفاصيل الاتفاقية','Agreement details')}><dl className="pm-standard__grid"><div><dt>{t('المالك','Owner')}</dt><dd>{String((row.owner as Row)?.name??'—')}</dd></div><div><dt>{t('النسخة','Version')}</dt><dd><bdi>{String(row.version??'—')}</bdi></dd></div></dl>{!!row.notes&&<p className="pm-standard__text">{String(row.notes)}</p>}{!!row.end_reason&&<p className="pm-standard__text">{t('سبب الإنهاء أو الإلغاء','End or cancellation reason')}: {String(row.end_reason)}</p>}</PlaceCard>
 {!handoffs&&<LegalReviewCard review={review} row={row} onEvidence={handoff=>{capture();setEvidence(handoff);}}/>}
 <RecordPaperCard entity="agreement" id={id}/>
 <PlaceCard title={t('سجل التغييرات','Change history')} help={<p>{t('آخر 100 تغيير متاح في هذه القراءة.','This read includes up to the latest 100 changes.')}</p>}><ReadState read={history}><ShortList<Row & {id:string}> label={t('سجل التغييرات','Change history')} items={(history.data??[]).map((row,index)=>({...row,id:String(row.id??index)}))} itemKey={row=>row.id}
  empty={<EmptyLine message={t('لا تغييرات في هذه القراءة.','No changes in this read.')}/>}
  renderItem={row=><span className="pm-places__line"><span className="pm-places__line-name">{word(HISTORY_ACTIONS,String(row.action),isAr)}</span><span className="pm-places__line-meta">{pmMoment(row.at,language)} · {String((row.actor as Row)?.name??'—')}{row.reason?<> · {String(row.reason)}</>:null}</span></span>}/></ReadState></PlaceCard>
 </div></div></div>}</ReadState></div></TaskPage>;
}
/** Legal review: one line while nothing was sent; its handoffs table once something was. The version shows here only when it differs from the agreement's own (P13.S2). */
function LegalReviewCard({review,row,onEvidence}:{review:ReturnType<typeof usePmLoad<AgreementReview>>;row:Row;onEvidence:(handoff:Handoff)=>void}){
 const {t}=usePmText();
 return <PmCard title={t('مراجعة الشؤون القانونية','Legal review')}><ReadState read={review}>{review.data&&<>{!review.data.handoffs.length&&<p>{t('لم تُرسل إلى الشؤون القانونية. المراجعة اختيارية؛ إن أُرسلت، ينتظر التفعيل ردها على النسخة نفسها وشروطها.','Not sent to Legal. Review is optional; once sent, activation waits for its answer on that same version and its terms.')}</p>}<AgreementLegalReviews review={review.data} onEvidence={onEvidence}/>{String(review.data.version)!==String(row.version??'')&&<p>{t('النسخة الحالية','Current version')}: <bdi>{review.data.version}</bdi></p>}</>}</ReadState></PmCard>;
}
/** A day in a sentence without its weekday, «1 يناير», with the year when it is not this year (BW-P13P-02). */
function dayText(day:unknown,language:'ar'|'en'):string{const full=pmDay(day,language),parts=full.split(' ');return full!=='—'&&parts.length>=3?parts.slice(1).join(' '):full;}
/** A day as a box value, «15 نوفمبر», with its weekday and year as the hint (KeyFigure: keep dates short on a phone). */
function dayFigure(day:unknown,language:'ar'|'en'):{value:string|undefined;hint?:string}{
 const full=pmDay(day,language);if(full==='—')return {value:undefined};
 const parts=full.split(' ');return parts.length>=3?{value:parts.slice(1,3).join(' '),hint:[...parts.slice(3),parts[0]].join(' · ')}:{value:full};
}
