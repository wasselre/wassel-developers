import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { X, Search, ExternalLink, ChevronDown, ChevronUp } from 'lucide-react';
import type { Call, MetricResult, MetricDef } from './callMetrics';
import { directionLabel, numberText, sentimentLabel, stateLabel, timeText } from './labels';
import CallRecordingPlayer from './CallRecordingPlayer';

export type Drilldown = { title: string; context: string; result: MetricResult; metric?: MetricDef; explanation?: string };

/** Metric values and their backing rows travel together; the dialog never
 * repeats a query that could disagree with the number the operator clicked. */
export default function CallDrilldown({ selection, isAr, onClose }: { selection: Drilldown; isAr: boolean; onClose: () => void }) {
  const [search,setSearch] = useState(''), [subset,setSubset] = useState<'all'|'matched'>('all');
  const [page,setPage] = useState(0), [expanded,setExpanded] = useState<string|null>(null);
  const dialog = useRef<HTMLDivElement>(null), closeButton = useRef<HTMLButtonElement>(null);
  const {result,metric} = selection;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null, overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden'; closeButton.current?.focus();
    const key = (e: KeyboardEvent) => {
      if(e.key==='Escape'){e.preventDefault();onClose();}
      if(e.key==='Tab'){
        const nodes=Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not([disabled]),a[href],input,select,[tabindex="0"]')??[]).filter(n=>n.getClientRects().length);
        const first=nodes[0],last=nodes[nodes.length-1];
        if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}
        else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
      }
    };
    document.addEventListener('keydown',key);
    return()=>{document.body.style.overflow=overflow;document.removeEventListener('keydown',key);previous?.focus();};
  },[onClose]);
  useEffect(()=>{setPage(0);setExpanded(null);},[search,subset]);
  const rows = (subset==='matched'?result.matched??[]:result.calls).filter(c=>!search.trim()||[c.phone,c.record.data.maqsam_call_id,c.record.id,c.agents.join(' '),stateLabel(c.state,isAr)].some(x=>String(x??'').toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))).slice().sort((a,b)=>(b.at??0)-(a.at??0));
  const pageCount=Math.max(1,Math.ceil(rows.length/25)), visible=rows.slice(page*25,page*25+25);
  const str = (c: Call, key: string) => typeof c.record.data[key]==='string' ? c.record.data[key] as string : '';
  return createPortal(
    <div className="fixed inset-0 z-[120] bg-charcoal/50 backdrop-blur-sm flex items-center justify-center p-2 sm:p-5" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="call-drill-title" aria-describedby="call-drill-context" dir={isAr?'rtl':'ltr'} className="bg-white rounded-2xl shadow-2xl w-full max-w-6xl max-h-[92dvh] flex flex-col overflow-hidden">
        <div className="p-4 sm:p-6 border-b border-sand/40 flex items-start gap-4">
          <div className="flex-1 min-w-0"><p className="text-xs font-bold text-copper mb-1">{isAr?'المكالمات · السجلات الداعمة':'Calls · Supporting records'}</p><h2 id="call-drill-title" className="text-xl font-bold text-chocolate">{selection.title}</h2><p id="call-drill-context" className="text-sm text-charcoal/55 mt-1">{selection.context}</p></div>
          <button ref={closeButton} onClick={onClose} aria-label={isAr?'إغلاق السجلات الداعمة':'Close supporting records'} className="p-2 rounded-xl hover:bg-cream"><X size={20}/></button>
        </div>
        <div className="p-4 sm:px-6 space-y-3 border-b border-sand/40 bg-cream/40">
          <div className="flex flex-wrap gap-4 items-center"><strong className="text-3xl text-chocolate" data-testid="drill-value">{numberText(result.value,metric?.unit??'count',isAr)}</strong><p className="text-sm text-charcoal/60 max-w-3xl">{selection.explanation??(metric?(isAr?metric.arHelp:metric.enHelp):'')}</p></div>
          {result.denominator && <p className="text-sm font-medium text-charcoal">{isAr?`${result.matched?.length??0} مكالمة مطابقة ÷ ${result.denominator.length} مكالمة مؤهلة × ١٠٠`:`${result.matched?.length??0} matching calls ÷ ${result.denominator.length} eligible calls × 100`}</p>}
          {result.distinct && <p className="text-xs text-charcoal/55">{isAr?'القيمة تعد أرقامًا مختلفة. تعرض القائمة جميع المكالمات الداعمة، وقد يتكرر الرقم.':'The value counts distinct phone numbers. The list shows all supporting calls, so a number may appear more than once.'}</p>}
          <div className="flex flex-wrap items-center gap-2">
            {result.matched && <><button onClick={()=>setSubset('all')} aria-pressed={subset==='all'} className={`px-3 py-2 rounded-lg text-sm ${subset==='all'?'bg-copper text-white':'bg-white border border-sand/50'}`}>{isAr?'كل المؤهلة':'All eligible'} ({result.calls.length})</button><button onClick={()=>setSubset('matched')} aria-pressed={subset==='matched'} className={`px-3 py-2 rounded-lg text-sm ${subset==='matched'?'bg-copper text-white':'bg-white border border-sand/50'}`}>{isAr?'المطابقة فقط':'Matching only'} ({result.matched.length})</button></>}
            <div className="relative flex-1 min-w-[180px]"><Search className="absolute start-3 top-3 text-charcoal/35" size={16}/><input aria-label={isAr?'بحث في السجلات الداعمة':'Search supporting calls'} value={search} onChange={e=>setSearch(e.target.value)} placeholder={isAr?'رقم هاتف، موظف، معرّف مكالمة…':'Phone, agent, call ID…'} className="w-full rounded-xl border border-sand/50 bg-white py-2 ps-9 pe-3 text-sm"/></div>
          </div>
        </div>
        <div className="overflow-auto flex-1 min-h-0">
          <table className="w-full text-sm text-start whitespace-nowrap"><thead className="sticky top-0 bg-cream z-10 text-xs text-charcoal/60"><tr>{[isAr?'المكالمة / الوقت':'Call / time',isAr?'الاتجاه':'Direction',isAr?'الرقم':'Phone',isAr?'الحالة':'Outcome',isAr?'الموظف':'Agent',isAr?'المدة':'Duration',isAr?'الانتظار':'Queue wait',isAr?'الانطباع':'Sentiment',isAr?'التفاصيل':'Details'].map(t=><th key={t} scope="col" className="text-start px-4 py-3">{t}</th>)}</tr></thead>
            <tbody>{visible.map(c=><CallRow key={c.record.id} call={c} isAr={isAr} expanded={expanded===c.record.id} onExpand={()=>setExpanded(expanded===c.record.id?null:c.record.id)} str={str}/>)}</tbody>
          </table>
          {!rows.length&&<div className="p-12 text-center text-charcoal/50">{isAr?'لا توجد مكالمات تدعم هذه القيمة أو تطابق البحث.':'No supporting calls match this value or search.'}</div>}
        </div>
        <div className="p-4 border-t border-sand/40 flex flex-wrap justify-between items-center gap-3 text-sm"><span>{isAr?`${rows.length} سجل داعم`:`${rows.length} supporting records`}</span><div className="flex items-center gap-3"><button disabled={!page} onClick={()=>setPage(p=>p-1)} className="px-3 py-2 rounded-lg border border-sand/50 disabled:opacity-40">{isAr?'السابق':'Previous'}</button><span>{page+1} / {pageCount}</span><button disabled={page>=pageCount-1} onClick={()=>setPage(p=>p+1)} className="px-3 py-2 rounded-lg border border-sand/50 disabled:opacity-40">{isAr?'التالي':'Next'}</button></div></div>
      </div>
    </div>,document.body,
  );
}
function CallRow({call:c,isAr,expanded,onExpand,str}:{call:Call;isAr:boolean;expanded:boolean;onExpand:()=>void;str:(c:Call,key:string)=>string}){
  return <><tr className={`border-b border-sand/30 hover:bg-cream/40 ${c.isTest?'bg-amber-50/70':''}`} data-testid="supporting-call"><td className="px-4 py-3"><span className="block font-medium" dir="ltr">{str(c,'maqsam_call_id')||c.record.id.slice(0,8)}</span><span className="text-xs text-charcoal/50">{timeText(c.at,isAr)}</span></td><td className="px-4 py-3">{directionLabel(c.direction,isAr)}</td><td className="px-4 py-3"><span dir="ltr">{c.phone||'—'}</span>{c.isTest&&<span className="ms-2 inline-block rounded-full bg-amber-100 border border-amber-300 text-amber-800 text-[11px] font-bold px-2 py-0.5 align-middle" title={isAr?'رقم يستخدمه الفريق لتجربة الخطوط — ليس عميلاً':'A phone the team uses to test the lines — not a customer'}>{isAr?'رقم تجربة':'Test number'}</span>}</td><td className="px-4 py-3">{stateLabel(c.state,isAr)}</td><td className="px-4 py-3 max-w-[190px] whitespace-normal">{c.agents.join('، ')||'—'}{c.creditedByDuty&&<span className="block text-[11px] text-charcoal/50" title={isAr?'لم يحدد مقسم من رد؛ نُسبت المكالمة لمن كان في مناوبة المكالمات الواردة':'Maqsam named nobody; credited to the person on the inbound-calls duty'}>{isAr?'حسب المناوبة':'by duty'}</span>}</td><td className="px-4 py-3">{numberText(c.duration,'seconds',isAr)}</td><td className="px-4 py-3">{numberText(c.wait,'seconds',isAr)}</td><td className="px-4 py-3">{sentimentLabel(c.sentiment,isAr)}</td><td className="px-4 py-3"><button aria-expanded={expanded} onClick={onExpand} className="inline-flex gap-1 items-center text-copper font-medium">{isAr?'عرض':'Details'}{expanded?<ChevronUp size={15}/>:<ChevronDown size={15}/>}</button></td></tr>
  {expanded&&<tr className="bg-cream/35"><td colSpan={9} className="p-5 whitespace-normal"><div className="flex flex-wrap gap-3 mb-4"><Link to={`/model/phone_calls/${c.record.id}`} className="inline-flex gap-2 text-copper items-center font-bold">{isAr?'فتح سجل المكالمة':'Open call record'}<ExternalLink size={15}/></Link>{!c.recorded&&<span className="text-xs text-charcoal/50">{isAr?'لا يوجد تسجيل متاح':'No recording available'}</span>}</div>{c.recorded&&<CallRecordingPlayer recordId={c.record.id} isAr={isAr}/>}{str(c,'ai_summary')&&<div className="mb-4"><h3 className="font-bold mb-1">{isAr?'الملخص':'Summary'}</h3><p dir="auto" className="text-charcoal/70 leading-relaxed">{str(c,'ai_summary')}</p></div>}{str(c,'transcription_text')&&<details><summary className="cursor-pointer font-medium text-copper">{isAr?'نص المكالمة':'Transcript'}</summary><p dir="auto" className="whitespace-pre-wrap mt-3 text-charcoal/65 max-h-64 overflow-auto">{str(c,'transcription_text')}</p></details>}</td></tr>}</>;
}
