/**
 * The papers on one record, read-only, wherever that record's page is (places, owner decision 2026-12-06,
 * docs/property-management.md). The all-papers list retires once every record kind shows its papers here: building,
 * agreement, application, inspection, repair, quote, receipt, deposit, bill, statement and settlement. Units, leases
 * and people keep RecordPapers, which also attaches.
 *
 * It is the same read as the all-papers list (`app_pm_papers`, opened by `pm.papers.view`, the `pm_papers` page grant),
 * filtered to this record, and the same on-demand preview and download. Nothing here grants or widens access: without
 * the key the card says who sees papers, as the building page did.
 */
import {useContext,useState} from 'react';
import type {PmPaper} from '@/lib/files/reach';
import {reachLabel} from '@/lib/files/reach';
import type {Row} from '@/lib/propertyManagement/api';
import {DataList} from '@/components/ui/standard/DataList';
import {RevealedFailureBanner} from '@/components/ui/standard/FailureBanner';
import {ScreenState} from '@/components/ui/standard/States';
import {useCanAccessPage} from '@/hooks/usePermission';
import {usePmLoad} from './parts';
import {PmCard,pmMoment,usePmText} from './standardPm';
import {PmPapersContext,pmPaperKey} from './papersDesign';
import {PmPaperPreview} from './PmPaperPreview';

type PaperRow=PmPaper&Row&{id:string};

/** Only this record's papers, newest first. Exported for tests. */
export function papersOf(papers:readonly PmPaper[]|null|undefined,entity:string,id:string):PaperRow[]{
 return (papers??[]).filter(paper=>paper.entity===entity&&paper.entity_id===id)
  .sort((a,b)=>String(b.added_at).localeCompare(String(a.added_at)))
  .map(paper=>({...paper,id:pmPaperKey(paper)}));
}

export function RecordPaperList({entity,id}:{entity:string;id:string}){
 const {t,isAr,language}=usePmText(),allowed=useCanAccessPage('pm_papers'),papers=useContext(PmPapersContext);
 const read=usePmLoad(async()=>allowed?papers.read():null,[papers,allowed]),[open,setOpen]=useState(''),[message,setMessage]=useState('');
 if(!allowed)return <p className="pm-standard__note">{t('أوراق هذا السجل تظهر لمن يملك صلاحية عرض الأوراق.','This record’s papers show to people who may see papers.')}</p>;
 const rows=papersOf(read.data,entity,id),selected=rows.find(row=>row.id===open)??null;
 return <>
  {read.error&&read.data&&<RevealedFailureBanner placement="in-place" message={read.error+t(' آخر قراءة ظاهرة.',' The last read is shown.')} attempt={1} onRetry={read.retry}/>}
  {message&&<RevealedFailureBanner placement="in-place" message={message} attempt={1} onRetry={async()=>{setMessage('');await read.retry();}}/>}
  <ScreenState status={read.data?'ready':read.error?'failed':'loading'} loading={{variant:'list'}} failed={{message:read.error,onRetry:read.retry}}>
   <DataList<PaperRow> rows={rows} limit={Math.max(rows.length,1)} onOpen={row=>{setMessage('');setOpen(row.id);}}
    empty={{text:t('لا أوراق على هذا السجل.','No papers on this record.')}}
    columns={[{key:'name',label:t('الملف','File'),kind:'text',primary:true,phone:'title',render:row=><bdi>{row.name}</bdi>},
     {key:'added_at',label:t('أضيف','Added'),kind:'date',phone:'fact',render:row=>pmMoment(row.added_at,language)},
     {key:'reach',label:t('من يراه','Who may see it'),kind:'status',phone:'chip',value:row=>({label:reachLabel(row.reach,isAr),tone:'quiet'})}]}/>
  </ScreenState>
  {selected&&<PmPaperPreview key={selected.id} paper={selected} onClose={()=>setOpen('')} onObserved={read.setData}
   onUnavailable={()=>{setOpen('');setMessage(t('الملف غير متاح في القراءة الحالية. أعد القراءة قبل فتحه.','The file is unavailable in the current read. Refresh before opening it.'));}}
   retire={()=>{setOpen('');void read.retry().catch(()=>undefined);}}/>}
 </>;
}

/** The same list in its own «الأوراق» card, for a record page that has none yet. */
export function RecordPaperCard({entity,id,title}:{entity:string;id:string;title?:string}){
 const {t}=usePmText();
 return <PmCard title={title??t('الأوراق','Papers')}><RecordPaperList entity={entity} id={id}/></PmCard>;
}
