import { useCallback, useEffect, useMemo, useState } from 'react';
import { Phone, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useApplyViewScope, useFieldPermissionResolver, usePermission } from '@/hooks/usePermission';
import { supabase } from '@/lib/supabase';
import { appLocalStorage } from '@/lib/isolation/storage';
import type { AppRecord } from '@/types';
import CallChart, { DEFAULT_CHART, validPreferences, type ChartPreferences } from './CallChart';
import CallDrilldown, { type Drilldown } from './CallDrilldown';
import { loadCalls } from './loadCalls';
import { autoInterval, EMPTY_FILTERS, evaluate, filterCalls, heatCell, inbound, inRange, makeRange, metricDef, METRICS, precedingRange, presetRange, readCall, unanswered, visibleCallRecord, type Call, type Filters, type MetricId, type Preset } from './callMetrics';
import { DAYS, directionLabel, numberText, sentimentLabel, stateLabel, timeText } from './labels';

const PRESETS: Array<[Preset, string, string]> = [
  ['today','اليوم','Today'],['yesterday','أمس','Yesterday'],['thisWeek','هذا الأسبوع','This week'],['lastWeek','الأسبوع السابق','Previous week'],
  ['thisMonth','هذا الشهر','This Month'],['lastMonth','الشهر السابق','Previous month'],['last30','آخر ٣٠ يومًا','Last 30 days'],['thisYear','هذا العام','This year'],['all','كل السجل','All history'],['custom','نطاق مخصص','Custom range'],
];
const PRIMARY: MetricId[] = ['inbound','outbound','uniqueCallers','answeredInbound','unansweredInbound','avgWait','answerRate','agentAnswerRate'];
const SECONDARY: MetricId[] = ['outOfHours','inHoursAbandoned','longAbandoned','dropped','repeatCallers','p95Wait','callbacks','outboundRate'];
const EMPTY_RECORDS: AppRecord[] = [];

