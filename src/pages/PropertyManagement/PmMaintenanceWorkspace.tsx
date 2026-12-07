/** Original maintenance feed and intake on shared lists, with exact local return state and no new access rules. */
import {plainAmount} from './repairs/amount';
import {useEffect,useRef,useState} from 'react';
import {useLocation} from 'react-router-dom';
import {requestKey,type Row} from '@/lib/propertyManagement/api';
import {REQUEST_STATUS,URGENCY,word} from '@/lib/propertyManagement/labels';
/** An amount without its unit: the column header carries «(ريال)» (P13.S3.3, S5). */
const amount=(value:unknown)=>plainAmount(value)??'—';
import {Button,IconButton} from '@/components/ui/standard/Button';
import {RefreshCw} from 'lucide-react';
import '@/components/ui/standard/PageTop.css';
import './repairs/repairs.css';
import {KeyFigures} from '@/components/ui/standard/KeyFigure';
import {HelpButton} from '@/components/ui/standard/HelpButton';
import {ListControls} from '@/components/ui/standard/ListControls';
import {DataList} from '@/components/ui/standard/DataList';
import {ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {useListState} from '@/components/ui/standard/useListState';
import {useNarrowScreen} from '@/components/ui/standard/responsive';
import {captureTaskPageReturn,restoreTaskPageReturn,type TaskPageReturn} from '@/components/ui/standard/TaskPage';
import {pmRecordReadLost,usePmMemoryDraft} from './designScope';
import {usePmLoad} from './parts';
import {usePmText} from './standardPm';
import {PmRepairRecord} from './PmRepairRecord';
import {PmContractorPage} from './repairs/PmContractorWork';
import {useReturnClose} from './lease/returnTo';
import {PmRepairRequestTask} from './PmRepairRequestTask';
import {repairStage,REPAIR_STAGE_WORDS,type RepairStage} from './repairs/repairStage';
/** Change 8: every status view always shows with its count, zero included; the read is the person's own scope. */
const VIEWS=['open','owner','in_progress','new','quoted','done','cancelled','all'] as const;
/** P13.S5: urgent rows first: an emergency before a repair that blocks letting; otherwise the read's order. */
/** P13.S3.4 (owner, 7 Dec 2026): the first four views are the key-figure boxes and the list's filter; the rest stay on the one filter row. */
const BOXES=['open','owner','in_progress','new'] as const,ROW_VIEWS=['quoted','done','cancelled','all'] as const;
const URGENCY_TONE:Record<string,'danger'|'sand'|'quiet'>={emergency:'danger',high:'sand'};
type View=typeof VIEWS[number];
const inView=(view:string,stage:RepairStage)=>view==='all'||(view==='open'?!['done','billed','cancelled'].includes(stage):view==='done'?stage==='done'||stage==='billed':stage===view);
export function PmMaintenanceWorkspace(){
 const {t,isAr}=usePmText(),phone=useNarrowScreen(),state=useListState('pm-maintenance',{view:'open',extras:['record','contractor']}),view:View=(VIEWS as readonly string[]).includes(state.view)?state.view as View:'open',selected=state.extras.record??'',contractorId=state.extras.contractor??'',failure=useRef<unknown>(null),serial=useRef(0),read=usePmLoad(async api=>{const ticket=++serial.current;try{const value=await api.maintenance({closed:'true'});if(ticket===serial.current)failure.current=null;return value;}catch(reason){if(ticket===serial.current)failure.current=reason;throw reason;}},[]),[retired,setRetired]=useState(false),[needsRead,setNeedsRead]=useState(false),[message,setMessage]=useState(''),[entries,setEntries]=usePmMemoryDraft<string[]>('pm-repair-intake-entries',()=>[]),[active,setActive]=useState<string|null>(null),listPosition=useRef<TaskPageReturn|null>(null),taskPosition=useRef<TaskPageReturn|null>(null),data=retired?null:read.data,query=state.search.trim().toLocaleLowerCase(),every=((data?.requests??[]) as Row[]).map(row=>({row,stage:repairStage(row)})),all=every.filter(entry=>inView(view,entry.stage)).map(entry=>entry.row),views=VIEWS.map(key=>({key,label:key==='open'?t('المفتوحة','Open'):key==='all'?t('الكل','All'):key==='owner'?t('بانتظار المالك','Awaiting owner'):t(...REPAIR_STAGE_WORDS[key]),count:data?every.filter(entry=>inView(key,entry.stage)).length:undefined})),rows=all.filter(row=>!query||[row.title,row.unit,row.building,(row.assignee as Row|null)?.name,(row.contractor as Row|null)?.name].join(' ').toLocaleLowerCase().includes(query)).map(row=>({...row,id:String(row.id)})).map((row,index)=>({row,index,rank:(row as Row).urgency==='emergency'?0:(row as Row).blocks_letting?1:2})).sort((a,b)=>a.rank-b.rank||a.index-b.index).map(entry=>entry.row),canAdd=!!(data?.can as Row|null)?.manage&&!needsRead&&!read.loading;
 const retry=async()=>{await read.retry();setRetired(false);setNeedsRead(false);setMessage('');},retire=()=>{setRetired(true);setActive(null);state.setExtra('record','');},open=()=>{const id=requestKey();taskPosition.current=captureTaskPageReturn();setEntries(old=>[...old,id]);setActive(id);},saved=(id:string)=>{setEntries(old=>old.filter(entry=>entry!==active));setActive(null);setNeedsRead(true);state.setExtra('record',id);void retry().catch(()=>setNeedsRead(true));};
 // Close returns to the record the person came from (state.from or ?returnTo=), else today's close.
 const listFromContractor=()=>state.setExtra('contractor',''),listFromRecord=()=>{setRetired(true);state.setExtra('record','');void retry().catch(()=>undefined);},closeContractor=useReturnClose(listFromContractor),closeRecord=useReturnClose(listFromRecord);
 // The list state reads the address only on load and Back; a link inside this page (repair → contractor, contractor →
 // job, Close to the page it came from) is a router navigation, so the record and contractor are read again from it.
 const location=useLocation(),seenKey=useRef(location.key);
 useEffect(()=>{if(seenKey.current===location.key)return;seenKey.current=location.key;const params=new URLSearchParams(location.search),record=params.get('pm-maintenance-x-record')??'',contractor=params.get('pm-maintenance-x-contractor')??'';if(record!==selected)state.setExtra('record',record);if(contractor!==contractorId)state.setExtra('contractor',contractor);},[location.key]);
 useEffect(()=>{if(read.error&&pmRecordReadLost(failure.current))retire();},[read.error]);
 useEffect(()=>{if(active||selected||!data||read.loading)return;const saved=taskPosition.current??listPosition.current;if(!saved)return;let frame=0;const restore=()=>{if(restoreTaskPageReturn(saved)){if(taskPosition.current===saved)taskPosition.current=null;if(listPosition.current===saved)listPosition.current=null;}else frame=requestAnimationFrame(restore);};frame=requestAnimationFrame(restore);return()=>cancelAnimationFrame(frame);},[active,selected,!!data,read.loading]);
 if(data&&active)return <PmRepairRequestTask key={active} draftId={active} data={data} onCurrent={read.setData} retire={retire} onClose={()=>setActive(null)} onSaved={saved}/>;
 if(!selected&&contractorId)return <PmContractorPage key={contractorId} partyId={contractorId} name={String(((data?.contractors??[]) as Row[]).find(row=>String(row.id)===contractorId)?.name??'')} onClose={closeContractor} onList={listFromContractor}/>;
 if(data&&selected)return <PmRepairRecord key={selected} id={selected} contractors={(data.contractors??[]) as Row[]} onClose={closeRecord} onList={listFromRecord} onChanged={retry} onUnavailable={()=>{retire();setMessage(t('لم يعد الطلب متاحاً في قراءتك. أعد قراءة القائمة.','The repair is no longer available in your read. Refresh the list.'));}}/>;
 const main=canAdd?<Button tone="main" onClick={open}>{t('طلب صيانة','Repair request')}</Button>:undefined;
 const refreshButton=<IconButton label={t('تحديث','Refresh')} icon={<RefreshCw aria-hidden="true"/>} aria-busy={read.loading||undefined} disabled={read.loading} onClick={()=>{void retry().catch(()=>undefined);}}/>;
 const help=<HelpButton topic={t('الصيانة','Maintenance')}><p>{t('عرض السعر المعدّل يحتاج اعتماداً جديداً، والإنجاز ليس سداداً.','A changed quote needs new approval, and finishing the work is not paying for it.')}</p></HelpButton>;
 const boxOn=(BOXES as readonly string[]).includes(view),countOf=(key:View)=>views.find(v=>v.key===key)?.count;
 // Choosing the pressed box again shows every repair («الكل»), so no box is a dead end.
 // Pressing a pressed box goes back to the open work; pressing the pressed «المفتوحة» shows every repair (BW-P13-02).
 const pickBox=(key:string)=>state.setView(key!==view?key:key==='open'?'all':'open');
 return <section className="pm-standard pm-repairs-list">{/* PageTop's row with the ⓘ beside the heading, not inside it, so the heading's name stays «الصيانة» (P13.S1, S7.1). */}
  <header className={'standard-page-top'+(phone?' standard-page-top--phone':'')}><div className="standard-page-top__row"><div className="standard-page-top__heading pm-repairs-list__title"><h1>{t('الصيانة','Maintenance')}</h1>{help}{phone&&refreshButton}</div>{!phone&&<div className="standard-page-top__action pm-standard__top-tools">{refreshButton}{main}</div>}</div></header>
  <KeyFigures label={t('أرقام الصيانة','Maintenance figures')} selected={boxOn?view:null} onSelect={pickBox} items={BOXES.map(key=>({key,label:views.find(v=>v.key===key)!.label,value:countOf(key)}))}/>
  <ListControls views={views.filter(v=>(ROW_VIEWS as readonly string[]).includes(v.key))} activeView={view} onViewChange={state.setView} defaultView="open" phoneViews={4} outsideFiltersOn={boxOn&&view!=='open'?1:0} totalShownElsewhere search={state.search} onSearchChange={state.setSearch} quickFilters={[]} activeFilters={[]} onActiveFiltersChange={()=>undefined} resultCount={rows.length} onClearFilters={()=>{state.setSearch('');state.setView('open');}} searchLabel={t('ابحث بالطلب أو الوحدة أو المكلّف','Search by repair, unit or assignee')} searchPlaceholder={t('ابحث بالطلب أو الوحدة أو المكلّف','Search by repair, unit or assignee')}/>
  {needsRead&&<p className="pm-repairs-list__line" role="status">{t('تأكد الإجراء. أعد قراءة القائمة قبل طلب جديد.','The action is confirmed. Reread the list before another request.')}</p>}{read.error&&data&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={retry}/>} {message&&<RevealedFailureBanner placement="in-place" message={message} attempt={1} onRetry={retry}/>}
  {entries.length>0&&<div className="pm-repairs-list__line pm-repairs-list__resume"><span>{t('طلباتك غير المكتملة في هذه الجلسة','Your unfinished requests in this session')}</span>{entries.map((id,index)=><Button key={id} tone="quiet" onClick={()=>{taskPosition.current=captureTaskPageReturn();setActive(id);}}>{t('متابعة طلب سابق','Continue an earlier request')} <bdi>{index+1}</bdi></Button>)}</div>}
  <ScreenState status={!data?read.loading?'loading':read.error||retired?'failed':'loading':'ready'} loading={{variant:'list'}} failed={{message:retired?message||t('لم تعد قراءة الصيانة متاحة.','Maintenance is no longer available.'):read.error,onRetry:retry}}><DataList<Row&{id:string}> rows={rows} phoneFactColumns={1} sort={state.sort} onSortChange={state.setSort} limit={state.limit} onLimitChange={state.setLimit} resetKey={state.search+':'+view} filtered={!!query} onOpen={row=>{listPosition.current=captureTaskPageReturn();state.setExtra('record',row.id);}} quietRow={row=>['closed','cancelled'].includes(String(row.status))} empty={{text:every.length===0?t('لا طلبات في هذه القراءة.','No repairs in this read.'):all.length===0?t('لا طلبات في هذه المرحلة.','No repairs at this stage.'):t('لا طلبات تطابق البحث.','No repairs match this search.')}} columns={[{key:'title',label:t('الطلب','Repair'),kind:'text',primary:true,phone:'title'},{key:'unit',label:t('المكان','Place'),kind:'text',phone:'fact',value:row=>row.unit??row.building??'—'},{key:'assignee',label:t('المكلّف','Assigned to'),kind:'text',phone:false,value:row=>(row.assignee as Row|null)?.[isAr?'name':'name_en']??(row.assignee as Row|null)?.name??'—'},{key:'quote',label:t('العرض الحالي (ريال)','Current quote (SAR)'),kind:'text',phone:false,render:row=>row.quote?<><bdi>{amount((row.quote as Row).amount)}</bdi>{' · '+t('النسخة','Version')+' '+String((row.quote as Row).version_no)}</>:'—'},{key:'status',label:t('المرحلة','Stage'),kind:'status',phone:'chip',value:row=>{const stage=repairStage(row);return {label:stage==='done'||stage==='cancelled'?word(REQUEST_STATUS,String(row.status),isAr):t(...REPAIR_STAGE_WORDS[stage]),tone:stage==='done'?'success':stage==='owner'||stage==='quoted'?'sand':'quiet'};}},{key:'urgency',label:t('الأولوية','Urgency'),kind:'status',value:row=>({label:word(URGENCY,String(row.urgency),isAr),tone:URGENCY_TONE[String(row.urgency)]??'quiet'})}]} lateReason={row=>row.urgency==='emergency'?t('بلاغ طارئ؛ يحتاج إلى متابعة عاجلة.','Emergency repair; needs urgent attention.'):row.blocks_letting?t('يمنع إعادة التأجير.','Blocks re-letting.'):undefined}/></ScreenState>{phone&&main&&<><div className="pm-standard__bottom-space" aria-hidden/><div className="standard-frame__bottom"><div className="standard-frame__phone-action">{main}</div></div></>}
 </section>;
}
