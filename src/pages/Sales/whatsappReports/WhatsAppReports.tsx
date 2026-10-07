import { useEffect, useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, RefreshCw } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useCanAccessPage, useIsAdmin, usePermission } from '@/hooks/usePermission';
import { reportApi } from '@/lib/whatsappReports/client';
import type { MessageFilter, Report, ReportApi, ReportQuery } from '@/lib/whatsappReports/types';
import { makeRange, precedingRange, presetRange, type Preset } from '../dashboard/callMetrics';
import EvidenceDialog from './EvidenceDialog';

const PRESETS: [Preset,string,string][] = [['today','اليوم','Today'],['yesterday','أمس','Yesterday'],['thisWeek','هذا الأسبوع','This week'],['thisMonth','هذا الشهر','This month'],['lastMonth','الشهر السابق','Previous month'],['last30','آخر ٣٠ يومًا','Last 30 days'],['thisYear','هذا العام','This year'],['all','كل السجل','All history'],['custom','نطاق مخصص','Custom range']];
export const countText = (n: number,isAr: boolean) => n.toLocaleString(isAr?'ar-SA':'en-US');
export const durationText = (seconds: number | null,isAr: boolean) => seconds===null ? '—' : seconds<60 ? `${countText(Math.round(seconds),isAr)} ${isAr?'ث':'sec'}` : seconds<3600 ? `${countText(Math.round(seconds/60),isAr)} ${isAr?'د':'min'}` : `${countText(Math.round(seconds/360)/10,isAr)} ${isAr?'س':'hr'}`;
const timestamp = (v: string | null,isAr: boolean) => v ? new Date(v).toLocaleString(isAr?'ar-SA':'en-GB',{timeZone:'Asia/Riyadh',dateStyle:'medium',timeStyle:'short'}) : '—';
const kindNames: Record<string,[string,string]> = {text:['نص','Text'],attachment:['مرفق','Attachment'],template:['قالب','Template'],wa_list_message:['قائمة خيارات','List'],question:['سؤال','Question'],image:['صورة','Image'],file:['ملف','File'],audio:['صوت','Audio'],voice:['رسالة صوتية','Voice'],video:['فيديو','Video'],sticker:['ملصق','Sticker'],location:['موقع','Location'],wa_unsupported:['محتوى غير مدعوم','Unsupported'],unknown:['غير معروف','Unknown']};
export const kindText = (kind: string,isAr: boolean) => kindNames[kind]?.[isAr?0:1]??kind;

