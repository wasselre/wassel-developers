import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, Search, SlidersHorizontal, X } from 'lucide-react';
import type { Family, MetricDef, MetricId } from './callMetrics';
import { numberText } from './labels';

export default function CallMetricPicker({ options, selected, defaults, colors, family, isAr, onChange }: {
  options: MetricDef[]; selected: MetricId[]; defaults: MetricId[]; colors: string[]; family: Family; isAr: boolean;
  onChange: (metrics: MetricId[]) => void;
}) {
  const [open, setOpen] = useState(false), [query, setQuery] = useState('');
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const close = () => { setOpen(false); trigger.current?.focus(); };
  useEffect(() => { setQuery(''); setOpen(false); }, [family]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); trigger.current?.focus(); } };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [open]);
  const toggle = (id: MetricId) => onChange(selected.includes(id) ? selected.filter(value => value !== id) : [...selected, id]);
  const visible = options.filter(metric => `${metric.ar} ${metric.en}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const selectedOptions = selected.flatMap(id => options.filter(metric => metric.id === id));
  return <div ref={root} className="relative space-y-3" data-testid="call-metric-picker">
    <div className="flex flex-wrap items-center gap-2">
      <button ref={trigger} type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(value => !value)} className="inline-flex items-center gap-2 rounded-xl border border-sand/60 bg-white px-3 py-2 text-sm font-medium text-chocolate hover:bg-cream">
        <SlidersHorizontal size={16}/><span>{isAr ? 'المؤشرات' : 'Metrics'}</span><span className="rounded-md bg-chocolate/10 px-1.5 py-0.5 text-xs">{numberText(selectedOptions.length, 'count', isAr)}</span><ChevronDown size={15} className={open ? 'rotate-180' : ''}/>
      </button>
      {selectedOptions.map((metric, index) => <button key={metric.id} type="button" onClick={() => toggle(metric.id)} aria-label={`${isAr ? 'إزالة' : 'Remove'} ${isAr ? metric.ar : metric.en}`} className="inline-flex items-center gap-2 rounded-full border border-sand/40 bg-cream/60 px-3 py-1.5 text-xs text-charcoal/80 hover:bg-sand/20">
        <span className="h-2 w-2 rounded-full shrink-0" style={{ background: colors[index % colors.length] }}/><span>{isAr ? metric.ar : metric.en}</span><X size={13} className="shrink-0"/>
      </button>)}
    </div>
    {open && <div id={panelId} role="region" aria-label={isAr ? 'اختيار مؤشرات الرسم' : 'Choose chart metrics'} className="absolute start-0 top-12 z-30 w-full sm:w-[380px] max-w-full rounded-2xl border border-sand/60 bg-white shadow-xl overflow-hidden">
      <div className="p-3 border-b border-sand/30"><label className="flex items-center gap-2 rounded-xl bg-cream px-3 py-2 text-charcoal/55"><Search size={16}/><input autoFocus type="search" aria-label={isAr ? 'البحث عن مؤشر' : 'Search metrics'} placeholder={isAr ? 'البحث عن مؤشر…' : 'Search metrics…'} value={query} onChange={event => setQuery(event.target.value)} className="w-full min-w-0 bg-transparent text-sm outline-none text-charcoal"/></label></div>
      <div role="group" aria-label={isAr ? 'المؤشرات المتاحة' : 'Available metrics'} className="max-h-64 overflow-y-auto p-2 space-y-1">
        {visible.map(metric => <button key={metric.id} type="button" aria-pressed={selected.includes(metric.id)} onClick={() => toggle(metric.id)} className={`flex items-center justify-between gap-3 w-full rounded-xl px-3 py-2.5 text-start text-sm ${selected.includes(metric.id) ? 'bg-chocolate/10 text-chocolate font-medium' : 'text-charcoal/75 hover:bg-cream'}`}>
          <span>{isAr ? metric.ar : metric.en}</span>{selected.includes(metric.id) && <Check size={16} className="shrink-0"/>}
        </button>)}
        {!visible.length && <p className="px-3 py-5 text-center text-sm text-charcoal/50">{isAr ? 'لا توجد مؤشرات مطابقة.' : 'No matching metrics.'}</p>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 p-3 border-t border-sand/30 text-xs">
        <div className="flex gap-3"><button type="button" onClick={() => onChange([])} className="text-charcoal/60 hover:text-chocolate">{isAr ? 'مسح الاختيار' : 'Clear selection'}</button><button type="button" onClick={() => { onChange(defaults.filter(id => options.some(metric => metric.id === id))); setQuery(''); }} className="text-copper font-medium">{isAr ? 'الافتراضي' : 'Reset to default'}</button></div>
        <button type="button" onClick={close} className="rounded-lg bg-chocolate text-white px-3 py-1.5 font-medium">{isAr ? 'تم' : 'Done'}</button>
      </div>
    </div>}
  </div>;
}
