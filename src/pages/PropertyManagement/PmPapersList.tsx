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
import {pmMoment,PmTop,usePmText} from './standardPm';
import {PlaceCard,PlaceRefresh} from './placesParts';
import {PmPapersContext,PM_PAPER_ENTITIES,pmPaperFilters,pmPaperKey,pmPaperRowIds,pmPapersPage,pmPapersReadLost,pmPapersUpTo,type PmPapersPage} from './papersDesign';
import {PmPaperPreview} from './PmPaperPreview';
/**
 * `action` is the page's one main button (Papers' «Attach a paper»); a new `reloadKey` reads the papers again.
 * `embedded` draws the list as Settings' «الأوراق» card (places, owner decision 2026-12-06) instead of a page: the card
 * shows its first 10 papers and «عرض المزيد» opens 50 more (P13.S4.3), and its total shows once, under the list (P13.S2).
 *
 * Paged on the server (pm-papers-paging, 8 Dec 2026): the list reads only the rows it shows and one more, so «عرض المزيد»
 * knows there are more (app_pm_papers_page); «عرض المزيد» reads only the next rows after those already loaded, so every
 * paper stays reachable (BW-PP-1). The kind, the search (after a short pause) and the order go to the server and read
 * from the start, as Refresh does; the total and the kinds come back with each page. A paper opened from the address
 * that is not on the loaded rows is read on its own. The rows, fields, access and order are app_pm_papers' own.
 * Each figure shows once (owner rule 16, UI-PP-4): the page's title carries how many papers there are (every kind), the
 * card's footer its total; the results count and the footer add the narrowed count only while a search or kind is on.
 */