/** Dashboard sections are siblings. Calls owns its controls and all its metrics. */
export default function SalesDashboard() {
  const isAr = useAppStore(s => s.language) === 'ar';
  const model = useAppStore(s => s.models.find(m => m.name === 'phone_calls'));
  const users = useAppStore(s => s.users);
  const userId = useAppStore(s => s.currentUserId);
  const authUid = useAppStore(s => s.authUid);
  const canView = usePermission(model?.id ?? '', 'view');
  const fieldPermission = useFieldPermissionResolver(model?.id ?? '');
  const [loaded, setLoaded] = useState<{ rows: AppRecord[]; at: number; owner: string } | null>(null);
  const [error, setError] = useState(''), [loading, setLoading] = useState(true), [refresh, setRefresh] = useState(0);
  const identity = `${userId ?? ''}:${authUid ?? ''}:${model?.id ?? ''}`;
  useEffect(() => {
    const controller = new AbortController();
    setLoaded(null); setError(''); setLoading(true);
    if (!model || !canView || !supabase || !authUid) { setLoading(false); return () => controller.abort(); }
    loadCalls(supabase, model, controller.signal).then(rows => {
      if (!controller.signal.aborted) { setLoaded({rows, at: Date.now(), owner: identity}); setLoading(false); }
    }).catch(e => {
      if (!controller.signal.aborted) { setError(e instanceof Error ? e.message : String(e?.message ?? e)); setLoading(false); }
    });
    return () => controller.abort();
  }, [model, canView, authUid, identity, refresh]);
  const scoped = useApplyViewScope(model, loaded?.owner === identity ? loaded.rows : EMPTY_RECORDS);
  const visibleFields = useMemo(() => new Set(model?.schema.sections.flatMap(s => s.fields).filter(f => fieldPermission(f) !== 'hidden').map(f => f.name) ?? []), [model, fieldPermission]);
  const calls = useMemo(() => {
    const names = new Map(users.map(u => [u.id, isAr ? u.name_ar : u.name_en]));
    return scoped.map(r => readCall(visibleCallRecord(r,visibleFields), names));
  }, [scoped, visibleFields, users, isAr]);
  const hasCore = visibleFields.has('call_time') && (visibleFields.has('direction') || visibleFields.has('maqsam_type')) && (visibleFields.has('status') || visibleFields.has('maqsam_state'));
  return <div className="space-y-6 py-6">
    <header><h2 className="text-2xl font-bold text-chocolate">{isAr ? 'لوحة المبيعات وخدمة العملاء' : 'Sales & Customer Service Dashboard'}</h2><p className="text-sm text-charcoal/55 mt-2">{isAr ? 'مؤشرات العمل حسب القسم، مع إمكانية الرجوع إلى السجلات الداعمة.' : 'Performance by section, with the supporting records behind each value.'}</p></header>
    <section aria-label={isAr ? 'قسم المكالمات' : 'Calls section'} className="border border-sand/50 rounded-2xl bg-cream/30 p-3 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex gap-3 items-center"><span className="rounded-xl bg-copper/10 text-copper p-3"><Phone size={23}/></span><div><h2 className="text-xl font-bold text-chocolate">{isAr ? 'المكالمات' : 'Calls'}</h2><p className="text-xs text-charcoal/55 mt-1">{isAr ? 'الحجم، جودة الرد، الانتظار، وأداء الموظفين' : 'Volume, response quality, waiting time, and agent performance'}</p></div></div><button onClick={() => setRefresh(n => n+1)} disabled={loading || !canView} className="flex gap-2 items-center rounded-xl border border-sand/50 bg-white px-3 py-2 text-sm disabled:opacity-40"><RefreshCw size={15} className={loading?'animate-spin':''}/>{isAr ? 'تحديث المكالمات' : 'Refresh calls'}</button></div>
      {!model ? <p>{isAr ? 'نموذج المكالمات غير متاح.' : 'The Calls model is unavailable.'}</p> : !canView ? <p>{isAr ? 'ليس لديك صلاحية عرض المكالمات.' : 'You do not have permission to view Calls.'}</p> : !hasCore ? <p>{isAr ? 'تحتاج صلاحية عرض الوقت والاتجاه والحالة لحساب مؤشرات المكالمات.' : 'Call time, direction, and outcome field access is required to calculate call metrics.'}</p> : loading ? <p className="py-16 text-center text-charcoal/50" role="status">{isAr ? 'جارٍ تحميل سجل المكالمات الكامل…' : 'Loading complete call history…'}</p> : error ? <div role="alert" className="p-5 rounded-xl bg-red-50 text-red-800"><p className="font-bold">{isAr ? 'تعذر تحميل سجل كامل. أعد المحاولة.' : 'A complete call history could not be loaded. Please refresh.'}</p><p className="text-sm mt-2">{error}</p></div> : !loaded || loaded.owner !== identity ? <p>{isAr ? 'سجّل الدخول لتحميل المكالمات.' : 'Sign in to load Calls.'}</p> : <CallsSection key={identity} calls={calls} loadedAt={loaded.at} isAr={isAr} userId={userId ?? ''} visibleFields={visibleFields}/>
      }
    </section>
  </div>;
}

