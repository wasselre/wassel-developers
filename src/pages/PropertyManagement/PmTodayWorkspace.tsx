import {ArrowLeft,ArrowRight,RefreshCw} from 'lucide-react';
import {StatusChip} from '@/components/ui/standard/Chips';
import {Num} from '@/components/ui/standard/Num';
/** The original read-only Today feed and separately scoped assigned work. */
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {Link,useNavigate} from 'react-router-dom';
import type {Row} from '@/lib/propertyManagement/api';
import {EJAR_STATE,ENQUIRY_STATUS,REQUEST_STATUS,URGENCY,word} from '@/lib/propertyManagement/labels';
import {PageTop} from '@/components/ui/standard/PageTop';
import {Button} from '@/components/ui/standard/Button';
import {Tabs} from '@/components/ui/standard/Tabs';
import {DataList,type DataColumn} from '@/components/ui/standard/DataList';
import {ListControls} from '@/components/ui/standard/ListControls';
import {ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {useListState} from '@/components/ui/standard/useListState';
import {useNarrowScreen} from '@/components/ui/standard/responsive';
import {TaskPage,captureTaskPageReturn,restoreTaskPageReturn,type TaskPageReturn} from '@/components/ui/standard/TaskPage';
import {pmRecordReadLost} from './designScope';
import {usePmLoad} from './parts';
import {PmCard,pmDay,pmMoment,usePmText} from './standardPm';
import {PmRepairRecord} from './PmRepairRecord';
import {ContractRequestsReady} from './ContractRequests';
import {TodayAgreementsWaiting,TodayContractRequests} from './placesToday';
import {usePlaceOpen} from './placeLinks';
import {useCanAccessPage} from '@/hooks/usePermission';
import {MoneyToday} from './money/MoneyToday';
import {useHas} from '@/lib/access/useAccess';
import {leaseHref} from './lease/links';
type Feed='leases_ending'|'move_outs_open'|'ejar'|'agreements_ending'|'enquiries_due'|'viewings_today'|'repairs'|'promises_due';
type DisplayRow=Row&{id:string};
/** A feed brings its own search only when it is long enough to need one (L6.1: a short list is read at a glance). */
const SEARCH_FROM=5;
const FEEDS:Feed[]=['leases_ending','move_outs_open','ejar','repairs','enquiries_due','viewings_today','agreements_ending'];
const TITLES:Record<Feed,[string,string]>={leases_ending:['عقود تنتهي قريباً','Leases ending soon'],move_outs_open:['خروج لم يكتمل','Move-outs not finished'],ejar:['إيجار','Ejar'],agreements_ending:['اتفاقيات تنتهي قريباً','Agreements ending soon'],enquiries_due:['استفسارات حان موعدها','Enquiries due'],viewings_today:['معاينات اليوم','Viewings today'],repairs:['صيانة تحتاج إلى متابعة','Repairs needing attention'],promises_due:['وعود سداد حلّت','Promises due']};
function ModuleLink({section,label}:{section:string;label:string}){const {isAr}=usePmText(),Arrow=isAr?ArrowLeft:ArrowRight;return <Link className="standard-button standard-button--quiet" to={'/property-management/'+section}><span className="standard-button__content"><span>{label}</span><Arrow size={20} aria-hidden="true"/></span></Link>;}
function TodayFeed({kind,rows}:{kind:Feed;rows:Row[]}){
 const {t,isAr,language}=usePmText(),state=useListState('pm-today-'+kind,{}),query=state.search.trim().toLocaleLowerCase(),data=rows.map((row,index):DisplayRow=>({...row,id:String(row.id??row.lease_id??index)})),filtered=data.filter(row=>!query||[row.number,row.title,row.name,row.unit,row.lease_id].join(' ').toLocaleLowerCase().includes(query)),section=kind==='ejar'?'leasing?pm-leasing-view=ejar':kind==='agreements_ending'?'':kind==='repairs'?'maintenance':kind==='promises_due'?'rent':'leasing',link=kind==='ejar'?t('خطوات إيجار','Ejar steps'):section==='maintenance'?t('كل الصيانة','All repairs'):section==='rent'?t('افتح التحصيل','Open Collections'):t('افتح التأجير','Open Leasing');
 // Places (2026-12-06): an agreement ending soon opens over Today (the Agreements section left the bar); an Ejar row opens its lease.
 const open=usePlaceOpen(),navigate=useNavigate(),canAgreements=useCanAccessPage('pm_agreements'),onOpen=kind==='agreements_ending'&&canAgreements?(row:DisplayRow)=>open('pm-agreements-x-record',row.id):kind==='ejar'?(row:DisplayRow)=>navigate(leaseHref(String(row.lease_id)),{state:{from:window.location.pathname+window.location.search}}):undefined;
 const columns:DataColumn<DisplayRow>[]=[{key:'name',label:t('السجل','Record'),kind:'text',primary:true,phone:'title',value:row=>kind==='promises_due'?t('وعد سداد','Payment promise')+' · '+pmDay(row.promised_on,language):row.number??row.title??row.name??row.unit??'—'}];
 if(!['agreements_ending','promises_due'].includes(kind))columns.push({key:'unit',label:t('الوحدة','Unit'),kind:'text',phone:'fact',value:row=>row.unit??'—'});
 if(['leases_ending','agreements_ending','move_outs_open','promises_due'].includes(kind))columns.push({key:'day',label:kind==='move_outs_open'?t('انتهى في','Ended on'):kind==='promises_due'?t('التاريخ الموعود','Promised on'):t('ينتهي في','Ends on'),kind:'date',phone:'fact',render:row=>pmDay(kind==='move_outs_open'?row.ended_on:kind==='promises_due'?row.promised_on:row.ends_on,language)});
 if(kind==='enquiries_due'||kind==='viewings_today')columns.push({key:'at',label:t('الموعد','When'),kind:'date',phone:'fact',render:row=>pmMoment(kind==='enquiries_due'?row.next_step_at:row.at,language)});
 if(kind==='enquiries_due')columns.push({key:'status',label:t('الحالة','Status'),kind:'text',phone:'fact',render:row=>word(ENQUIRY_STATUS,String(row.status),isAr)});
 if(kind==='move_outs_open')columns.push({key:'missing',label:t('ما ينقص','Still needed'),kind:'text',phone:'fact',value:row=>row.moved_out?t('فحص التسليم','Move-out inspection'):t('تسليم المفاتيح','Key return')});
 if(kind==='ejar'){columns.push({key:'status',label:t('الحالة','Status'),kind:'text',phone:'fact',value:row=>{const status=row.status as Row|null;return [row.missing_number?t('رقم العقد ناقص','Contract number missing'):'',status?.state&&status.state!=='none'?word(EJAR_STATE,String(status.state),isAr):'',status?.stale?t('قديم','Stale'):''].filter(Boolean).join(' · ')||'—';}});}
 if(kind==='repairs')columns.push({key:'status',label:t('الحالة','Status'),kind:'status',phone:'chip',value:row=>({label:word(REQUEST_STATUS,String(row.status),isAr),tone:'quiet'})},{key:'urgency',label:t('الأولوية','Urgency'),kind:'text',phone:'fact',value:row=>word(URGENCY,String(row.urgency),isAr)},{key:'assigned',label:t('المكلّف','Assigned'),kind:'text',phone:'fact',value:row=>row.assigned?t('مسند','Assigned'):t('بلا مسؤول','Unassigned')});
 if(kind==='promises_due')columns.push({key:'amount',label:t('المبلغ','Amount'),kind:'money',phone:'number'});
 return <PmCard title={t(...TITLES[kind])} actions={<span className="pm-standard__top-tools"><StatusChip tone="sand"><Num>{rows.length}</Num></StatusChip>{section&&<ModuleLink section={section} label={link}/>}</span>}>{(rows.length>SEARCH_FROM||!!query)&&<ListControls views={[]} activeView="all" onViewChange={()=>undefined} search={state.search} onSearchChange={state.setSearch} quickFilters={[]} activeFilters={[]} onActiveFiltersChange={()=>undefined} resultCount={filtered.length} onClearFilters={()=>state.setSearch('')} searchLabel={t('ابحث في','Search')+' '+t(...TITLES[kind])}/>}<DataList<DisplayRow> rows={filtered} columns={columns} limit={state.limit} onLimitChange={state.setLimit} sort={state.sort} onSortChange={state.setSort} resetKey={state.search} filtered={!!query} onOpen={onOpen} empty={{text:t('لا شيء في هذه القراءة.','Nothing in this read.')}}/></PmCard>;
}
function AssignedRepairs({chrome}:{chrome:ReactNode}){
 const {t,isAr}=usePmText(),state=useListState('pm-today-assigned',{extras:['record']}),failure=useRef<unknown>(null),read=usePmLoad(async api=>{try{const value=await api.maintenance({assigned:'me'});failure.current=null;return value;}catch(reason){failure.current=reason;throw reason;}},[]),[retired,setRetired]=useState(false),[message,setMessage]=useState(''),position=useRef<TaskPageReturn|null>(null),data=retired?null:read.data,selected=state.extras.record??'',all=((data?.requests??[]) as Row[]).map((row):DisplayRow=>({...row,id:String(row.id)})),query=state.search.trim().toLocaleLowerCase(),rows=all.filter(row=>!query||[row.title,row.unit,row.building].join(' ').toLocaleLowerCase().includes(query)),retry=async()=>{await read.retry();setRetired(false);setMessage('');},retire=()=>{setRetired(true);state.setExtra('record','');setMessage(t('لم يعد الطلب متاحاً في قراءتك. أعد قراءة العمل المسند.','The repair is no longer available in your read. Refresh assigned work.'));},back=()=>{setRetired(true);state.setExtra('record','');void retry().catch(()=>undefined);};
 useEffect(()=>{if(read.error&&pmRecordReadLost(failure.current))retire();},[read.error]);
 useEffect(()=>{if(selected||!data||read.loading||!position.current)return;let frame=0;const restore=()=>{if(position.current&&restoreTaskPageReturn(position.current))position.current=null;else frame=requestAnimationFrame(restore);};frame=requestAnimationFrame(restore);return()=>cancelAnimationFrame(frame);},[selected,!!data,read.loading]);
 if(selected&&data){if(all.some(row=>row.id===selected))return <PmRepairRecord id={selected} contractors={(data.contractors??[]) as Row[]} onClose={back} onChanged={retry} onUnavailable={retire}/>;return <TaskPage title={t('صيانة مسندة إليك','Repairs assigned to you')} onClose={back}><p>{t('لا يظهر هذا الطلب في قراءة العمل المسند الحالية.','This repair is not in the current assigned-work read.')}</p></TaskPage>;}
 return <>{chrome}<PmCard title={t('صيانة مسندة إليك','Repairs assigned to you')} actions={<Button tone="quiet" icon={<RefreshCw aria-hidden="true"/>} busy={read.loading} onClick={()=>{void retry().catch(()=>undefined);}}>{t('تحديث العمل المسند','Refresh assigned work')}</Button>}>{read.error&&data&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={retry}/>}<ScreenState status={!data?read.loading?'loading':read.error||retired?'failed':'loading':'ready'} loading={{variant:'list'}} failed={{message:message||read.error,onRetry:retry}}>{(all.length>SEARCH_FROM||!!query)&&<ListControls views={[]} activeView="all" onViewChange={()=>undefined} search={state.search} onSearchChange={state.setSearch} quickFilters={[]} activeFilters={[]} onActiveFiltersChange={()=>undefined} resultCount={rows.length} onClearFilters={()=>state.setSearch('')} searchLabel={t('ابحث في العمل المسند','Search assigned work')}/>}<DataList<DisplayRow> rows={rows} limit={state.limit} onLimitChange={state.setLimit} sort={state.sort} onSortChange={state.setSort} resetKey={state.search} filtered={!!query} onOpen={row=>{position.current=captureTaskPageReturn();state.setExtra('record',row.id);}} empty={{text:t('لا طلبات مسندة إليك في هذه القراءة.','No repairs are assigned to you in this read.')}} columns={[{key:'title',label:t('الطلب','Repair'),kind:'text',primary:true,phone:'title'},{key:'unit',label:t('المكان','Place'),kind:'text',phone:'fact',value:row=>row.unit??row.building??'—'},{key:'status',label:t('الحالة','Status'),kind:'status',phone:'chip',value:row=>({label:word(REQUEST_STATUS,String(row.status),isAr),tone:'quiet'})},{key:'urgency',label:t('الأولوية','Urgency'),kind:'text',phone:'fact',value:row=>word(URGENCY,String(row.urgency),isAr)}]}/></ScreenState></PmCard></>;
}
/**
 * Today opens for pm.today.view or pm.agreements.view (places, owner decision 2026-12-06: a place opens for anyone holding
 * one of its cards' keys). Without pm.today.view it shows only the agreement and contract-request cards, the lists the
 * Agreements section held, and makes none of Today's other reads.
 */
export function PmTodayWorkspace({everyUnit}:{everyUnit:boolean}){
 return useCanAccessPage('pm_today')?<TodayFull everyUnit={everyUnit}/>:<TodayAgreementsOnly/>;
}

function TodayAgreementsOnly(){
 const {t}=usePmText(),phone=useNarrowScreen(),[key,setKey]=useState(0),agreements=useCanAccessPage('pm_agreements');
 const refresh=<div className="pm-standard__top-tools"><Button tone="quiet" icon={<RefreshCw aria-hidden="true"/>} onClick={()=>setKey(value=>value+1)}>{t('تحديث','Refresh')}</Button></div>;
 return <section className="pm-standard"><PageTop phone={phone} title={t('اليوم','Today')} subtitle={t('الاتفاقيات وطلبات التعاقد التي تنتظر.','Agreements and contract requests that are waiting.')} action={refresh}/>{phone&&refresh}
  <TodayAgreementsWaiting reloadKey={key} always/><TodayContractRequests reloadKey={key} always/>
  {agreements&&<p className="pm-standard__note">{t('تفتح كل اتفاقية أيضاً من صفحة المبنى أو صفحة المالك.','Every agreement also opens from its building’s page or its owner’s page.')}</p>}
 </section>;
}

function TodayFull({everyUnit}:{everyUnit:boolean}){
 const {t,language}=usePmText(),phone=useNarrowScreen(),state=useListState('pm-today',{view:'overview'}),read=usePmLoad(api=>api.today(),[]),[readyKey,setReadyKey]=useState(0),d=read.data,assigned=state.view==='assigned',feedRows=(kind:Feed)=>(d?.[kind]??[]) as Row[];
 const coversReceipts=useHas('property','pm.today.receipts'),coversLate=useHas('property','pm.today.late_rent'),coversPayouts=useHas('property','pm.today.payouts'),moneyCovers=new Set<string>([...(coversReceipts?['receipts_to_verify']:[]),...(coversLate?['arrears']:[]),...(coversPayouts?['settlements_to_approve']:[])]);
 // L6.1: approved contracts whose management the person starts come first; their own read never breaks the rest of Today.
 // Counts the money cards already show are not repeated here (UI-R1-03); the card keeps the rest with their links.
 const overview=<><p>{t('كما في','As of')}: {pmMoment(d?.as_of,language)}</p><MoneyToday reloadKey={readyKey} repairs={feedRows('repairs').length?<TodayFeed kind="repairs" rows={feedRows('repairs')}/>:null}/><ContractRequestsReady reloadKey={readyKey}/><TodayAgreementsWaiting reloadKey={readyKey}/><TodayContractRequests reloadKey={readyKey}/>{FEEDS.filter(kind=>kind!=='repairs'&&feedRows(kind).length).map(kind=><TodayFeed key={kind} kind={kind} rows={feedRows(kind)}/>)}{FEEDS.some(kind=>!feedRows(kind).length)&&<PmCard title={t('لا شيء بانتظارك هنا','Nothing waiting here')}><p className="pm-standard__note">{FEEDS.filter(kind=>!feedRows(kind).length).map(kind=>t(...TITLES[kind])).join(' · ')}</p></PmCard>}{everyUnit&&d&&Object.prototype.hasOwnProperty.call(d,'units_unassigned')&&<PmCard title={t('وحدات بلا مسؤول','Units with no manager')}><p>{String(d.units_unassigned)}</p><ModuleLink section="properties" label={t('افتح الأملاك','Open Properties')}/></PmCard>}<PmCard title={t('التحصيل والمالية','Collections and finance')}>{!d?.rent_enabled?<p>{t('متوقفة حتى يعتمد المحاسب القواعد.','Off until the accountant approves the rules.')}</p>:<>{([['receipts_to_verify','مقبوضات للتحقق','Receipts to verify'],['arrears','عقود متأخرة','Leases in arrears'],['disputes_open','اعتراضات مفتوحة','Open disputes'],['bills_to_post','فواتير للترحيل','Bills to post'],['bills_to_pay','فواتير للسداد','Bills to pay'],['settlements_to_approve','تسويات للاعتماد','Settlements to approve'],['openings_to_sign','أرصدة افتتاحية للاعتماد','Opening balances to sign'],['deposits_open','تأمينات قيد التسوية','Deposits being settled']] as const).filter(([key])=>d&&Object.prototype.hasOwnProperty.call(d,key)&&!moneyCovers.has(key)).map(([key,ar,en])=><p key={key}>{t(ar,en)}: <bdi>{String(d?.[key])}</bdi></p>)}<div className="pm-standard__actions">{d&&['receipts_to_verify','arrears','promises_due','disputes_open'].some(key=>Object.prototype.hasOwnProperty.call(d,key))&&<ModuleLink section="rent" label={t('افتح التحصيل','Open Collections')}/>} {d&&['bills_to_post','bills_to_pay','settlements_to_approve','openings_to_sign','deposits_open'].some(key=>Object.prototype.hasOwnProperty.call(d,key))&&<ModuleLink section="finance" label={t('افتح مالية الأملاك','Open Property finance')}/>}</div></>}</PmCard>{!!d?.rent_enabled&&Object.prototype.hasOwnProperty.call(d,'promises_due')&&<TodayFeed kind="promises_due" rows={(d.promises_due??[]) as Row[]}/>}</>;
 const refresh=<div className="pm-standard__top-tools"><Button tone="quiet" icon={<RefreshCw aria-hidden="true"/>} busy={read.loading} onClick={()=>{void read.reload();setReadyKey(key=>key+1);}}>{t('تحديث','Refresh')}</Button></div>;
 const heading=<><PageTop phone={phone} title={t('اليوم','Today')} subtitle={t('ما يحتاج إلى شخص الآن، ضمن ما يخصك.','What needs a person now, within what you look after.')} action={refresh}/>{phone&&refresh}{read.error&&d&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={read.retry}/>}</>;
 const tabs=<Tabs label={t('عرض اليوم','Today view')} selectedKey={assigned?'assigned':'overview'} onChange={state.setView} items={[{key:'overview',label:t('نظرة عامة','Overview'),content:assigned?null:<ScreenState status={!d?read.error?'failed':'loading':'ready'} loading={{variant:'list'}} failed={{message:read.error,onRetry:read.retry}}>{d&&overview}</ScreenState>},{key:'assigned',label:t('المسند إليك','Assigned to you'),content:null}]}/>;
 return <section className="pm-standard">{assigned?<AssignedRepairs chrome={<>{heading}{tabs}</>}/>:<>{heading}{tabs}</>}</section>;
}