const CARD_FIRST=10,CARD_MORE=50,PAGE=50,SEARCH_PAUSE=250;
type PapersRead={page:PmPapersPage;query:string};
const ENTITY_ORDER=Object.keys(PM_PAPER_ENTITIES);
const entityRank=(key:string)=>{const rank=ENTITY_ORDER.indexOf(key);return rank<0?ENTITY_ORDER.length:rank;};
/** The value once it has stayed the same for `ms`, so a search asks the server once per pause, not per letter. */
function usePaused<T>(value:T,ms:number):T{const [paused,setPaused]=useState(value);useEffect(()=>{if(Object.is(value,paused))return;const timer=setTimeout(()=>setPaused(value),ms);return()=>clearTimeout(timer);},[value,paused,ms]);return paused;}
export function PmPapersList({action,reloadKey=0,embedded=false}:{action?:ReactNode;reloadKey?:number;embedded?:boolean}={}){
 const {t,isAr,language}=usePmText(),phone=useNarrowScreen(),api=useContext(PmPapersContext),state=useListState('pm-papers',{extras:['entity','paper'],...(embedded?{pageSize:CARD_FIRST}:{})}),failure=useRef<unknown>(null),serial=useRef(0),position=useRef<TaskPageReturn|null>(null);
 const entity=state.extras.entity??'',words=usePaused(state.search.trim(),SEARCH_PAUSE),order:'newest'|'oldest'=state.sort?.key==='added_at'&&state.sort.direction==='ascending'?'oldest':'newest',pageSize=embedded?CARD_FIRST:PAGE,limit=Math.max(state.limit,pageSize);
 const query=JSON.stringify([entity,words,order]),asked=JSON.stringify([query,limit]),askedNow=useRef(asked),loaded=useRef<PapersRead|null>(null),fresh=useRef(true);askedNow.current=asked;
 // A longer list over the same kind, search and order reads only the rows after those loaded; anything else starts again.
 const read=usePmLoad<PapersRead>(async()=>{const ticket=++serial.current,[q,n]=JSON.parse(askedNow.current) as [string,number],[e,w,o]=JSON.parse(q) as [string,string,'newest'|'oldest'],prior=!fresh.current&&loaded.current?.query===q?loaded.current.page:undefined;fresh.current=false;try{const page=await pmPapersUpTo(api,{entity:e,q:w,order:o},n+1,prior);if(ticket===serial.current)failure.current=null;return {page,query:q};}catch(reason){if(ticket===serial.current)failure.current=reason;throw reason;}},[api]),[retired,setRetired]=useState(false),[message,setMessage]=useState(''),data=retired?null:read.data?.page??null;loaded.current=read.data;
 // While the search or kind on screen is ahead of the rows' answer, an empty answer is not «Nothing matches» yet (UI-PP-2).
 const [answeredKind,answeredWords]=read.data?JSON.parse(read.data.query) as [string,string]:[entity,words],pending=!!read.data&&(read.data.query!==query||state.search.trim()!==words);
 const paperKey=state.extras.paper??'',inPage=data?.rows.find(paper=>pmPaperKey(paper)===paperKey)??null,[single,setSingle]=useState<PmPaper|null>(null),selected=inPage??(single&&pmPaperKey(single)===paperKey?single:null);
 const retry=async()=>{fresh.current=true;await read.retry();setRetired(false);setMessage('');},retire=()=>{setRetired(true);state.setExtra('paper','');},unavailable=()=>{state.setExtra('paper','');setMessage(t('الملف غير متاح في القراءة الحالية. أعد القراءة قبل فتحه.','The file is unavailable in the current read. Refresh before opening it.'));};
 const asking=useRef(asked);useEffect(()=>{if(asking.current===asked)return;asking.current=asked;void read.reload();},[asked]);
 useEffect(()=>{if(read.error&&pmPapersReadLost(failure.current))retire();},[read.error]);
 useEffect(()=>{if(reloadKey)void retry().catch(()=>undefined);},[reloadKey]);
 // A paper named in the address but not on the loaded rows is read on its own; one that is not there any more closes.
 useEffect(()=>{if(!paperKey||!data||inPage){setSingle(null);return;}const filters=pmPaperFilters(paperKey);if(!filters){state.setExtra('paper','');return;}let live=true;pmPapersPage(api,filters,1).then(page=>{if(!live)return;const row=page.rows.find(paper=>pmPaperKey(paper)===paperKey);if(row)setSingle(row);else state.setExtra('paper','');},reason=>{if(!live)return;state.setExtra('paper','');if(pmPapersReadLost(reason))retire();});return()=>{live=false;};},[paperKey,data===null,inPage===null,api]);
 useEffect(()=>{if(selected||!position.current)return;const saved=position.current;let frame=0;const restore=()=>{if(restoreTaskPageReturn(saved))position.current=null;else frame=requestAnimationFrame(restore);};frame=requestAnimationFrame(restore);return()=>cancelAnimationFrame(frame);},[selected]);
 // The preview reads its paper again before signing; the list keeps that answer, or drops the paper when it is gone.
 const observed=(key:string,row:PmPaper|null)=>{const now=read.data;if(!now)return;const had=now.page.rows.some(paper=>pmPaperKey(paper)===key);if(row&&single&&pmPaperKey(single)===key)setSingle(row);if(!had)return;read.setData({...now,page:{...now.page,rows:row?now.page.rows.map(paper=>pmPaperKey(paper)===key?row:paper):now.page.rows.filter(paper=>pmPaperKey(paper)!==key),total:row?now.page.total:Math.max(now.page.total-now.page.rows.filter(paper=>pmPaperKey(paper)===key).length,0)}});};
 const kinds=Object.keys(data?.kinds??{}).sort((a,b)=>entityRank(a)-entityRank(b)||a.localeCompare(b)),none=!!data&&Object.values(data.kinds).every(count=>!count),total=data?.total??0,every=Object.values(data?.kinds??{}).reduce((sum,count)=>sum+count,0),ids=pmPaperRowIds(data?.rows??[]),rows=(data?.rows??[]).map((paper,at):PmPaper&Row&{id:string}=>({...paper,id:ids[at]!})),entityName=(key:string)=>PM_PAPER_ENTITIES[key]?t(...PM_PAPER_ENTITIES[key]):key;
 const refresh=()=>{void retry().catch(()=>undefined);},more=(next:number)=>state.setLimit(next>limit?Math.min(Math.max(next,limit+(embedded?CARD_MORE:PAGE)),Math.max(total,pageSize)):next),body=<><div className="pm-places__controls"><ListControls views={[]} activeView={state.view} onViewChange={state.setView} search={state.search} onSearchChange={state.setSearch} quickFilters={[]} activeFilters={[]} onActiveFiltersChange={()=>undefined} resultCount={total} onClearFilters={()=>{state.setSearch('');state.setExtra('entity','');}} searchLabel={t('ابحث بالاسم أو الوحدة','Search by name or unit')} totalShownElsewhere/><SearchPicker noRecent hideLabel label={t('النوع','Kind')} value={entity} valueLabel={entity?entityName(entity):t('كل الأنواع','All kinds')} options={[{value:'',label:t('كل الأنواع','All kinds')},...kinds.map(value=>({value,label:entityName(value)}))]} onChange={value=>state.setExtra('entity',value)}/></div>
 {read.error&&data&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={retry}/>} {message&&<RevealedFailureBanner placement="in-place" message={message} attempt={1} onRetry={retry}/>}<ScreenState status={!data?read.error||retired?'failed':'loading':pending&&!rows.length?'loading':'ready'} loading={{variant:'list'}} failed={{message:retired?t('لم تعد قراءة الأوراق متاحة.','Property papers are no longer available.'):read.error,onRetry:retry}}><DataList<PmPaper & Row & {id:string}> rows={rows} total={total} limit={limit} onLimitChange={more} {...(embedded?{pageSize:CARD_FIRST,autoMore:false}:{})} sort={state.sort} onSortChange={state.setSort} filtered={!!answeredKind||!!answeredWords} totalShownElsewhere={!embedded} resetKey={entity+':'+state.search} onOpen={paper=>{position.current=captureTaskPageReturn();setMessage('');state.setExtra('paper',pmPaperKey(paper));}} empty={{text:none?t('لا توجد أوراق بعد.','No papers yet.'):t('لا شيء يطابق البحث.','Nothing matches.')}} columns={[{key:'name',label:t('الملف','File'),kind:'text',primary:true,phone:'title'},{key:'entity',label:t('النوع','Kind'),kind:'text',phone:'fact',render:paper=>entityName(paper.entity)},{key:'label',label:t('يخص','Attached to'),kind:'text',phone:'fact'},{key:'added_at',label:t('أضيف','Added'),kind:'date',phone:'fact',render:paper=><span className="pm-places__nowrap">{pmMoment(paper.added_at,language)}</span>},{key:'reach',label:t('من يراه','Who may see it'),kind:'status',phone:'chip',value:paper=>({label:reachLabel(paper.reach,isAr),tone:'quiet'})}]}/></ScreenState>{selected&&<PmPaperPreview key={pmPaperKey(selected)} paper={selected} onClose={()=>state.setExtra('paper','')} onObserved={row=>observed(pmPaperKey(selected),row)} onUnavailable={unavailable} retire={retire}/>}{phone&&action&&<><div className="pm-standard__bottom-space" aria-hidden/><div className="standard-frame__bottom"><div className="standard-frame__phone-action">{action}</div></div></>}</>;
 // Settings' interim «الأوراق» card (places, 2026-12-06): the same list, its explanation behind the ⓘ (P13.S7.1).
 if(embedded)return <PlaceCard id="pm-papers" className="pm-places__papers" title={t('الأوراق','Papers')} help={<p>{t('أوراق كل ما تراه في مكان واحد، الأحدث أولاً، حتى تظهر أوراق كل سجل على صفحته.','Papers on everything you can see, newest first, until every record shows its papers on its own page.')}</p>} actions={<PlaceRefresh busy={read.loading} onClick={refresh}/>}>{body}</PlaceCard>;
 return <section className="pm-standard"><PmTop phone={phone} title={t('الأوراق','Papers')+(data?' · '+every:'')} subtitle={t('مرفقات ما تراه، الأحدث أولاً. تبقى المعاينة فوق هذه الصفحة.','Attachments on the rows you can see, newest first. Previews stay over this page.')} action={phone?undefined:action} refresh={{busy:read.loading,onClick:refresh}}/>{body}</section>;
}