export default function WhatsAppReports() {
  const isAr=useAppStore(s=>s.language)==='ar';
  const authUid=useAppStore(s=>s.authUid), userId=useAppStore(s=>s.currentUserId);
  const modelId=useAppStore(s=>s.models.find(m=>m.name==='chats')?.id??'');
  const admin=useIsAdmin(), page=useCanAccessPage('sw_whatsapp'), view=usePermission(modelId,'view');
  if(!admin||!page||!view||!modelId||!authUid) return <p className="p-4 text-sm text-charcoal/60">{isAr?'تحتاج صلاحية المسؤول وعرض واتساب لعرض تقارير الرقم الموحد.':'Administrator and WhatsApp access are required to view unified-number reports.'}</p>;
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
  const report=loaded?.key===key?loaded.report:null, previous=loaded?.key===key?loaded.previous:null;
  const t=(ar:string,en:string)=>isAr?ar:en;
  const show=(title:string,filter:MessageFilter,expected:number)=>{if(range)setSelection({title,filter,expected,query:{from:range.from,to:range.to}});};
  const number=(value:number,title:string,filter:MessageFilter={},old?:number)=> <span className="inline-flex items-baseline gap-2"><button className="font-bold text-copper hover:underline underline-offset-4 tabular-nums" onClick={()=>show(title,filter,value)} aria-label={`${title}: ${countText(value,isAr)}`}>{countText(value,isAr)}</button>{compare&&old!==undefined&&<span className="text-xs font-normal text-charcoal/45" title={t('الفترة السابقة','Previous period')}>({countText(old,isAr)})</span>}</span>;
  const metric=(title:string,value:number,filter:MessageFilter={},old?:number,hint?:string)=> <div className="flex items-center justify-between gap-4 py-2 text-sm"><span className="text-charcoal/60" title={hint}>{title}</span>{number(value,title,filter,old)}</div>;
  const replyHint=t('أول رسالة واردة لكل جهة اتصال خلال الفترة، ثم أول رسالة موظف معروف بعدها وقبل نهاية الفترة، دون رمز خطأ مصدري. لا يثبت التسليم أو القراءة.','First incoming message per contact in the period, then the first identified team message strictly after it and before period end, with no source error code. Does not prove delivery or read.');
  return <div className="space-y-5">
    <div className="flex flex-wrap justify-between items-center gap-3"><span className="text-xs font-bold text-copper rounded-full bg-copper/10 px-3 py-1.5">{t('الرقم الموحد · سجل مستورد','Unified number · Imported history')}</span><button disabled={!range||(!report&&!error)} onClick={()=>setRefresh(n=>n+1)} className="inline-flex gap-2 items-center border border-sand/50 rounded-xl px-3 py-2 text-sm bg-white disabled:opacity-40"><RefreshCw size={15}/>{t('تحديث واتساب','Refresh WhatsApp')}</button></div>
    <div className="flex flex-wrap gap-3 items-end"><label className="text-xs text-charcoal/60 flex flex-col gap-1.5">{t('الفترة','Period')}<select aria-label={t('فترة واتساب','WhatsApp period')} value={preset} onChange={e=>{const v=e.target.value as Preset;if(v==='custom'&&range)setDates({from:range.from,to:range.to});setPreset(v);}} className="border border-sand/50 rounded-xl px-3 py-2 bg-white text-sm text-chocolate">{PRESETS.map(([v,ar,en])=><option key={v} value={v}>{t(ar,en)}</option>)}</select></label>
      {preset==='custom'&&<><label className="text-xs text-charcoal/60 flex flex-col gap-1.5">{t('من','From')}<input type="date" aria-label={t('واتساب من','WhatsApp from')} value={dates.from} onChange={e=>setDates(d=>({...d,from:e.target.value}))} className="border border-sand/50 rounded-xl px-3 py-2 bg-white text-sm"/></label><label className="text-xs text-charcoal/60 flex flex-col gap-1.5">{t('إلى','To')}<input type="date" aria-label={t('واتساب إلى','WhatsApp to')} value={dates.to} onChange={e=>setDates(d=>({...d,to:e.target.value}))} className="border border-sand/50 rounded-xl px-3 py-2 bg-white text-sm"/></label></>}
      <label className="flex gap-2 items-center text-sm py-2"><input type="checkbox" checked={compare} onChange={e=>setCompare(e.target.checked)} className="accent-copper"/>{t('مقارنة بالفترة السابقة','Compare with previous period')}</label>
    </div>
    {!range?<p role="alert" className="p-4 rounded-xl bg-amber-50 text-amber-800">{t('اختر نطاقًا صالحًا.','Choose a valid range.')}</p>:error?<div role="alert" className="p-4 rounded-xl bg-amber-50 text-amber-800">{error==='REPORT_NOT_INSTALLED'?t('تقارير واتساب غير متاحة بعد. تواصل مع المسؤول.','WhatsApp reports are not available yet. Please contact an administrator.'):t('تعذر تحميل التقرير الكامل. أعد المحاولة.','The complete report could not be loaded. Please refresh.')}</div>:!report?<p role="status" className="py-12 text-center text-charcoal/50">{t('جارٍ حساب التقرير الكامل…','Calculating the complete report…')}</p>:<>
      <div className="flex flex-wrap gap-2 justify-between text-xs text-charcoal/50"><span>{range.from} → {range.to} · {t('الرياض','Riyadh')} {compare&&previousRange&&<span> · {t('السابق','Previous')}: {previousRange.from} → {previousRange.to}</span>}</span><span>{t('آخر استيراد','Last import')}: {timestamp(report.history.last_import_at,isAr)}</span></div>
      {!report.history.complete&&<p role="status" className="p-3 rounded-xl bg-amber-50 text-amber-800 text-sm">{t('السجل المستورد غير مكتمل. هذه المؤشرات تخص البيانات المتاحة فقط.','Imported history is incomplete. These metrics cover available records only.')}</p>}
      {!report.totals.received&&!report.totals.sent&&<p className="p-4 bg-white border border-sand/40 rounded-xl text-charcoal/60 text-sm">{t('لا توجد رسائل في هذه الفترة.','No messages in this period.')}</p>}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="card p-5 sm:p-6"><div className="flex gap-3 items-center text-chocolate font-bold mb-4"><ArrowDownLeft size={21}/><h3>{t('الوارد','Received')}</h3></div><div className="text-4xl mb-5">{number(report.totals.received,t('الرسائل الواردة','Received messages'),{direction:'in'},previous?.totals.received)}</div>
          {metric(t('جهات اتصال واردة','Incoming contacts'),report.totals.receiving_contacts,{direction:'in',contacts:true},previous?.totals.receiving_contacts)}
          {metric(t('جهات اتصال لها رد موظف مسجّل','Contacts with a recorded team reply'),report.replies.replied_contacts,{cohort:'replied'},previous?.replies.replied_contacts,replyHint)}
          {metric(t('بلا رد موظف مسجّل بنهاية الفترة','No recorded team reply by period end'),report.replies.waiting_contacts,{cohort:'waiting'},previous?.replies.waiting_contacts,replyHint)}
          <div className="flex justify-between gap-3 py-2 text-sm"><span title={replyHint} className="text-charcoal/60">{t('متوسط انتظار أول رد موظف','Average first team reply wait')}</span><button title={replyHint} className="font-bold text-copper" onClick={()=>show(t('انتظار أول رد موظف','First team reply wait'),{cohort:'replied'},report.replies.replied_contacts)}>{durationText(report.replies.mean_seconds,isAr)}</button></div>
          <div className="flex justify-between gap-3 py-2 text-sm"><span title={replyHint} className="text-charcoal/60">{t('وسيط انتظار أول رد موظف','Median first team reply wait')}</span><button title={replyHint} className="font-bold text-copper" onClick={()=>show(t('انتظار أول رد موظف','First team reply wait'),{cohort:'replied'},report.replies.replied_contacts)}>{durationText(report.replies.median_seconds,isAr)}</button></div>
        </div>
        <div className="card p-5 sm:p-6"><div className="flex gap-3 items-center text-chocolate font-bold mb-4"><ArrowUpRight size={21}/><h3>{t('الصادر','Sent')}</h3></div><div className="text-4xl mb-5">{number(report.totals.sent,t('الرسائل الصادرة','Sent messages'),{direction:'out'},previous?.totals.sent)}</div>
          {metric(t('جهات اتصال مُراسلة','Outgoing contacts'),report.totals.sending_contacts,{direction:'out',contacts:true},previous?.totals.sending_contacts)}
          {metric(t('مرسل موظف معروف','Identified team sender'),report.totals.human_sent,{direction:'out',sender:'__human'},previous?.totals.human_sent)}
          {metric(t('مرسل آلي مؤكّد','Explicit bot sender'),report.totals.bot_sent,{direction:'out',sender:'__bot'},previous?.totals.bot_sent)}
          {metric(t('مرسل غير محدد','Unattributed sender'),report.totals.unattributed_sent,{direction:'out',sender:'__unknown'},previous?.totals.unattributed_sent)}
          {metric(t('رسائل تحمل رمز خطأ مصدري','Messages with a source error code'),report.totals.source_errors,{sender:'__error'},previous?.totals.source_errors)}
        </div>
      </div>
      <MessageActivity report={report} isAr={isAr} onSelect={show}/>
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4"><div className="card p-5 space-y-4"><h3 className="font-bold text-chocolate">{t('أنواع الرسائل','Message types')}</h3><div className="overflow-x-auto"><table className="w-full text-sm"><thead className="bg-cream text-charcoal/55 text-xs"><tr><th className="p-3 text-start">{t('النوع','Type')}</th><th className="p-3 text-start">{t('الوارد','Received')}</th><th className="p-3 text-start">{t('الصادر','Sent')}</th></tr></thead><tbody>{report.kinds.map(k=><tr key={k.kind} className="border-t border-sand/30"><th className="p-3 text-start font-medium">{kindText(k.kind,isAr)}</th><td className="p-3">{number(k.received,`${kindText(k.kind,isAr)} · ${t('الوارد','Received')}`,{direction:'in',kind:k.kind})}</td><td className="p-3">{number(k.sent,`${kindText(k.kind,isAr)} · ${t('الصادر','Sent')}`,{direction:'out',kind:k.kind})}</td></tr>)}</tbody></table></div></div>
      <div className="card p-5 space-y-4"><h3 className="font-bold text-chocolate">{t('الرسائل حسب الموظف المسجّل','Messages by recorded team sender')}</h3><div className="overflow-x-auto"><table className="w-full text-sm"><thead className="bg-cream text-charcoal/55 text-xs"><tr><th className="p-3 text-start">{t('الموظف','Sender')}</th><th className="p-3 text-start">{t('الرسائل','Messages')}</th><th className="p-3 text-start">{t('جهات الاتصال','Contacts')}</th></tr></thead><tbody>{report.senders.map(s=><tr key={s.id} className="border-t border-sand/30"><th className="p-3 text-start font-medium break-words">{s.name}</th><td className="p-3">{number(s.messages,s.name,{direction:'out',sender:s.id})}</td><td className="p-3">{number(s.contacts,s.name,{direction:'out',sender:s.id,contacts:true})}</td></tr>)}</tbody></table>{!report.senders.length&&<p className="py-5 text-sm text-charcoal/50">{t('لا يوجد مرسل موظف معروف في هذه الفترة.','No identified team sender in this period.')}</p>}</div></div></div>
    </>}
    {selection&&<EvidenceDialog key={JSON.stringify(selection)} selection={selection} isAr={isAr} api={api} onClose={()=>setSelection(null)}/>}
  </div>;
}

