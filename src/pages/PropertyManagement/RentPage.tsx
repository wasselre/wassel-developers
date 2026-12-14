/** Original rent/owner-money gate and server read values. No posting, allocation, fee or refund calculations live here. */
import {clipText,shortDay as shortDayNode,shortDayText} from './money/shortDay';
import {useEffect,useMemo,useRef,useState} from 'react';
import {useNavigate} from 'react-router-dom';
import type {Row} from '@/lib/propertyManagement/api';
import {LEASE_STATUS,word} from '@/lib/propertyManagement/labels';
import {useHas} from '@/lib/access/useAccess';
import {Button} from '@/components/ui/standard/Button';
import {KeyFigure,type KeyFigureProps} from '@/components/ui/standard/KeyFigure';
import {ViewSwitch,viewSwitchTabId} from '@/components/ui/standard/ViewSwitch';
import {HelpButton} from '@/components/ui/standard/HelpButton';
import {SelectField} from '@/components/ui/standard/SelectField';
import {ListControls} from '@/components/ui/standard/ListControls';
import {DataList,type DataColumn} from './PmDataList';
import {Num} from '@/components/ui/standard/Num';
import {EmptyLine} from '@/components/ui/standard/EmptyLine';
import {amountOnly,money} from '@/components/ui/standard/format';
import {useListState} from '@/components/ui/standard/useListState';
import {openKeepingPlace} from '@/components/ui/standard/useBackWithState';
import {useNarrowScreen} from '@/components/ui/standard/responsive';
import {ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {captureTaskPageReturn,restoreTaskPageReturn,type TaskPageReturn} from '@/components/ui/standard/TaskPage';
import {usePmLoad} from './parts';
import {usePmCards} from './pmRoom';
import {PmCard,PmTop,pmDay,pmMoment,usePmText} from './standardPm';
import {rentReadLost} from './rentDesign';
import {RentRecord} from './RentRecord';
import {useReturnFrom} from './repairs/links';
import {DepositWorkspace} from './DepositWorkspace';
import {RENT_CHIPS,RENT_STATUSES,RENT_STATUS_WORDS,arDays,byUrgency,historyShort,historyWords,inBuildingAndOwner,leaseOverdue,rentByBuilding,rentByOwner,rentChipWords,rentChipsOf,rentStatusCounts,rentStatusFrom,rentStatusesOf,rulesFrom,urgencyReason,urgencyShort,type RentChip} from './money/rentViews';
import {FilterChip,StatusChip} from '@/components/ui/standard/Chips';
import {PmLink,useUnitBuildingLinks} from './money/links';
import {collectionsFigures} from './money/MoneyToday';
import {RefundReviews} from './money/RefundReviewList';
import {refundReviews} from './money/refundReviews';
import {leaseHref} from './lease/links';
import {useCanAccessPage} from '@/hooks/usePermission';
import './money/money.css';
type LeaseRow=Row&{id:string};
const n=(value:unknown)=>Number(value??0)||0;
export default function RentPage(){
 const {t,isAr,language}=usePmText(),returnFrom=useReturnFrom(),fromList=useRef(false),phone=useNarrowScreen(),cards=usePmCards(),navigate=useNavigate(),places=useUnitBuildingLinks(),state=useListState('pm-rent',{view:'leases',extras:['lease','receipt','settlement','proposal','status','building','owner']}),failure=useRef<unknown>(null),serial=useRef(0),position=useRef<TaskPageReturn|null>(null),read=usePmLoad(async api=>{const ticket=++serial.current;try{const value=await api.rent({lease:''});if(ticket===serial.current)failure.current=null;return value;}catch(reason){if(ticket===serial.current)failure.current=reason;throw reason;}},[]),reminders=usePmLoad(api=>api.reminders(),[]),[retired,setRetired]=useState(false),[recordOverride,setRecordOverride]=useState<boolean|null>(null),selected=state.extras.lease??'',receipt=state.extras.receipt??'',settlement=state.extras.settlement??'',proposal=state.extras.proposal??'',off=!!read.error&&(/rent_off/.test(String(failure.current))||/accountant|المحاسب/.test(read.error)),data=retired||off?null:read.data,canRecord=recordOverride??!!(data?.can as Row|null)?.record;
 // Change 8 and 10 (docs/pm-daily-money.md): status tabs and the building ranking each have their own key; the account columns come from app_pm_rent_accounts.
 // Item 1: the urgency order, reason and history lines and work chips follow pm.rent.urgency, the building filter pm.rent.by_building, the owner filter
 // pm.rent.by_owner; the server adds the urgency and owner fields only for holders.
 const opensLeases=useCanAccessPage('pm_leasing'),seesViews=useHas('property','pm.rent.views'),seesBuildings=useHas('property','pm.rent.by_building'),seesUrgency=useHas('property','pm.rent.urgency'),seesOwners=useHas('property','pm.rent.by_owner'),accountsRead=usePmLoad(api=>data?api.rentAccounts():Promise.resolve(null),[!!data]),accounts=useMemo(()=>new Map(((accountsRead.data?.accounts??[]) as Row[]).map(row=>[String(row.id),row])),[accountsRead.data]),today=String(accountsRead.data?.today??'');
 const retry=async()=>{await read.retry();setRetired(false);setRecordOverride(null);void accountsRead.retry().catch(()=>undefined);},retire=()=>{setRetired(true);state.setExtra('receipt','');state.setExtra('lease','');state.setExtra('settlement','');state.setExtra('proposal','');},changed=()=>{void retry().catch(()=>undefined);void reminders.retry().catch(()=>undefined);},capture=()=>{position.current=captureTaskPageReturn();},
  // RV-D87-2 (F5): a lease opened from a list is a history entry of its own, so the browser's or phone's back returns to
  // Collections as it was left; closing it goes back the same way.
  openLease=(id:string)=>{capture();fromList.current=true;const params=new URLSearchParams(state.query);params.delete('pm-rent-x-receipt');params.set('pm-rent-x-lease',id);openKeepingPlace(`${window.location.pathname}?${params}${window.location.hash}`);};
 // Going back to the urgency order remounts the accounts list, so DataList's own last column sort cannot outlive it (RV-QC-1).
 const [orderEpoch,setOrderEpoch]=useState(0),urgencyOrder=()=>{state.setSort(undefined);setOrderEpoch(epoch=>epoch+1);};
 useEffect(()=>{if(!retired&&read.error&&rentReadLost(failure.current))setRetired(true);},[retired,read.error]);
 useEffect(()=>{if(selected||settlement||proposal||!position.current)return;const saved=position.current;let frame=0;const restore=()=>{if(restoreTaskPageReturn(saved))position.current=null;else frame=requestAnimationFrame(restore);};frame=requestAnimationFrame(restore);return()=>cancelAnimationFrame(frame);},[selected,settlement,proposal]);
 if(selected&&!retired&&!off)return <RentRecord key={selected} lease={selected} selectedReceiptId={receipt} onReceiptChange={id=>state.setExtra('receipt',id)} onClose={()=>{if(returnFrom&&!fromList.current){returnFrom();return;}if(fromList.current&&(window.history.state as {standardCanReturn?:boolean}|null)?.standardCanReturn){fromList.current=false;window.history.back();return;}fromList.current=false;state.setExtra('receipt','');state.setExtra('lease','');}} onChanged={changed} onUnavailable={retire}/>;
 // The deposits view is a view of this page: the same title, ⓘ and view switch, in the same place (owner, 8 Dec).
 const refunds=refundReviews(data),rentHelp={topic:t('التحصيل','Collections'),content:<p>{t('المقبوض دليل حتى يُتحقق منه؛ لا يحرّك النظام أموالاً.','A receipt is evidence until verified; the system moves no money.')}</p>},rentViews=<ViewSwitch id="pm-rent-view" panelId="pm-rent-panel" label={t('العرض','View')} value={state.view==='deposits'||state.view==='refunds'?state.view:'leases'} onChange={state.setView} items={[{key:'leases',label:t('العقود والتحصيل','Leases and collections')},{key:'deposits',label:t('تأمينات الخروج','Deposits at move-out')},...(refunds.length||state.view==='refunds'?[{key:'refunds',label:t('الاسترداد','Refunds'),count:refunds.length}]:[])]}/>;
 // UI-CD-1: paid dues of cancelled leases waiting for the office's refund decision; the view is offered while there are any
 // (or it is open), under the same pm.rent.view as the page.
 if(state.view==='refunds'&&data)return <section className="pm-standard pm-money-scope"><PmTop phone={phone} title={t('التحصيل','Collections')} help={rentHelp} views={rentViews} refresh={{busy:read.loading,onClick:()=>{void retry().catch(()=>undefined);}}}/><div id="pm-rent-panel" role="tabpanel" aria-labelledby={viewSwitchTabId('pm-rent-view','refunds')}><PmCard title={t('بانتظار مراجعة الاسترداد','Waiting for refund review')}><RefundReviews rows={refunds} canDecide={!!(data.can as Row|null)?.refund_decide} leaseHref={(id:string)=>opensLeases?leaseHref(id):null} onDecided={()=>{void retry().catch(()=>undefined);}}/></PmCard></div></section>;
 if(state.view==='deposits'&&data)return <DepositWorkspace canRecord={canRecord} onRecordCan={setRecordOverride} selectedId={settlement} proposalId={proposal} onSelect={id=>state.setExtra('settlement',id)} onProposal={id=>state.setExtra('proposal',id)} onUnavailable={retire} head={parts=><PmTop phone={phone} title={t('التحصيل','Collections')} help={rentHelp} views={rentViews} {...parts}/>} panelBy={viewSwitchTabId('pm-rent-view','deposits')}/>;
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
 // RV-P13R-1: the Next column became the second line of «هذا الشهر»; an old saved `sort=next` is dropped, so such a
 // link falls back to the urgency order (which already puts the nearest dues first) instead of the read's order.
 const sort=state.sort&&state.sort.key!=='next'?state.sort:undefined;
 const rows=rules&&!sort?byUrgency(matched,accounts,today):matched;
 const ranked=rentByBuilding(everyLease,accounts),buildingChoices=seesBuildings?ranked:[],ownerChoices=seesOwners?rentByOwner(everyLease,accounts):[];
 const buildingLabel=(id:string)=>id==='none'?t('بلا مبنى','No building'):buildingName((buildingChoices.find(row=>row.id===id)?.building??null) as Row|null)||id;
 const ownerLabel=(id:string)=>ownerChoices.find(row=>row.id===id)?.name||id;
 // "Late on N of M payments in the last 12 months" (or "Paid on time"), from the server (pm.rent.urgency only).
 const history=(row:LeaseRow)=>{const value=(accountOf(row)?.history??null) as Row|null,short=rules?historyShort(value):null,words=rules?historyWords(value,rules):null;return short&&words?<span className="pm-money__history" title={t(...words)}>{t(...short)}<span className="pm-money__sr">{' · '}{t(...words)}</span></span>:'—';};
 // Why the row sits where it does: the promise, the follow-up day, or nobody following it up (pm.rent.urgency only).
 const reason=(row:LeaseRow)=>{const words=rules?urgencyReason(row,accountOf(row),today,value=>cards?shortDayText(value,language,isAr):pmDay(value,language).replace(/^\S+\s/,''),true):null;return words?t(...words):leaseOverdue(row)>0?t('يوجد استحقاق متأخر في القراءة الحالية.','This read has an overdue balance.'):undefined;};
 const days=(since:unknown)=>{if(!since||!today)return 0;return Math.max(0,Math.round((Date.parse(today)-Date.parse(String(since).slice(0,10)))/86400000));};
 // P13.S5.4: the unit sits in the column header, so the cells show bare figures; «منذ» and the days sit on a second short line.
 // P13.S5.7: a cell shows the short date; the weekday stays in its hover title.
 // A table cell's day: day and short month (the full day in its title), so the row stays one line wide enough to fit.
 const shortDay=(value:unknown)=>shortDayNode(value,language,isAr);
 const statusOf=(row:LeaseRow):{label:string;tone:'sand'|'quiet'}=>{const a=accountOf(row);if(!row.has_schedule)return {label:t('بلا جدول','No schedule'),tone:'sand'};if(a?.promise)return {label:t('وعد بالسداد','Promise to pay'),tone:'sand'};if(a?.partial)return {label:t('مدفوع جزئياً','Partly paid'),tone:'sand'};if(n(a?.pending_count)>0)return {label:t('بانتظار التحقق','Awaiting verification'),tone:'quiet'};return {label:word(LEASE_STATUS,String(row.status),isAr),tone:'quiet'};};
 const columns:DataColumn<LeaseRow>[]=[
  {key:'tenant',label:t('المستأجر','Tenant'),kind:'text',primary:true,phone:'title',value:row=>row.tenant??row.number,/* RV-P13Q-1: a long name is one line with «…», whole in its title; a phone card wraps it whole */render:row=>clipText(row.tenant??row.number)},
  // The status tag sits beside the tenant, so a narrow window cuts a date column, never the tag (P13.S5.2).
  // On a computer the status tag says why a late lease is urgent, in a few words; its sentence is in the title and read
  // aloud beside it. A phone card keeps the sentence under its title and the lease's own status here.
  {key:'status',label:t('الحالة','Status'),kind:'status',phone:'chip',render:cards?row=>reason(row)?null:<StatusChip tone={statusOf(row).tone}>{statusOf(row).label}</StatusChip>:row=>{const short=rules?urgencyShort(row,accountOf(row),today):leaseOverdue(row)>0?(['متأخر','Late'] as [string,string]):null,words=reason(row);if(!short)return <StatusChip tone={statusOf(row).tone}>{statusOf(row).label}</StatusChip>;return <span title={words}><StatusChip tone="danger">{t(...short)}</StatusChip>{words&&<span className="pm-money__sr"> · {words}</span>}</span>;},value:row=>statusOf(row)},
  {key:'unit',label:t('الوحدة','Unit'),kind:'text',phone:'fact',value:row=>[row.unit,accountOf(row)?.building?buildingName(accountOf(row)!.building as Row):''].filter(Boolean).join(' · '),render:row=>{const account=accountOf(row),building=(account?.building??null) as Row|null;if(cards)return <span className="pm-money__place">{[row.unit,building?buildingName(building):''].filter(Boolean).join(' · ')}</span>;return <span className="pm-money__stack" title={[row.unit,building?buildingName(building):''].filter(Boolean).join(' · ')}><PmLink to={places.unit(account?.unit_id)}>{String(row.unit??'—')}</PmLink>{building&&<PmLink to={places.building(building.id)}>{buildingName(building)}</PmLink>}</span>;}},
  {key:'overdue',label:t('المتأخر (ر.س)','Late (SAR)'),kind:'money',phone:'number',value:row=>leaseOverdue(row),render:row=>{const overdue=leaseOverdue(row),late=accountOf(row)?.late_since;const timesLate=rules?<>{n(((accountOf(row)?.history??null) as Row|null)?.late)>0?<>{t('مرات التأخر','Times late')} </>:null}{history(row)}</>:null;
   // RV-QC-PC-1: on a phone the amount stands alone; the late count is its own fact below (P13.S9.4, a 2-3 line card).
   if(cards)return <Num>{money(overdue,language)}</Num>;// RV-P13D-1: the late history is this cell's quiet second line, named in it, so the header stays short at 972 px.
   return <span className="pm-money__stack" title={overdue>0&&late?`${t('منذ','Since')} ${pmDay(late,language)}`:undefined}><Num>{amountOnly(overdue)}</Num>{timesLate&&<span className="pm-money__sub">{timesLate}</span>}</span>;}},
  // RV-QC-PC-1: a late phone card's red reason line names its cause («وعد بالسداد يحلّ اليوم»), so it shows no status chip beside it;
  // a phone card keeps the unit and the late count; this month and the last payment are on the lease page
  // it opens (its schedule and receipts), so the card stays two or three lines.
  ...(cards&&rules?[{key:'times_late',label:t('مرات التأخر','Times late'),kind:'text' as const,phone:'fact' as const,value:(row:LeaseRow)=>{const short=historyShort((accountOf(row)?.history??null) as Row|null);return short?t(...short):'';},render:(row:LeaseRow)=>{const value=history(row);return value==='—'?null:value;}}]:[]),// RV-QC19-2: a lease with no due payments yet shows no late count on its card, so the unit keeps the room.

  {key:'month',label:t('هذا الشهر (ر.س)','This month (SAR)'),kind:'money',phone:false,value:row=>n(accountOf(row)?.month_paid),render:row=>{const a=accountOf(row);if(!a)return '—';if(cards)return <span><Num>{money(n(a.month_paid),language)}</Num> {t('من','of')} <Num>{money(n(a.month_due),language)}</Num></span>;
   // P13.S5.1 at the app's 972 px: the next instalment is this cell's quiet second line, not a column of its own (RV-P13D-1).
   return <span className="pm-money__stack"><span><Num>{amountOnly(n(a.month_paid))}</Num> {t('من','of')} <Num>{amountOnly(n(a.month_due))}</Num></span>{a.next_due_on?<span className="pm-money__sub">{t('القادم','Next')} {shortDay(a.next_due_on)} · <Num>{amountOnly(n(a.next_due_left))}</Num></span>:null}</span>;}},
  {key:'last',label:t('آخر دفعة','Last payment'),kind:'date',phone:false,value:row=>accountOf(row)?.last_paid_on??'',render:row=>{const a=accountOf(row);if(!a?.last_paid_on)return '—';return cards?<span>{pmDay(a.last_paid_on,language)} ({isAr?arDays(days(a.last_paid_on)):<><Num>{days(a.last_paid_on)}</Num> {days(a.last_paid_on)===1?'day':'days'}</>})</span>:<span title={`${pmDay(a.last_paid_on,language)} · ${isAr?arDays(days(a.last_paid_on)):`${days(a.last_paid_on)} ${days(a.last_paid_on)===1?'day':'days'}`}`}>{shortDay(a.last_paid_on)}</span>;}},
 ];
 // The building and owner filters (rule 12: one filter row; rule 5: each choice shows as a removable chip). Buildings
 // (pm.rent.by_building) are ranked most late first with their late amount and late leases; owners (pm.rent.by_owner)
 // by the late amount on their units weighed by their share.
 const buildingOptions=[{value:'',label:t('كل المباني','All buildings')},...buildingChoices.map(row=>({value:row.id||'none',label:row.late>0?`${buildingName(row.building)} · ${money(row.late,language)} · ${t('عقود متأخرة','late leases')} ${row.lateLeases}`:buildingName(row.building)}))];
 const ownerOptions=[{value:'',label:t('كل الملاك','All owners')},...ownerChoices.map(row=>({value:row.id,label:row.late>0?`${row.name} · ${t('حصته من المتأخر','share of late rent')} ${money(row.late,language)} · ${t('عقود متأخرة','late leases')} ${row.lateLeases}`:row.name}))];
 // UI-P13M-7: the follow-up chips sit in the filter sheet, so the computer's filter row keeps the views on one line; a chosen
 // one shows in the row as a removable chip. «وعد حلّ موعده» stays in the row (or is the promises box).
 const sheetChips=rules?RENT_CHIPS.filter(key=>key!=='promise_due'):[],toggleChip=(key:RentChip,on:boolean)=>state.setFilters(on?[...chips.filter(chip=>chip!==key),key]:chips.filter(chip=>chip!==key));
 const moreFilters=buildingChoices.length||ownerChoices.length||sheetChips.length?<div className="pm-money__filters">
  {sheetChips.length>0&&<div className="pm-money__sheet-chips" role="group" aria-label={t('المتابعة','Follow-up')}><span className="pm-money__sheet-label">{t('المتابعة','Follow-up')}</span><div className="pm-money__sheet-row">{sheetChips.map(key=><FilterChip key={key} pressed={chips.includes(key)} onChange={on=>toggleChip(key,on)}>{t(...rentChipWords(key,rules!))}</FilterChip>)}</div></div>}
  {seesBuildings&&<SelectField label={t('المبنى','Building')} value={building} options={buildingOptions} onChange={value=>state.setExtra('building',value)}/>}
  {seesOwners&&<SelectField label={t('المالك','Owner')} value={owner} options={ownerOptions} onChange={value=>state.setExtra('owner',value)}/>}
 </div>:undefined;
 const filterChips=[...(rules?chips.filter(key=>key!=='promise_due').map(key=>({key:`chip-${key}`,label:t(...rentChipWords(key,rules)),onRemove:()=>state.setFilters(chips.filter(chip=>chip!==key))})):[]),...(building?[{key:'building',label:`${t('المبنى','Building')}: ${buildingLabel(building)}`,onRemove:()=>state.setExtra('building','')}]:[]),...(owner?[{key:'owner',label:`${t('المالك','Owner')}: ${ownerLabel(owner)}`,onRemove:()=>state.setExtra('owner','')}]:[])];
 const clearAll=()=>{state.setSearch('');state.setFilters([]);state.setExtra('building','');state.setExtra('owner','');urgencyOrder();};
 // P13.S3.4: the key-figure boxes are the list's filters. «متأخر» and «بانتظار التحقق» pick their status, «وعود حلّ موعدها»
 // presses the promise-due work chip (pm.rent.urgency); «مستحق هذا الشهر» filters nothing. The other statuses stay views.
 const boxes=seesViews&&!!accountsRead.data,figures=collectionsFigures(all,accounts,today),promiseBox=boxes&&!!rules;
 const box=boxes&&(status==='late'||status==='pending')?status:promiseBox&&chips.includes('promise_due')?'promise':null;
 const pick=(key:'late'|'pending'|'promise')=>{
  if(box===key){if(key==='promise')state.setFilters(chips.filter(chip=>chip!=='promise_due'));else state.setExtra('status','');return;}
  if(key==='promise'){state.setExtra('status','');state.setFilters([...chips.filter(chip=>chip!=='promise_due'),'promise_due']);return;}
  state.setFilters(chips.filter(chip=>chip!=='promise_due'));state.setExtra('status',key);
 };
 const figure=(key:'late'|'pending'|'promise'|null,props:Omit<Extract<KeyFigureProps,{onSelect:()=>void}>,'selected'|'onSelect'>)=>key&&(key!=='promise'||promiseBox)?<KeyFigure {...props} selected={box===key} onSelect={()=>pick(key)}/>:<KeyFigure {...props}/>;
 const views=seesViews?RENT_STATUSES.filter(key=>!boxes||(key!=='late'&&key!=='pending')).map(key=>({key,label:t(...RENT_STATUS_WORDS[key]),count:counts[key]})):[];
 const quickFilters=rules?RENT_CHIPS.filter(key=>key==='promise_due'&&!promiseBox).map(key=>({key,label:t(...rentChipWords(key,rules))})):[];
 const busy=read.loading||reminders.loading||accountsRead.loading,refresh=()=>{void retry().catch(()=>undefined);void reminders.retry().catch(()=>undefined);};
 const reminderRows=((reminders.data?.reminders??[]) as Row[]).map(row=>({...row,id:String(row.lease_id)})).filter(row=>narrows(accounts.get(row.id)??null));

 // P13.S1: one header row: the title with its ⓘ, the page's two views as a compact switch, and a quiet refresh icon.
 return <section className="pm-standard pm-money-scope"><PmTop phone={phone} title={t('التحصيل','Collections')} help={rentHelp} views={rentViews} refresh={{busy,onClick:refresh}}/>
 <div id="pm-rent-panel" role="tabpanel" aria-labelledby={viewSwitchTabId('pm-rent-view','leases')}>{off&&<PmCard title={t('الإيجارات وأموال الملاك متوقفة','Rent and owner money are off')}><p>{read.error}</p><p className="pm-standard__note">{t('تُشغل بعد اعتماد المحاسب قواعد القيد وتسجيل من اعتمدها ومتى.','Enable it after the accountant approves the posting rules and the approver and date are recorded.')}</p><Button tone="secondary" onClick={()=>navigate('/property-management/settings')}>{t('الإعدادات','Settings')}</Button></PmCard>}
 {read.error&&data&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={retry}/>}
 <ScreenState status={!data?off||read.error||retired?'failed':'loading':'ready'} loading={{variant:'list'}} failed={{message:off?t('الإيجارات وأموال الملاك متوقفة.','Rent and owner money are off.'):retired?t('لم تعد قراءة التحصيل متاحة.','Collections are no longer available.'):read.error,onRetry:retry}}>
 {accountsRead.error&&<RevealedFailureBanner placement="in-place" message={accountsRead.error+t(' تظهر العقود بلا تفاصيل الحساب.',' Leases are shown without their account details.')} attempt={1} onRetry={accountsRead.retry}/>}
 {boxes&&<div className="standard-key-figures pm-money__boxes" role="group" aria-label={t('أرقام التحصيل','Collections figures')}>
  {figure('late',{label:t('متأخر (ر.س)','Late (SAR)'),value:amountOnly(figures.late),tone:figures.late?'danger':'default',hint:<>{t('عقود متأخرة','Leases late')}: <Num>{figures.lateLeases}</Num></>})}
  {figure(null,{label:t('مستحق الشهر (ر.س)','Due in month (SAR)'),value:amountOnly(figures.due),hint:figures.percent!==null?<>{t('سُدّد منه','Paid of it')}: <Num>{figures.percent+'%'}</Num></>:undefined})}
  {figure('pending',{label:t('بانتظار التحقق','Awaiting verification'),value:figures.pending,hint:t('دفعات','payments')})}
  {figure('promise',{label:t('وعود حلّ موعدها','Promises due'),value:figures.promises,hint:t('حتى اليوم','by today')})}
 </div>}
 <><ListControls fitViews views={views} activeView={status} defaultView="all" onViewChange={key=>state.setExtra('status',key==='all'?'':key)} search={state.search} onSearchChange={state.setSearch} quickFilters={quickFilters} activeFilters={chips.filter(key=>key==='promise_due')} onActiveFiltersChange={keys=>state.setFilters([...chips.filter(key=>key!=='promise_due'),...keys])} extraFilters={filterChips} outsideFiltersOn={box?1:0} outsideFigureIsCount={box==='promise'} totalShownElsewhere={seesViews} moreFilters={moreFilters} moreFiltersLabel={sheetChips.length?t('تصفية أخرى','More filters'):seesBuildings&&seesOwners?t('المبنى والمالك','Building and owner'):seesOwners?t('المالك','Owner'):t('المبنى','Building')} resultCount={rows.length} onClearFilters={clearAll} searchLabel={t('ابحث بالمستأجر أو الوحدة أو المبنى أو العقد','Search by tenant, unit, building or lease')}/>{rules&&state.sort&&<div className="pm-money__resort"><Button tone="quiet" onClick={()=>urgencyOrder()}>{t('الترتيب حسب الأولوية','Order by urgency')}</Button></div>}<DataList<LeaseRow> key={orderEpoch} rows={rows} totalShownElsewhere={seesViews} limit={state.limit} onLimitChange={state.setLimit} sort={sort} onSortChange={state.setSort} resetKey={state.resetKey} filtered={!!query||status!=='all'||chips.length>0||!!building||!!owner} onOpen={row=>openLease(String(row.id))} lateReason={cards?reason:undefined} empty={{text:status==='all'?t('لا توجد عقود في قراءة التحصيل الحالية.','There are no leases in the current collections read.'):t('لا عقود في هذه الحالة الآن.','No leases in this status right now.')}} columns={columns}/></>

 {<PmCard title={t('من يُذكَّر الآن','Who to remind now')} actions={<HelpButton topic={t('من يُذكَّر الآن','Who to remind now')}><p>{t('تستبعد القراءة ما ينتظر التحقق والمعترض عليه ومن لديه وعد مفتوح بالسداد. هذه قائمة للتذكير؛ لا تُرسل رسائل تلقائياً.','The read excludes pending verification, disputed amounts and open promises to pay. This reminder list sends no messages automatically.')}</p></HelpButton>}>{reminders.data&&<p className="pm-standard__note">{t('حسب قراءة','As of')} {pmMoment(reminders.data.as_of,language)}</p>}{reminders.error&&<RevealedFailureBanner placement="in-place" message={reminders.error+(reminders.data?t(' آخر قراءة ظاهرة.',' The last read is shown.'):'')} attempt={1} onRetry={reminders.retry}/>}<ScreenState status={!reminders.data?reminders.error?'failed':'loading':'ready'} loading={{variant:'list'}} failed={{message:reminders.error,onRetry:reminders.retry}}>{reminderRows.length===0?<EmptyLine message={t('لا أحد في قراءة التذكير الحالية.','There is nobody in the current reminder read.')}/>:<DataList<Row & {id:string}> rows={reminderRows} pageSize={5} onOpen={row=>openLease(String(row.id))} empty={{text:t('لا أحد في قراءة التذكير الحالية.','There is nobody in the current reminder read.')}} columns={[{key:'number',label:t('العقد','Lease'),kind:'text',primary:true,phone:'title'},{key:'tenant',label:t('المستأجر','Tenant'),kind:'text',phone:'fact',value:row=>(row.tenant as Row|null)?.name},{key:'overdue',label:t('المتأخر (ر.س)','Overdue (SAR)'),kind:'money',phone:'number',value:row=>(row.balance as Row)?.overdue,render:row=>cards?<Num>{money(n((row.balance as Row)?.overdue),language)}</Num>:<Num>{amountOnly(n((row.balance as Row)?.overdue))}</Num>},{key:'oldest_due',label:t('منذ','Since'),kind:'date',phone:'fact'}]}/>}</ScreenState></PmCard>}
 </ScreenState></div></section>;
}
