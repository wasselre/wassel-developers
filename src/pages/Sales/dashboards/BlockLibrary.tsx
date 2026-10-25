/**
 * The pieces a dashboard of a business type is made of (docs/sales/dashboard-creation.md):
 * the list of blocks to tick, each with a small picture, and the dashboard's
 * filters in plain words. Used when a dashboard is created, when blocks are
 * added later, and for one block's own filter on a mixed dashboard.
 */
import { useEffect, useState } from 'react';
import { Check, X } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import type { AdCampaign, DashboardOptions, DashboardsApi, Measure } from '@/lib/dashboards/client';
import { MAX_RANGE_DAYS, periodDays, rangePeriod, type PresetPeriod, type TabPeriod } from '@/lib/dashboards/catalog';
import { BREAKDOWNS, BREAKDOWNS_FOR, MEASURES, VIEWS, VIEWS_FOR } from '@/lib/dashboards/labels';
import {
  AUDIENCES, BLOCKS, SEGMENTS, blockDef, blockLook, blockSettings, dashPeriod, type Audience, type BlockDef, type BlockItem, type BlockKey, type DashSettings, type DashType, type Filter, type Sketch,
} from '@/lib/dashboards/blocks';

function useT() {
  const isAr = useAppStore((s) => s.language) === 'ar';
  return { isAr, t: (en: string, ar: string) => (isAr ? ar : en) };
}
const chip = (on: boolean) => `rounded-full px-3 py-1 text-xs border ${on ? 'bg-chocolate text-white border-chocolate' : 'bg-white border-sand hover:border-copper/50'}`;
const toggle = (list: string[] | undefined, v: string) => (list?.includes(v) ? list.filter((x) => x !== v) : [...(list ?? []), v]);

/** A block's small picture: what it looks like, not its data. */
export function BlockSketch({ kind }: { kind: Sketch }) {
  const box = 'w-14 h-9 shrink-0 text-copper';
  const bar = (x: number, y: number, w: number, h: number, o = 1) => <rect key={`${x}-${y}`} x={x} y={y} width={w} height={h} rx={1.5} fill="currentColor" opacity={o} />;
  const body = {
    numbers: [bar(2, 4, 15, 12, 0.25), bar(20, 4, 15, 12, 0.25), bar(38, 4, 15, 12, 0.25), bar(5, 8, 9, 4), bar(23, 8, 7, 4), bar(41, 8, 10, 4), bar(2, 20, 51, 3, 0.35), bar(2, 26, 36, 3, 0.35)],
    bars: [bar(2, 3, 46, 5), bar(2, 11, 33, 5, 0.8), bar(2, 19, 22, 5, 0.6), bar(2, 27, 12, 5, 0.45)],
    funnel: [bar(2, 3, 52, 5), bar(7, 11, 42, 5, 0.8), bar(13, 19, 30, 5, 0.6), bar(19, 27, 18, 5, 0.45)],
    trend: [bar(3, 20, 5, 12, 0.6), bar(11, 12, 5, 20, 0.8), bar(19, 16, 5, 16, 0.6), bar(27, 6, 5, 26), bar(35, 14, 5, 18, 0.7), bar(43, 9, 5, 23, 0.8)],
    table: [bar(2, 3, 52, 4, 0.6), ...[10, 17, 24, 31].map((y) => bar(2, y, 52, 2.5, 0.25))],
    report: [bar(2, 3, 16, 9), bar(21, 3, 33, 9, 0.25), ...[16, 23, 30].flatMap((y) => [bar(2, y, 12, 3, 0.6), bar(17, y, 8, 3, 0.35), bar(28, y, 26, 3, 0.25)])],
    journey: [bar(2, 5, 14, 8), bar(2, 21, 14, 8, 0.6), bar(24, 2, 30, 5, 0.6), bar(24, 10, 22, 5, 0.45), bar(24, 20, 26, 5, 0.6), bar(24, 28, 14, 5, 0.45)],
  }[kind];
  return <svg viewBox="0 0 56 36" className={box} aria-hidden="true"><rect x={0} y={0} width={56} height={36} rx={5} fill="currentColor" opacity={0.06} />{body}</svg>;
}

/**
 * The blocks to tick. A dashboard of one type lists that type's blocks; a mixed
 * one lists every type's, under its name. A report the person may not see is left out.
 */
