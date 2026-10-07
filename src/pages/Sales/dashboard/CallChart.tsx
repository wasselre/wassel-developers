import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { evaluate, makeBins, metricDef, METRICS, type Call, type DateRange, type Family, type Interval, type MetricId } from './callMetrics';
import { numberText } from './labels';
import type { Drilldown } from './CallDrilldown';

const COLORS = ['#B8734F','#2563eb','#16a34a','#e05b51','#7c3aed','#0891b2','#a16207','#64748b'];
export type ChartPreferences = { family: Family; metrics: MetricId[]; interval: Interval|'auto'; style: 'line'|'bar' };
export const DEFAULT_CHART: ChartPreferences = {family:'volume',metrics:['inbound','outbound','answeredInbound','unansweredInbound'],interval:'auto',style:'line'};
export function validPreferences(value: unknown): ChartPreferences {
  if(!value || typeof value!=='object')return DEFAULT_CHART;
  const v=value as Partial<ChartPreferences>;
  const family:Family=['volume','service','time'].includes(v.family??'')?v.family!:DEFAULT_CHART.family;
  const metrics=Array.isArray(v.metrics)?[...new Set(v.metrics)].filter(id=>METRICS.some(m=>m.id===id&&m.family===family)):[];
  return {family,metrics:Array.isArray(v.metrics)?metrics:METRICS.filter(m=>m.family===family).slice(0,3).map(m=>m.id),interval:['auto','hour','day','week','month'].includes(v.interval??'')?v.interval!:'auto',style:v.style==='bar'?'bar':'line'};
}
export default function CallChart({calls,universe,range,interval,isAr,preferences,onChange,onDrill,availableMetrics}:{calls:Call[];universe:Call[];range:DateRange;interval:Interval;isAr:boolean;preferences:ChartPreferences;availableMetrics:MetricId[];onChange:(p:ChartPreferences)=>void;onDrill:(d:Drilldown)=>void}){
  const [table,setTable]=useState(false);
  const {bins,error}=useMemo(()=>{try{return{bins:makeBins(calls,range,interval),error:false};}catch{return{bins:[],error:true};}},[calls,range,interval]);
  const definitions=preferences.metrics.map(metricDef), unit=definitions[0]?.unit??'count';
  const results=useMemo(()=>bins.map(bin=>({bin,values:Object.fromEntries(preferences.metrics.map(id=>[id,evaluate(id,bin.calls,universe)]))})),[bins,preferences.metrics,universe]);
  const data=results.map(({bin,values})=>({key:bin.key,...Object.fromEntries(preferences.metrics.map(id=>[id,values[id]!.value]))}));
  const label=(key:string)=>interval==='hour'?`${key.slice(5,10)} ${key.slice(11)}:00`:interval==='month'?key.slice(0,7):key.slice(5,10);
  const drill=(id:MetricId,index:number)=>{
    const r=results[index];if(!r)return;
    const m=metricDef(id);
    onDrill({title:isAr?m.ar:m.en,metric:m,result:r.values[id]!,context:`${r.bin.key} · ${isAr?'بتوقيت الرياض':'Riyadh time'}`});
  };
  const changeFamily=(family:Family)=>onChange({...preferences,family,metrics:family==='volume'?DEFAULT_CHART.metrics:family==='service'?['answerRate','agentAnswerRate','providerAnswerRate']:['avgWait','p95Wait','avgHandling']});
  const toggle=(id:MetricId)=>onChange({...preferences,metrics:preferences.metrics.includes(id)?preferences.metrics.filter(x=>x!==id):[...preferences.metrics,id]});
  const point=(id:MetricId,color:string,size:number)=>(props:unknown)=>{
    const p=props as {cx?:number;cy?:number;payload?:{key?:string}};
    const index=results.findIndex(r=>r.bin.key===p.payload?.key);
    return <circle key={`${id}-${p.payload?.key??index}`} cx={p.cx} cy={p.cy} r={size} fill={color} stroke="white" strokeWidth={2} role="button" tabIndex={0} aria-label={`${isAr?metricDef(id).ar:metricDef(id).en} ${p.payload?.key??''}`} style={{cursor:'pointer'}} onClick={()=>drill(id,index)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();drill(id,index);}}}/>;
  };
  const CustomTooltip=({active,payload,label:key}:{active?:boolean;payload?:Array<{dataKey?:string}>;label?:string})=>{
    if(!active||!payload?.length)return null;
    const index=results.findIndex(r=>r.bin.key===key);if(index<0)return null;
    return <div className="bg-white border border-sand/50 shadow-lg rounded-xl p-3 text-xs min-w-48" dir={isAr?'rtl':'ltr'}><p className="font-bold mb-2" dir="ltr">{key}</p>{definitions.map((m,i)=><button key={m.id} className="flex justify-between gap-5 py-1.5 w-full hover:bg-cream rounded" onClick={()=>drill(m.id,index)}><span style={{color:COLORS[i%COLORS.length]}}>{isAr?m.ar:m.en}</span><strong>{numberText(results[index]!.values[m.id]!.value,m.unit,isAr)}</strong></button>)}</div>;
  };
  const axes=<><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#ebe4db"/><XAxis dataKey="key" tickFormatter={label} minTickGap={28} tick={{fontSize:11,fill:'#81746b'}} axisLine={false} tickLine={false}/><YAxis width={55} domain={unit==='percent'?[0,100]:[0,'auto']} allowDecimals={unit!=='count'} tick={{fontSize:11,fill:'#81746b'}} axisLine={false} tickLine={false}/><Tooltip content={<CustomTooltip/>} wrapperStyle={{pointerEvents:'auto'}}/></>;
  return <div className="card p-4 sm:p-6 space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-4"><div><h3 className="font-bold text-lg text-chocolate">{isAr?'اتجاهات المكالمات':'Call trends'}</h3><p className="text-xs text-charcoal/55 mt-1">{isAr?'اختر المؤشرات ثم اضغط على نقطة، عمود، أو قيمة لعرض المكالمات.':'Choose metrics, then click a point, bar, or value to see its calls.'}</p></div><div className="flex flex-wrap gap-2"><select aria-label={isAr?'تجميع الرسم':'Chart interval'} value={preferences.interval} onChange={e=>onChange({...preferences,interval:e.target.value as ChartPreferences['interval']})} className="border border-sand/50 rounded-lg bg-white p-2 text-sm">{[['auto','تلقائي','Automatic'],['hour','بالساعة','Hourly'],['day','باليوم','Daily'],['week','بالأسبوع','Weekly'],['month','بالشهر','Monthly']].map(([v,ar,en])=><option key={v} value={v}>{isAr?ar:en}</option>)}</select><select aria-label={isAr?'نوع الرسم':'Chart style'} value={preferences.style} onChange={e=>onChange({...preferences,style:e.target.value as 'line'|'bar'})} className="border border-sand/50 rounded-lg bg-white p-2 text-sm"><option value="line">{isAr?'خطوط':'Lines'}</option><option value="bar">{isAr?'أعمدة':'Bars'}</option></select></div></div>
    <div className="flex gap-1 flex-wrap">{([['volume','حجم المكالمات','Volume'],['service','جودة الخدمة','Service'],['time','الوقت والكفاءة','Time & efficiency']]as const).map(([f,ar,en])=><button key={f} onClick={()=>changeFamily(f)} aria-pressed={preferences.family===f} className={`px-4 py-2 rounded-xl text-sm font-medium ${preferences.family===f?'bg-chocolate text-white':'bg-cream text-charcoal/60'}`}>{isAr?ar:en}</button>)}</div>
    <fieldset className="flex flex-wrap gap-x-4 gap-y-2"><legend className="sr-only">{isAr?'مؤشرات الرسم':'Chart metrics'}</legend>{METRICS.filter(m=>m.family===preferences.family&&availableMetrics.includes(m.id)).map(m=><label key={m.id} className="inline-flex items-center gap-2 text-xs cursor-pointer text-charcoal/70"><input type="checkbox" checked={preferences.metrics.includes(m.id)} onChange={()=>toggle(m.id)} className="accent-copper w-4 h-4"/>{isAr?m.ar:m.en}</label>)}</fieldset>
    {error?<p role="alert" className="py-16 text-center text-amber-800">{isAr?'النطاق كبير لهذا التجميع. اختر يوميًا، أسبوعيًا أو شهريًا، أو قلّص النطاق.':'This range is too large for that interval. Choose a coarser interval or a shorter range.'}</p>:!definitions.length?<p className="py-16 text-center text-charcoal/50">{isAr?'اختر مؤشرًا واحدًا على الأقل للرسم.':'Select at least one metric to chart.'}</p>:<>
      <p className="text-xs text-charcoal/45">{unit==='count'?(isAr?'العدد':'Count'):unit==='percent'?(isAr?'النسبة المئوية':'Percentage'):(isAr?'ثوانٍ':'Seconds')} · {isAr?'الفترات بلا بيانات توقيت أو نسبة تظهر كفراغات.':'Periods without timing or rate data appear as gaps.'}</p>
      <div dir="ltr" className="h-[340px] sm:h-[390px]" data-testid="calls-chart"><ResponsiveContainer width="100%" height="100%">{preferences.style==='bar'?<BarChart data={data} margin={{top:15,right:15,bottom:5,left:0}}>{axes}{definitions.map((m,i)=><Bar key={m.id} dataKey={m.id} fill={COLORS[i%COLORS.length]} radius={[3,3,0,0]} onClick={(_,index)=>drill(m.id,index)} cursor="pointer"/>)}</BarChart>:<LineChart data={data} margin={{top:15,right:15,bottom:5,left:0}}>{axes}{definitions.map((m,i)=><Line key={m.id} dataKey={m.id} stroke={COLORS[i%COLORS.length]} strokeWidth={2.5} type="linear" connectNulls={false} isAnimationActive={false} dot={bins.length<=62?point(m.id,COLORS[i%COLORS.length]!,3):false} activeDot={point(m.id,COLORS[i%COLORS.length]!,7)}/>)}</LineChart>}</ResponsiveContainer></div>
      <div className="flex flex-wrap gap-3">{definitions.map((m,i)=><button key={m.id} onClick={()=>onDrill({title:isAr?m.ar:m.en,metric:m,result:evaluate(m.id,calls,universe),context:`${range.from} → ${range.to} · ${isAr?'الرياض':'Riyadh'}`})} className="inline-flex gap-2 items-center rounded-lg border border-sand/40 px-3 py-2 text-xs hover:bg-cream"><span className="w-2 h-2 rounded-full" style={{background:COLORS[i%COLORS.length]}}/>{isAr?m.ar:m.en}<strong>{numberText(evaluate(m.id,calls,universe).value,m.unit,isAr)}</strong></button>)}</div>
      <button onClick={()=>setTable(!table)} aria-expanded={table} className="text-xs font-bold text-copper">{table?(isAr?'إخفاء بيانات الرسم':'Hide chart data'):(isAr?'عرض بيانات الرسم والمكالمات الداعمة':'Show chart data & supporting calls')}</button>
      {table&&<div className="max-h-80 overflow-auto rounded-xl border border-sand/40"><table className="w-full text-xs text-start"><thead className="bg-cream sticky top-0"><tr><th className="p-3 text-start">{isAr?'الفترة':'Period'}</th>{definitions.map(m=><th className="p-3 text-start whitespace-nowrap" key={m.id}>{isAr?m.ar:m.en}</th>)}</tr></thead><tbody>{results.map((r,index)=><tr key={r.bin.key} className="border-t border-sand/30"><td className="p-3 whitespace-nowrap" dir="ltr">{r.bin.key}</td>{definitions.map(m=><td className="p-3" key={m.id}><button onClick={()=>drill(m.id,index)} className="text-copper font-bold underline decoration-dotted underline-offset-4">{numberText(r.values[m.id]!.value,m.unit,isAr)}</button></td>)}</tr>)}</tbody></table></div>}
    </>}
  </div>;
}
