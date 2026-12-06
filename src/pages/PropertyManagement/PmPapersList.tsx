/** The original property attachment shelf, standard lists and in-page preview. No file permissions are changed. */
import {useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import type {Row} from '@/lib/propertyManagement/api';
import {reachLabel,type PmPaper} from '@/lib/files/reach';
import {captureTaskPageReturn,restoreTaskPageReturn,type TaskPageReturn} from '@/components/ui/standard/TaskPage';
import {SearchPicker} from '@/components/ui/standard/SearchPicker';
import {ListControls} from '@/components/ui/standard/ListControls';
import {DataList} from '@/components/ui/standard/DataList';
import {ScreenState} from '@/components/ui/standard/States';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {useListState} from '@/components/ui/standard/useListState';
import {useNarrowScreen} from '@/components/ui/standard/responsive';
import {usePmLoad} from './parts';
import {PmCard,pmMoment,PmTop,usePmText} from './standardPm';
import {Button} from '@/components/ui/standard/Button';
import {RefreshCw} from 'lucide-react';
import {PmPapersContext,PM_PAPER_ENTITIES,pmPaperKey,pmPapersReadLost} from './papersDesign';
import {PmPaperPreview} from './PmPaperPreview';
/**
 * `action` is the page's one main button (Papers' «Attach a paper»); a new `reloadKey` reads the papers again.
 * `embedded` draws the list as Settings' «الأوراق» card (places, owner decision 2026-12-06) instead of a page.
 */
export function PmPapersList({action,reloadKey=0,embedded=false}:{action?:ReactNode;reloadKey?:number;embedded?:boolean}={}){
 const {t,isAr,language}=usePmText(),phone=useNarrowScreen(),api=useContext(PmPapersContext),state=useListState('pm-papers',{extras:['entity','paper']}),failure=useRef<unknown>(null),serial=useRef(0),position=useRef<TaskPageReturn|null>(null),read=usePmLoad(async()=>{const ticket=++serial.current;try{const values=await api.read();if(ticket===serial.current)failure.current=null;return values;}catch(reason){if(ticket===serial.current)failure.current=reason;throw reason;}},[api]),[retired,setRetired]=useState(false),[message,setMessage]=useState(''),data=retired?null:read.data,entity=state.extras.entity??'',selected=data?.find(paper=>pmPaperKey(paper)===state.extras.paper)??null;
 const retry=async()=>{await read.retry();setRetired(false);setMessage('');},retire=()=>{setRetired(true);state.setExtra('paper','');},unavailable=()=>{state.setExtra('paper','');setMessage(t('الملف غير متاح في القراءة الحالية. أعد القراءة قبل فتحه.','The file is unavailable in the current read. Refresh before opening it.'));};
 useEffect(()=>{if(read.error&&pmPapersReadLost(failure.current))retire();},[read.error]);
 useEffect(()=>{if(reloadKey)void retry().catch(()=>undefined);},[reloadKey]);
 useEffect(()=>{if(data&&state.extras.paper&&!selected)state.setExtra('paper','');},[data,state.extras.paper,selected]);
 useEffect(()=>{if(selected||!position.current)return;const saved=position.current;let frame=0;const restore=()=>{if(restoreTaskPageReturn(saved))position.current=null;else frame=requestAnimationFrame(restore);};frame=requestAnimationFrame(restore);return()=>cancelAnimationFrame(frame);},[selected]);
 const kinds=[...new Set((data??[]).map(paper=>paper.entity))],needle=state.search.trim().toLocaleLowerCase(),rows=(data??[]).filter(paper=>(!entity||paper.entity===entity)&&(!needle||[paper.name,paper.label??''].join(' ').toLocaleLowerCase().includes(needle))).map((paper):PmPaper&Row&{id:string}=>({...paper,id:pmPaperKey(paper)})),entityName=(key:string)=>PM_PAPER_ENTITIES[key]?t(...PM_PAPER_ENTITIES[key]):key;
 const refresh=()=>{void retry().catch(()=>undefined);},body=<><ListControls views={[]} activeView={state.view} onViewChange={state.setView} search={state.search} onSearchChange={state.setSearch} quickFilters={[]} activeFilters={[]} onActiveFiltersChange={()=>undefined} resultCount={rows.length} onClearFilters={()=>{state.setSearch('');state.setExtra('entity','');}} searchLabel={t('ابحث بالاسم أو الوحدة','Search by name or unit')}/><SearchPicker noRecent label={t('النوع','Kind')} value={entity} valueLabel={entity?entityName(entity):t('الكل','All')} options={[{value:'',label:t('الكل','All')},...kinds.map(value=>({value,label:entityName(value)}))]} onChange={value=>state.setExtra('entity',value)}/>
 {read.error&&data&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={retry}/>} {message&&<RevealedFailureBanner placement="in-place" message={message} attempt={1} onRetry={retry}/>}<ScreenState status={!data?read.error||retired?'failed':'loading':'ready'} loading={{variant:'list'}} failed={{message:retired?t('لم تعد قراءة الأوراق متاحة.','Property papers are no longer available.'):read.error,onRetry:retry}}><DataList<PmPaper & Row & {id:string}> rows={rows} limit={state.limit} onLimitChange={state.setLimit} sort={state.sort} onSortChange={state.setSort} filtered={!!entity||!!needle} resetKey={entity+':'+state.search} onOpen={paper=>{position.current=captureTaskPageReturn();setMessage('');state.setExtra('paper',paper.id);}} empty={{text:data?.length===0?t('لا توجد أوراق بعد.','No papers yet.'):t('لا شيء يطابق البحث.','Nothing matches.')}} columns={[{key:'name',label:t('الملف','File'),kind:'text',primary:true,phone:'title'},{key:'entity',label:t('النوع','Kind'),kind:'text',phone:'fact',render:paper=>entityName(paper.entity)},{key:'label',label:t('يخص','Attached to'),kind:'text',phone:'fact'},{key:'added_at',label:t('أضيف','Added'),kind:'date',phone:'fact',render:paper=>pmMoment(paper.added_at,language)},{key:'reach',label:t('من يراه','Who may see it'),kind:'status',phone:'chip',value:paper=>({label:reachLabel(paper.reach,isAr),tone:'quiet'})}]}/></ScreenState>{selected&&<PmPaperPreview key={pmPaperKey(selected)} paper={selected} onClose={()=>state.setExtra('paper','')} onObserved={read.setData} onUnavailable={unavailable} retire={retire}/>}{phone&&action&&<><div className="pm-standard__bottom-space" aria-hidden/><div className="standard-frame__bottom"><div className="standard-frame__phone-action">{action}</div></div></>}</>;
 // Settings' interim «الأوراق» card (places, 2026-12-06): the same list, under its own card title.
 if(embedded)return <section id="pm-papers" aria-label={t('الأوراق','Papers')}><PmCard title={t('الأوراق','Papers')+(data?' · '+rows.length:'')} actions={<Button tone="quiet" icon={<RefreshCw aria-hidden="true"/>} busy={read.loading} onClick={refresh}>{t('تحديث','Refresh')}</Button>}><p className="pm-standard__note">{t('أوراق كل ما تراه في مكان واحد، الأحدث أولاً، حتى تظهر أوراق كل سجل على صفحته.','Papers on everything you can see, newest first, until every record shows its papers on its own page.')}</p>{body}</PmCard></section>;
 return <section className="pm-standard"><PmTop phone={phone} title={t('الأوراق','Papers')+(data?' · '+rows.length:'')} subtitle={t('مرفقات ما تراه، الأحدث أولاً. تبقى المعاينة فوق هذه الصفحة.','Attachments on the rows you can see, newest first. Previews stay over this page.')} action={phone?undefined:action} refresh={{busy:read.loading,onClick:refresh}}/>{body}</section>;
}
