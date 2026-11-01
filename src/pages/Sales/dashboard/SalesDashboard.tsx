import { useCallback, useEffect, useMemo, useState } from 'react';
import { Phone, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useApplyViewScope, useFieldPermissionResolver, usePermission } from '@/hooks/usePermission';
import { supabase } from '@/lib/supabase';
import { appLocalStorage } from '@/lib/isolation/storage';
import type { AppRecord } from '@/types';
import CallChart, { DEFAULT_CHART, validPreferences, type ChartPreferences } from './CallChart';
import CallDrilldown, { type Drilldown } from './CallDrilldown';
import UnansweredCard from './UnansweredCard';
import AnsweredCard from './AnsweredCard';
import { loadCalls, withoutIgnoredCalls } from './loadCalls';
import { loadIgnoredClients } from '@/lib/sales/ignoredClients';
import { autoInterval, EMPTY_FILTERS, evaluate, setServiceWindows, filterCalls, heatCell, inbound, inRange, makeRange, metricDef, METRICS, outbound, precedingRange, presetRange, readCall, visibleCallRecord, type Call, type Filters, type MetricId, type Preset } from './callMetrics';
import { DAYS, directionLabel, numberText, sentimentLabel, stateLabel, timeText } from './labels';

const PRESETS: Array<[Preset, string, string]> = [
  ['today','اليوم','Today'],['yesterday','أمس','Yesterday'],['thisWeek','هذا الأسبوع','This week'],['lastWeek','الأسبوع السابق','Previous week'],
  ['thisMonth','هذا الشهر','This Month'],['lastMonth','الشهر السابق','Previous month'],['last30','آخر ٣٠ يومًا','Last 30 days'],['thisYear','هذا العام','This year'],['all','كل السجل','All history'],['custom','نطاق مخصص','Custom range'],
];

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
    // Calls of «تجاهل» clients and test numbers are left out before anything is counted.
    Promise.all([loadCalls(supabase, model, controller.signal), loadIgnoredClients(supabase)]).then(([rows, ignored]) => {
      if (!controller.signal.aborted) { setLoaded({rows: withoutIgnoredCalls(rows, ignored), at: Date.now(), owner: identity}); setLoading(false); }
    }).catch(e => {
      if (!controller.signal.aborted) { setError(e instanceof Error ? e.message : String(e?.message ?? e)); setLoading(false); }
    });
    return () => controller.abort();
  }, [model, canView, authUid, identity, refresh]);
  // Working hours come from the Sales coverage settings. Until they load (or
  // when none are configured) the legacy 8 AM–4 PM window applies.
  const [hoursVersion, setHoursVersion] = useState(0);
  useEffect(() => {
    if (!loaded || !supabase) return;
    let live = true;
    const times = loaded.rows.map(r => Date.parse(String(r.data.call_time ?? ''))).filter(Number.isFinite);
    const to = Date.now() + 86400_000, from = Math.max(times.length ? Math.min(...times) : to - 31 * 86400_000, to - 799 * 86400_000);
    void (async () => {
      const coverage = await supabase.from('app_workspaces').select('settings').eq('kind', 'sales').maybeSingle();
      const kinds = (coverage.data?.settings as { targets?: { call_answer_coverages?: string[] } } | undefined)?.targets?.call_answer_coverages ?? null;
      const res = await supabase.rpc('app_coverage_windows', { p_kind: 'sales', p_coverages: kinds, p_from: new Date(from).toISOString(), p_to: new Date(to).toISOString() });
      if (!live) return;
      const data = res.data as { configured?: boolean; windows?: Array<{ starts_at: string; ends_at: string }> } | null;
      setServiceWindows(!res.error && data?.configured ? (data.windows ?? []).map(w => ({ start: Date.parse(w.starts_at), end: Date.parse(w.ends_at) })) : null);
      setHoursVersion(v => v + 1);
    })().catch(() => { /* keep the legacy window; the dashboard still works */ });
    return () => { live = false; };
  }, [loaded]);
  const scoped = useApplyViewScope(model, loaded?.owner === identity ? loaded.rows : EMPTY_RECORDS);
  const visibleFields = useMemo(() => new Set(model?.schema.sections.flatMap(s => s.fields).filter(f => fieldPermission(f) !== 'hidden').map(f => f.name) ?? []), [model, fieldPermission]);
  const calls = useMemo(() => {
    const names = new Map(users.map(u => [u.id, isAr ? u.name_ar : u.name_en]));
    return scoped.map(r => readCall(visibleCallRecord(r,visibleFields), names));
  }, [scoped, visibleFields, users, isAr]);
  const hasCore = visibleFields.has('call_time') && (visibleFields.has('direction') || visibleFields.has('maqsam_type')) && (visibleFields.has('maqsam_handling_seconds') || visibleFields.has('status') || visibleFields.has('maqsam_state'));
  return <div className="space-y-6 py-6">
    <header><h2 className="text-2xl font-bold text-chocolate">{isAr ? 'لوحة المبيعات وخدمة العملاء' : 'Sales & Customer Service Dashboard'}</h2><p className="text-sm text-charcoal/55 mt-2">{isAr ? 'مؤشرات العمل حسب القسم، مع إمكانية الرجوع إلى السجلات الداعمة.' : 'Performance by section, with the supporting records behind each value.'}</p></header>
    <section aria-label={isAr ? 'قسم المكالمات' : 'Calls section'} className="border border-sand/50 rounded-2xl bg-cream/30 p-3 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex gap-3 items-center"><span className="rounded-xl bg-copper/10 text-copper p-3"><Phone size={23}/></span><div><h2 className="text-xl font-bold text-chocolate">{isAr ? 'المكالمات' : 'Calls'}</h2><p className="text-xs text-charcoal/55 mt-1">{isAr ? 'الحجم، جودة الرد، الانتظار، وأداء الموظفين' : 'Volume, response quality, waiting time, and agent performance'}</p></div></div><button onClick={() => setRefresh(n => n+1)} disabled={loading || !canView} className="flex gap-2 items-center rounded-xl border border-sand/50 bg-white px-3 py-2 text-sm disabled:opacity-40"><RefreshCw size={15} className={loading?'animate-spin':''}/>{isAr ? 'تحديث المكالمات' : 'Refresh calls'}</button></div>
      {!model ? <p>{isAr ? 'نموذج المكالمات غير متاح.' : 'The Calls model is unavailable.'}</p> : !canView ? <p>{isAr ? 'ليس لديك صلاحية عرض المكالمات.' : 'You do not have permission to view Calls.'}</p> : !hasCore ? <p>{isAr ? 'تحتاج صلاحية عرض الوقت والاتجاه والتوقيت أو الحالة لحساب مؤشرات المكالمات.' : 'Call time, direction, and timing or outcome access is required to calculate call metrics.'}</p> : loading ? <p className="py-16 text-center text-charcoal/50" role="status">{isAr ? 'جارٍ تحميل سجل المكالمات الكامل…' : 'Loading complete call history…'}</p> : error ? <div role="alert" className="p-5 rounded-xl bg-red-50 text-red-800"><p className="font-bold">{isAr ? 'تعذر تحميل سجل كامل. أعد المحاولة.' : 'A complete call history could not be loaded. Please refresh.'}</p><p className="text-sm mt-2">{error}</p></div> : !loaded || loaded.owner !== identity ? <p>{isAr ? 'سجّل الدخول لتحميل المكالمات.' : 'Sign in to load Calls.'}</p> : <CallsSection key={`${identity}:${hoursVersion}`} calls={calls} loadedAt={loaded.at} isAr={isAr} userId={userId ?? ''} visibleFields={visibleFields}/>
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
  const [heatDirection,setHeatDirection] = useState<'inbound'|'outbound'>('inbound');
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
    if (['answeredInbound','unansweredInbound','answerRate','answerRateAll','avgAnsweredWait'].includes(id)) return visibleFields.has('maqsam_handling_seconds') && (id!=='avgAnsweredWait'||visibleFields.has('maqsam_waiting_seconds'));
    if (id==='agentAnswerRate') return visibleFields.has('maqsam_handling_seconds') && visibleFields.has('maqsam_ringing_seconds');
    if (['providerAnswerRate','abandonRate','providerOutOfHours','hoursMismatch','abandoned','inHoursAbandoned','dropped'].includes(id)) return visibleFields.has('maqsam_state');
    if (id==='longAbandoned') return visibleFields.has('maqsam_state') && visibleFields.has('maqsam_waiting_seconds');
    if (id==='missingAgents') return visibleFields.has('maqsam_agents') || visibleFields.has('agent_name');
    if (id==='callbacks') return visibleFields.has('maqsam_handling_seconds') && (visibleFields.has('customer_phone') || (visibleFields.has('maqsam_caller') && visibleFields.has('maqsam_callee')));
    if (['uniqueCallers','repeatCallers','callbacks'].includes(id)) return visibleFields.has('customer_phone') || visibleFields.has('maqsam_caller');
    if (['avgWait','p95Wait','avgAnsweredWait'].includes(id)) return visibleFields.has('maqsam_waiting_seconds');
    if (id==='avgHandling') return visibleFields.has('maqsam_handling_seconds');
    if (id==='avgHold') return visibleFields.has('maqsam_hold_seconds') && visibleFields.has('maqsam_handling_seconds');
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
    for (const c of current.filter(heatDirection==='inbound'?inbound:outbound)) { const key=heatCell(c); if(key) cells[key.day*24+key.hour]!.push(c); }
    return cells;
  },[current,heatDirection]);
  const heatDirectionLabel=directionLabel(heatDirection,isAr);
  const busiest=Math.max(1,...heat.map(c=>c.length));
  const agentRows=useMemo(() => [...new Set(current.flatMap(c=>c.agents.length?c.agents:['__unassigned']))].map(name => ({name,rows:current.filter(c=>name==='__unassigned'?!c.agents.length:c.agents.includes(name))})).sort((a,b)=>b.rows.length-a.rows.length),[current]);
  const filterSelect=(key:keyof Filters,ar:string,en:string,choices:Array<[string,string]>) => <label className="flex flex-col gap-1.5 text-xs text-charcoal/60"><span>{isAr?ar:en}</span><select aria-label={isAr?ar:en} value={filters[key]} onChange={e=>setFilters({...filters,[key]:e.target.value})} className="bg-white border border-sand/50 rounded-lg px-3 py-2.5 text-sm text-charcoal min-w-0"><option value="">{isAr?'الكل':'All'}</option>{choices.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>;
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
      <div className="flex flex-wrap gap-3 justify-between items-center text-sm text-charcoal/55"><p data-testid="selected-range-summary">{isAr?'المكالمات الواردة في النطاق المحدد':'Inbound calls in selected range'}: {numericButton('inbound')} <span className="text-xs ms-3">{context}</span></p><p className="text-xs">{isAr?'السجل المتاح':'Available history'}: <button onClick={()=>rowsDrill(isAr?'سجل المكالمات المتاح':'Available call history',calls,undefined,isAr?'كل السجل المتاح لصلاحياتك':'All history visible under your permissions')} className="text-copper font-bold underline decoration-dotted">{numberText(calls.length,'count',isAr)}</button> · {isAr?'حُدّث':'Loaded'} {timeText(loadedAt,isAr)}</p></div>
      {!current.length&&<p className="bg-white border border-sand/40 rounded-xl p-4 text-sm text-charcoal/55">{isAr?'لا توجد مكالمات لهذه الفترة والفلاتر. يمكنك تغيير الفترة أو مسح الفلاتر.':'No calls match this period and these filters. Change the range or clear filters.'}</p>}
      <div data-testid="call-outcome-cards" className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
        <AnsweredCard calls={current} previous={compare&&previousRange?previous:undefined} previousContext={previousRange?`${previousRange.from} → ${previousRange.to} · ${isAr?'الفترة السابقة · الرياض':'Previous period · Riyadh'}`:''} context={context} isAr={isAr} available={metricAvailable('answeredInbound')} ringingAvailable={metricAvailable('agentAnswerRate')} onDrill={setSelection}/>
        <UnansweredCard calls={current} previous={compare&&previousRange?previous:undefined} previousContext={previousRange?`${previousRange.from} → ${previousRange.to} · ${isAr?'الفترة السابقة · الرياض':'Previous period · Riyadh'}`:''} context={context} isAr={isAr} available={metricAvailable('unansweredInbound')} detailsAvailable={visibleFields.has('maqsam_state')} ringingAvailable={metricAvailable('agentAnswerRate')} onDrill={setSelection}/>
      </div>
      <CallChart calls={current} universe={calls} range={range} interval={preferences.interval==='auto'?autoInterval(range):preferences.interval} isAr={isAr} availableMetrics={METRICS.filter(m=>metricAvailable(m.id)).map(m=>m.id)} preferences={{...preferences,metrics:preferences.metrics.filter(metricAvailable)}} onChange={changePreferences} onDrill={setSelection}/>
      <div className="card p-5 space-y-3"><h3 className="font-bold text-chocolate">{isAr?'انطباع المكالمات':'Call sentiment'}</h3>{(['positive','neutral','negative','mixed','unknownSentiment']as MetricId[]).map(id=><div key={id} className="space-y-2"><div className="flex justify-between items-center text-sm"><span>{isAr?metricDef(id).ar:metricDef(id).en}</span>{numericButton(id)}</div><div className="h-1.5 bg-cream rounded-full overflow-hidden"><div className="bg-copper/60 h-full rounded-full" style={{width:`${metricAvailable(id)&&current.length?evaluate(id,current).calls.length/current.length*100:0}%`}}/></div></div>)}</div>
      <div data-testid="calls-heatmap" className="card p-5 space-y-4"><div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-bold text-chocolate">{isAr?'متى تتلقى المكالمات؟':'When do calls arrive?'}</h3><div role="group" aria-label={isAr?'اتجاه الخريطة الحرارية':'Heat map direction'} className="inline-flex gap-1 rounded-xl bg-cream p-1">{([['inbound','واردة','Inbound'],['outbound','صادرة','Outbound']]as const).map(([value,ar,en])=><button type="button" key={value} aria-pressed={heatDirection===value} onClick={()=>setHeatDirection(value)} className={`px-4 py-2 rounded-lg text-sm font-medium ${heatDirection===value?'bg-chocolate text-white':'text-charcoal/60 hover:bg-white'}`}>{isAr?ar:en}</button>)}</div></div><div className="overflow-x-auto"><table className="w-full text-xs min-w-[850px]" dir="ltr"><thead><tr><th className="text-start p-2">{isAr?'اليوم':'Day'}</th>{Array.from({length:24},(_,hour)=><th key={hour} className="text-charcoal/45 p-1 font-normal">{String(hour).padStart(2,'0')}</th>)}</tr></thead><tbody>{DAYS.map(([ar,en],day)=><tr key={day}><th className="text-start pe-3 py-1 text-charcoal/60 font-medium">{isAr?ar:en}</th>{Array.from({length:24},(_,hour)=>{const rows=heat[day*24+hour]!;const title=`${heatDirectionLabel} · ${isAr?ar:en} ${String(hour).padStart(2,'0')}:00 · ${rows.length} ${isAr?'مكالمة':'calls'}`;return <td key={hour} className="p-0.5"><button title={title} aria-label={title} className="w-full h-9 rounded-md hover:ring-2 hover:ring-copper" style={{background:rows.length?`rgba(184,115,79,${.15+.75*rows.length/busiest})`:'#f6f3ef',color:rows.length/busiest>.6?'white':'#615044'}} onClick={()=>rowsDrill(isAr?'المكالمات حسب اليوم والساعة':'Calls by weekday & hour',rows,`${heatDirectionLabel} · ${isAr?ar:en} ${String(hour).padStart(2,'0')}:00–${String(hour).padStart(2,'0')}:59 · ${isAr?'الرياض':'Riyadh'}`)}>{numberText(rows.length,'count',isAr)}</button></td>;})}</tr>)}</tbody></table></div></div>
      <div className="card p-5 space-y-4"><h3 className="font-bold text-chocolate">{isAr?'المكالمات حسب بيانات الموظف':'Calls by recorded agent'}</h3><div className="overflow-x-auto"><table className="w-full text-sm whitespace-nowrap"><thead className="text-xs text-charcoal/55 bg-cream"><tr><th className="p-3 text-start">{isAr?'الموظف':'Agent'}</th>{(['total','inbound','outbound','answeredInbound','answerRate','avgWait','avgHandling']as MetricId[]).map(id=><th key={id} className="p-3 text-start">{isAr?metricDef(id).ar:metricDef(id).en}</th>)}</tr></thead><tbody>{agentRows.map(({name,rows})=>{const label=name==='__unassigned'?(isAr?'بلا بيانات موظف':'No agent metadata'):name;return <tr key={name} className="border-t border-sand/30"><th className="p-3 text-start font-medium">{label}</th>{(['total','inbound','outbound','answeredInbound','answerRate','avgWait','avgHandling']as MetricId[]).map(id=><td key={id} className="p-3">{numericButton(id,rows,`${context} · ${label}`)}</td>)}</tr>;})}</tbody></table>{!agentRows.length&&<p className="p-6 text-charcoal/50 text-sm">{isAr?'لا توجد مكالمات للفترة المختارة.':'No calls in the selected period.'}</p>}</div></div>
    </>}
    {selection&&<CallDrilldown selection={selection} isAr={isAr} onClose={close} showTranscript={visibleFields.has('transcription_text')}/>}
  </>;
}
