/** Original rent/owner-money gate and server read values. No posting, allocation, fee or refund calculations live here. */
import {useEffect,useMemo,useRef,useState} from 'react';
import {useNavigate} from 'react-router-dom';
import type {Row} from '@/lib/propertyManagement/api';
import {LEASE_STATUS,word} from '@/lib/propertyManagement/labels';
import {useHas} from '@/lib/access/useAccess';
import {Button} from '@/components/ui/standard/Button';
import {ChoiceButtons} from '@/components/ui/standard/ChoiceButtons';
import {SelectField} from '@/components/ui/standard/SelectField';
import {ListControls} from '@/components/ui/standard/ListControls';
import {DataList,type DataColumn} from '@/components/ui/standard/DataList';
import {Num} from '@/components/ui/standard/Num';
import {money} from '@/components/ui/standard/format';
import {useListState} from '@/components/ui/standard/useListState';
import {useNarrowScreen} from '@/components/ui/standard/responsive';
import {ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {captureTaskPageReturn,restoreTaskPageReturn,type TaskPageReturn} from '@/components/ui/standard/TaskPage';
import {usePmLoad} from './parts';
import {PmCard,pmDay,pmMoment,PmTop,usePmText} from './standardPm';
import {rentReadLost} from './rentDesign';
import {RentRecord} from './RentRecord';
import {useReturnFrom} from './repairs/links';
import {DepositWorkspace} from './DepositWorkspace';
import {RENT_CHIPS,RENT_STATUSES,RENT_STATUS_WORDS,arDays,byUrgency,historyWords,inBuildingAndOwner,leaseOverdue,rentByBuilding,rentByOwner,rentChipWords,rentChipsOf,rentStatusCounts,rentStatusFrom,rentStatusesOf,rulesFrom,urgencyReason,type RentChip} from './money/rentViews';
import {PmLink,useUnitBuildingLinks} from './money/links';
import {CollectionsFigures} from './money/MoneyToday';
type LeaseRow=Row&{id:string};
const n=(value:unknown)=>Number(value??0)||0;
export default function RentPage(){
 const {t,isAr,language}=usePmText(),returnFrom=useReturnFrom(),fromList=useRef(false),phone=useNarrowScreen(),navigate=useNavigate(),places=useUnitBuildingLinks(),state=useListState('pm-rent',{view:'leases',extras:['lease','receipt','settlement','proposal','status','building','owner']}),failure=useRef<unknown>(null),serial=useRef(0),position=useRef<TaskPageReturn|null>(null),read=usePmLoad(async api=>{const ticket=++serial.current;try{const value=await api.rent({lease:''});if(ticket===serial.current)failure.current=null;return value;}catch(reason){if(ticket===serial.current)failure.current=reason;throw reason;}},[]),reminders=usePmLoad(api=>api.reminders(),[]),[retired,setRetired]=useState(false),[recordOverride,setRecordOverride]=useState<boolean|null>(null),selected=state.extras.lease??'',receipt=state.extras.receipt??'',settlement=state.extras.settlement??'',proposal=state.extras.proposal??'',off=!!read.error&&(/rent_off/.test(String(failure.current))||/accountant|المحاسب/.test(read.error)),data=retired||off?null:read.data,canRecord=recordOverride??!!(data?.can as Row|null)?.record;
 // Change 8 and 10 (docs/pm-daily-money.md): status tabs and the building ranking each have their own key; the account columns come from app_pm_rent_accounts.
 // Item 1: the urgency order, reason and history lines and work chips follow pm.rent.urgency, the building filter pm.rent.by_building, the owner filter
 // pm.rent.by_owner; the server adds the urgency and owner fields only for holders.
 const seesViews=useHas('property','pm.rent.views'),seesBuildings=useHas('property','pm.rent.by_building'),seesUrgency=useHas('property','pm.rent.urgency'),seesOwners=useHas('property','pm.rent.by_owner'),accountsRead=usePmLoad(api=>data?api.rentAccounts():Promise.resolve(null),[!!data]),accounts=useMemo(()=>new Map(((accountsRead.data?.accounts??[]) as Row[]).map(row=>[String(row.id),row])),[accountsRead.data]),today=String(accountsRead.data?.today??'');
 const retry=async()=>{await read.retry();setRetired(false);setRecordOverride(null);void accountsRead.retry().catch(()=>undefined);},retire=()=>{setRetired(true);state.setExtra('receipt','');state.setExtra('lease','');state.setExtra('settlement','');state.setExtra('proposal','');},changed=()=>{void retry().catch(()=>undefined);void reminders.retry().catch(()=>undefined);},capture=()=>{position.current=captureTaskPageReturn();};
 // Going back to the urgency order remounts the accounts list, so DataList's own last column sort cannot outlive it (RV-QC-1).
 const [orderEpoch,setOrderEpoch]=useState(0),urgencyOrder=()=>{state.setSort(undefined);setOrderEpoch(epoch=>epoch+1);};
 useEffect(()=>{if(!retired&&read.error&&rentReadLost(failure.current))setRetired(true);},[retired,read.error]);
 useEffect(()=>{if(selected||settlement||proposal||!position.current)return;const saved=position.current;let frame=0;const restore=()=>{if(restoreTaskPageReturn(saved))position.current=null;else frame=requestAnimationFrame(restore);};frame=requestAnimationFrame(restore);return()=>cancelAnimationFrame(frame);},[selected,settlement,proposal]);
 if(selected&&!retired&&!off)return <RentRecord key={selected} lease={selected} selectedReceiptId={receipt} onReceiptChange={id=>state.setExtra('receipt',id)} onClose={()=>{if(returnFrom&&!fromList.current){returnFrom();return;}fromList.current=false;state.setExtra('receipt','');state.setExtra('lease','');}} onChanged={changed} onUnavailable={retire}/>;
 if(state.view==='deposits'&&data)return <DepositWorkspace canRecord={canRecord} onRecordCan={setRecordOverride} selectedId={settlement} proposalId={proposal} onSelect={id=>state.setExtra('settlement',id)} onProposal={id=>state.setExtra('proposal',id)} onBack={()=>state.setView('leases')} onUnavailable={retire}/>;
 const status=seesViews?rentStatusFrom(state.extras.status??''):'all',query=state.search.trim().toLocaleLowerCase(),rules=seesUrgency?rulesFrom(accountsRead.data?.rules):null,building=seesBuildings?state.extras.building??'':'',owner=seesOwners?state.extras.owner??'':'',chips=(rules?state.filters:[]).filter((key):key is RentChip=>(RENT_CHIPS as readonly string[]).includes(key));
 const everyLease=((data?.leases??[]) as Row[]).map((row):LeaseRow=>({...row,id:String(row.id)}));
 const accountOf=(row:LeaseRow)=>accounts.get(row.id)??null;
 // The building and owner filters narrow everything below them: the four figures, the tab counts, the list and the
 // reminder card. They need the account details; while those are loading or failed the list is shown unfiltered.
 const placed=!!accountsRead.data,narrows=(account:Row|null)=>!placed||inBuildingAndOwner(account,building,owner);
 const all=everyLease.filter(row=>narrows(accountOf(row))),counts=rentStatusCounts(all,accounts);
 const buildingName=(building:Row|null)=>building?String((isAr?building.name:building.name_en||building.name)??''):t('بلا مبنى','No building');
 const matched=all.filter(row=>(status==='all'||rentStatusesOf(row,accountOf(row)).has(status))&&(!query||[row.number,row.unit,row.tenant,buildingName((accountOf(row)?.building??null) as Row|null)].join(' ').toLocaleLowerCase().includes(query))&&(!rules||chips.every(chip=>rentChipsOf(row,accountOf(row),rules).has(chip))));
 // Urgency first unless the person chose a column sort; without the key the list keeps the read's order.
 const rows=rules&&!state.sort?byUrgency(matched,accounts,today):matched;
 const ranked=rentByBuilding(everyLease,accounts),buildingChoices=seesBuildings?ranked:[],ownerChoices=seesOwners?rentByOwner(everyLease,accounts):[];
 const buildingLabel=(id:string)=>id==='none'?t('بلا مبنى','No building'):buildingName((buildingChoices.find(row=>row.id===id)?.building??null) as Row|null)||id;
 const ownerLabel=(id:string)=>ownerChoices.find(row=>row.id===id)?.name||id;
 // "Late on N of M payments in the last 12 months" (or "Paid on time"), from the server (pm.rent.urgency only).
 const history=(row:LeaseRow)=>{const words=rules?historyWords((accountOf(row)?.history??null) as Row|null,rules):null;return words?<span className="pm-money__history">{t(...words)}</span>:null;};
 // Why the row sits where it does: the promise, the follow-up day, or nobody following it up (pm.rent.urgency only).
 const reason=(row:LeaseRow)=>{const words=rules?urgencyReason(row,accountOf(row),today,value=>pmDay(value,language)):null;return words?t(...words):leaseOverdue(row)>0?t('يوجد استحقاق متأخر في القراءة الحالية.','This read has an overdue balance.'):undefined;};
 const days=(since:unknown)=>{if(!since||!today)return 0;return Math.max(0,Math.round((Date.parse(today)-Date.parse(String(since).slice(0,10)))/86400000));};
 const columns:DataColumn<LeaseRow>[]=[
  {key:'tenant',label:t('المستأجر','Tenant'),kind:'text',primary:true,phone:'title',value:row=>row.tenant??row.number},
  {key:'unit',label:t('الوحدة','Unit'),kind:'text',phone:'fact',value:row=>[row.unit,accountOf(row)?.building?buildingName(accountOf(row)!.building as Row):''].filter(Boolean).join(' · '),render:row=>{const account=accountOf(row),building=(account?.building??null) as Row|null;if(phone)return [row.unit,building?buildingName(building):''].filter(Boolean).join(' · ');return <span className="pm-money__stack"><PmLink to={places.unit(account?.unit_id)}>{String(row.unit??'—')}</PmLink>{building&&<PmLink to={places.building(building.id)}>{buildingName(building)}</PmLink>}</span>;}},
  {key:'overdue',label:t('المتأخر','Late'),kind:'money',phone:'number',value:row=>leaseOverdue(row),render:row=>{const overdue=leaseOverdue(row),since=accountOf(row)?.late_since;return overdue>0?<span><Num>{money(overdue,language)}</Num>{since&&!phone?<> · {t('منذ','since')} {pmDay(since,language)} ({isAr?arDays(days(since)):<><Num>{days(since)}</Num> {days(since)===1?'day':'days'}</>})</>:null}{history(row)}</span>:<span><Num>{money(0,language)}</Num>{history(row)}</span>;}},
  {key:'month',label:t('هذا الشهر','This month'),kind:'money',phone:'fact',value:row=>n(accountOf(row)?.month_paid),render:row=>{const a=accountOf(row);return a?<span><Num>{money(n(a.month_paid),language)}</Num> {t('من','of')} <Num>{money(n(a.month_due),language)}</Num></span>:'—';}},
  {key:'next',label:t('الاستحقاق القادم','Next due'),kind:'date',phone:false,value:row=>accountOf(row)?.next_due_on??'',render:row=>{const a=accountOf(row);return a?.next_due_on?<span>{pmDay(a.next_due_on,language)} · <Num>{money(n(a.next_due_left),language)}</Num></span>:'—';}},
  {key:'last',label:t('آخر دفعة','Last payment'),kind:'date',phone:'fact',value:row=>accountOf(row)?.last_paid_on??'',render:row=>{const a=accountOf(row);return a?.last_paid_on?<span>{pmDay(a.last_paid_on,language)} ({isAr?arDays(days(a.last_paid_on)):<><Num>{days(a.last_paid_on)}</Num> {days(a.last_paid_on)===1?'day':'days'}</>})</span>:'—';}},
  {key:'status',label:t('الحالة','Status'),kind:'status',phone:'chip',value:row=>{const a=accountOf(row);if(!row.has_schedule)return {label:t('بلا جدول','No schedule'),tone:'sand'};if(a?.promise)return {label:t('وعد بالسداد','Promise to pay'),tone:'sand'};if(a?.partial)return {label:t('مدفوع جزئياً','Partly paid'),tone:'sand'};if(n(a?.pending_count)>0)return {label:t('بانتظار التحقق','Awaiting verification'),tone:'quiet'};return {label:word(LEASE_STATUS,String(row.status),isAr),tone:'quiet'};}},
 ];
 // The building and owner filters (rule 12: one filter row; rule 5: each choice shows as a removable chip). Buildings
 // (pm.rent.by_building) are ranked most late first with their late amount and late leases; owners (pm.rent.by_owner)
 // by the late amount on their units weighed by their share.
 const buildingOptions=[{value:'',label:t('كل المباني','All buildings')},...buildingChoices.map(row=>({value:row.id||'none',label:row.late>0?`${buildingName(row.building)} · ${money(row.late,language)} · ${t('عقود متأخرة','late leases')} ${row.lateLeases}`:buildingName(row.building)}))];
 const ownerOptions=[{value:'',label:t('كل الملاك','All owners')},...ownerChoices.map(row=>({value:row.id,label:row.late>0?`${row.name} · ${t('حصته من المتأخر','share of late rent')} ${money(row.late,language)} · ${t('عقود متأخرة','late leases')} ${row.lateLeases}`:row.name}))];
 const moreFilters=buildingChoices.length||ownerChoices.length?<div className="pm-money__filters">
  {seesBuildings&&<SelectField label={t('المبنى','Building')} value={building} options={buildingOptions} onChange={value=>state.setExtra('building',value)}/>}
  {seesOwners&&<SelectField label={t('المالك','Owner')} value={owner} options={ownerOptions} onChange={value=>state.setExtra('owner',value)}/>}
 </div>:undefined;
 const filterChips=[...(building?[{key:'building',label:`${t('المبنى','Building')}: ${buildingLabel(building)}`,onRemove:()=>state.setExtra('building','')}]:[]),...(owner?[{key:'owner',label:`${t('المالك','Owner')}: ${ownerLabel(owner)}`,onRemove:()=>state.setExtra('owner','')}]:[])];
 const clearAll=()=>{state.setSearch('');state.setFilters([]);state.setExtra('building','');state.setExtra('owner','');urgencyOrder();};
 const reminderRows=((reminders.data?.reminders??[]) as Row[]).map(row=>({...row,id:String(row.lease_id)})).filter(row=>narrows(accounts.get(row.id)??null));
 return <section className="pm-standard"><PmTop phone={phone} title={t('التحصيل','Collections')} subtitle={t('المقبوض دليل حتى يُتحقق منه؛ لا يحرّك النظام أموالاً.','A receipt is evidence until verified; the system moves no money.')} refresh={{busy:read.loading||reminders.loading||accountsRead.loading,onClick:()=>{void retry().catch(()=>undefined);void reminders.retry().catch(()=>undefined);}}}/>
 <ChoiceButtons label={t('العرض','View')} value={state.view==='deposits'?'deposits':'leases'} onChange={state.setView} options={[{value:'leases',label:t('العقود والتحصيل','Leases and collections')},{value:'deposits',label:t('تأمينات الخروج','Deposits at move-out')}]}/>{off&&<PmCard title={t('الإيجارات وأموال الملاك متوقفة','Rent and owner money are off')}><p>{read.error}</p><p className="pm-standard__note">{t('تُشغل بعد اعتماد المحاسب قواعد القيد وتسجيل من اعتمدها ومتى.','Enable it after the accountant approves the posting rules and the approver and date are recorded.')}</p><Button tone="secondary" onClick={()=>navigate('/property-management/settings')}>{t('الإعدادات','Settings')}</Button></PmCard>}
 {read.error&&data&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={retry}/>}
 <ScreenState status={!data?off||read.error||retired?'failed':'loading':'ready'} loading={{variant:'list'}} failed={{message:off?t('الإيجارات وأموال الملاك متوقفة.','Rent and owner money are off.'):retired?t('لم تعد قراءة التحصيل متاحة.','Collections are no longer available.'):read.error,onRetry:retry}}>
 {accountsRead.error&&<RevealedFailureBanner placement="in-place" message={accountsRead.error+t(' تظهر العقود بلا تفاصيل الحساب.',' Leases are shown without their account details.')} attempt={1} onRetry={accountsRead.retry}/>}
 {seesViews&&accountsRead.data&&<CollectionsFigures leases={all} accounts={accounts} today={today}/>}
 <><ListControls views={seesViews?RENT_STATUSES.map(key=>({key,label:t(...RENT_STATUS_WORDS[key]),count:counts[key]})):[]} activeView={status} onViewChange={key=>state.setExtra('status',key==='all'?'':key)} search={state.search} onSearchChange={state.setSearch} quickFilters={rules?RENT_CHIPS.map(key=>({key,label:t(...rentChipWords(key,rules))})):[]} activeFilters={chips} onActiveFiltersChange={state.setFilters} extraFilters={filterChips} moreFilters={moreFilters} moreFiltersLabel={seesBuildings&&seesOwners?t('المبنى والمالك','Building and owner'):seesOwners?t('المالك','Owner'):t('المبنى','Building')} resultCount={rows.length} onClearFilters={clearAll} searchLabel={t('ابحث بالمستأجر أو الوحدة أو المبنى أو العقد','Search by tenant, unit, building or lease')}/>{rules&&state.sort&&<div className="pm-money__resort"><Button tone="quiet" onClick={()=>urgencyOrder()}>{t('الترتيب حسب الأولوية','Order by urgency')}</Button></div>}<DataList<LeaseRow> key={orderEpoch} rows={rows} limit={state.limit} onLimitChange={state.setLimit} sort={state.sort} onSortChange={state.setSort} resetKey={state.resetKey} filtered={!!query||status!=='all'||chips.length>0||!!building||!!owner} onOpen={row=>{capture();fromList.current=true;state.setExtra('lease',row.id);}} lateReason={reason} empty={{text:status==='all'?t('لا توجد عقود في قراءة التحصيل الحالية.','There are no leases in the current collections read.'):t('لا عقود في هذه الحالة الآن.','No leases in this status right now.')}} columns={columns}/></>

 {<PmCard title={t('من يُذكَّر الآن','Who to remind now')}>{reminders.data&&<p className="pm-standard__note">{t('حسب قراءة','As of')} {pmMoment(reminders.data.as_of,language)}</p>}{reminders.error&&<RevealedFailureBanner placement="in-place" message={reminders.error+(reminders.data?t(' آخر قراءة ظاهرة.',' The last read is shown.'):'')} attempt={1} onRetry={reminders.retry}/>}<ScreenState status={!reminders.data?reminders.error?'failed':'loading':'ready'} loading={{variant:'list'}} failed={{message:reminders.error,onRetry:reminders.retry}}><DataList<Row & {id:string}> rows={reminderRows} onOpen={row=>{capture();fromList.current=true;state.setExtra('lease',row.id);}} empty={{text:t('لا أحد في قراءة التذكير الحالية.','There is nobody in the current reminder read.')}} columns={[{key:'number',label:t('العقد','Lease'),kind:'text',primary:true,phone:'title'},{key:'tenant',label:t('المستأجر','Tenant'),kind:'text',phone:'fact',value:row=>(row.tenant as Row|null)?.name},{key:'overdue',label:t('المتأخر','Overdue'),kind:'money',phone:'number',value:row=>(row.balance as Row)?.overdue},{key:'oldest_due',label:t('منذ','Since'),kind:'date',phone:'fact'}]}/></ScreenState><p className="pm-standard__note">{t('تستبعد القراءة ما ينتظر التحقق والمعترض عليه ومن لديه وعد مفتوح بالسداد. هذه قائمة للتذكير؛ لا تُرسل رسائل تلقائياً.','The read excludes pending verification, disputed amounts and open promises to pay. This reminder list sends no messages automatically.')}</p></PmCard>}
 </ScreenState></section>;
}
