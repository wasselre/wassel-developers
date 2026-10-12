import { useEffect, useMemo, useState } from 'react';
import { Clock3, RefreshCw, Users } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useCanAccessPage, useIsAdmin, usePermission } from '@/hooks/usePermission';
import { reportApi } from '@/lib/whatsappReports/client';
import type { MessageFilter, Report, ReportApi, ReportQuery } from '@/lib/whatsappReports/types';
import { makeRange, precedingRange, presetRange, type Preset } from '../dashboard/callMetrics';
import EvidenceDialog from './EvidenceDialog';

const PRESETS: [Preset,string,string][] = [['today','اليوم','Today'],['yesterday','أمس','Yesterday'],['thisWeek','هذا الأسبوع','This week'],['thisMonth','هذا الشهر','This month'],['lastMonth','الشهر السابق','Previous month'],['last30','آخر ٣٠ يومًا','Last 30 days'],['thisYear','هذا العام','This year'],['all','كل السجل','All history'],['custom','نطاق مخصص','Custom range']];
const TOPICS: Record<string,[string,string]> = { projects:['المشاريع والتفاصيل','Projects & details'],availability:['الوحدات المتاحة','Unit availability'],price:['الأسعار','Pricing'],finance:['التمويل والأقساط','Financing & instalments'],visit:['زيارة المشروع','Project visits'],maintenance:['الصيانة وخدمة ما بعد البيع','Maintenance & after-sales'],sales:['التواصل مع المبيعات','Contacting sales'],other:['استفسارات غير مصنفة','Unclassified inquiries'] };
export const countText = (n:number,isAr:boolean) => n.toLocaleString(isAr?'ar-SA':'en-US');
export const durationText = (seconds:number|null,isAr:boolean) => seconds===null?'—':seconds<60?`${countText(Math.round(seconds),isAr)} ${isAr?'ث':'sec'}`:seconds<3600?`${countText(Math.round(seconds/60),isAr)} ${isAr?'د':'min'}`:`${countText(Math.round(seconds/360)/10,isAr)} ${isAr?'س':'hr'}`;
export const kindText = (kind:string,isAr:boolean) => ({text:isAr?'نص':'Text',attachment:isAr?'مرفق':'Attachment',template:isAr?'قالب':'Template'}[kind]??kind);
const timestamp = (v:string|null,isAr:boolean) => v?new Date(v).toLocaleString(isAr?'ar-SA':'en-GB',{timeZone:'Asia/Riyadh',dateStyle:'medium',timeStyle:'short'}):'—';

export default function WhatsAppReports() {
  const isAr=useAppStore(s=>s.language)==='ar';
  const authUid=useAppStore(s=>s.authUid),userId=useAppStore(s=>s.currentUserId);
  const modelId=useAppStore(s=>s.models.find(m=>m.name==='chats')?.id??'');
  const admin=useIsAdmin(),page=useCanAccessPage('sw_whatsapp'),view=usePermission(modelId,'view');
  if(!admin||!page||!view||!modelId||!authUid)return <p className="p-4 text-sm text-charcoal/60">{isAr?'تحتاج صلاحية المسؤول وعرض واتساب لعرض تقارير الرقم الموحد.':'Administrator and WhatsApp access are required to view unified-number reports.'}</p>;
  return <ReportPanel key={`${authUid}:${userId}`} isAr={isAr} api={reportApi}/>;
}

