import {ArrowLeft,ArrowRight,RefreshCw,CalendarClock,DoorOpen,FileCheck2,Wrench,MessageSquare,Eye,Handshake,Coins,Building2,Wallet,KeyRound,CircleCheck,UserRound,type LucideIcon} from 'lucide-react';
import './PmToday.css';
import {Num} from '@/components/ui/standard/Num';
/** The original read-only Today feed and separately scoped assigned work. */
import {useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {Link} from 'react-router-dom';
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
import {pmDay,pmMoment,usePmText} from './standardPm';
import {PmRepairRecord} from './PmRepairRecord';
import {ContractRequestsReady} from './ContractRequests';
import {LeaseRecord} from './LeaseRecord';
import {LeasingFeedRecord} from './LeasingFeedRecord';
import {RentRecord} from './RentRecord';
import {AgreementRecord} from './AgreementsPage';
import {useCanAccessPage} from '@/hooks/usePermission';
type Feed='leases_ending'|'move_outs_open'|'ejar'|'agreements_ending'|'enquiries_due'|'viewings_today'|'repairs'|'promises_due';
type DisplayRow=Row&{id:string};
/** A feed brings its own search only when it is long enough to need one (L6.1: a short list is read at a glance). */
const SEARCH_FROM=5;
const FEEDS:Feed[]=['leases_ending','move_outs_open','ejar','repairs','enquiries_due','viewings_today','agreements_ending'];
const TITLES:Record<Feed,[string,string]>={leases_ending:['عقود تنتهي قريباً','Leases ending soon'],move_outs_open:['خروج لم يكتمل','Move-outs not finished'],ejar:['إيجار','Ejar'],agreements_ending:['اتفاقيات تنتهي قريباً','Agreements ending soon'],enquiries_due:['استفسارات حان موعدها','Enquiries due'],viewings_today:['معاينات اليوم','Viewings today'],repairs:['صيانة تحتاج إلى متابعة','Repairs needing attention'],promises_due:['وعود سداد حلّت','Promises due']};
/** One line under each card's title: what the rows are and why they wait on a person (W2). */
const HINTS:Record<Feed,[string,string]>={leases_ending:['قرّر التجديد أو الإخلاء قبل نهاية العقد.','Decide on renewal or move-out before the lease ends.'],move_outs_open:['انتهت العقود ولم يكتمل التسليم.','The leases ended but the hand-back is not finished.'],ejar:['عقود تحتاج متابعة في منصة إيجار.','Leases that need follow-up on Ejar.'],agreements_ending:['جدّد الاتفاقية مع المالك أو أنهِها.','Renew the agreement with the owner, or end it.'],enquiries_due:['حان موعد التواصل مع المستفسر.','It is time to contact the enquirer.'],viewings_today:['معاينات موعدها اليوم.','Viewings booked for today.'],repairs:['طلبات عاجلة أو بلا مسؤول.','Urgent requests, or requests with no one in charge.'],promises_due:['حلّ موعد دفعات وعد بها المستأجرون.','Payments tenants promised are now due.']};
const ICONS:Record<Feed,LucideIcon>={leases_ending:CalendarClock,move_outs_open:DoorOpen,ejar:FileCheck2,agreements_ending:Handshake,enquiries_due:MessageSquare,viewings_today:Eye,repairs:Wrench,promises_due:Coins};
/** L6.2 / L3.1: at most four counters on the home page, one per area, each moving to that area's first card. */
const GROUPS:Array<{key:string;label:[string,string];icon:LucideIcon;feeds:Feed[]}>=[{key:'leasing',label:['التأجير','Leasing'],icon:KeyRound,feeds:['leases_ending','move_outs_open','enquiries_due','viewings_today']},{key:'ejar',label:['إيجار','Ejar'],icon:FileCheck2,feeds:['ejar']},{key:'repairs',label:['الصيانة','Repairs'],icon:Wrench,feeds:['repairs']},{key:'agreements',label:['الاتفاقيات','Agreements'],icon:Handshake,feeds:['agreements_ending']}];
const feedAnchor=(kind:string)=>'pm-today-feed-'+kind;
/** A Today card: an icon tile, the title, why it waits, its count and its one way onward (L6.1). */
function TodayCard({id,icon:Icon,title,hint,count,action,children}:{id?:string;icon:LucideIcon;title:string;hint?:string;count?:number;action?:ReactNode;children?:ReactNode}){
 const heading=useId();
 return <section className="pmt-card" id={id} aria-labelledby={heading}><header className="pmt-card__head"><span className="pmt-card__icon" aria-hidden="true"><Icon/></span><div className="pmt-card__words"><h2 id={heading}>{title}</h2>{hint&&<p>{hint}</p>}</div>{(count!==undefined||action)&&<div className="pmt-card__tools">{count!==undefined&&<span className="pmt-card__count"><Num>{count}</Num></span>}{action}</div>}</header>{children}</section>;
}
function ModuleLink({section,label}:{section:string;label:string}){const {isAr}=usePmText(),Arrow=isAr?ArrowLeft:ArrowRight;return <Link className="standard-button standard-button--quiet" to={'/property-management/'+section}><span className="standard-button__content"><span>{label}</span><Arrow size={20} aria-hidden="true"/></span></Link>;}
function TodayFeed({kind,rows,onOpen}:{kind:Feed;rows:Row[];onOpen?:(row:DisplayRow)=>void}){
 const {t,isAr,language}=usePmText(),state=useListState('pm-today-'+kind,{}),query=state.search.trim().toLocaleLowerCase(),data=rows.map((row,index):DisplayRow=>({...row,id:String(row.id??row.lease_id??index)})),filtered=data.filter(row=>!query||[row.number,row.title,row.name,row.unit,row.lease_id].join(' ').toLocaleLowerCase().includes(query)),section=kind==='ejar'?'ejar':kind==='agreements_ending'?'agreements':kind==='repairs'?'maintenance':kind==='promises_due'?'rent':'leasing',link=section==='ejar'?t('افتح إيجار','Open Ejar'):section==='agreements'?t('افتح الاتفاقيات','Open Agreements'):section==='maintenance'?t('كل الصيانة','All repairs'):section==='rent'?t('افتح التحصيل','Open Rent'):t('افتح التأجير','Open Leasing');
 const columns:DataColumn<DisplayRow>[]=[{key:'name',label:t('السجل','Record'),kind:'text',primary:true,phone:'title',value:row=>kind==='promises_due'?t('وعد سداد','Payment promise')+' · '+pmDay(row.promised_on,language):row.number??row.title??row.name??row.unit??'—'}];
 // Only these reads carry a unit (app_pm_today); a viewing's record already is its unit.
 if(['leases_ending','move_outs_open','repairs'].includes(kind))columns.push({key:'unit',label:t('الوحدة','Unit'),kind:'text',phone:'fact',value:row=>row.unit??'—'});
 if(['leases_ending','agreements_ending','move_outs_open','promises_due'].includes(kind))columns.push({key:'day',label:kind==='move_outs_open'?t('انتهى في','Ended on'):kind==='promises_due'?t('التاريخ الموعود','Promised on'):t('ينتهي في','Ends on'),kind:'date',phone:'fact',render:row=>pmDay(kind==='move_outs_open'?row.ended_on:kind==='promises_due'?row.promised_on:row.ends_on,language)});
 if(kind==='enquiries_due'||kind==='viewings_today')columns.push({key:'at',label:t('الموعد','When'),kind:'date',phone:'fact',render:row=>pmMoment(kind==='enquiries_due'?row.next_step_at:row.at,language)});
 if(kind==='enquiries_due')columns.push({key:'status',label:t('الحالة','Status'),kind:'text',phone:'fact',render:row=>row.status?word(ENQUIRY_STATUS,String(row.status),isAr):'—'});
 if(kind==='move_outs_open')columns.push({key:'missing',label:t('ما ينقص','Still needed'),kind:'text',phone:'fact',value:row=>row.moved_out?t('فحص التسليم','Move-out inspection'):t('تسليم المفاتيح','Key return')});
 if(kind==='ejar'){columns.push({key:'status',label:t('الحالة','Status'),kind:'text',phone:'fact',value:row=>{const status=row.status as Row|null;return [row.missing_number?t('رقم العقد ناقص','Contract number missing'):'',status?.state&&status.state!=='none'?word(EJAR_STATE,String(status.state),isAr):'',status?.stale?t('قديم','Stale'):''].filter(Boolean).join(' · ')||'—';}});}
 if(kind==='repairs')columns.push({key:'status',label:t('الحالة','Status'),kind:'status',phone:'chip',value:row=>({label:row.status?word(REQUEST_STATUS,String(row.status),isAr):'—',tone:'quiet'})},{key:'urgency',label:t('الأولوية','Urgency'),kind:'text',phone:'fact',value:row=>row.urgency?word(URGENCY,String(row.urgency),isAr):'—'},{key:'assigned',label:t('المكلّف','Assigned'),kind:'text',phone:'fact',value:row=>row.assigned?t('مسند','Assigned'):t('بلا مسؤول','Unassigned')});
 if(kind==='promises_due')columns.push({key:'amount',label:t('المبلغ','Amount'),kind:'money',phone:'number'});
 return <TodayCard id={feedAnchor(kind)} icon={ICONS[kind]} title={t(...TITLES[kind])} hint={t(...HINTS[kind])} count={rows.length} action={<ModuleLink section={section} label={link}/>}>{(rows.length>SEARCH_FROM||!!query)&&<ListControls views={[]} activeView="all" onViewChange={()=>undefined} search={state.search} onSearchChange={state.setSearch} quickFilters={[]} activeFilters={[]} onActiveFiltersChange={()=>undefined} resultCount={filtered.length} onClearFilters={()=>state.setSearch('')} searchLabel={t('ابحث في','Search')+' '+t(...TITLES[kind])}/>}<DataList<DisplayRow> rows={filtered} columns={columns} onOpen={onOpen} limit={state.limit} onLimitChange={state.setLimit} sort={state.sort} onSortChange={state.setSort} resetKey={state.search} filtered={!!query} empty={{text:t('لا شيء في هذه القراءة.','Nothing in this read.')}}/></TodayCard>;
}
function AssignedRepairs({chrome}:{chrome:ReactNode}){
 const {t,isAr}=usePmText(),state=useListState('pm-today-assigned',{extras:['record']}),failure=useRef<unknown>(null),read=usePmLoad(async api=>{try{const value=await api.maintenance({assigned:'me'});failure.current=null;return value;}catch(reason){failure.current=reason;throw reason;}},[]),[retired,setRetired]=useState(false),[message,setMessage]=useState(''),position=useRef<TaskPageReturn|null>(null),data=retired?null:read.data,selected=state.extras.record??'',all=((data?.requests??[]) as Row[]).map((row):DisplayRow=>({...row,id:String(row.id)})),query=state.search.trim().toLocaleLowerCase(),rows=all.filter(row=>!query||[row.title,row.unit,row.building].join(' ').toLocaleLowerCase().includes(query)),retry=async()=>{await read.retry();setRetired(false);setMessage('');},retire=()=>{setRetired(true);state.setExtra('record','');setMessage(t('لم يعد الطلب متاحاً في قراءتك. أعد قراءة العمل المسند.','The repair is no longer available in your read. Refresh assigned work.'));},back=()=>{setRetired(true);state.setExtra('record','');void retry().catch(()=>undefined);};
 useEffect(()=>{if(read.error&&pmRecordReadLost(failure.current))retire();},[read.error]);
 useEffect(()=>{if(selected||!data||read.loading||!position.current)return;let frame=0;const restore=()=>{if(position.current&&restoreTaskPageReturn(position.current))position.current=null;else frame=requestAnimationFrame(restore);};frame=requestAnimationFrame(restore);return()=>cancelAnimationFrame(frame);},[selected,!!data,read.loading]);
 if(selected&&data){if(all.some(row=>row.id===selected))return <PmRepairRecord id={selected} contractors={(data.contractors??[]) as Row[]} onClose={back} onChanged={retry} onUnavailable={retire}/>;return <TaskPage title={t('صيانة مسندة إليك','Repairs assigned to you')} onClose={back}><p>{t('لا يظهر هذا الطلب في قراءة العمل المسند الحالية.','This repair is not in the current assigned-work read.')}</p></TaskPage>;}
 return <>{chrome}<TodayCard icon={UserRound} title={t('صيانة مسندة إليك','Repairs assigned to you')} hint={t('الطلبات التي أُسندت إليك لتنجزها.','The repairs given to you to carry out.')} count={data?all.length:undefined} action={<Button tone="quiet" icon={<RefreshCw aria-hidden="true"/>} busy={read.loading} onClick={()=>{void retry().catch(()=>undefined);}}>{t('تحديث العمل المسند','Refresh assigned work')}</Button>}>{read.error&&data&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={retry}/>}<ScreenState status={!data?read.loading?'loading':read.error||retired?'failed':'loading':'ready'} loading={{variant:'list'}} failed={{message:message||read.error,onRetry:retry}}>{(all.length>SEARCH_FROM||!!query)&&<ListControls views={[]} activeView="all" onViewChange={()=>undefined} search={state.search} onSearchChange={state.setSearch} quickFilters={[]} activeFilters={[]} onActiveFiltersChange={()=>undefined} resultCount={rows.length} onClearFilters={()=>state.setSearch('')} searchLabel={t('ابحث في العمل المسند','Search assigned work')}/>}<DataList<DisplayRow> rows={rows} limit={state.limit} onLimitChange={state.setLimit} sort={state.sort} onSortChange={state.setSort} resetKey={state.search} filtered={!!query} onOpen={row=>{position.current=captureTaskPageReturn();state.setExtra('record',row.id);}} empty={{text:t('لا طلبات مسندة إليك في هذه القراءة.','No repairs are assigned to you in this read.')}} columns={[{key:'title',label:t('الطلب','Repair'),kind:'text',primary:true,phone:'title'},{key:'unit',label:t('المكان','Place'),kind:'text',phone:'fact',value:row=>row.unit??row.building??'—'},{key:'status',label:t('الحالة','Status'),kind:'status',phone:'chip',value:row=>({label:word(REQUEST_STATUS,String(row.status),isAr),tone:'quiet'})},{key:'urgency',label:t('الأولوية','Urgency'),kind:'text',phone:'fact',value:row=>word(URGENCY,String(row.urgency),isAr)}]}/></ScreenState></TodayCard></>;
}
/**
 * Saad, 7 Dec 2026: every Today row opens its record, here in Today as «Assigned to you» does, and Close comes back to
 * the same card and scroll. Each record is the section's own (same reads, same permissions, same actions); a row opens
 * only for someone who may open that section. An Ejar row opens its lease (whose record carries its Ejar state); a
 * payment promise opens the lease's rent record.
 */
type Opened={type:'lease'|'enquiries'|'viewings'|'repair'|'agreement'|'rent';id:string};
const OPENS:Record<Feed,{type:Opened['type'];page:'leasing'|'maintenance'|'agreements'|'rent';id:(row:Row)=>unknown}>={leases_ending:{type:'lease',page:'leasing',id:row=>row.id},move_outs_open:{type:'lease',page:'leasing',id:row=>row.id},ejar:{type:'lease',page:'leasing',id:row=>row.lease_id},enquiries_due:{type:'enquiries',page:'leasing',id:row=>row.id},viewings_today:{type:'viewings',page:'leasing',id:row=>row.id},repairs:{type:'repair',page:'maintenance',id:row=>row.id},agreements_ending:{type:'agreement',page:'agreements',id:row=>row.id},promises_due:{type:'rent',page:'rent',id:row=>row.lease_id}};
function parseOpened(value:string):Opened|null{const at=value.indexOf(':'),type=value.slice(0,at),id=value.slice(at+1);return at>0&&id&&['lease','enquiries','viewings','repair','agreement','rent'].includes(type)?{type:type as Opened['type'],id}:null;}
/** A repair record needs the contractors list its assignment picker offers; it is read once the repair is opened. */
function TodayRepair({id,onClose,onChanged,onUnavailable}:{id:string;onClose:()=>void;onChanged:()=>Promise<void>;onUnavailable:()=>void}){
 const {t}=usePmText(),read=usePmLoad(api=>api.maintenance({}),[]);
 if(read.data)return <PmRepairRecord id={id} contractors={(read.data.contractors??[]) as Row[]} onClose={onClose} onChanged={async()=>{await Promise.all([onChanged(),read.reload()]);}} onUnavailable={onUnavailable}/>;
 return <TaskPage title={t('تفاصيل طلب الصيانة','Repair details')} onClose={onClose}><ScreenState status={read.error?/permission|صلاحية/i.test(read.error)?'no-access':'failed':'loading'} loading={{variant:'record-body'}} noAccess={{message:t('لا تتوفر صلاحية قراءة هذا الطلب.','Permission to read this repair is unavailable.')}} failed={{message:read.error,onRetry:read.retry}}>{null}</ScreenState></TaskPage>;
}
function TodayRecord({opened,onClose,onChanged}:{opened:Opened;onClose:()=>void;onChanged:()=>void}){
 const {id}=opened,common={onClose,onUnavailable:()=>{onChanged();onClose();}};
 switch(opened.type){
  case 'lease':return <LeaseRecord key={id} id={id} onChanged={onChanged} {...common}/>;
  case 'enquiries':case 'viewings':return <LeasingFeedRecord key={opened.type+id} group={opened.type} id={id} onChanged={onChanged} {...common}/>;
  case 'repair':return <TodayRepair key={id} id={id} onChanged={async()=>{onChanged();}} {...common}/>;
  case 'agreement':return <AgreementRecord key={id} id={id} onChanged={onChanged} {...common}/>;
  case 'rent':return <RentRecord key={id} lease={id} onChanged={onChanged} {...common}/>;
 }
}
export function PmTodayWorkspace({everyUnit}:{everyUnit:boolean}){
 const {t,language}=usePmText(),phone=useNarrowScreen(),state=useListState('pm-today',{view:'overview',extras:['open']}),read=usePmLoad(api=>api.today(),[]),[readyKey,setReadyKey]=useState(0),d=read.data,assigned=state.view==='assigned',feedRows=(kind:Feed)=>(d?.[kind]??[]) as Row[];
 // L6.1: approved contracts whose management the person starts come first; their own read never breaks the rest of Today.
 const pages={leasing:useCanAccessPage('pm_leasing'),maintenance:useCanAccessPage('pm_maintenance'),agreements:useCanAccessPage('pm_agreements'),rent:useCanAccessPage('pm_rent')};
 const opened=parseOpened(state.extras.open??''),position=useRef<TaskPageReturn|null>(null);
 // Close comes back to the same card and scroll (F5), as the assigned-work list does.
 useEffect(()=>{if(opened||!position.current)return;let frame=0;const restore=()=>{if(position.current&&restoreTaskPageReturn(position.current))position.current=null;else frame=requestAnimationFrame(restore);};frame=requestAnimationFrame(restore);return()=>cancelAnimationFrame(frame);},[!!opened,!!d]);
 const opener=(kind:Feed)=>{const o=OPENS[kind];return pages[o.page]?(row:DisplayRow)=>{const id=o.id(row);if(!id)return;position.current=captureTaskPageReturn();state.setExtra('open',o.type+':'+String(id));}:undefined;};
 if(opened&&!assigned)return <TodayRecord opened={opened} onClose={()=>state.setExtra('open','')} onChanged={()=>{void read.reload();}}/>;
 // L6.2 / L3.1: four counters, one per area; each moves to the area's first card with rows and focuses its title.
 const counters=GROUPS.map(group=>({...group,count:group.feeds.reduce((sum,kind)=>sum+feedRows(kind).length,0),first:group.feeds.find(kind=>feedRows(kind).length)}));
 const jump=(kind:Feed)=>{const card=document.getElementById(feedAnchor(kind));if(!card)return;card.scrollIntoView({behavior:'smooth',block:'start'});const title=card.querySelector<HTMLElement>('h2');if(title){title.tabIndex=-1;title.focus({preventScroll:true});}};
 const promises=!!d?.rent_enabled&&Object.prototype.hasOwnProperty.call(d,'promises_due'),quiet:Feed[]=[...FEEDS.filter(kind=>!feedRows(kind).length),...(promises&&!feedRows('promises_due').length?['promises_due' as Feed]:[])];
 const overview=<div className="pmt-overview"><p className="pmt-asof">{t('كما في','As of')}: {pmMoment(d?.as_of,language)}</p>
 <ul className="pmt-counters" aria-label={t('ما ينتظرك اليوم','What is waiting today')}>{counters.map(({key,label,icon:Icon,count,first})=>{const body=<><span className="pmt-counter__icon" aria-hidden="true"><Icon/></span><span className="pmt-counter__words"><strong className="pmt-counter__value"><Num>{count}</Num></strong><span className="pmt-counter__label">{t(...label)}</span></span></>;return <li key={key}>{first?<button type="button" className="pmt-counter" onClick={()=>jump(first)}>{body}</button>:<div className="pmt-counter pmt-counter--quiet">{body}</div>}</li>;})}</ul>
 <ContractRequestsReady reloadKey={readyKey}/>{FEEDS.filter(kind=>feedRows(kind).length).map(kind=><TodayFeed key={kind} kind={kind} rows={feedRows(kind)} onOpen={opener(kind)}/>)}
 {quiet.length>0&&<TodayCard icon={CircleCheck} title={t('لا شيء بانتظارك هنا','Nothing waiting here')}><ul className="pmt-quiet">{quiet.map(kind=>{const Icon=ICONS[kind];return <li key={kind}><Icon aria-hidden="true"/><span>{t(...TITLES[kind])}</span></li>;})}</ul></TodayCard>}
 {everyUnit&&d&&Object.prototype.hasOwnProperty.call(d,'units_unassigned')&&<TodayCard icon={Building2} title={t('وحدات بلا مسؤول','Units with no manager')} hint={t('اختر لكل وحدة من يتابعها.','Choose who looks after each unit.')} count={Number(d.units_unassigned)||0} action={<ModuleLink section="properties" label={t('افتح الأملاك','Open Properties')}/>}/>}
 <TodayCard icon={Wallet} title={t('التحصيل والمالية','Rent and finance')} hint={d?.rent_enabled?t('ما ينتظر التحقق أو الاعتماد في المال.','Money waiting to be checked or approved.'):undefined}>{!d?.rent_enabled?<p className="pm-standard__note">{t('متوقفة حتى يعتمد المحاسب القواعد.','Off until the accountant approves the rules.')}</p>:<>
 <ul className="pmt-tiles">{([['receipts_to_verify','مقبوضات للتحقق','Receipts to verify'],['arrears','عقود متأخرة','Leases in arrears'],['disputes_open','اعتراضات مفتوحة','Open disputes'],['bills_to_post','فواتير للترحيل','Bills to post'],['bills_to_pay','فواتير للسداد','Bills to pay'],['settlements_to_approve','تسويات للاعتماد','Settlements to approve'],['openings_to_sign','أرصدة افتتاحية للاعتماد','Opening balances to sign'],['deposits_open','تأمينات قيد التسوية','Deposits being settled']] as const).filter(([key])=>d&&Object.prototype.hasOwnProperty.call(d,key)).map(([key,ar,en])=><li key={key} className="pmt-tile"><span className="pmt-tile__label">{t(ar,en)}</span><span className="standard-visually-hidden">: </span><strong className="pmt-tile__value"><bdi>{String(d?.[key])}</bdi></strong></li>)}</ul>
 <div className="pm-standard__actions">{d&&['receipts_to_verify','arrears','promises_due','disputes_open'].some(key=>Object.prototype.hasOwnProperty.call(d,key))&&<ModuleLink section="rent" label={t('افتح التحصيل','Open Rent')}/>} {d&&['bills_to_post','bills_to_pay','settlements_to_approve','openings_to_sign','deposits_open'].some(key=>Object.prototype.hasOwnProperty.call(d,key))&&<ModuleLink section="finance" label={t('افتح مالية الأملاك','Open Property finance')}/>}</div></>}</TodayCard>{promises&&feedRows('promises_due').length>0&&<TodayFeed kind="promises_due" rows={(d.promises_due??[]) as Row[]} onOpen={opener('promises_due')}/>}</div>;
 const refresh=<div className="pm-standard__top-tools"><Button tone="quiet" icon={<RefreshCw aria-hidden="true"/>} busy={read.loading} onClick={()=>{void read.reload();setReadyKey(key=>key+1);}}>{t('تحديث','Refresh')}</Button></div>;
 const heading=<><PageTop phone={phone} title={t('اليوم','Today')} subtitle={t('ما يحتاج إلى شخص الآن، ضمن ما يخصك.','What needs a person now, within what you look after.')} action={refresh}/>{phone&&refresh}{read.error&&d&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={read.retry}/>}</>;
 const tabs=<Tabs label={t('عرض اليوم','Today view')} selectedKey={assigned?'assigned':'overview'} onChange={state.setView} items={[{key:'overview',label:t('نظرة عامة','Overview'),content:assigned?null:<ScreenState status={!d?read.error?'failed':'loading':'ready'} loading={{variant:'list'}} failed={{message:read.error,onRetry:read.retry}}>{d&&overview}</ScreenState>},{key:'assigned',label:t('المسند إليك','Assigned to you'),content:null}]}/>;
 return <section className="pm-standard">{assigned?<AssignedRepairs chrome={<>{heading}{tabs}</>}/>:<>{heading}{tabs}</>}</section>;
}
