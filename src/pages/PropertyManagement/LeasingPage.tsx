/**
 * Leasing and leases as one list (owner, 6 Dec 2026): enquiries, viewings, applications and leases side by side with a
 * stage column. P13 K2 (owner, 7 Dec 2026): the four stage counts are key-figure boxes that filter the list (no box
 * pressed: all of them), search, status chips and «عرض المغلق» share the one filter row, and «القائمة | إيجار» is the
 * header's view switch. «إنشاء عقد» opens the one-task lease creation whatever the filter (pm.leasing.create_lease);
 * «استفسار» still records a lead (pm.leasing.manage). Records open as before.
 */
import {useEffect,useRef,useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import type {Row} from '@/lib/propertyManagement/api';
import {ENQUIRY_STATUS,LEASE_STATUS,STATUS,word} from '@/lib/propertyManagement/labels';
import {useHas} from '@/lib/access/useAccess';
import {APPLICATION_STATUSES,APPLICATION_WINDOW,CLOSED_ENQUIRY_STATUSES,ENQUIRY_STATUSES} from './money/statusViews';
import {Button} from '@/components/ui/standard/Button';
import {DataList,type DataColumn} from './PmDataList';
import {ListControls} from '@/components/ui/standard/ListControls';
import {KeyFigures,type KeyFigureItem} from '@/components/ui/standard/KeyFigure';
import {ViewSwitch} from '@/components/ui/standard/ViewSwitch';
import {StatusChip} from '@/components/ui/standard/Chips';
import {useListState} from '@/components/ui/standard/useListState';
import {useNarrowScreen} from '@/components/ui/standard/responsive';
import {usePmCards} from './pmRoom';
import {ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {captureTaskPageReturn,restoreTaskPageReturn,type TaskPageReturn} from '@/components/ui/standard/TaskPage';
import {pmPendingDraftKeys} from './designScope';
import {riyadhToday,usePmLoad} from './parts';
import {PmTop,usePmText} from './standardPm';
import {shortDay,shortMoment} from './lease/shortDates';
import {LeaseRecord} from './LeaseRecord';
import {LeasingEntryTask} from './LeasingEntryTask';
import {LeasingFeedRecord,type LeasingGroup} from './LeasingFeedRecord';
import {CreateLeaseTask} from './lease/CreateLeaseTask';
import {PmEjarSteps} from './PmEjarWorkspace';
import './lease/leasingList.css';

const STAGES:readonly LeasingGroup[]=['enquiries','viewings','applications','leases'];
const STAGE_WORDS:Record<LeasingGroup,[string,string]>={enquiries:['استفسار','Enquiry'],viewings:['معاينة','Viewing'],applications:['طلب','Application'],leases:['عقد','Lease']};
const STAGE_TABS:Record<LeasingGroup,[string,string]>={enquiries:['الاستفسارات','Enquiries'],viewings:['المعاينات','Viewings'],applications:['الطلبات','Applications'],leases:['العقود','Leases']};
type Item=Row&{id:string;stage:LeasingGroup;rawId:string};

/** How long past its next step an enquiry waits before it reads late (see lateReason). */
const ENQUIRY_REPLY_WINDOW_MS=60*60*1000;

/**
 * The record address. A plain id is read as before: a record of the stage the list is filtered to, else a lease (the
 * links other pages already make). Opened from "All", a stage other than leases carries its name (enquiries:<id>).
 */
export function leasingRecord(value:string,view=''):{stage:LeasingGroup;id:string}{const [head,...rest]=value.split(':');if(rest.length&&(STAGES as readonly string[]).includes(head??''))return {stage:head as LeasingGroup,id:rest.join(':')};return {stage:(STAGES as readonly string[]).includes(view)?view as LeasingGroup:'leases',id:value};}
export const leasingRecordValue=(stage:LeasingGroup,id:string,view='')=>stage==='leases'||stage===view?id:stage+':'+id;

/** UI-PL-1 (owner rule 14): a lease opened from another lease (its renewal, the lease it renews) closes back to that lease.
 * `from` is the way back, oldest first, comma-separated in the page address. */
export function leasingOpenFrom(from:string,current:string,next:string):string{const back=[...from.split(',').filter(Boolean),current],at=back.indexOf(next);return (at>=0?back.slice(0,at):back).join(',');}
/** The lease Close goes back to, if any: its id, for the Back label (UI-REV-1). */
export const leasingBackTo=(from:string)=>{const last=leasingCloseTo(from).record;return last?leasingRecord(last).id:undefined;};
export function leasingCloseTo(from:string):{record:string;from:string}{const back=from.split(',').filter(Boolean);return {record:back[back.length-1]??'',from:back.slice(0,-1).join(',')};}

/** A finished row sinks to the bottom and shows quiet. */
export function leasingFinished(stage:LeasingGroup,row:Row){return stage==='enquiries'?['won','lost'].includes(String(row.status)):stage==='viewings'?row.status!=='booked':stage==='applications'?['rejected','withdrawn'].includes(String(row.status))||row.status==='approved'&&!!row.lease_id:row.status==='cancelled'||['ended','terminated'].includes(String(row.status))&&!!row.moved_out_at;}

export default function LeasingPage(){
 const [searchParams]=useSearchParams();
 const {t,isAr,language}=usePmText(),requestViews=useHas('property','pm.leasing.request_views'),canCreate=useHas('property','pm.leasing.create_lease'),phone=useNarrowScreen(),cards=usePmCards(),state=useListState('pm-leasing',{extras:['record','closed','from']}),stage:LeasingGroup|'all'=(STAGES as readonly string[]).includes(state.view)?state.view as LeasingGroup:'all',closed=state.extras.closed==='yes',selected=state.extras.record,read=usePmLoad(api=>api.leasing({closed:closed?'true':''}),[closed]),[adding,setAdding]=useState(false),[creating,setCreating]=useState(false),[retired,setRetired]=useState(false),[needsRead,setNeedsRead]=useState(false),[observedCan,setObservedCan]=useState<Record<string,boolean>|null>(null),position=useRef<TaskPageReturn|null>(null);
 // The «إيجار» view (places, owner decision 2026-12-06): every Ejar step, waiting ones first, with its own search
 // (`pm-leasing-ejar-q`, where the old Ejar section's links land). The steps keep their own read, Refresh and permissions;
 // there the page's Refresh reads the steps again (their card has no second one), and the view counts the steps shown.
 const ejarView=state.view==='ejar',ejarList=useListState('pm-leasing-ejar',{}),[ejarCount,setEjarCount]=useState(0),[ejarReload,setEjarReload]=useState(0);
 const capture=()=>{position.current=captureTaskPageReturn();},retry=async()=>{await read.retry();setRetired(false);setNeedsRead(false);setObservedCan(null);},retire=()=>{setRetired(true);setAdding(false);void retry().catch(()=>undefined);},changed=()=>{setNeedsRead(true);void retry().catch(()=>undefined);},pendingCreate=pmPendingDraftKeys('receipt:leasing-entry:enquiry:new').length>0;
 // The page's actions are the same on every filter: they depend on permission only.
 const canEnquire=!retired&&!needsRead&&!!(observedCan??read.data?.can)?.manage&&!adding,canStartLease=canCreate&&!retired;
 useEffect(()=>{if(selected||adding||creating||!position.current)return;const saved=position.current;let frame=0;const restore=()=>{if(restoreTaskPageReturn(saved))position.current=null;else frame=requestAnimationFrame(restore);};frame=requestAnimationFrame(restore);return()=>cancelAnimationFrame(frame);},[selected,adding,creating]);
 if(creating)return <CreateLeaseTask onClose={()=>{setCreating(false);void retry().catch(()=>undefined);}} onOpenLease={id=>{setCreating(false);void retry().catch(()=>undefined);state.setExtra('record','leases:'+id);}}/>;
 if(selected){const open=leasingRecord(selected,state.view);return open.stage==='leases'?<LeaseRecord key={selected} id={open.id} backTo={leasingBackTo(state.extras.from??'')} onOpenLease={other=>{state.setExtra('from',leasingOpenFrom(state.extras.from??'',selected,'leases:'+other));state.setExtra('record','leases:'+other);}} onClose={()=>{const back=leasingCloseTo(state.extras.from??'');state.setExtra('from',back.from);state.setExtra('record',back.record);}} onChanged={changed} onUnavailable={retire}/>:<LeasingFeedRecord key={selected} group={open.stage} id={open.id} onClose={()=>state.setExtra('record','')} onChanged={changed} onUnavailable={retire}/>;}
 const data=retired?null:read.data;
 const all:Item[]=STAGES.flatMap(s=>((data?.[s]??[]) as Row[]).map(row=>({...row,id:String(row.id),rawId:String(row.id),stage:s})));
 // Status chips: the statuses of the chosen stage (enquiries or applications) for those who hold the status views.
 const statuses:readonly string[]|null=requestViews&&stage==='enquiries'?ENQUIRY_STATUSES:requestViews&&stage==='applications'?APPLICATION_STATUSES:null,statusWords=stage==='enquiries'?ENQUIRY_STATUS:STATUS,chosen=statuses?state.filters.filter(key=>statuses.includes(key)):[];
 const query=state.search.trim().toLocaleLowerCase(),matches=(row:Item)=>!query||[row.name,row.phone,row.number,row.unit,(row.party as Row|null)?.name,((row.tenants??[]) as Row[]).map(person=>person.name).join(' ')].join(' ').toLocaleLowerCase().includes(query);
 const searched=all.filter(matches),count=(s:LeasingGroup)=>searched.filter(row=>row.stage===s).length;
 const rows=searched.filter(row=>(stage==='all'||row.stage===stage)&&(!chosen.length||chosen.includes(String(row.status))));
 rows.sort((a,b)=>Number(leasingFinished(a.stage,a))-Number(leasingFinished(b.stage,b)));
 // P13.S3.4: the stage counts are the boxes, and the boxes are the stage filter. The read windows of viewings and
 // applications stay in view as their boxes' hints (the full sentences are behind the title's ⓘ).
 const figures:KeyFigureItem[]=(['leases','enquiries','viewings','applications'] as const).map(s=>({key:s,label:t(...STAGE_TABS[s]),value:data?count(s):undefined,
  hint:s==='viewings'?t('المحجوزة وآخر 30 يوماً','Booked and the last 30 days'):s==='applications'?t('المرسلة وآخر 60 يوماً','Submitted and the last 60 days'):undefined}));
 const stageRows=searched.filter(row=>row.stage===stage),quickFilters=statuses?statuses.map(key=>{const unread=stage==='enquiries'&&!closed&&(CLOSED_ENQUIRY_STATUSES as readonly string[]).includes(key),pair=statusWords[key],base=pair?pair[isAr?0:1]:key,windowed=stage==='applications'&&APPLICATION_WINDOW.statuses.includes(key);return {key,label:unread?base:`${base}${windowed?' · '+APPLICATION_WINDOW.words[isAr?0:1]:''} (${stageRows.filter(row=>row.status===key).length})`};}):[];
 // An enquiry reads late an hour after its next step, as a new lead does in Sales (its alarm waits 60 minutes,
 // new_lead_waiting): one just sent by Sales or the assistant is due now, and is not late the moment it lands.
 const lateReason=(row:Item)=>row.stage==='enquiries'&&!leasingFinished(row.stage,row)&&row.next_step_at&&new Date(String(row.next_step_at)).getTime()+ENQUIRY_REPLY_WINDOW_MS<Date.now()?t('تأخرت الخطوة المحددة.','The next step is overdue.'):row.stage==='viewings'&&row.status==='booked'&&new Date(String(row.at)).getTime()<Date.now()?t('مرّ موعد المعاينة ولم تُسجّل نتيجتها.','The viewing time passed without a recorded result.'):row.stage==='leases'&&row.status==='active'&&row.ends_on&&String(row.ends_on).slice(0,10)<riyadhToday()?t('مرّ تاريخ نهاية العقد وما زال سارياً.','The lease end date has passed while it is still active.'):undefined;
 const who=(row:Item)=>row.stage==='applications'?String((row.party as Row|null)?.name??''):row.stage==='leases'?[row.number,((row.tenants??[]) as Row[]).map(person=>person.name).filter(Boolean).join(isAr?'، ':', ')].filter(Boolean).join(' · '):String(row.name??'');
 const when=(row:Item)=>row.stage==='enquiries'?row.next_step_at:row.stage==='viewings'?row.at:row.stage==='applications'?row.created_at:row.ends_on;
 // P13 at the app's width (about 972 px at 1366): the stage leads the date cell, and dates drop the weekday, so a row
 // keeps to one line with nothing dropped.
 const whenText=(row:Item)=>{const value=when(row),stageWord=t(...STAGE_WORDS[row.stage]);if(!value)return stageWord;return stageWord+' · '+(row.stage==='enquiries'?t('الخطوة التالية ','next step ')+shortMoment(value,language):row.stage==='viewings'?shortMoment(value,language):row.stage==='applications'?t('أُرسل ','sent ')+shortDay(value,language):t('ينتهي ','ends ')+shortDay(value,language));};
 // The late tag names the reason in a word or two on one line, read with the date beside it; the full sentence stays
 // its title and the row's spoken late reason (DataList's lateReason), which also orders late rows first.
 const lateTag=(row:Item)=>!lateReason(row)?undefined:row.stage==='enquiries'?t('متأخرة','Overdue'):row.stage==='viewings'?t('بلا نتيجة','No result'):t('تجاوز نهايته','Past its end');
 const statusOf=(row:Item)=>({label:word(row.stage==='enquiries'?ENQUIRY_STATUS:row.stage==='leases'?LEASE_STATUS:STATUS,String(row.status),isAr),tone:(row.status==='active'||row.status==='approved'?'success':'quiet') as 'success'|'quiet'});
 const columns:DataColumn<Item>[]=[
  {key:'who',label:t('الاسم أو العقد','Name or lease'),kind:'text',primary:true,phone:'title',value:who},
  {key:'unit',label:t('الوحدة','Unit'),kind:'text',phone:'fact'},
  {key:'when',label:t('المرحلة والموعد','Stage and date'),kind:'date',phone:'fact',value:row=>when(row)??'',render:whenText},
  // P13.S5.2: a row's late reason is a second tag in its status column on a computer (one line per row); the phone card
  // keeps it under the chip as before. DataList still orders late rows first and marks them.
  {key:'status',label:t('الحالة','Status'),kind:'status',phone:'chip',value:row=>statusOf(row),render:row=>{const status=statusOf(row),late=cards?undefined:lateReason(row),tag=late&&lateTag(row);return <span className="pm-leasing__status"><StatusChip tone={status.tone}>{status.label}</StatusChip>{tag&&<span className="pm-leasing__late" title={late}><StatusChip tone="danger">{tag}</StatusChip></span>}</span>;}},
 ];
 const setStage=(view:string)=>{state.setView(view==='all'?'':view);state.setFilters([]);},startLease=()=>{capture();setCreating(true);},enquire=()=>{capture();setAdding(true);};
 const viewSwitch=<ViewSwitch label={t('عرض التأجير','Leasing views')} id="pm-leasing-view" panelId="pm-leasing-panel" value={ejarView?'ejar':'list'} onChange={key=>setStage(key==='ejar'?'ejar':'all')} items={[{key:'list',label:t('القائمة','List')},{key:'ejar',label:t('إيجار','Ejar'),...(ejarView?{count:ejarCount}:{})}]}/>;
 // P13.S1.2: «إنشاء عقد» is the main button and «استفسار» the secondary; with only one of them allowed, that one is main.
 const createAction={label:t('إنشاء عقد','Create a lease'),onClick:startLease},enquireAction={label:t('استفسار','Enquiry'),onClick:enquire},
  // An Ejar step opened over the «إيجار» view brings its own phone bar: the list's actions step aside meanwhile (P13.S9.2, one bar).
  ejarRecordOpen=ejarView&&!!searchParams.get('pm-ejar-x-record'),
  primary=ejarRecordOpen?undefined:canStartLease?createAction:canEnquire?enquireAction:undefined,secondaryButton=!ejarRecordOpen&&canStartLease&&canEnquire?enquireAction:undefined;
 // P13.S7.1: the page's explanation and the read windows sit behind the ⓘ beside the title.
 const help={topic:t('التأجير والعقود','Leasing and leases'),content:<><p>{t('أنشئ العقد مباشرة، أو تابع الاستفسارات والمعاينات والطلبات في نفس القائمة.','Create a lease directly, or follow enquiries, viewings and applications in the same list.')}</p><p>{t('تضم قراءة المعاينات المعاينات المحجوزة، وأي معاينة كان موعدها خلال آخر 30 يوماً.','The viewings read includes booked viewings and any viewing scheduled within the last 30 days.')}</p><p>{t('تضم قراءة الطلبات الطلبات المرسلة، والطلبات المنشأة خلال آخر 60 يوماً.','The applications read includes submitted applications and applications created within the last 60 days.')}</p><p>{t('عرض المغلق لا يغيّر هاتين المدتين.','Show closed does not change these windows.')}</p><p>{t('اختر مربع مرحلة لعرض تلك المرحلة فقط، واضغطه مرة أخرى لعرض الكل.','Choose a stage box to show only that stage; press it again to show all of them.')}</p></>};
 // «عرض المغلق» is a quick filter chip in the one filter row (P13.S5.6, owner rules 5/12); it is the read's closed switch, not a status.
 const CLOSED_CHIP='show-closed',closedStatus=(key:string)=>(CLOSED_ENQUIRY_STATUSES as readonly string[]).includes(key);
 const notice=needsRead||(data&&pendingCreate);
 return <section className={'pm-standard pm-leasing'+(phone?' pm-leasing--phone':'')}><PmTop phone={phone} title={t('التأجير والعقود','Leasing and leases')} help={help} views={viewSwitch} primary={primary} secondaryButton={secondaryButton} refresh={ejarView?{onClick:()=>setEjarReload(key=>key+1)}:{busy:read.loading,onClick:()=>{void retry().catch(()=>undefined);}}}/>
 <div id="pm-leasing-panel" role="tabpanel" aria-labelledby={'pm-leasing-view-tab-'+(ejarView?'ejar':'list')} className="pm-leasing__panel">{ejarView?<><ListControls totalShownElsewhere search={ejarList.search} onSearchChange={ejarList.setSearch} quickFilters={[]} activeFilters={[]} onActiveFiltersChange={()=>undefined} resultCount={ejarCount} onClearFilters={()=>ejarList.setSearch('')} searchLabel={t('ابحث في خطوات إيجار','Search the Ejar steps')}/><PmEjarSteps search={ejarList.search} onCount={setEjarCount} reloadKey={ejarReload}/></>:<>
 <KeyFigures label={t('مراحل التأجير','Leasing stages')} items={figures} selected={stage==='all'?null:stage} onSelect={key=>setStage(key===stage?'all':key)}/>
 <div className="pm-leasing__filters"><ListControls outsideFiltersOn={stage==='all'?0:1} search={state.search} onSearchChange={state.setSearch} quickFilters={[{key:CLOSED_CHIP,label:t('عرض المغلق','Show closed')},...quickFilters]} activeFilters={closed?[CLOSED_CHIP,...chosen]:chosen} onActiveFiltersChange={keys=>{const on=keys.includes(CLOSED_CHIP),statusKeys=keys.filter(key=>key!==CLOSED_CHIP),next=closed&&!on?statusKeys.filter(key=>!closedStatus(key)):statusKeys,want=on||(stage==='enquiries'&&next.some(closedStatus));state.setFilters(next);if(want!==closed)state.setExtra('closed',want?'yes':'');}} resultCount={rows.length} onClearFilters={()=>{state.setSearch('');state.setFilters([]);state.setView('');state.setExtra('closed','');}} searchLabel={t('ابحث في القائمة','Search the list')}/></div>
 {notice&&<div className="pm-leasing__notice">{needsRead&&<p role="status">{t('تأكد الإجراء. أعد قراءة القائمة قبل إنشاء استفسار آخر.','The action is confirmed. Read the list again before creating another enquiry.')}</p>}{data&&pendingCreate&&<Button tone="secondary" onClick={enquire}>{t('التحقق من الاستفسار السابق','Check the earlier enquiry')}</Button>}</div>}{read.error&&data&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={retry}/>}
 <ScreenState status={!data?retired||read.error?'failed':'loading':'ready'} loading={{variant:'list'}} failed={{message:retired?t('لم تعد قراءة التأجير متاحة.','Leasing is no longer available.'):read.error,onRetry:retry}}><DataList<Item> rows={rows} columns={columns} filtered={!!query||stage!=='all'||chosen.length>0} sort={state.sort} onSortChange={state.setSort} limit={state.limit} onLimitChange={state.setLimit} resetKey={stage+state.search+chosen.join(',')+String(closed)} lateReason={lateReason} quietRow={row=>leasingFinished(row.stage,row)} onOpen={row=>{capture();state.setExtra('from','');state.setExtra('record',leasingRecordValue(row.stage,row.rawId,state.view));}} empty={{text:canStartLease?t('لا توجد سجلات بعد. أنشئ عقداً من «إنشاء عقد».','There are no records yet. Create a lease with Create a lease.'):t('لا توجد سجلات بعد.','There are no records yet.')}}/></ScreenState></>}</div>
 {adding&&<LeasingEntryTask kind="enquiry" onReadCurrent={(_row,can)=>{if(can)setObservedCan(can);}} retire={retire} onClose={()=>setAdding(false)} onSaved={()=>{setAdding(false);changed();}}/>}</section>;
}