function MessageActivity({report,isAr,onSelect}:{report:Report;isAr:boolean;onSelect:(title:string,filter:MessageFilter,expected:number)=>void}) {
  const [axis,setAxis]=useState<'daily'|'hourly'>('daily');
  const rows=axis==='daily'?report.daily.map(r=>({...r,label:r.day,filter:{day:r.day} as MessageFilter})):Array.from({length:24},(_,hour)=>{const r=report.hourly.find(h=>h.hour===hour);return {received:r?.received??0,sent:r?.sent??0,label:`${String(hour).padStart(2,'0')}:00`,filter:{hour}};});
  const max=Math.max(1,...rows.map(r=>Math.max(r.received,r.sent)));
  return <div className="card p-5 space-y-4"><div className="flex flex-wrap gap-3 justify-between items-center"><h3 className="font-bold text-chocolate">{isAr?'نشاط الرسائل':'Message activity'}</h3><select aria-label={isAr?'تجميع نشاط واتساب':'WhatsApp activity grouping'} value={axis} onChange={e=>setAxis(e.target.value as 'daily'|'hourly')} className="border border-sand/50 rounded-lg bg-white px-3 py-2 text-sm"><option value="daily">{isAr?'حسب اليوم':'By day'}</option><option value="hourly">{isAr?'حسب الساعة · الرياض':'By hour · Riyadh'}</option></select></div><div className="flex gap-5 text-xs text-charcoal/60"><span className="inline-flex items-center gap-2"><i className="w-3 h-3 rounded-sm bg-copper"/>{isAr?'الوارد':'Received'}</span><span className="inline-flex items-center gap-2"><i className="w-3 h-3 rounded-sm bg-chocolate-light"/>{isAr?'الصادر':'Sent'}</span></div><div className="overflow-x-auto" dir="ltr"><div className="flex items-end gap-3 min-h-[220px] pb-2" style={{minWidth:Math.max(320,rows.length*62)}}>{rows.map(r=><div key={r.label} className="flex-1 min-w-[48px] text-center"><div className="flex items-end justify-center gap-1 h-[180px]">{(['received','sent'] as const).map(direction=><button key={direction} style={{height:r[direction]?`${Math.max(3,180*r[direction]/max)}px`:'3px'}} className={`w-4 sm:w-5 rounded-t hover:opacity-75 focus:ring-2 focus:ring-copper ${direction==='received'?'bg-copper':'bg-chocolate-light'}`} aria-label={`${r.label} · ${direction==='received'?(isAr?'الوارد':'Received'):(isAr?'الصادر':'Sent')}: ${r[direction]}`} title={`${r.label} · ${direction}: ${countText(r[direction],isAr)}`} onClick={()=>onSelect(`${r.label} · ${direction==='received'?(isAr?'الوارد':'Received'):(isAr?'الصادر':'Sent')}`,{...r.filter,direction:direction==='received'?'in':'out'},r[direction])}/>)}</div><span className="block mt-3 text-[10px] text-charcoal/50 whitespace-nowrap">{r.label}</span></div>)}</div></div></div>;
}
