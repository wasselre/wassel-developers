/**
 * The papers on one record, read-only, wherever that record's page is (places, owner decision 2026-12-06,
 * docs/property-management.md). The all-papers list retires once every record kind shows its papers here: building,
 * agreement, application, inspection, repair, quote, receipt, deposit, bill, statement and settlement. Units, leases
 * and people keep RecordPapers, which also attaches.
 *
 * It is the same read as the all-papers list (`app_pm_papers_page`, opened by `pm.papers.view`, the `pm_papers` page
 * grant), asked for this record only (pm-papers-paging, 8 Dec 2026: before, every paper was read and this record's kept),
 * and the same on-demand preview and download. Nothing here grants or widens access: without the key the card says who
 * sees papers, as the building page did. Every paper on the record is read, 500 a call (BW-PP-2).
 *
 * P13 (owner UI rule 16): a record's papers are a side card (P13.K1), so they are a short list, the first 5 newest
 * then «عرض المزيد» (P13.S4.3), each one line that opens the paper; none is one quiet line (P13.S4.5).
 */
import {useContext,useState} from 'react';
import type {PmPaper} from '@/lib/files/reach';
import {reachLabel} from '@/lib/files/reach';
import type {Row} from '@/lib/propertyManagement/api';
import {ShortList} from '@/components/ui/standard/ShortList';
import {EmptyLine} from '@/components/ui/standard/EmptyLine';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {ScreenState} from '@/components/ui/standard/States';
import {useCanAccessPage} from '@/hooks/usePermission';
import {usePmLoad} from './parts';
import {PmCard,pmMoment,usePmText} from './standardPm';
import {PmPapersContext,pmPaperKey,pmPaperRowIds,pmPapersUpTo} from './papersDesign';
import {PmPaperPreview} from './PmPaperPreview';

type PaperRow=PmPaper&Row&{id:string};

/** Only this record's papers, newest first, each with a key of its own (the same file twice gets two). Exported for tests. */
export function papersOf(papers:readonly PmPaper[]|null|undefined,entity:string,id:string):PaperRow[]{
 const mine=(papers??[]).filter(paper=>paper.entity===entity&&paper.entity_id===id)
  .sort((a,b)=>String(b.added_at).localeCompare(String(a.added_at))),ids=pmPaperRowIds(mine);
 return mine.map((paper,at)=>({...paper,id:ids[at]!}));
}

export function RecordPaperList({entity,id}:{entity:string;id:string}){
 const {t,isAr,language}=usePmText(),allowed=useCanAccessPage('pm_papers'),papers=useContext(PmPapersContext);
 const read=usePmLoad(async()=>allowed?(await pmPapersUpTo(papers,{entity,entity_id:id},Number.MAX_SAFE_INTEGER)).rows:null,[papers,allowed,entity,id]),[open,setOpen]=useState(''),[message,setMessage]=useState('');
 if(!allowed)return <p className="pm-standard__note">{t('أوراق هذا السجل تظهر لمن يملك صلاحية عرض الأوراق.','This record’s papers show to people who may see papers.')}</p>;
 const rows=papersOf(read.data,entity,id),selected=rows.find(row=>row.id===open)??null;
 return <>
  {read.error&&read.data&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={read.retry}/>}
  {message&&<RevealedFailureBanner placement="in-place" message={message} attempt={1} onRetry={async()=>{setMessage('');await read.retry();}}/>}
  <ScreenState status={read.data?'ready':read.error?'failed':'loading'} loading={{variant:'list'}} failed={{message:read.error,onRetry:read.retry}}>
   <ShortList<PaperRow> label={t('أوراق هذا السجل','This record’s papers')} items={rows} itemKey={row=>row.id}
    empty={<EmptyLine message={t('لا أوراق على هذا السجل.','No papers on this record.')}/>}
    renderItem={row=><button type="button" className="pm-places__paper" data-row-key={row.id} onClick={()=>{setMessage('');setOpen(row.id);}}>
     <bdi className="pm-places__paper-name">{row.name}</bdi>
     <span className="pm-places__paper-meta">{pmMoment(row.added_at,language)} · {reachLabel(row.reach,isAr)}</span>
    </button>}/>
  </ScreenState>
  {selected&&<PmPaperPreview key={selected.id} paper={selected} onClose={()=>setOpen('')} onObserved={row=>{const now=read.data;const key=pmPaperKey(selected);if(now)read.setData(row?now.map(paper=>pmPaperKey(paper)===key?row:paper):now.filter(paper=>pmPaperKey(paper)!==key));}}
   onUnavailable={()=>{setOpen('');setMessage(t('الملف غير متاح في القراءة الحالية. أعد القراءة قبل فتحه.','The file is unavailable in the current read. Refresh before opening it.'));}}
   retire={()=>{setOpen('');void read.retry().catch(()=>undefined);}}/>}
 </>;
}

/** The same list in its own «الأوراق» card, for a record page that has none yet. */
export function RecordPaperCard({entity,id,title}:{entity:string;id:string;title?:string}){
 const {t}=usePmText();
 return <PmCard title={title??t('الأوراق','Papers')}><RecordPaperList entity={entity} id={id}/></PmCard>;
}