export function ReportPanel({isAr,api}:{isAr:boolean;api:ReportApi}) {
  const [preset,setPreset]=useState<Preset>('thisMonth');
  const [dates,setDates]=useState(()=>{const r=presetRange('thisMonth',Date.now());return {from:r.from,to:r.to};});
  const [earliest,setEarliest]=useState<number>();
  const [compare,setCompare]=useState(false),[refresh,setRefresh]=useState(0);
  const [loaded,setLoaded]=useState<{key:string;report:Report;previous:Report|null}|null>(null);
  const [error,setError]=useState('');
  const [selection,setSelection]=useState<{title:string;filter:MessageFilter;expected:number;query:ReportQuery}|null>(null);
  const range=useMemo(()=>preset==='custom'?makeRange(dates.from,dates.to):presetRange(preset,Date.now(),earliest??Date.parse('2024-01-01T00:00:00Z')),[preset,dates,earliest,refresh]);
  const previousRange=range?precedingRange(range):null;
  const key=JSON.stringify([range?.from,range?.to,compare,refresh]);
  useEffect(()=>{
    const controller=new AbortController();setError('');setLoaded(null);setSelection(null);
    if(!range)return ()=>controller.abort();
    const query={from:range.from,to:range.to};
    Promise.all([api.report(query,controller.signal),compare&&previousRange?api.report({from:previousRange.from,to:previousRange.to},controller.signal):Promise.resolve(null)]).then(([report,previous])=>{
      if(controller.signal.aborted)return;
      setLoaded({key,report,previous});if(report.history.first_at)setEarliest(Date.parse(report.history.first_at));
    }).catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:'REPORT_UNAVAILABLE');});
    return ()=>controller.abort();
  },[api,key]);
  const report=loaded?.key===key?loaded.report:null,previous=loaded?.key===key?loaded.previous:null;
  const t=(ar:string,en:string)=>isAr?ar:en;
  const show=(title:string,filter:MessageFilter,expected:number)=>{if(range)setSelection({title,filter,expected,query:{from:range.from,to:range.to}});};
  const number=(value:number,title:string,filter:MessageFilter,old?:number)=> <span className="inline-flex gap-2 items-baseline"><button className="font-bold text-copper hover:underline tabular-nums" onClick={()=>show(title,filter,value)} aria-label={`${title}: ${countText(value,isAr)}`}>{countText(value,isAr)}</button>{compare&&old!==undefined&&<span className="text-xs font-normal text-charcoal/45" title={t('الفترة السابقة','Previous period')}>({countText(old,isAr)})</span>}</span>;
  const metric=(title:string,value:number,filter:MessageFilter,old?:number,sub=false)=> <div className={`flex justify-between gap-4 text-sm ${sub?'py-1.5 ps-4 text-xs':'py-2'}`}><span className={sub?'text-charcoal/45':'text-charcoal/60'}>{title}</span>{number(value,title,filter,old)}</div>;
  return <div className="space-y-5">
    <div className="flex flex-wrap justify-between items-center gap-3"><span className="text-xs font-bold text-copper rounded-full bg-copper/10 px-3 py-1.5">{t('الرقم الموحد · سجل مستورد','Unified number · Imported history')}</span><button disabled={!range||(!report&&!error)} onClick={()=>setRefresh(n=>n+1)} className="inline-flex gap-2 items-center border border-sand/50 rounded-xl px-3 py-2 text-sm bg-white disabled:opacity-40"><RefreshCw size={15}/>{t('تحديث واتساب','Refresh WhatsApp')}</button></div>
    <div className="flex flex-wrap gap-3 items-end"><label className="text-xs text-charcoal/60 flex flex-col gap-1.5">{t('الفترة','Period')}<select aria-label={t('فترة واتساب','WhatsApp period')} value={preset} onChange={e=>{const v=e.target.value as Preset;if(v==='custom'&&range)setDates({from:range.from,to:range.to});setPreset(v);}} className="border border-sand/50 rounded-xl px-3 py-2 bg-white text-sm text-chocolate">{PRESETS.map(([v,ar,en])=><option key={v} value={v}>{t(ar,en)}</option>)}</select></label>
      {preset==='custom'&&<><label className="text-xs text-charcoal/60 flex flex-col gap-1.5">{t('من','From')}<input type="date" aria-label={t('واتساب من','WhatsApp from')} value={dates.from} onChange={e=>setDates(d=>({...d,from:e.target.value}))} className="border border-sand/50 rounded-xl px-3 py-2 bg-white text-sm"/></label><label className="text-xs text-charcoal/60 flex flex-col gap-1.5">{t('إلى','To')}<input type="date" aria-label={t('واتساب إلى','WhatsApp to')} value={dates.to} onChange={e=>setDates(d=>({...d,to:e.target.value}))} className="border border-sand/50 rounded-xl px-3 py-2 bg-white text-sm"/></label></>}
      <label className="flex gap-2 items-center text-sm py-2"><input type="checkbox" checked={compare} onChange={e=>setCompare(e.target.checked)} className="accent-copper"/>{t('مقارنة بالفترة السابقة','Compare with previous period')}</label>
    </div>
    {!range?<p role="alert" className="p-4 rounded-xl bg-amber-50 text-amber-800">{t('اختر نطاقًا صالحًا.','Choose a valid range.')}</p>:error?<div role="alert" className="p-4 rounded-xl bg-amber-50 text-amber-800">{error==='REPORT_NOT_INSTALLED'?t('تقارير واتساب غير متاحة بعد. تواصل مع المسؤول.','WhatsApp reports are not available yet. Please contact an administrator.'):t('تعذر تحميل التقرير الكامل. أعد المحاولة.','The complete report could not be loaded. Please refresh.')}</div>:!report?<p role="status" className="py-12 text-center text-charcoal/50">{t('جارٍ حساب التقرير…','Calculating the report…')}</p>:<>
      <div className="flex flex-wrap gap-2 justify-between text-xs text-charcoal/50"><span>{range.from} → {range.to} · {t('الرياض','Riyadh')}{compare&&previousRange&&<span> · {t('السابق','Previous')}: {previousRange.from} → {previousRange.to}</span>}</span><span>{t('آخر استيراد','Last import')}: {timestamp(report.history.last_import_at,isAr)}</span></div>
      {!report.history.complete&&<p role="status" className="p-3 rounded-xl bg-amber-50 text-amber-800 text-sm">{t('السجل المستورد غير مكتمل. المؤشرات تخص البيانات المتاحة فقط.','Imported history is incomplete. Metrics cover available records only.')}</p>}
      {!report.clients.total&&<p className="p-4 bg-white border border-sand/40 rounded-xl text-charcoal/60 text-sm">{t('لا توجد جهات اتصال واردة في هذه الفترة.','No clients contacted us in this period.')}</p>}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="card p-5 sm:p-6"><h3 className="flex gap-3 items-center text-chocolate font-bold mb-5"><Users size={21}/>{t('عملاء تواصلوا عبر واتساب','Clients contacting us on WhatsApp')}</h3><div className="text-4xl mb-5">{number(report.clients.total,t('عملاء تواصلوا عبر واتساب','Clients contacting us on WhatsApp'),{clients:'all'},previous?.clients.total)}</div>
          {metric(t('تواصلوا من تلقاء أنفسهم','Contacted us on their own'),report.clients.organic,{clients:'organic'},previous?.clients.organic)}
          {metric(t('لأول مرة','First-time'),report.clients.organic_new,{clients:'organic_new'},previous?.clients.organic_new,true)}
          {metric(t('عائدون','Returning'),report.clients.organic_returning,{clients:'organic_returning'},previous?.clients.organic_returning,true)}
          {metric(t('ردّوا على رسائل البث','Replied to our broadcasts'),report.clients.broadcast,{clients:'broadcast'},previous?.clients.broadcast)}
          <p className="text-xs text-charcoal/45 mt-4">{t('كل جهة اتصال واردة تُحسب مرة واحدة خلال الفترة. «ردّوا على رسائل البث»: أول رسالة منهم في الفترة جاءت خلال ٧ أيام من رسالة قالب أرسلناها لهم، دون رسالة منهم بينهما. «لأول مرة» تعني أول رسالة واردة في السجل المستورد؛ وليس إثبات إنشاء عميل جديد في النظام.','Each incoming WhatsApp contact counts once per period. Broadcast replies: their first message in the period came within 7 days of a template message we sent them, with nothing from them in between. First-time means the first incoming message in the imported history, rather than a newly created CRM client.')}</p>
        </section>
        <section className="card p-5 sm:p-6"><h3 className="flex gap-3 items-center text-chocolate font-bold mb-5"><Clock3 size={21}/>{t('انتظار الرد بعد طلب المبيعات','Wait after requesting a salesperson')}</h3><button className="text-4xl font-bold text-copper hover:underline mb-5" aria-label={t('متوسط انتظار رد المبيعات','Average salesperson reply wait')} disabled={!report.requests.answered} onClick={()=>show(t('طلبات المبيعات التي تلقت ردًا','Salesperson requests with a reply'),{cohort:'replied'},report.requests.answered)}>{durationText(report.requests.average_seconds,isAr)}</button>{compare&&previous&&<p className="text-xs text-charcoal/45 mb-3">{t('السابق','Previous')}: {durationText(previous.requests.average_seconds,isAr)}</p>}
          {metric(t('عملاء طلبوا التواصل مع المبيعات','Clients requesting sales'),report.requests.clients,{topic:'sales'},previous?.requests.clients)}
          {metric(t('لهم رد موظف مسجّل','With an identified human reply'),report.requests.answered,{cohort:'replied'},previous?.requests.answered)}
          {metric(t('بلا رد موظف حتى نهاية الرصد','No identified reply by observation end'),report.requests.waiting,{cohort:'waiting'},previous?.requests.waiting)}
          <p className="text-xs text-charcoal/45 mt-4">{t('من أول طلب واضح للمبيعات في الفترة إلى أول رد موظف معروف بعده. الزمن الفعلي يشمل خارج الدوام. تُستبعد الطلبات بلا رد من المتوسط وتظهر منفصلة.','From the first recognized sales request per client in the period to the first identified human reply after it. Elapsed time includes off-hours. Unanswered requests are excluded from the average and shown separately.')}</p>
        </section>
      </div>
      <section className="card p-5 sm:p-6 space-y-5"><h3 className="font-bold text-chocolate">{t('عن ماذا يسأل العملاء؟','What are clients asking about?')}</h3><p className="text-xs text-charcoal/50">{t('تصنيف أولي من اختيارات القوائم والكلمات في رسائل العملاء، وليس تحليلًا دلاليًا كاملًا. قد يظهر العميل في أكثر من موضوع أو مشروع. انقر للاطلاع على الدليل.','Initial classification from menu selections and words in client messages. A client can appear under several topics or projects. Click to inspect the supporting messages.')}</p>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-7"><div className="space-y-4"><h4 className="text-sm font-bold text-charcoal/70">{t('المواضيع · عدد العملاء','Topics · Clients')}</h4>{report.topics.map(row=>{const name=TOPICS[row.topic]?.[isAr?0:1]??row.topic;return <div key={row.topic}><div className="flex gap-3 justify-between items-center text-sm mb-2"><span>{name}</span>{number(row.clients,name,{topic:row.topic},previous?.topics.find(p=>p.topic===row.topic)?.clients??0)}</div><div className="h-1.5 rounded-full bg-sand/20"><div className="h-full rounded-full bg-copper" style={{width:`${100*row.clients/Math.max(1,report.clients.total)}%`}}/></div></div>;})}{!report.topics.length&&<p className="text-sm text-charcoal/50">{t('لا توجد استفسارات في الفترة.','No inquiries in this period.')}</p>}</div>
        <div className="space-y-4"><h4 className="text-sm font-bold text-charcoal/70">{t('المشاريع المذكورة · عدد العملاء','Projects mentioned · Clients')}</h4>{report.projects.map(row=><div key={row.project} className="flex gap-3 justify-between items-center text-sm border-b border-sand/30 pb-3"><span>{row.project}</span>{number(row.clients,row.project,{project:row.project},previous?.projects.find(p=>p.project===row.project)?.clients??0)}</div>)}{!report.projects.length&&<p className="text-sm text-charcoal/50">{t('لم يُتعرف على أسماء مشاريع في الرسائل النصية لهذه الفترة.','No project names recognized in text for this period.')}</p>}</div></div>
        <details className="text-xs text-charcoal/50"><summary className="cursor-pointer">{t('كيف يُحسب طلب المبيعات والرد؟','How are sales requests and replies recognized?')}</summary><p className="pt-3 leading-relaxed">{t('يشمل «التحدث مع المبيعات» و«تحدث مع المبيعات» وعبارات واضحة مشابهة لطلب التواصل مع موظف. ذكر المبيعات وحده أو رفض التواصل لا يُحسب. الرد رسالة من موظف معروف في المصدر، أو تدفق أرسله موظف من Live Chat في ManyChat، بعد الطلب بوقت لاحق ودون رمز خطأ مصدري. الردود الآلية لا تُحسب. الردود غير المنسوبة والمرفقات غير المقروءة لا تثبت استجابة. نهاية الرصد هي الأسبق من نهاية الفترة ووقت آخر استيراد.','Includes “التحدث مع المبيعات”, “تحدث مع المبيعات” and similar explicit requests to speak with a staff member. Mentioning sales alone or declining contact does not qualify. A reply is a message with a source staff identity, or a flow a staff member sent from ManyChat Live Chat, later than the request and without a source error code. Automatic replies do not count. Unattributed replies and unparsed inbound media cannot establish this metric. Observation ends at the earlier of period end and latest import.')}<br/>{t('نهاية الرصد','Observation end')}: {timestamp(report.history.cutoff,isAr)}</p></details>
      </section>
    </>}
    {selection&&<EvidenceDialog key={JSON.stringify(selection)} selection={selection} isAr={isAr} api={api} onClose={()=>setSelection(null)}/>}
  </div>;
}
