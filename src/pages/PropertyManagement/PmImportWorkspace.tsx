/**
 * Original latest-50 import feed and explicit preview/apply/revert tasks.
 * Places (owner decision 2026-12-06, docs/property-management.md): import is no longer a section. «استيراد» on the
 * buildings list opens the new-import task (`part="task"`, over Properties); «الاستيرادات السابقة» is a Settings card
 * (`part="history"`). `part="all"` is the former page, kept for the preview and its rendered checks. Reads, writes and
 * the pm.import permission are unchanged.
 */
import {useEffect,useRef,useState} from 'react';
import {RefreshCw} from 'lucide-react';
import {requestKey,type Row} from '@/lib/propertyManagement/api';
import {STATUS,word} from '@/lib/propertyManagement/labels';
import {Button} from '@/components/ui/standard/Button';
import {DataList} from './PmDataList';
import {ListControls} from '@/components/ui/standard/ListControls';
import {ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {useListState} from '@/components/ui/standard/useListState';
import {useNarrowScreen} from '@/components/ui/standard/responsive';
import {PmTwoLines,usePmCards} from './pmRoom';
import {TaskPage,captureTaskPageReturn,restoreTaskPageReturn,type TaskPageReturn} from '@/components/ui/standard/TaskPage';
import {pmMay,pmRecordReadLost,usePmMemoryDraft} from './designScope';
import {usePmLoad} from './parts';
import {PmCard,pmMoment,PmTop,usePmText} from './standardPm';
import {PmImportEntryTask} from './PmImportEntryTask';
import {PmImportRecord} from './PmImportRecord';
import {notifyPlaceChange,usePlaceChange,usePlaceOpen} from './placeLinks';
import {useHas} from '@/lib/access/useAccess';
type DisplayRow=Row&{id:string};
/** «استيراد» from the buildings list: the new-import task, then the import's own page to apply it; `onDone` returns. */
export function PmImportNew({onDone}:{onDone:()=>void}){return <PmImportWorkspace part="task" onDone={onDone}/>;}
/** Settings' «الاستيرادات السابقة»: the latest 50 imports, each opening its page (apply or undo). */
export function PmImportHistory(){return <PmImportWorkspace part="history"/>;}
export function PmImportWorkspace({part='all',onDone}:{part?:'all'|'task'|'history';onDone?:()=>void}={}){
 const {t,isAr,language}=usePmText(),placeOpen=usePlaceOpen(),mayImport=useHas('property','pm.import'),phone=useNarrowScreen(),cards=usePmCards(),state=useListState('pm-import',{extras:['record']}),failure=useRef<unknown>(null),read=usePmLoad(async api=>{try{const value=await api.imports();failure.current=null;return value;}catch(reason){failure.current=reason;throw reason;}},[]),[retired,setRetired]=useState(false),[needsRead,setNeedsRead]=useState(false),[entries,setEntries]=usePmMemoryDraft<string[]>('pm-import-new-entries',()=>[]),[active,setActive]=useState<string|null>(null),position=useRef<TaskPageReturn|null>(null),data=retired?null:read.data,selected=state.extras.record??'',query=state.search.trim().toLocaleLowerCase(),all=(data??[]).map((row):DisplayRow=>({...row,id:String(row.id)})),rows=all.filter(row=>!query||[row.source_name,(row.by as Row|null)?.name].join(' ').toLocaleLowerCase().includes(query)),blocked=needsRead?t('تأكد تسجيل المعاينة؛ أعد قراءة الاستيرادات قبل إجراء جديد.','The preview was recorded; reread imports before another action.'):read.loading?t('انتظر القراءة الحالية.','Wait for the current read.'):undefined;
 const retry=async()=>{await read.retry();setRetired(false);setNeedsRead(false);},retire=()=>{setRetired(true);setActive(null);state.setExtra('record','');},create=()=>{position.current=captureTaskPageReturn();const id=requestKey();setEntries(old=>[...old,id]);setActive(id);},saved=(row:Row)=>{setEntries(old=>old.filter(value=>value!==active));setActive(null);setNeedsRead(true);state.setExtra('record',String(row.id));void retry().catch(()=>setNeedsRead(true));};
 useEffect(()=>{if(read.error&&pmRecordReadLost(failure.current))retire();},[read.error]);
 // The task opened from the buildings list starts its file choice at once, once the imports have been read.
 const started=useRef(false);
 useEffect(()=>{if(part!=='task'||started.current||!data||active||selected)return;started.current=true;create();},[part,!!data,active,selected]);
 useEffect(()=>{if(active||selected||!data||read.loading||!position.current)return;let frame=0;const restore=()=>{if(position.current&&restoreTaskPageReturn(position.current))position.current=null;else frame=requestAnimationFrame(restore);};frame=requestAnimationFrame(restore);return()=>cancelAnimationFrame(frame);},[active,selected,!!data,read.loading]);
 const done=()=>{if(part==='task')onDone?.();},by=(row:Row)=>String((row.by as Row|null)?.[isAr?'name':'name_en']??(row.by as Row|null)?.name??'—');
 // An import applied or undone over a place tells the place to read again (the buildings list, Settings' earlier imports).
 const own=useRef(false);
 usePlaceChange(()=>{if(part==='history'&&!own.current)void retry().catch(()=>undefined);});
 if(data&&active)return <PmImportEntryTask key={active} draftId={active} onClose={()=>{setActive(null);done();}} onSaved={saved} retire={retire} current={read.setData}/>;
 if(data&&selected)return <PmImportRecord key={selected} id={selected} onClose={()=>{setRetired(true);state.setExtra('record','');void retry().catch(()=>undefined);done();}} onChanged={async()=>{await retry();own.current=true;notifyPlaceChange();own.current=false;}} onUnavailable={retire} blocked={blocked}/>;
 const main=data&&!needsRead&&!read.loading&&pmMay('pm.import')?<Button tone="main" onClick={create}>{t('ملف CSV','CSV file')}</Button>:undefined;
 const status=!data?read.error||retired?'failed':'loading':'ready',failed={message:read.error||t('لم تعد قراءة الاستيرادات متاحة.','Imports are no longer available.'),onRetry:retry},banner=read.error&&data&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={retry}/>;
 if(part==='task')return <TaskPage title={t('استيراد محفظة','Import a portfolio')} onClose={()=>done()}><div className="pm-standard">{banner}<ScreenState status={status} loading={{variant:'record'}} failed={failed}>{data&&<p>{t('تُسجّل المعاينة أولاً؛ تطبيقها هو ما يغيّر المحفظة.','Record a preview first; applying it changes the portfolio.')}</p>}</ScreenState></div></TaskPage>;
 const history=<><PmCard title={t('الاستيرادات السابقة','Earlier imports')} actions={part==='history'?<span className="pm-standard__top-tools">{mayImport&&<Button tone="secondary" onClick={()=>placeOpen('pm-import-x-new','1')}>{t('استيراد جديد','New import')}</Button>}<Button tone="quiet" icon={<RefreshCw aria-hidden="true"/>} busy={read.loading} onClick={()=>{void retry().catch(()=>undefined);}}>{t('تحديث','Refresh')}</Button></span>:undefined}><p className="pm-standard__note">{t('تُظهر هذه القراءة آخر 50 استيراداً فقط. عدم ظهور استيراد أقدم لا يعني أنه غير موجود.','This read includes only the latest 50 imports. An older import missing from this list may still exist.')}</p><ListControls views={[]} activeView="all" onViewChange={()=>undefined} search={state.search} onSearchChange={state.setSearch} quickFilters={[]} activeFilters={[]} onActiveFiltersChange={()=>undefined} resultCount={rows.length} onClearFilters={()=>state.setSearch('')} searchLabel={t('ابحث باسم الملف أو الشخص','Search by file name or person')}/><div className="pm-room__fit"><DataList<DisplayRow> rows={rows} limit={state.limit} onLimitChange={state.setLimit} sort={state.sort} onSortChange={state.setSort} resetKey={state.search} filtered={!!query} onOpen={row=>{position.current=captureTaskPageReturn();state.setExtra('record',row.id);}} quietRow={row=>row.status==='reverted'} empty={{text:t('لا استيرادات في هذه القراءة.','No imports in this read.')}} columns={[{key:'source_name',label:t('الملف','File'),kind:'text',primary:true,phone:'title'},{key:'row_count',label:cards?t('الصفوف والملاحظات','Rows and notes'):t('الصفوف','Rows'),kind:'number',phone:'fact',render:row=>cards?String(row.row_count)+' '+t('صفوف','rows')+' · '+String(row.errors??0)+' '+t('بها أخطاء','with errors')+' · '+String(row.warnings??0)+' '+t('بها تنبيهات','with warnings'):String(row.row_count)},{key:'status',label:t('الحالة','Status'),kind:'status',phone:'chip',value:row=>({label:word(STATUS,String(row.status),isAr),tone:row.status==='applied'?'success':'quiet'})},{key:'errors',label:t('بها أخطاء','With errors'),kind:'number',phone:false},{key:'warnings',label:t('بها تنبيهات','With warnings'),kind:'number',phone:false},{key:'created_at',label:t('سُجّل','Recorded'),kind:'date',phone:'fact',render:row=>cards?pmMoment(row.created_at,language):<PmTwoLines second={t('بواسطة','By')+' '+by(row)}>{pmMoment(row.created_at,language)}</PmTwoLines>},...(cards?[{key:'by',label:t('بواسطة','By'),kind:'text' as const,phone:'fact' as const,value:by}]:[])]}/></div></PmCard>{entries.length>0&&<PmCard title={t('معايناتك غير المكتملة','Your unfinished previews')}>{entries.map((id,index)=><Button key={id} tone="secondary" onClick={()=>{position.current=captureTaskPageReturn();setActive(id);}}>{t('متابعة معاينة سابقة','Continue an earlier preview')} <bdi>{index+1}</bdi></Button>)}</PmCard>}</>;
 if(part==='history')return <>{blocked&&<p role="status">{blocked}</p>}{banner}<ScreenState status={status} loading={{variant:'list'}} failed={failed}>{data&&history}</ScreenState></>;
 return <section className="pm-standard"><PmTop phone={phone} title={t('استيراد محفظة','Import a portfolio')} subtitle={t('تُسجّل المعاينة أولاً؛ تطبيقها هو ما يغيّر المحفظة.','Record a preview first; applying it changes the portfolio.')} action={main} refresh={{busy:read.loading,onClick:()=>{void retry().catch(()=>undefined);}}}/>{blocked&&<p role="status">{blocked}</p>}{read.error&&data&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={retry}/>}<ScreenState status={status} loading={{variant:'list'}} failed={failed}>{data&&history}</ScreenState>{phone&&main&&<><div className="pm-standard__bottom-space" aria-hidden/><div className="standard-frame__bottom"><div className="standard-frame__phone-action">{main}</div></div></>}</section>;
}
