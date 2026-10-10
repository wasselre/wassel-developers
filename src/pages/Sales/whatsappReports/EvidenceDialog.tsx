import { useEffect,useRef,useState } from 'react';
import { createPortal } from 'react-dom';
import { MessageCircle,X } from 'lucide-react';
import { openManyChatPopup } from '@/lib/manychatPopup';
import type { EvidencePage,MessageFilter,ReportApi,ReportQuery } from '@/lib/whatsappReports/types';
import { countText,durationText,kindText } from './WhatsAppReports';

export default function EvidenceDialog({selection,isAr,api,onClose}:{selection:{title:string;filter:MessageFilter;expected:number;query:ReportQuery};isAr:boolean;api:ReportApi;onClose:()=>void}){
  const [page,setPage]=useState(0),[data,setData]=useState<EvidencePage|null>(null),[error,setError]=useState(false);
  const dialog=useRef<HTMLDivElement>(null),close=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    const previous=document.activeElement as HTMLElement|null,overflow=document.body.style.overflow;
    document.body.style.overflow='hidden';close.current?.focus();
    const key=(e:KeyboardEvent)=>{
      if(e.key==='Escape')onClose();
      if(e.key==='Tab'){
        const nodes=Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not([disabled]),a[href]')??[]).filter(n=>n.getClientRects().length);
        if(e.shiftKey&&document.activeElement===nodes[0]){e.preventDefault();nodes[nodes.length-1]?.focus();}
        else if(!e.shiftKey&&document.activeElement===nodes[nodes.length-1]){e.preventDefault();nodes[0]?.focus();}
      }
    };
    document.addEventListener('keydown',key);
    return()=>{document.body.style.overflow=overflow;document.removeEventListener('keydown',key);previous?.focus();};
  },[onClose]);
  useEffect(()=>{
    const controller=new AbortController();setData(null);setError(false);
    api.evidence(selection.query,selection.filter,page*50,controller.signal).then(r=>{if(!controller.signal.aborted)setData(r);}).catch(()=>{if(!controller.signal.aborted)setError(true);});
    return()=>controller.abort();
  },[api,selection,page]);
  const t=(ar:string,en:string)=>isAr?ar:en;
  const time=(v:string)=>new Date(v).toLocaleString(isAr?'ar-SA':'en-GB',{timeZone:'Asia/Riyadh',dateStyle:'medium',timeStyle:'short'});
  return createPortal(<div className="fixed inset-0 z-[120] bg-charcoal/50 backdrop-blur-sm flex items-center justify-center p-2 sm:p-5" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}>
    <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="whatsapp-evidence-title" className="bg-white rounded-2xl shadow-2xl w-full max-w-5xl max-h-[90dvh] flex flex-col overflow-hidden" dir={isAr?'rtl':'ltr'}>
      <header className="p-4 sm:p-6 border-b border-sand/40 flex gap-4 items-start"><div className="flex-1 min-w-0"><p className="text-xs text-copper font-bold mb-2">{t('واتساب · العملاء والسجلات الداعمة','WhatsApp · Clients and supporting records')}</p><h2 id="whatsapp-evidence-title" className="font-bold text-xl text-chocolate">{selection.title}</h2><p className="text-xs text-charcoal/55 mt-2">{selection.query.from} → {selection.query.to} · {t('الرياض','Riyadh')}</p></div><button ref={close} aria-label={t('إغلاق سجلات واتساب','Close WhatsApp records')} onClick={onClose} className="p-2 rounded-lg hover:bg-sand/20"><X size={20}/></button></header>
      <div className="overflow-auto p-4 sm:p-6 space-y-3">
        {error?<p role="alert">{t('تعذر تحميل السجلات.','Records could not be loaded.')}</p>:!data?<p role="status">{t('جارٍ تحميل السجلات…','Loading records…')}</p>:<>
          {data.total!==selection.expected&&<p role="status" className="bg-amber-50 text-amber-800 text-sm p-3 rounded-xl">{t('تغيّر السجل منذ حساب المؤشر. حدّث التقرير للحصول على نفس المجموعة.','History changed since the metric was calculated. Refresh the report to use the same cohort.')}</p>}
          <p className="text-sm text-charcoal/55">{t('العملاء','Clients')}: {countText(data.total,isAr)} · {t('الصفحة','Page')} {countText(page+1,isAr)}</p>
          {data.rows.map(r=><article key={r.contact_id} className="border border-sand/40 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap gap-2 justify-between"><strong className="text-chocolate">{r.display_name||r.phone||r.contact_id}</strong><span className="text-xs text-charcoal/55">{time(r.occurred_at)}</span></div>
            <div className="text-xs text-charcoal/55 flex gap-3 flex-wrap"><span dir="ltr">{r.phone}</span><span>{kindText(r.kind,isAr)}</span>{r.source_error&&<span>{t('رمز مصدري','Source code')}: {r.source_error}</span>}</div>
            <div className="text-sm text-charcoal/80"><p className="text-xs font-bold text-charcoal/50 mb-1">{selection.filter.cohort?t('طلب التواصل مع المبيعات','Salesperson request'):t('رسالة داعمة من العميل','Supporting client message')}</p><p className="whitespace-pre-wrap break-words">{r.text||t('محتوى غير نصي؛ لا توجد معاينة نصية.','Non-text content; no text preview.')}</p></div>
            {selection.filter.cohort&&<div className="p-3 bg-cream rounded-lg text-sm"><p className="font-bold text-chocolate mb-2">{r.reply_at?`${t('رد الموظف','Human reply')} · ${durationText(r.delay_seconds??null,isAr)}`:t('لا يوجد رد موظف معروف حتى نهاية الرصد','No identified human reply by observation end')}</p>{r.reply_at&&<><p className="text-xs text-charcoal/55 mb-2">{time(r.reply_at)} · {r.reply_author}</p><p className="whitespace-pre-wrap break-words">{r.reply_text||t('رد غير نصي؛ لا توجد معاينة نصية.','Non-text reply; no text preview.')}</p></>}</div>}
            <button type="button" className="text-xs text-copper inline-flex gap-1 items-center" onClick={()=>{onClose();openManyChatPopup(r.contact_id,r.display_name||r.phone);}}>{t('فتح المحادثة','Open conversation')}<MessageCircle size={12}/></button>
          </article>)}
          {!data.rows.length&&<p className="p-5 text-sm text-charcoal/50">{t('لا توجد سجلات.','No records.')}</p>}
        </>}
      </div>
      <footer className="border-t border-sand/40 p-4 flex justify-between gap-3"><button disabled={page===0||!data} onClick={()=>setPage(p=>p-1)} className="border rounded-lg px-3 py-2 text-sm disabled:opacity-30">{t('السابق','Previous')}</button><button disabled={!data||(page+1)*50>=data.total} onClick={()=>setPage(p=>p+1)} className="border rounded-lg px-3 py-2 text-sm disabled:opacity-30">{t('التالي','Next')}</button></footer>
    </div>
  </div>,document.body);
}