export function CallsSection({calls,loadedAt,isAr,userId,visibleFields}:{calls:Call[];loadedAt:number;isAr:boolean;userId:string;visibleFields:Set<string>}) {
  const [preset,setPreset] = useState<Preset>('thisMonth');
  const initial = presetRange('thisMonth', Date.now());
  const [from,setFrom] = useState(initial.from), [to,setTo] = useState(initial.to);
  const [compare,setCompare] = useState(false), [filters,setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [filtersOpen,setFiltersOpen] = useState(false);
  const [selection,setSelection] = useState<Drilldown|null>(null);
  const close = useCallback(() => setSelection(null), []);
  const preferencesKey = `calls-dashboard-chart-v1:${userId}`;
  const [preferences,setPreferences] = useState<ChartPreferences>(() => { try { return validPreferences(JSON.parse(appLocalStorage.getItem(preferencesKey) ?? 'null')); } catch { return DEFAULT_CHART; } });
  const changePreferences = (value:ChartPreferences) => { setPreferences(value); try { appLocalStorage.setItem(preferencesKey,JSON.stringify(value)); } catch { /* Storage may be disabled; chart still works. */ } };
  const earliest = useMemo(() => calls.reduce<number|undefined>((a,c) => c.at === null ? a : a === undefined ? c.at : Math.min(a,c.at),undefined), [calls]);
  const range = useMemo(() => preset === 'custom' ? makeRange(from,to) : presetRange(preset,loadedAt,earliest), [preset,from,to,loadedAt,earliest]);
  const filtered = useMemo(() => filterCalls(calls,filters), [calls,filters]);
  const current = useMemo(() => range ? filtered.filter(c => inRange(c,range)) : [], [filtered,range]);
  const previousRange = range ? precedingRange(range) : null;
  const previous = useMemo(() => previousRange ? filtered.filter(c => inRange(c,previousRange)) : [], [filtered,previousRange?.start,previousRange?.end]);
  const context = range ? `${range.from} → ${range.to} · ${isAr?'الرياض':'Riyadh'}` : '';
  const metricAvailable = (id:MetricId) => {
    if (['answerRate','agentAnswerRate','providerAnswerRate','abandonRate','outOfHours','providerOutOfHours','hoursMismatch','abandoned','inHoursAbandoned','dropped'].includes(id)) return visibleFields.has('maqsam_state');
    if (id==='longAbandoned') return visibleFields.has('maqsam_state') && visibleFields.has('maqsam_waiting_seconds');
    if (id==='missingAgents') return visibleFields.has('maqsam_agents') || visibleFields.has('agent_name');
    if (id==='callbacks') return visibleFields.has('customer_phone') || (visibleFields.has('maqsam_caller') && visibleFields.has('maqsam_callee'));
    if (['uniqueCallers','repeatCallers','callbacks'].includes(id)) return visibleFields.has('customer_phone') || visibleFields.has('maqsam_caller');
    if (['avgWait','p95Wait','avgAnsweredWait'].includes(id)) return visibleFields.has('maqsam_waiting_seconds');
    if (id==='avgHandling') return visibleFields.has('maqsam_handling_seconds');
    if (id==='avgHold') return visibleFields.has('maqsam_hold_seconds');
    if (id==='avgRing') return visibleFields.has('maqsam_ringing_seconds');
    if (['positive','neutral','negative','mixed','unknownSentiment'].includes(id)) return visibleFields.has('sentiment');
    if (id==='recordings') return visibleFields.has('maqsam_recording_status') || visibleFields.has('recording_url');
    return true;
  };
  const drill = (id:MetricId,rows:Call[]=current,label=context) => {
    const m=metricDef(id); setSelection({title:isAr?m.ar:m.en,metric:m,result:evaluate(id,rows,calls),context:label});
  };
  const rowsDrill = (title:string,rows:Call[],explanation?:string,label=context) => setSelection({title,context:label,result:{value:rows.length,calls:rows},explanation});
  const numericButton = (id:MetricId,rows:Call[]=current,label=context,large=false) => {
    const m=metricDef(id);
    return metricAvailable(id) ? <button data-testid={`metric-${id}`} onClick={() => drill(id,rows,label)} aria-label={`${isAr?m.ar:m.en}: ${numberText(evaluate(id,rows,calls).value,m.unit,isAr)}`} className={`${large?'text-3xl sm:text-4xl':'text-sm'} font-bold text-chocolate hover:text-copper underline decoration-dotted decoration-sand underline-offset-8`}>{numberText(evaluate(id,rows,calls).value,m.unit,isAr)}</button> : <span title={isAr?'الحقل غير متاح لصلاحياتك':'Field is unavailable under your permissions'} className={large?'text-3xl text-charcoal/40':'text-charcoal/40'}>—</span>;
  };
  const options = useMemo(() => ({ agents:[...new Set(calls.flatMap(c=>c.agents))].sort(), states:[...new Set(calls.map(c=>c.state).filter(Boolean))].sort(), tags:[...new Set(calls.flatMap(c=>c.tags))].sort() }),[calls]);
  const heat = useMemo(() => {
    const cells:Call[][] = Array.from({length:168},()=>[]);
    for (const c of current) { const key=heatCell(c); if(key) cells[key.day*24+key.hour]!.push(c); }
    return cells;
  },[current]);
  const busiest=Math.max(1,...heat.map(c=>c.length));
  const agentRows=useMemo(() => [...new Set(current.flatMap(c=>c.agents.length?c.agents:['__unassigned']))].map(name => ({name,rows:current.filter(c=>name==='__unassigned'?!c.agents.length:c.agents.includes(name))})).sort((a,b)=>b.rows.length-a.rows.length),[current]);
  const filterSelect=(key:keyof Filters,ar:string,en:string,choices:Array<[string,string]>) => <label className="flex flex-col gap-1.5 text-xs text-charcoal/60"><span>{isAr?ar:en}</span><select aria-label={isAr?ar:en} value={filters[key]} onChange={e=>setFilters({...filters,[key]:e.target.value})} className="bg-white border border-sand/50 rounded-lg px-3 py-2.5 text-sm text-charcoal min-w-0"><option value="">{isAr?'الكل':'All'}</option>{choices.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>;
  const cards=(ids:MetricId[],secondary=false) => <div className="grid grid-cols-1 min-[450px]:grid-cols-2 xl:grid-cols-4 gap-3">{ids.map(id=>{
    const m=metricDef(id);
    return <article key={id} className={`card p-5 ${secondary?'bg-cream/50':''}`}><h3 className="text-sm font-medium text-charcoal/65 mb-3">{isAr?m.ar:m.en}</h3>{numericButton(id,current,context,true)}<p className="text-xs text-charcoal/45 mt-3 leading-relaxed">{isAr?m.arHelp:m.enHelp}</p>{compare&&previousRange&&<div className="mt-4 pt-3 border-t border-sand/40 flex flex-wrap gap-2 items-center text-xs text-charcoal/50"><span>{isAr?'الفترة السابقة':'Previous period'}</span>{numericButton(id,previous,`${previousRange.from} → ${previousRange.to} · ${isAr?'الفترة السابقة · الرياض':'Previous period · Riyadh'}`)}</div>}</article>;
  })}</div>;
  const waitRows=current.filter(c=>inbound(c)&&c.wait!==null), incoming=current.filter(inbound), unidentified=incoming.filter(c=>!c.phone), invalid=calls.filter(c=>c.at===null);
  const latestCall=calls.reduce<Call|null>((latest,c)=>c.at!==null&&(!latest||c.at>latest.at!)?c:latest,null);
  return <>
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label={isAr?'الفترة':'Date range'} value={preset} onChange={e=>{const next=e.target.value as Preset;setPreset(next);if(range){setFrom(range.from);setTo(range.to);}if(next==='custom')setFiltersOpen(true);}} className="bg-white border border-sand/50 rounded-xl px-3 py-2 text-sm font-medium text-chocolate">{PRESETS.map(([key,ar,en])=><option key={key} value={key}>{isAr?ar:en}</option>)}</select>
      <button aria-expanded={filtersOpen} aria-controls="calls-filter-panel" onClick={()=>setFiltersOpen(open=>!open)} className={`inline-flex items-center gap-2 border border-sand/50 rounded-xl px-3 py-2 text-sm font-medium ${filtersOpen?'bg-copper/10 text-copper':'bg-white text-chocolate'}`}><SlidersHorizontal size={15}/>{isAr?'فلترة':'Filter'}</button>
      {(Object.values(filters).some(Boolean)||compare)&&<span className="text-xs text-copper px-1">{isAr?'فلاتر مفعّلة':'Filters applied'}</span>}
    </div>
    {filtersOpen&&<div id="calls-filter-panel" role="region" aria-label={isAr?'فلاتر المكالمات':'Call filters'} className="card p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap gap-3 items-end"><label className="text-xs text-charcoal/60 flex flex-col gap-1.5">{isAr?'من':'From'}<input type="date" aria-label={isAr?'من':'From'} value={preset==='custom'?from:range?.from??''} onChange={e=>{setPreset('custom');setFrom(e.target.value);if(preset!=='custom'&&range)setTo(range.to);}} className="bg-white border border-sand/50 rounded-lg px-3 py-2.5 text-sm"/></label><label className="text-xs text-charcoal/60 flex flex-col gap-1.5">{isAr?'إلى (شامل)':'To (inclusive)'}<input type="date" aria-label={isAr?'إلى (شامل)':'To (inclusive)'} value={preset==='custom'?to:range?.to??''} onChange={e=>{setPreset('custom');setTo(e.target.value);if(preset!=='custom'&&range)setFrom(range.from);}} className="bg-white border border-sand/50 rounded-lg px-3 py-2.5 text-sm"/></label><label className="flex gap-2 items-center text-sm pb-2"><input type="checkbox" checked={compare} onChange={e=>setCompare(e.target.checked)} className="accent-copper"/>{isAr?'مقارنة بالفترة السابقة':'Compare with previous period'}</label></div>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3">
        {filterSelect('direction','الاتجاه','Direction',[['inbound',directionLabel('inbound',isAr)],['outbound',directionLabel('outbound',isAr)],...(calls.some(c=>c.direction==='campaign')?[['campaign',directionLabel('campaign',isAr)]as[string,string]]:[])])}
        {filterSelect('agent','الموظف','Agent',[...options.agents.map(a=>[a,a]as[string,string]),['__unassigned',isAr?'بلا بيانات موظف':'No agent metadata']])}
        {filterSelect('state','الحالة','Outcome',options.states.map(s=>[s,stateLabel(s,isAr)]))}
        {filterSelect('tag','الوسم','Tag',options.tags.map(t=>[t,t]))}
        {filterSelect('sentiment','الانطباع','Sentiment',[...['positive','neutral','negative','mixed'].map(s=>[s,sentimentLabel(s,isAr)]as[string,string]),['__unknown',isAr?'بلا تحليل':'No result']])}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-charcoal/50"><p>{isAr?'كل التواريخ بتوقيت الرياض. المقارنة بنفس عدد الأيام السابقة.':'All dates use Riyadh time. Comparison covers the same number of preceding days.'}</p><button onClick={()=>setFilters(EMPTY_FILTERS)} className="text-copper font-bold inline-flex gap-1 items-center"><SlidersHorizontal size={13}/>{isAr?'مسح الفلاتر':'Clear filters'}</button></div>
    </div>}
    {!range?<p role="alert" className="p-5 rounded-xl bg-amber-50 text-amber-800">{isAr?'اختر تاريخ بداية ونهاية صالحين.':'Choose a valid start and end date.'}</p>:<>
      <div className="flex flex-wrap gap-3 justify-between items-center text-sm text-charcoal/55"><p>{isAr?'المكالمات في النطاق المحدد':'Calls in selected range'}: {numericButton('total')} <span className="text-xs ms-3">{context}</span></p><p className="text-xs">{isAr?'السجل المتاح':'Available history'}: <button onClick={()=>rowsDrill(isAr?'سجل المكالمات المتاح':'Available call history',calls,undefined,isAr?'كل السجل المتاح لصلاحياتك':'All history visible under your permissions')} className="text-copper font-bold underline decoration-dotted">{numberText(calls.length,'count',isAr)}</button> · {isAr?'حُدّث':'Loaded'} {timeText(loadedAt,isAr)}</p></div>
      {!current.length&&<p className="bg-white border border-sand/40 rounded-xl p-4 text-sm text-charcoal/55">{isAr?'لا توجد مكالمات لهذه الفترة والفلاتر. يمكنك تغيير الفترة أو مسح الفلاتر.':'No calls match this period and these filters. Change the range or clear filters.'}</p>}
      {cards(PRIMARY)}{cards(SECONDARY,true)}
      <div data-testid="call-service-definition" className="rounded-xl border border-copper/25 bg-copper/5 p-4 sm:p-5 space-y-3 text-sm text-charcoal/65">
        <h3 className="font-bold text-chocolate">{isAr?'كيف نقرأ معدلات الرد؟':'How to read the answer rates'}</h3>
        <p>{isAr?'نافذة الدوام: ٨ صباحًا–٤ عصرًا بتوقيت الرياض، حسب وقت بدء المكالمة. يستبعد معدل الرد أيضًا المكالمات التي صنّفها مقسم خارج الدوام. معدل ما بعد التوجيه يستبعد الانقطاع في القائمة الآلية.':'Service window: 8 AM–4 PM Riyadh time, based on call start. The staffed-hours rate also excludes calls Maqsam labels closed. The agent-stage rate additionally excludes IVR drops.'}</p>
        <div className="grid sm:grid-cols-3 gap-3">{(['providerAnswerRate','providerOutOfHours','hoursMismatch']as MetricId[]).map(id=><div key={id} className="rounded-lg border border-sand/40 bg-white p-3"><p className="text-xs mb-2">{isAr?metricDef(id).ar:metricDef(id).en}</p>{numericButton(id)}<p className="text-xs text-charcoal/50 mt-2 leading-relaxed">{isAr?metricDef(id).arHelp:metricDef(id).enHelp}</p></div>)}</div>
        <p className="text-xs leading-relaxed">{isAr?'تُطبّق نافذة الدوام الحالية على كل الفترة المختارة؛ جداول الدوام القديمة والعطل لم تُتحقق بشكل مستقل. حالات مقسم تسجل محاولات اتصال، ولا تثبت وحدها محادثة بشرية أو عدد عملاء مفقودين.':'The current service window is applied to the entire selected period; historical shifts and holidays have not been independently verified. Provider outcomes describe call attempts, and alone do not establish human conversations or lost customers.'}</p>
        {latestCall&&<p className="text-xs">{isAr?'آخر مكالمة في السجل المتاح:':'Latest call in available history:'} <button className="font-bold text-copper underline decoration-dotted" onClick={()=>rowsDrill(isAr?'آخر مكالمة في السجل':'Latest call in available history',[latestCall],isAr?'أحدث مكالمة مستوردة ضمن السجل المتاح لصلاحياتك.':'Latest imported call in the history available under your permissions.',isAr?'كل السجل المتاح':'All available history')}>{timeText(latestCall.at,isAr)}</button>. {isAr?'التحديث يقرأ نموذج المكالمات؛ لا يستورد مكالمات جديدة من مقسم.':'Refresh reads the Calls module; it does not import new calls from Maqsam.'}</p>}
      </div>
      <div className="text-xs text-charcoal/55 leading-relaxed bg-white border border-sand/40 rounded-xl p-4 space-y-2"><p>{isAr?'تغطية وقت الانتظار':'Queue-wait coverage'}: <button className="font-bold text-copper underline decoration-dotted" onClick={()=>rowsDrill(isAr?'الواردة ذات وقت انتظار مسجل':'Inbound calls with queue-wait data',waitRows)} disabled={!metricAvailable('avgWait')}>{metricAvailable('avgWait')?numberText(waitRows.length,'count',isAr):'—'}</button> / <button className="font-bold text-copper underline decoration-dotted" onClick={()=>drill('inbound')}>{numberText(incoming.length,'count',isAr)}</button> {isAr?'مكالمة واردة. القيم المفقودة مستبعدة؛ الصفر المسجل يدخل في المتوسط.':'incoming calls. Missing values are excluded; recorded zero waits count in the average.'}</p><p>{isAr?'المتصلون الفريدون يعدّون أرقام هاتف، ولا يفترضون وجود عميل أو ربط بعميل محتمل. أرقام غير متاحة:':'Unique callers counts phone numbers without assuming customer or lead identity. Unavailable phone numbers:'} <button className="font-bold text-copper underline decoration-dotted" onClick={()=>rowsDrill(isAr?'الواردة بلا رقم متاح':'Incoming calls without an available phone',unidentified)}>{numberText(unidentified.length,'count',isAr)}</button>.</p><p>{isAr?'إعادة الاتصال تتحقق من الاتصال الناجح اللاحق في كل السجل المتاح، حتى خارج الفترة المحددة.':'Callback candidates are checked for later successful calls across all available history, including beyond the selected range.'}</p>{invalid.length>0&&<p>{isAr?'مكالمات مستبعدة لغياب وقت صالح':'Calls excluded because their timestamp is unavailable'}: <button className="font-bold text-copper underline decoration-dotted" onClick={()=>rowsDrill(isAr?'مكالمات بلا وقت صالح':'Calls without a valid timestamp',invalid,undefined,isAr?'كل السجل':'All history')}>{numberText(invalid.length,'count',isAr)}</button></p>}</div>
      <CallChart calls={current} universe={calls} range={range} interval={preferences.interval==='auto'?autoInterval(range):preferences.interval} isAr={isAr} availableMetrics={METRICS.filter(m=>metricAvailable(m.id)).map(m=>m.id)} preferences={{...preferences,metrics:preferences.metrics.filter(metricAvailable)}} onChange={changePreferences} onDrill={setSelection}/>
      <div className="grid lg:grid-cols-2 gap-5"><div className="card p-5 space-y-3"><h3 className="font-bold text-chocolate">{isAr?'تفصيل الواردة غير المجابة':'Unanswered inbound breakdown'}</h3>{visibleFields.has('maqsam_state') ? ['abandoned','dropped','out_of_hours',...new Set(incoming.filter(c=>unanswered(c)&&!['abandoned','dropped','out_of_hours'].includes(c.state)).map(c=>c.state))].map(state=>{const rows=incoming.filter(c=>c.state===state);return <div key={state} className="flex justify-between items-center border-b border-sand/30 py-3 text-sm"><span>{stateLabel(state,isAr)}</span><button className="font-bold text-copper underline decoration-dotted" onClick={()=>rowsDrill(stateLabel(state,isAr),rows)}>{numberText(rows.length,'count',isAr)}</button></div>;}) : <p className="text-sm text-charcoal/50">{isAr?'تفاصيل الحالة غير متاحة لصلاحياتك.':'Detailed outcome fields are unavailable under your permissions.'}</p>}</div><div className="card p-5 space-y-3"><h3 className="font-bold text-chocolate">{isAr?'انطباع المكالمات':'Call sentiment'}</h3>{(['positive','neutral','negative','mixed','unknownSentiment']as MetricId[]).map(id=><div key={id} className="space-y-2"><div className="flex justify-between items-center text-sm"><span>{isAr?metricDef(id).ar:metricDef(id).en}</span>{numericButton(id)}</div><div className="h-1.5 bg-cream rounded-full overflow-hidden"><div className="bg-copper/60 h-full rounded-full" style={{width:`${metricAvailable(id)&&current.length?evaluate(id,current).calls.length/current.length*100:0}%`}}/></div></div>)}</div></div>
      <div className="card p-5 space-y-4"><h3 className="font-bold text-chocolate">{isAr?'متى تتلقى المكالمات؟':'When do calls arrive?'}</h3><p className="text-xs text-charcoal/50">{isAr?'كل المكالمات المطابقة حسب اليوم والساعة بتوقيت الرياض. اضغط على أي خلية لعرض المكالمات.':'Matching calls by weekday and hour in Riyadh time. Click any cell to see its calls.'}</p><div className="overflow-x-auto"><table className="w-full text-xs min-w-[850px]" dir="ltr"><thead><tr><th className="text-start p-2">{isAr?'اليوم':'Day'}</th>{Array.from({length:24},(_,hour)=><th key={hour} className="text-charcoal/45 p-1 font-normal">{String(hour).padStart(2,'0')}</th>)}</tr></thead><tbody>{DAYS.map(([ar,en],day)=><tr key={day}><th className="text-start pe-3 py-1 text-charcoal/60 font-medium">{isAr?ar:en}</th>{Array.from({length:24},(_,hour)=>{const rows=heat[day*24+hour]!;const title=`${isAr?ar:en} ${String(hour).padStart(2,'0')}:00 · ${rows.length} ${isAr?'مكالمة':'calls'}`;return <td key={hour} className="p-0.5"><button title={title} aria-label={title} className="w-full h-9 rounded-md hover:ring-2 hover:ring-copper" style={{background:rows.length?`rgba(184,115,79,${.15+.75*rows.length/busiest})`:'#f6f3ef',color:rows.length/busiest>.6?'white':'#615044'}} onClick={()=>rowsDrill(isAr?'المكالمات حسب اليوم والساعة':'Calls by weekday & hour',rows,`${isAr?ar:en} ${String(hour).padStart(2,'0')}:00–${String(hour).padStart(2,'0')}:59 · ${isAr?'الرياض':'Riyadh'}`)}>{numberText(rows.length,'count',isAr)}</button></td>;})}</tr>)}</tbody></table></div></div>
      <div className="card p-5 space-y-4"><h3 className="font-bold text-chocolate">{isAr?'المكالمات حسب بيانات الموظف':'Calls by recorded agent'}</h3><p className="text-xs text-charcoal/50">{isAr?'المكالمة التي شارك فيها عدة موظفين تظهر لكل منهم. غياب بيانات الموظف لا يعني عدم توجيه المكالمة أو عدم الإجابة؛ النسب هنا تخص السجلات المنسوبة فقط.':'Calls involving several agents appear for each agent. Missing agent metadata does not establish that a call was unrouted or unanswered; these rates cover attributed records only.'}</p><div className="overflow-x-auto"><table className="w-full text-sm whitespace-nowrap"><thead className="text-xs text-charcoal/55 bg-cream"><tr><th className="p-3 text-start">{isAr?'الموظف':'Agent'}</th>{(['total','inbound','outbound','answeredInbound','answerRate','avgWait','avgHandling']as MetricId[]).map(id=><th key={id} className="p-3 text-start">{isAr?metricDef(id).ar:metricDef(id).en}</th>)}</tr></thead><tbody>{agentRows.map(({name,rows})=>{const label=name==='__unassigned'?(isAr?'بلا بيانات موظف':'No agent metadata'):name;return <tr key={name} className="border-t border-sand/30"><th className="p-3 text-start font-medium">{label}</th>{(['total','inbound','outbound','answeredInbound','answerRate','avgWait','avgHandling']as MetricId[]).map(id=><td key={id} className="p-3">{numericButton(id,rows,`${context} · ${label}`)}</td>)}</tr>;})}</tbody></table>{!agentRows.length&&<p className="p-6 text-charcoal/50 text-sm">{isAr?'لا توجد مكالمات للفترة المختارة.':'No calls in the selected period.'}</p>}</div></div>
    </>}
    {selection&&<CallDrilldown selection={selection} isAr={isAr} onClose={close}/>}
  </>;
}
