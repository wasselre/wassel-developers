import {ArrowLeft,ArrowRight,RefreshCw} from 'lucide-react';
import {StatusChip} from '@/components/ui/standard/Chips';
import {Num} from '@/components/ui/standard/Num';
/**
 * The original read-only Today feed and separately scoped assigned work.
 *
 * Today is a home page (P13.K3, owner UI rule 16, approved 7 Dec 2026): ONE header row (title with its ⓘ, the read's
 * time, the «نظرة عامة | المسند إليك» switch and a quiet refresh icon), the money boxes, then a grid of cards of mixed
 * sizes (placesLayout.css): a lead card in two thirds with small cards stacked beside it, other cards sharing a row.
 * A card holding a table never takes a third: two such cards share a row only where each still fits its columns.
 * A list in a card shows its first rows and «عرض المزيد» opens more in place; a feed with nothing in it is named in one
 * quiet line at the end. Layout only: the same reads, keys, links and actions as before (P13.S8).
 */
import {Fragment,useEffect,useRef,useState,type ReactNode} from 'react';
import {Link,useNavigate} from 'react-router-dom';
import type {Row} from '@/lib/propertyManagement/api';
import {EJAR_STATE,ENQUIRY_STATUS,REQUEST_STATUS,URGENCY,word} from '@/lib/propertyManagement/labels';
import {PageTop} from '@/components/ui/standard/PageTop';
import {IconButton} from '@/components/ui/standard/Button';
import {DataList,type DataColumn} from '@/components/ui/standard/DataList';
import {ListControls} from '@/components/ui/standard/ListControls';
import {ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {useListState} from '@/components/ui/standard/useListState';
import {useNarrowScreen} from '@/components/ui/standard/responsive';
import {TaskPage,captureTaskPageReturn,restoreTaskPageReturn,type TaskPageReturn} from '@/components/ui/standard/TaskPage';
import {KeyFigures,type KeyFigureItem} from '@/components/ui/standard/KeyFigure';
import {ViewSwitch,viewSwitchTabId} from '@/components/ui/standard/ViewSwitch';
import {EmptyLine} from '@/components/ui/standard/EmptyLine';
import {amountOnly} from '@/components/ui/standard/format';
import {pmRecordReadLost} from './designScope';
import {usePmLoad} from './parts';
import {PmCard,pmDay,pmMoment,usePmText} from './standardPm';
import {PmRepairRecord} from './PmRepairRecord';
import {ContractRequestsReady} from './ContractRequests';
import {TODAY_FIRST,TodayAgreementsWaiting,TodayContractRequests,todayLimit} from './placesToday';
import {usePlaceOpen} from './placeLinks';
import {useCanAccessPage} from '@/hooks/usePermission';
import {LateRentCard,PayoutsCard,ReceiptsCard} from './money/MoneyToday';
import {useHas} from '@/lib/access/useAccess';
import {leaseHref} from './lease/links';
import './placesLayout.css';
type Feed='leases_ending'|'move_outs_open'|'ejar'|'agreements_ending'|'enquiries_due'|'viewings_today'|'repairs'|'promises_due';
type DisplayRow=Row&{id:string};
/** A feed brings its own search only when it is long enough to need one (L6.1: a short list is read at a glance). */
const SEARCH_FROM=5;
/** A home card shows its first five rows (P13.S4.3); «عرض المزيد» then opens the rest in pages of fifty, as before. */
const FEEDS:Feed[]=['leases_ending','move_outs_open','ejar','repairs','enquiries_due','viewings_today','agreements_ending'];
const TITLES:Record<Feed,[string,string]>={leases_ending:['عقود تنتهي قريباً','Leases ending soon'],move_outs_open:['خروج لم يكتمل','Move-outs not finished'],ejar:['إيجار','Ejar'],agreements_ending:['اتفاقيات تنتهي قريباً','Agreements ending soon'],enquiries_due:['استفسارات حان موعدها','Enquiries due'],viewings_today:['معاينات اليوم','Viewings today'],repairs:['صيانة تحتاج إلى متابعة','Repairs needing attention'],promises_due:['وعود سداد حلّت','Promises due']};
const has=(row:Row|null|undefined,key:string)=>!!row&&Object.prototype.hasOwnProperty.call(row,key);
const PANEL='pm-today-panel',SWITCH='pm-today-view';
function ModuleLink({section,label}:{section:string;label:string}){const {isAr}=usePmText(),Arrow=isAr?ArrowLeft:ArrowRight;return <Link className="standard-button standard-button--quiet" to={'/property-management/'+section}><span className="standard-button__content"><span>{label}</span><Arrow size={20} aria-hidden="true"/></span></Link>;}

/**
 * One row of Today's card grid: `lead` takes two thirds with `side` stacked beside it; without a lead the cards share the
 * row. `tables` marks a row whose shared cards, or whose lead, hold a table: they need more width before they sit side by side.
 */
function TodayRow({lead,side=[],tables=false}:{lead?:ReactNode;side?:ReactNode[];tables?:boolean}){
 const sides=side.filter(Boolean);
 if(!lead&&!sides.length)return null;
 return <div className={'pm-today__row'+(lead&&sides.length?' pm-today__row--lead':'')+(tables?' pm-today__row--tables':'')} data-sides={lead&&sides.length?sides.length:undefined}>{lead}{sides.map((card,index)=><Fragment key={index}>{card}</Fragment>)}</div>;
}

/**
 * Today's one header row, drawn by the shared PageTop's row parts (P13.S1): the title with its ⓘ (the page's sentence,
 * P13.S7.1), the view switch (P13.S1.6), the time of the read as the row's quiet note and the quiet refresh icon (not
 * counted, P13.S1.2). On a phone PageTop keeps the switch and refresh in the row and puts the time in the ⓘ (P13.S9.2).
 */
function TodayHeader({phone,help,asOf,busy,onRefresh,views}:{phone:boolean;help:ReactNode;asOf?:string;busy?:boolean;onRefresh:()=>void;views?:ReactNode}){
 const {t}=usePmText();
 return <PageTop phone={phone} title={t('اليوم','Today')} help={{topic:t('اليوم','Today'),content:help}} views={views} note={asOf} refresh={{onClick:onRefresh,busy}}/>;
}

function TodayFeed({kind,rows}:{kind:Feed;rows:Row[]}){
 const {t,isAr,language}=usePmText(),state=useListState('pm-today-'+kind,{pageSize:TODAY_FIRST}),query=state.search.trim().toLocaleLowerCase(),data=rows.map((row,index):DisplayRow=>({...row,id:String(row.id??row.lease_id??index)})),filtered=data.filter(row=>!query||[row.number,row.title,row.name,row.unit,row.lease_id].join(' ').toLocaleLowerCase().includes(query)),section=kind==='ejar'?'leasing?pm-leasing-view=ejar':kind==='agreements_ending'?'':kind==='repairs'?'maintenance':kind==='promises_due'?'rent':'leasing',link=kind==='ejar'?t('خطوات إيجار','Ejar steps'):section==='maintenance'?t('كل الصيانة','All repairs'):section==='rent'?t('افتح التحصيل','Open Collections'):t('افتح التأجير','Open Leasing');
 // Places (2026-12-06): an agreement ending soon opens over Today (the Agreements section left the bar); an Ejar row opens its lease.
 const open=usePlaceOpen(),navigate=useNavigate(),canAgreements=useCanAccessPage('pm_agreements'),onOpen=kind==='agreements_ending'&&canAgreements?(row:DisplayRow)=>open('pm-agreements-x-record',row.id):kind==='ejar'?(row:DisplayRow)=>navigate(leaseHref(String(row.lease_id)),{state:{from:window.location.pathname+window.location.search}}):undefined;
 const columns:DataColumn<DisplayRow>[]=[{key:'name',label:t('السجل','Record'),kind:'text',primary:true,phone:'title',value:row=>kind==='promises_due'?t('وعد سداد','Payment promise')+' · '+pmDay(row.promised_on,language):row.number??row.title??row.name??row.unit??'—'}];
 if(!['agreements_ending','promises_due'].includes(kind))columns.push({key:'unit',label:t('الوحدة','Unit'),kind:'text',phone:'fact',value:row=>row.unit??'—'});
 if(['leases_ending','agreements_ending','move_outs_open','promises_due'].includes(kind))columns.push({key:'day',label:kind==='move_outs_open'?t('انتهى في','Ended on'):kind==='promises_due'?t('التاريخ الموعود','Promised on'):t('ينتهي في','Ends on'),kind:'date',phone:kind==='promises_due'?false:'fact',render:row=>pmDay(kind==='move_outs_open'?row.ended_on:kind==='promises_due'?row.promised_on:row.ends_on,language)});
 if(kind==='enquiries_due'||kind==='viewings_today')columns.push({key:'at',label:t('الموعد','When'),kind:'date',phone:'fact',render:row=>pmMoment(kind==='enquiries_due'?row.next_step_at:row.at,language)});
 if(kind==='enquiries_due')columns.push({key:'status',label:t('الحالة','Status'),kind:'text',phone:'fact',render:row=>word(ENQUIRY_STATUS,String(row.status),isAr)});
 if(kind==='move_outs_open')columns.push({key:'missing',label:t('ما ينقص','Still needed'),kind:'text',phone:'fact',value:row=>row.moved_out?t('فحص التسليم','Move-out inspection'):t('تسليم المفاتيح','Key return')});
 if(kind==='ejar'){columns.push({key:'status',label:t('الحالة','Status'),kind:'text',phone:'fact',value:row=>{const status=row.status as Row|null;return [row.missing_number?t('رقم العقد ناقص','Contract number missing'):'',status?.state&&status.state!=='none'?word(EJAR_STATE,String(status.state),isAr):'',status?.stale?t('قديم','Stale'):''].filter(Boolean).join(' · ')||'—';}});}
 if(kind==='repairs')columns.push({key:'status',label:t('الحالة','Status'),kind:'status',phone:'chip',value:row=>({label:word(REQUEST_STATUS,String(row.status),isAr),tone:'quiet'})},{key:'urgency',label:t('الأولوية','Urgency'),kind:'text',phone:'fact',value:row=>word(URGENCY,String(row.urgency),isAr)},{key:'assigned',label:t('المكلّف','Assigned'),kind:'text',phone:'fact',value:row=>row.assigned?t('مسند','Assigned'):t('بلا مسؤول','Unassigned')});
 if(kind==='promises_due')columns.push({key:'amount',label:t('المبلغ (ر.س)','Amount (SAR)'),kind:'money',phone:'number'});
 // The list's own total line is the card's one count (P13.S2.2): the head keeps only the way to the section.
 // «عرض المزيد» after the first five opens the next fifty, the pages the feed always had.
 // The first «عرض المزيد» reaches as far as it did before the card showed 5 rows (the list's first 50 and its next 50); each later one adds 50.
 const more=(next:number)=>state.setLimit(todayLimit(state.limit,next));
 return <PmCard title={t(...TITLES[kind])} actions={section?<ModuleLink section={section} label={link}/>:undefined}>{(rows.length>SEARCH_FROM||!!query)&&<ListControls views={[]} activeView="all" onViewChange={()=>undefined} search={state.search} onSearchChange={state.setSearch} quickFilters={[]} activeFilters={[]} onActiveFiltersChange={()=>undefined} resultCount={filtered.length} totalShownElsewhere onClearFilters={()=>state.setSearch('')} searchLabel={t('ابحث في','Search')+' '+t(...TITLES[kind])}/>}<DataList<DisplayRow> rows={filtered} columns={columns} pageSize={TODAY_FIRST} autoMore={false} limit={state.limit} onLimitChange={more} sort={state.sort} onSortChange={state.setSort} resetKey={state.search} filtered={!!query} onOpen={onOpen} empty={{text:t('لا شيء في هذه القراءة.','Nothing in this read.')}}/></PmCard>;
}

function AssignedRepairs({header,switchKey}:{header:ReactNode;switchKey:string}){
 const {t,isAr}=usePmText(),state=useListState('pm-today-assigned',{extras:['record']}),failure=useRef<unknown>(null),read=usePmLoad(async api=>{try{const value=await api.maintenance({assigned:'me'});failure.current=null;return value;}catch(reason){failure.current=reason;throw reason;}},[]),[retired,setRetired]=useState(false),[message,setMessage]=useState(''),position=useRef<TaskPageReturn|null>(null),data=retired?null:read.data,selected=state.extras.record??'',all=((data?.requests??[]) as Row[]).map((row):DisplayRow=>({...row,id:String(row.id)})),query=state.search.trim().toLocaleLowerCase(),rows=all.filter(row=>!query||[row.title,row.unit,row.building].join(' ').toLocaleLowerCase().includes(query)),retry=async()=>{await read.retry();setRetired(false);setMessage('');},retire=()=>{setRetired(true);state.setExtra('record','');setMessage(t('لم يعد الطلب متاحاً في قراءتك. أعد قراءة العمل المسند.','The repair is no longer available in your read. Refresh assigned work.'));},back=()=>{setRetired(true);state.setExtra('record','');void retry().catch(()=>undefined);};
 useEffect(()=>{if(read.error&&pmRecordReadLost(failure.current))retire();},[read.error]);
 useEffect(()=>{if(selected||!data||read.loading||!position.current)return;let frame=0;const restore=()=>{if(position.current&&restoreTaskPageReturn(position.current))position.current=null;else frame=requestAnimationFrame(restore);};frame=requestAnimationFrame(restore);return()=>cancelAnimationFrame(frame);},[selected,!!data,read.loading]);
 if(selected&&data){if(all.some(row=>row.id===selected))return <PmRepairRecord id={selected} contractors={(data.contractors??[]) as Row[]} onClose={back} onChanged={retry} onUnavailable={retire}/>;return <TaskPage title={t('صيانة مسندة إليك','Repairs assigned to you')} onClose={back}><p>{t('لا يظهر هذا الطلب في قراءة العمل المسند الحالية.','This repair is not in the current assigned-work read.')}</p></TaskPage>;}
 return <>{header}<div role="tabpanel" id={PANEL} aria-labelledby={viewSwitchTabId(SWITCH,switchKey)} className="pm-today"><PmCard title={t('صيانة مسندة إليك','Repairs assigned to you')} actions={<IconButton label={t('تحديث العمل المسند','Refresh assigned work')} icon={<RefreshCw aria-hidden="true"/>} disabled={read.loading} aria-busy={read.loading||undefined} onClick={()=>{void retry().catch(()=>undefined);}}/>}>{read.error&&data&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={retry}/>}<ScreenState status={!data?read.loading?'loading':read.error||retired?'failed':'loading':'ready'} loading={{variant:'list'}} failed={{message:message||read.error,onRetry:retry}}>{(all.length>SEARCH_FROM||!!query)&&<ListControls views={[]} activeView="all" onViewChange={()=>undefined} search={state.search} onSearchChange={state.setSearch} quickFilters={[]} activeFilters={[]} onActiveFiltersChange={()=>undefined} resultCount={rows.length} totalShownElsewhere onClearFilters={()=>state.setSearch('')} searchLabel={t('ابحث في العمل المسند','Search assigned work')}/>}<DataList<DisplayRow> rows={rows} limit={state.limit} onLimitChange={state.setLimit} sort={state.sort} onSortChange={state.setSort} resetKey={state.search} filtered={!!query} onOpen={row=>{position.current=captureTaskPageReturn();state.setExtra('record',row.id);}} empty={{text:t('لا طلبات مسندة إليك في هذه القراءة.','No repairs are assigned to you in this read.')}} columns={[{key:'title',label:t('الطلب','Repair'),kind:'text',primary:true,phone:'title'},{key:'unit',label:t('المكان','Place'),kind:'text',phone:'fact',value:row=>row.unit??row.building??'—'},{key:'status',label:t('الحالة','Status'),kind:'status',phone:'chip',value:row=>({label:word(REQUEST_STATUS,String(row.status),isAr),tone:'quiet'})},{key:'urgency',label:t('الأولوية','Urgency'),kind:'text',phone:'fact',value:row=>word(URGENCY,String(row.urgency),isAr)}]}/></ScreenState></PmCard></div></>;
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
 const help=<><p>{t('الاتفاقيات وطلبات التعاقد التي تنتظر.','Agreements and contract requests that are waiting.')}</p>{agreements&&<p>{t('تفتح كل اتفاقية أيضاً من صفحة المبنى أو صفحة المالك.','Every agreement also opens from its building’s page or its owner’s page.')}</p>}</>;
 return <section className="pm-standard pm-places"><TodayHeader phone={phone} help={help} onRefresh={()=>setKey(value=>value+1)}/>
  <div className="pm-today"><TodayRow tables side={[<TodayAgreementsWaiting reloadKey={key} always/>]}/><TodayRow tables side={[<TodayContractRequests reloadKey={key} always/>]}/></div>
 </section>;
}

/** Today's money (docs/pm-daily-money.md): MoneyToday's read and keys, each part only for its own key; Today places the parts. */
function useTodayMoney(reloadKey:number){
 const seesMoney=useHas('property','pm.today.money'),seesLate=useHas('property','pm.today.late_rent'),seesReceipts=useHas('property','pm.today.receipts'),seesPayouts=useHas('property','pm.today.payouts'),any=seesMoney||seesLate||seesReceipts||seesPayouts;
 const read=usePmLoad(api=>any?api.todayMoney():Promise.resolve(null),[any,reloadKey]),on=!!read.data?.rent_enabled,part=(sees:boolean,key:string)=>sees&&on?(read.data?.[key]??null) as Row|null:null;
 return {any,read,on,money:part(seesMoney,'money'),late:part(seesLate,'late_rent'),receipts:part(seesReceipts,'receipts'),payouts:part(seesPayouts,'payouts')};
}

/** The four money figures as key-figure boxes (P13.S3): «ر.س» in the label, the hints kept. */
function MoneyBoxes({part}:{part:Row}){
 const {t}=usePmText(),amount=(value:unknown)=>Number(value??0)||0,due=amount(part.due_month),collected=amount(part.collected_month),percent=due>0?Math.round(collected/due*100):null,late=amount(part.late_total),payable=part.payable_owners;
 const items:KeyFigureItem[]=[
  {key:'due',label:t('مستحق الشهر (ر.س)','Month due (SAR)'),value:amountOnly(due)},
  {key:'collected',label:t('محصّل الشهر (ر.س)','Month collected (SAR)'),value:amountOnly(collected),hint:percent===null?undefined:<Num>{percent+'%'}</Num>},
  {key:'late',label:t('متأخر (ر.س)','Late (SAR)'),value:amountOnly(late),tone:late?'danger':'default',hint:<>{t('عقود متأخرة','Leases late')}: <Num>{amount(part.late_leases)}</Num></>},
  ...(payable===null||payable===undefined?[]:[{key:'payable',label:t('مستحق للملاك (ر.س)','To owners (SAR)'),value:amountOnly(amount(payable))}])];
 return <KeyFigures label={t('أرقام المال','Money figures')} items={items}/>;
}

const FINANCE:readonly (readonly [string,string,string])[]=[['receipts_to_verify','مقبوضات للتحقق','Receipts to verify'],['arrears','عقود متأخرة','Leases in arrears'],['disputes_open','اعتراضات مفتوحة','Open disputes'],['bills_to_post','فواتير للترحيل','Bills to post'],['bills_to_pay','فواتير للسداد','Bills to pay'],['settlements_to_approve','تسويات للاعتماد','Settlements to approve'],['openings_to_sign','أرصدة افتتاحية للاعتماد','Opening balances to sign'],['deposits_open','تأمينات قيد التسوية','Deposits being settled']];

function TodayFull({everyUnit}:{everyUnit:boolean}){
 const {t,language}=usePmText(),phone=useNarrowScreen(),state=useListState('pm-today',{view:'overview'}),read=usePmLoad(api=>api.today(),[]),[readyKey,setReadyKey]=useState(0),d=read.data,assigned=state.view==='assigned',feedRows=(kind:Feed)=>(d?.[kind]??[]) as Row[],money=useTodayMoney(readyKey);
 const coversReceipts=useHas('property','pm.today.receipts'),coversLate=useHas('property','pm.today.late_rent'),coversPayouts=useHas('property','pm.today.payouts'),moneyCovers=new Set<string>([...(coversReceipts?['receipts_to_verify']:[]),...(coversLate?['arrears']:[]),...(coversPayouts?['settlements_to_approve']:[])]);
 const refreshAll=()=>{void read.reload();setReadyKey(key=>key+1);};
 // The assigned view draws the header inside its own list (it leaves it out while a repair is open), so changing the view
 // rebuilds the switch; the chosen tab takes the focus back when the switch had it (keyboard and click, UI-HDR-02).
 const keepFocus=useRef(false),choose=(value:string)=>{keepFocus.current=!!document.activeElement?.id.startsWith(SWITCH+'-tab-');state.setView(value);};
 useEffect(()=>{if(!keepFocus.current)return;keepFocus.current=false;document.getElementById(viewSwitchTabId(SWITCH,assigned?'assigned':'overview'))?.focus();},[assigned]);
 const views=<ViewSwitch id={SWITCH} panelId={PANEL} label={t('عرض اليوم','Today view')} value={assigned?'assigned':'overview'} onChange={choose} items={[{key:'overview',label:t('نظرة عامة','Overview')},{key:'assigned',label:t('المسند إليك','Assigned to you')}]}/>;
 const asOf=d?`${t('كما في','As of')}: ${pmMoment(d.as_of,language)}`:undefined;
 const header=<><TodayHeader phone={phone} help={<p>{t('ما يحتاج إلى شخص الآن، ضمن ما يخصك.','What needs a person now, within what you look after.')}</p>} asOf={asOf} busy={read.loading} onRefresh={refreshAll} views={views}/>{read.error&&d&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={read.retry}/>}</>;
 if(assigned)return <section className="pm-standard pm-places"><AssignedRepairs header={header} switchKey="assigned"/></section>;
 const feed=(kind:Feed)=>feedRows(kind).length?<TodayFeed kind={kind} rows={feedRows(kind)}/>:null;
 const enquiries=feed('enquiries_due'),ejar=feed('ejar');
 // The money read's own state; a failure never breaks the rest of Today (docs/pm-daily-money.md).
 const moneyState=!money.any?null:!money.read.data?<ScreenState status={money.read.error?'failed':'loading'} loading={{variant:'list'}} failed={{message:t('تعذّرت قراءة أرقام المال. بقية اليوم تعمل.','The money figures could not be read. The rest of Today still works.')+(money.read.error?' '+money.read.error:''),onRetry:money.read.retry}}>{null}</ScreenState>:money.on&&money.read.error?<RevealedFailureBanner placement="in-place" message={money.read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={money.read.retry}/>:null;
 const promisesOn=!!d?.rent_enabled&&has(d,'promises_due'),promises=promisesOn?((d?.promises_due??[]) as Row[]):[];
 const quiet=[...FEEDS.filter(kind=>!feedRows(kind).length),...(promisesOn&&!promises.length?['promises_due' as Feed]:[])];
 const units=everyUnit&&has(d,'units_unassigned')?<PmCard title={t('وحدات بلا مسؤول','Units with no manager')} actions={<span className="pm-standard__top-tools"><StatusChip tone={Number(d?.units_unassigned)?'sand':'quiet'}><Num>{String(d?.units_unassigned)}</Num></StatusChip><ModuleLink section="properties" label={t('افتح الأملاك','Open Properties')}/></span>}>{null}</PmCard>:null;
 const financeRows=FINANCE.filter(([key])=>has(d,key)&&!moneyCovers.has(key));
 const financeLinks=d?.rent_enabled?<span className="pm-standard__top-tools">{['receipts_to_verify','arrears','promises_due','disputes_open'].some(key=>has(d,key))&&<ModuleLink section="rent" label={t('افتح التحصيل','Open Collections')}/>}{['bills_to_post','bills_to_pay','settlements_to_approve','openings_to_sign','deposits_open'].some(key=>has(d,key))&&<ModuleLink section="finance" label={t('افتح مالية الأملاك','Open Property finance')}/>}</span>:undefined;
 const finance=<PmCard title={t('التحصيل والمالية','Collections and finance')} actions={financeLinks}>{!d?.rent_enabled?<p className="pm-standard__note">{t('متوقفة حتى يعتمد المحاسب القواعد.','Off until the accountant approves the rules.')}</p>:financeRows.length?<div className="pm-standard__grid pm-today__facts">{financeRows.map(([key,ar,en])=><p key={key}>{t(ar,en)}: <Num>{String(d?.[key])}</Num></p>)}</div>:null}</PmCard>;
 const overview=<div className="pm-today">
  {moneyState}
  {money.money&&<MoneyBoxes part={money.money}/>}
  <TodayRow lead={money.late&&<LateRentCard part={money.late} counted={!!money.money}/>} side={[money.receipts&&<ReceiptsCard part={money.receipts}/>,promises.length?<TodayFeed kind="promises_due" rows={promises}/>:null]}/>
  <TodayRow tables lead={feed('repairs')} side={[money.payouts&&<PayoutsCard part={money.payouts}/>,units]}/>
  <ContractRequestsReady reloadKey={readyKey}/>
  <TodayRow tables side={[<TodayAgreementsWaiting reloadKey={readyKey}/>]}/>
  <TodayRow tables side={[<TodayContractRequests reloadKey={readyKey}/>]}/>
  {/* The other cards flow two to a line; the small finance card leads so a card left alone at the end holds a list. */}
  <TodayRow tables side={[finance,feed('leases_ending'),feed('move_outs_open'),feed('agreements_ending'),feed('viewings_today'),...(enquiries&&ejar?[]:[enquiries,ejar])]}/>
  {enquiries&&ejar&&<TodayRow tables lead={enquiries} side={[ejar]}/>}
  {quiet.length>0&&<EmptyLine message={t('لا شيء بانتظارك هنا','Nothing waiting here')+': '+quiet.map(kind=>t(...TITLES[kind])).join(' · ')}/>}
 </div>;
 return <section className="pm-standard pm-places">{header}<div role="tabpanel" id={PANEL} aria-labelledby={viewSwitchTabId(SWITCH,'overview')}><ScreenState status={!d?read.error?'failed':'loading':'ready'} loading={{variant:'list'}} failed={{message:read.error,onRetry:read.retry}}>{d&&overview}</ScreenState></div></section>;
}