export function BlockPicker({ type, selected, onToggle, available, full }: {
  type: DashType; selected: Set<BlockKey>; onToggle: (k: BlockKey) => void; available: (b: BlockDef) => boolean; full?: boolean;
}) {
  const { isAr, t } = useT();
  const segments = SEGMENTS.filter((s) => type === 'mixed' || s.key === type);
  return <div className="space-y-4">{segments.map((s) => {
    const blocks = BLOCKS.filter((b) => b.segment === s.key && available(b));
    if (!blocks.length) return null;
    return <section key={s.key} className="space-y-2">
      {type === 'mixed' && <h4 className="text-xs font-bold text-charcoal/70">{isAr ? s.ar : s.en}</h4>}
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{blocks.map((b) => {
        const on = selected.has(b.key);
        return <button key={b.key} type="button" role="checkbox" aria-checked={on} disabled={!on && full} onClick={() => onToggle(b.key)}
          className={`flex items-start gap-3 rounded-xl border p-2.5 text-start transition disabled:opacity-40 ${on ? 'border-copper bg-copper/5 ring-1 ring-copper/40' : 'border-sand bg-white hover:border-copper/40'}`}>
          <BlockSketch kind={b.sketch} />
          <span className="min-w-0 flex-1"><b className="block text-sm text-chocolate">{isAr ? b.ar : b.en}</b>
            <span className="block text-[11px] leading-snug text-charcoal/60">{isAr ? b.aboutAr : b.aboutEn}</span></span>
          <span className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md border ${on ? 'border-copper bg-copper text-white' : 'border-sand'}`}>{on && <Check size={13} />}</span>
        </button>;
      })}</div>
    </section>;
  })}
    {full && <p className="text-xs text-charcoal/55">{t('A dashboard holds up to 24 blocks.', 'اللوحة تتسع لـ ٢٤ بطاقة كحد أقصى.')}</p>}
  </div>;
}

// one request per page load for the campaigns a marketing dashboard can follow
let campaignsOnce: Promise<AdCampaign[]> | null = null;
export function useAdCampaigns(api: DashboardsApi, enabled: boolean) {
  const [list, setList] = useState<AdCampaign[] | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    campaignsOnce ??= api.adCampaigns().catch((e) => { campaignsOnce = null; throw e; });
    campaignsOnce.then((l) => { if (live) setList(l); }, () => { if (live) setList([]); });
    return () => { live = false; };
  }, [api, enabled]);
  return list;
}

const PERIODS: { key: PresetPeriod; en: string; ar: string }[] = [
  { key: 'today', en: 'Today', ar: 'اليوم' }, { key: '7d', en: '7 days', ar: '٧ أيام' }, { key: '30d', en: '30 days', ar: '٣٠ يوماً' }, { key: '90d', en: '90 days', ar: '٩٠ يوماً' },
];

function PeriodChoice({ value, onChange }: { value: TabPeriod; onChange: (p: TabPeriod) => void }) {
  const { isAr, t } = useT();
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(() => periodDays(value).from);
  const [to, setTo] = useState(() => periodDays(value).to);
  const [error, setError] = useState('');
  const apply = () => {
    const p = rangePeriod(from, to);
    if (!p) { setError(from > to ? t('The start must be on or before the end.', 'يجب أن تكون البداية قبل النهاية أو في يومها.') : t(`Choose both days, at most ${MAX_RANGE_DAYS} days apart.`, `اختر اليومين، وبينهما ${MAX_RANGE_DAYS} يوم كحد أقصى.`)); return; }
    onChange(p); setOpen(false);
  };
  return <span className="flex flex-wrap items-center gap-1.5">
    {PERIODS.map((p) => <button key={p.key} type="button" className={chip(value === p.key)} onClick={() => { onChange(p.key); setOpen(false); }}>{isAr ? p.ar : p.en}</button>)}
    <button type="button" aria-expanded={open} className={chip(value.startsWith('range:'))} onClick={() => { const d = periodDays(value); setFrom(d.from); setTo(d.to); setError(''); setOpen((v) => !v); }}>
      {value.startsWith('range:') ? <span dir="ltr">{periodDays(value).from} → {periodDays(value).to}</span> : t('Dates…', 'تواريخ…')}</button>
    {open && <span className="flex flex-wrap items-center gap-1.5 basis-full">
      <input type="date" aria-label={t('From', 'من')} className="form-input w-auto text-xs" value={from} max={to || undefined} onChange={(e) => { setFrom(e.target.value); setError(''); }} />
      <span className="text-charcoal/50">→</span>
      <input type="date" aria-label={t('To (included)', 'إلى (شامل)')} className="form-input w-auto text-xs" value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); setError(''); }} />
      <button type="button" className="rounded-lg px-3 py-1 bg-copper text-white text-xs font-semibold" onClick={apply}>{t('Apply', 'تطبيق')}</button>
      {error && <span role="alert" className="text-xs text-red-700">{error}</span>}
    </span>}
  </span>;
}

/**
 * The filters, in plain words. Only `filters` are asked; `layout` 'form' puts
 * each on its own line with its question (creating a dashboard), 'bar' keeps
 * them short (above a dashboard).
 */
export function SettingsForm({ settings, onChange, filters, options, campaigns, layout = 'bar' }: {
  settings: DashSettings; onChange: (s: DashSettings) => void; filters: Filter[]; options: DashboardOptions | null; campaigns: AdCampaign[] | null; layout?: 'form' | 'bar';
}) {
  const { isAr, t } = useT();
  const set = (patch: Partial<DashSettings>) => onChange({ ...settings, ...patch });
  const row = (f: Filter, question: [string, string], short: [string, string], body: JSX.Element) => <div key={f} className={layout === 'form' ? 'space-y-1.5' : 'flex flex-wrap items-center gap-1.5'}>
    <span className={layout === 'form' ? 'block text-sm font-semibold text-chocolate' : 'text-xs text-charcoal/60 min-w-[4.5rem]'}>{isAr ? (layout === 'form' ? question[1] : short[1]) : (layout === 'form' ? question[0] : short[0])}</span>{body}</div>;
  const owners = options?.owners ?? [];
  const broadcasts = options?.broadcasts ?? [];
  const pickCampaign = (id: string) => {
    const c = campaigns?.find((x) => x.meta_id === id);
    set(c ? { campaign: c.meta_id, campaign_name: c.name, campaign_tags: c.ad_tag_ids } : { campaign: null, campaign_name: null, campaign_tags: [] });
  };
  const chosen = campaigns?.find((x) => x.meta_id === settings.campaign);
  return <div className={layout === 'form' ? 'space-y-4' : 'space-y-2 text-xs'}>
    {filters.includes('period') && row('period', ['Which period?', 'أي فترة؟'], ['Period', 'الفترة'], <PeriodChoice value={dashPeriod(settings)} onChange={(p) => set({ period: p })} />)}
    {filters.includes('audience') && row('audience', ['Which clients?', 'أي عملاء؟'], ['Clients', 'العملاء'], <span className="flex flex-wrap gap-1.5">
      {(Object.keys(AUDIENCES) as Audience[]).map((a) => <button key={a} type="button" className={chip((settings.audience ?? 'active') === a)} onClick={() => set({ audience: a })}>{isAr ? AUDIENCES[a][1] : AUDIENCES[a][0]}</button>)}</span>)}
    {filters.includes('owners') && row('owners', ['Which reps? (the client’s owner)', 'أي موظفين؟ (مسؤول العميل)'], ['Reps', 'الموظفون'], <span className="flex flex-wrap gap-1.5">
      <button type="button" className={chip(!settings.owners?.length)} onClick={() => set({ owners: [] })}>{t('Everyone', 'الجميع')}</button>
      {owners.map((o) => <button key={o.id} type="button" className={chip(!!settings.owners?.includes(o.id))} onClick={() => set({ owners: toggle(settings.owners, o.id) })}>{o.name}</button>)}
      {!options && <span className="text-charcoal/50">{t('Loading…', 'جارٍ التحميل…')}</span>}</span>)}
    {filters.includes('campaign') && row('campaign', ['Which Meta campaign?', 'أي حملة في Meta؟'], ['Campaign', 'الحملة'], <span className="flex flex-wrap items-center gap-1.5">
      <select className="form-input w-auto text-xs" value={settings.campaign ?? ''} aria-label={t('Campaign', 'الحملة')} onChange={(e) => pickCampaign(e.target.value)}>
        <option value="">{t('Every campaign', 'كل الحملات')}</option>
        {settings.campaign && !chosen && <option value={settings.campaign}>{settings.campaign_name ?? settings.campaign}</option>}
        {(campaigns ?? []).map((c) => <option key={c.meta_id} value={c.meta_id}>{c.name ?? c.meta_id}{c.status === 'ACTIVE' ? '' : ` (${t('stopped', 'متوقفة')})`}</option>)}
      </select>
      {campaigns === null && <span className="text-charcoal/50">{t('Loading campaigns…', 'جارٍ تحميل الحملات…')}</span>}
      {settings.campaign && <span className="text-[11px] text-charcoal/55">{(settings.campaign_tags?.length ?? 0)
        ? t(`${settings.campaign_tags!.length} linked ads count its people`, `${settings.campaign_tags!.length} إعلانات مربوطة تحسب عملاءها`)
        : t('No ad of it is linked to a ManyChat tag yet, so its people are not counted.', 'لا إعلان منها مربوط بوسم ManyChat بعد، فلا يُحسب عملاؤها.')}</span>}</span>)}
    {filters.includes('broadcasts') && row('broadcasts', ['Which broadcasts?', 'أي بث؟'], ['Broadcasts', 'البث'], <span className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
      <button type="button" className={chip(!settings.broadcast_ids?.length)} onClick={() => set({ broadcast_ids: [] })}>{t('Every broadcast in the period', 'كل بث في الفترة')}</button>
      {broadcasts.map((b) => <button key={b.id} type="button" className={chip(!!settings.broadcast_ids?.includes(b.id))} title={b.label} onClick={() => set({ broadcast_ids: toggle(settings.broadcast_ids, b.id) })}><span dir="ltr">{b.tag}</span></button>)}
      {!options && <span className="text-charcoal/50">{t('Loading…', 'جارٍ التحميل…')}</span>}</span>)}
  </div>;
}

/**
 * Editing one card, while a dashboard is being created or on it: its name,
 * what a card block shows (measure, breakdown, view) and whether it follows the
 * dashboard's filters or its own. Changes apply when «تطبيق» is pressed.
 */
export function BlockEditor({ item, settings, options, campaigns, onApply, onClose }: {
  item: BlockItem; settings: DashSettings; options: DashboardOptions | null; campaigns: AdCampaign[] | null; onApply: (i: BlockItem) => void; onClose: () => void;
}) {
  const { isAr, t } = useT();
  const [draft, setDraft] = useState<BlockItem>(item);
  const def = blockDef(item.block);
  if (!def) return null;
  const look = blockLook(draft, def);
  const set = (patch: Partial<BlockItem>) => setDraft((d) => ({ ...d, ...patch }));
  const pair = (p: [string, string]) => (isAr ? p[1] : p[0]);
  const label = 'block text-xs font-semibold text-charcoal/70';
  return <section className="card p-4 space-y-4 border-2 border-copper/40 lg:col-span-2" aria-label={t('Edit card', 'تعديل البطاقة')}>
    <div className="flex items-center justify-between gap-2"><b className="text-chocolate">{t('Edit card', 'تعديل البطاقة')}</b>
      <button type="button" className="p-1 text-charcoal/55" aria-label={t('Close', 'إغلاق')} onClick={onClose}><X size={16} /></button></div>
    <label className="grid gap-1 max-w-md"><span className={label}>{t('Name', 'الاسم')}</span>
      <input className="form-input" maxLength={80} value={draft.title ?? ''} placeholder={isAr ? def.ar : def.en} onChange={(e) => set({ title: e.target.value || undefined })} /></label>
    {look && <div className="space-y-2">
      <span className={label}>{t('What it shows', 'ماذا تعرض')}</span>
      <div className="flex flex-wrap gap-1.5">{(Object.keys(MEASURES) as Measure[]).map((m) => <button key={m} type="button" className={chip(look.measure === m)}
        onClick={() => set({ measure: m, breakdown: undefined, view: undefined })}>{pair(MEASURES[m])}</button>)}</div>
      {BREAKDOWNS_FOR[look.measure].length > 1 && <div className="flex flex-wrap items-center gap-1.5 text-xs"><span className="text-charcoal/60">{t('By', 'حسب')}</span>
        {BREAKDOWNS_FOR[look.measure].map((b) => <button key={b} type="button" className={chip(look.breakdown === b)} onClick={() => set({ breakdown: b })}>{pair(BREAKDOWNS[b])}</button>)}</div>}
      {VIEWS_FOR[look.measure].length > 1 && <div className="flex flex-wrap items-center gap-1.5 text-xs"><span className="text-charcoal/60">{t('Show as', 'اعرض كـ')}</span>
        {VIEWS_FOR[look.measure].map((v) => <button key={v} type="button" className={chip(look.view === v)} onClick={() => set({ view: v })}>{pair(VIEWS[v])}</button>)}</div>}
    </div>}
    {def.uses.length ? <div className="space-y-2">
      <span className={label}>{t('Filters', 'الفلاتر')}</span>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={chip(!draft.settings)} onClick={() => set({ settings: undefined })}>{t('Follow the dashboard’s filters', 'تتبع فلاتر اللوحة')}</button>
        <button type="button" className={chip(!!draft.settings)} onClick={() => set({ settings: { ...blockSettings(draft, settings) } })}>{t('Its own filter', 'فلتر خاص بها')}</button>
      </div>
      {draft.settings && <SettingsForm settings={blockSettings(draft, settings)} onChange={(s) => set({ settings: s })} filters={def.uses} options={options} campaigns={campaigns} />}
    </div> : <p className="text-xs text-charcoal/55">{t('This report keeps its own filters.', 'هذا التقرير له فلاتره الخاصة.')}</p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className="rounded-xl px-4 py-2 bg-copper text-white font-semibold text-sm" onClick={() => { onApply({ ...draft, title: draft.title?.trim() || undefined }); onClose(); }}>{t('Apply', 'تطبيق')}</button>
      <button type="button" className="rounded-xl px-3 py-2 border border-sand text-sm" onClick={onClose}>{t('Cancel', 'إلغاء')}</button>
      <button type="button" className="rounded-xl px-3 py-2 text-sm text-charcoal/60 hover:text-chocolate" onClick={() => setDraft({ kind: 'block', id: item.id, block: item.block })}>{t('Back to the original', 'إرجاع الأصل')}</button>
    </div>
  </section>;
}
