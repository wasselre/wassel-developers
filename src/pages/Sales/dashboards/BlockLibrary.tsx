/** Reusable dashboard blocks and filters; original block keys and settings contracts remain unchanged. */
import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { TextField } from '@/components/ui/standard/Field';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { userFacingMessage } from '@/components/ui/standard/UserFacingError';
import { searchMatches } from '@/components/ui/standard/search';
import { formatDate } from '@/components/ui/standard/dates';
import { useAppStore } from '@/stores/appStore';
import type { AdCampaign, DashboardOptions, DashboardsApi, Measure } from '@/lib/dashboards/client';
import { MAX_RANGE_DAYS, periodDays, rangePeriod, type PresetPeriod, type TabPeriod } from '@/lib/dashboards/catalog';
import { BREAKDOWNS, BREAKDOWNS_FOR, MEASURES, VIEWS, VIEWS_FOR } from '@/lib/dashboards/labels';
import { AUDIENCES, BLOCKS, SEGMENTS, blockDef, blockLook, blockSettings, dashPeriod, type Audience, type BlockDef, type BlockItem, type BlockKey, type DashSettings, type DashType, type Filter, type Sketch } from '@/lib/dashboards/blocks';
import { DashboardChoice, DashboardMultiChoice } from './dashboardFields';
import { DashboardOutcome, useDashboardSession } from './DashboardSession';
import { dashboardAuthoritySnapshot, useDashboardAuthority, useDashboardPrivate } from './dashboardPrivate';
import './dashboardsStandard.css';
function useT() { const isAr = useAppStore((state) => state.language) === 'ar'; return { isAr, t: (en: string, ar: string) => isAr ? ar : en }; }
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

export function BlockPicker({ type, selected, onToggle, available, full }: {
  type: DashType; selected: Set<BlockKey>; onToggle: (key: BlockKey) => void; available: (block: BlockDef) => boolean; full: boolean;
}) {
  const { isAr, t } = useT(), [query, setQuery] = useState('');
  const all = BLOCKS.filter((block) => (type === 'mixed' || block.segment === type) && available(block));
  return <div className="dashboard-stack">
    {all.length > 7 && <TextField type="search" label={t('Find blocks', 'بحث في البطاقات')} value={query} onChange={setQuery} />}
    {SEGMENTS.filter((segment) => type === 'mixed' || segment.key === type).map((segment) => {
      const blocks = all.filter((block) => block.segment === segment.key && searchMatches(query, block.en, block.ar, block.aboutEn, block.aboutAr));
      if (!blocks.length) return null;
      return <section key={segment.key} className="dashboard-stack">
        {type === 'mixed' && <h3 className="dashboard-section-label">{isAr ? segment.ar : segment.en}</h3>}
        <div className="dashboard-block-grid">{blocks.map((block) => {
          const on = selected.has(block.key);
          return <Button key={block.key} tone="secondary" className="dashboard-block-pick" role="checkbox" aria-checked={on}
            disabled={!on && full} onClick={() => onToggle(block.key)}>
            <BlockSketch kind={block.sketch} /><span className="dashboard-block-pick__text"><strong>{isAr ? block.ar : block.en}</strong><span>{isAr ? block.aboutAr : block.aboutEn}</span></span>
            {on && <Check aria-hidden="true" />}
          </Button>;
        })}</div>
      </section>;
    })}
    {query && !all.some((block) => searchMatches(query, block.en, block.ar, block.aboutEn, block.aboutAr)) && <p>{t('No matching blocks. Try another name.', 'لا توجد بطاقات مطابقة. جرّب اسماً آخر.')}</p>}
    {full && <p className="dashboard-note">{t('A dashboard holds up to 24 blocks.', 'اللوحة تتسع لـ 24 بطاقة كحد أقصى.')}</p>}
  </div>;
}

// The original pure campaign read is shared only within the current API/authority lifetime.
const campaignsCache = new WeakMap<DashboardsApi, { scope: string; promise: Promise<AdCampaign[]> }>();
export function useAdCampaigns(api: DashboardsApi, enabled: boolean) {
  const scope = useDashboardAuthority(), [list, setList] = useState<AdCampaign[] | null>(null);
  useEffect(() => {
    if (!enabled) { setList(null); return; }
    let live = true; setList(null);
    let entry = campaignsCache.get(api);
    if (!entry || entry.scope !== scope) {
      const promise = Promise.resolve().then(() => api.adCampaigns()).catch((error) => {
        if (campaignsCache.get(api)?.promise === promise) campaignsCache.delete(api);
        throw error;
      });
      entry = { scope, promise }; campaignsCache.set(api, entry);
    }
    entry.promise.then((value) => { if (live && dashboardAuthoritySnapshot() === scope) setList(value); }, () => { if (live && dashboardAuthoritySnapshot() === scope) setList([]); });
    return () => { live = false; };
  }, [api, enabled, scope]);
  return list;
}
const PERIODS: { key: PresetPeriod; en: string; ar: string }[] = [
  { key: 'today', en: 'Today', ar: 'اليوم' }, { key: '7d', en: '7 days', ar: '7 أيام' },
  { key: '30d', en: '30 days', ar: '30 يوماً' }, { key: '90d', en: '90 days', ar: '90 يوماً' },
];
function PeriodChoice({ value, onChange }: { value: TabPeriod; onChange: (period: TabPeriod) => void }) {
  const { isAr, t } = useT(), [open, setOpen] = useState(false), [from, setFrom] = useState(() => periodDays(value).from), [to, setTo] = useState(() => periodDays(value).to), [error, setError] = useState('');
  const apply = () => {
    const period = rangePeriod(from, to);
    if (!period) { setError(from > to ? t('The start must be on or before the end.', 'يجب أن تكون البداية قبل النهاية أو في يومها.') : t(`Choose both days, at most ${MAX_RANGE_DAYS} days apart.`, `اختر اليومين، وبينهما ${MAX_RANGE_DAYS} يوم كحد أقصى.`)); return; }
    onChange(period); setOpen(false);
  };
  const days = periodDays(value);
  return <div className="dashboard-stack">
    <DashboardChoice label={t('Period', 'الفترة')} value={PERIODS.some((period) => period.key === value) ? value : 'custom'}
      options={[...PERIODS.map((period) => ({ value: period.key, label: isAr ? period.ar : period.en })), { value: 'custom', label: t('Dates…', 'تواريخ…') }]}
      onChange={(next) => { if (next === 'custom') { const current = periodDays(value); setFrom(current.from); setTo(current.to); setError(''); setOpen(true); } else { onChange(next as PresetPeriod); setOpen(false); } }} />
    {value.startsWith('range:') && <p className="dashboard-note">{formatDate(days.from, new Date(), isAr ? 'ar' : 'en')} → {formatDate(days.to, new Date(), isAr ? 'ar' : 'en')}</p>}
    {open && <div className="dashboard-stack"><span className="dash-std__dates">
      <DatePicker label={t('From', 'من')} allowPast value={from} max={to || undefined} onChange={(next) => { setFrom(next); setError(''); }} />
      <DatePicker label={t('To (included)', 'إلى (شامل)')} allowPast value={to} min={from || undefined} onChange={(next) => { setTo(next); setError(''); }} />
    </span><Button tone="secondary" onClick={apply}>{t('Apply dates', 'تطبيق التواريخ')}</Button>{error && <p role="alert" className="dashboard-error">{error}</p>}</div>}
  </div>;
}
export function SettingsForm({ settings, onChange, filters, options, campaigns, layout = 'bar' }: {
  settings: DashSettings; onChange: (settings: DashSettings) => void; filters: Filter[]; options: DashboardOptions | null; campaigns: AdCampaign[] | null; layout?: 'bar' | 'form';
}) {
  const { isAr, t } = useT(), set = (patch: Partial<DashSettings>) => onChange({ ...settings, ...patch });
  const chosen = campaigns?.find((campaign) => campaign.meta_id === settings.campaign);
  const pickCampaign = (id: string) => {
    const campaign = campaigns?.find((value) => value.meta_id === id);
    set(campaign ? { campaign: campaign.meta_id, campaign_name: campaign.name, campaign_tags: campaign.ad_tag_ids } : { campaign: null, campaign_name: null, campaign_tags: [] });
  };
  return <div className={`dashboard-stack dashboard-settings dashboard-settings--${layout}`}>
    {filters.includes('period') && <PeriodChoice value={dashPeriod(settings)} onChange={(period) => set({ period })} />}
    {filters.includes('audience') && <DashboardChoice label={t('Clients', 'العملاء')} value={settings.audience ?? 'active'} onChange={(audience) => set({ audience: audience as Audience })}
      options={(Object.keys(AUDIENCES) as Audience[]).map((audience) => ({ value: audience, label: isAr ? AUDIENCES[audience][1] : AUDIENCES[audience][0] }))} />}
    {filters.includes('owners') && <DashboardMultiChoice label={t('Reps (the client’s owner)', 'الموظفون (مسؤول العميل)')} value={settings.owners ?? []} emptyLabel={t('Everyone', 'الجميع')}
      options={(options?.owners ?? []).map((owner) => ({ value: owner.id, label: owner.name }))} onChange={(owners) => set({ owners })} />}
    {filters.includes('owners') && !options && <p className="dashboard-note">{t('Loading…', 'جارٍ التحميل…')}</p>}
    {filters.includes('campaign') && <><DashboardChoice label={t('Campaign', 'الحملة')} value={settings.campaign ?? ''} onChange={pickCampaign}
      options={[{ value: '', label: t('Every campaign', 'كل الحملات') }, ...(settings.campaign && !chosen ? [{ value: settings.campaign, label: settings.campaign_name ?? t('Saved campaign', 'الحملة المحفوظة') }] : []),
        ...(campaigns ?? []).map((campaign) => ({ value: campaign.meta_id, label: `${campaign.name ?? t('Unnamed campaign', 'حملة بلا اسم')}${campaign.status === 'ACTIVE' ? '' : ` (${t('stopped', 'متوقفة')})`}` }))]} />
      {campaigns === null && <p className="dashboard-note">{t('Loading campaigns…', 'جارٍ تحميل الحملات…')}</p>}
      {settings.campaign && <p className="dashboard-note">{settings.campaign_tags?.length ? t(`${settings.campaign_tags.length} linked ads count its people`, `${settings.campaign_tags.length} إعلانات مربوطة تحسب عملاءها`) : t('No customer has arrived from its ads yet.', 'لم يصل عميل من إعلاناتها بعد.')}</p>}</>}
  </div>;
}

/** The same original block model; editing occupies the current page and keeps the caller's private draft. */
export function BlockEditor({ item, settings, options, campaigns, onApply, onClose }: {
  item: BlockItem; settings: DashSettings; options: DashboardOptions | null; campaigns: AdCampaign[] | null;
  onApply: (item: BlockItem) => void | Promise<boolean | void>; onClose: () => void;
}) {
  const { isAr, t } = useT(), [draft, setDraft] = useDashboardPrivate<BlockItem>(`block-editor:${item.id}`, () => item), [busy, setBusy] = useState(false), [saved, setSaved] = useState(false), [error, setError] = useState('');
  const session = useDashboardSession();
  const def = blockDef(item.block), look = def ? blockLook(draft, def) : null;
  const set = (patch: Partial<BlockItem>) => setDraft((old) => ({ ...old, ...patch }));
  if (!def) return null;
  const apply = async () => {
    if (busy || saved || session?.blocked) return;
    setBusy(true); setError('');
    try {
      const applied = { ...draft, title: draft.title?.trim() || undefined };
      const result = onApply(applied);
      if (result && typeof result.then === 'function') { if (await result === false) return; setDraft(applied); setSaved(true); }
      else { setDraft(applied); onClose(); }
    } catch (reason) { setError(userFacingMessage(reason, t('The change could not be completed. Your inputs are still here.', 'تعذّر إكمال التغيير. ما كتبته ما زال هنا.'))); }
    finally { setBusy(false); }
  };
  return <TaskPage title={t('Edit card', 'تعديل البطاقة')} onClose={onClose} closeBlocked={busy}
    primary={{ label: t('Apply', 'تطبيق'), onClick: apply, busy, result: saved ? 'saved' : undefined, onResultEnd: onClose, disabledReason: session?.blocked ? t('Check the previous change first.', 'تحقّق من التغيير السابق أولاً.') : undefined }}>
    <div className="dashboard-stack"><DashboardOutcome />{error && <p className="dashboard-error" role="alert">{error}</p>}
      <fieldset className="dashboard-stack" disabled={busy || saved || session?.blocked}><TextField label={t('Name', 'الاسم')} maxLength={80} value={draft.title ?? ''} placeholder={isAr ? def.ar : def.en} onChange={(title) => set({ title: title || undefined })} />
      {look && <>
        <DashboardChoice label={t('What it shows', 'ماذا تعرض')} options={(Object.keys(MEASURES) as Measure[]).map((measure) => ({ value: measure, label: isAr ? MEASURES[measure][1] : MEASURES[measure][0] }))} value={look.measure} onChange={(measure) => set({ measure: measure as Measure, breakdown: undefined, view: undefined })} />
        {BREAKDOWNS_FOR[look.measure].length > 1 && <DashboardChoice label={t('By', 'حسب')} options={BREAKDOWNS_FOR[look.measure].map((breakdown) => ({ value: breakdown, label: isAr ? BREAKDOWNS[breakdown][1] : BREAKDOWNS[breakdown][0] }))} value={look.breakdown} onChange={(breakdown) => set({ breakdown: breakdown as BlockItem['breakdown'] })} />}
        {VIEWS_FOR[look.measure].length > 1 && <DashboardChoice label={t('Show as', 'اعرض كـ')} options={VIEWS_FOR[look.measure].map((view) => ({ value: view, label: isAr ? VIEWS[view][1] : VIEWS[view][0] }))} value={look.view} onChange={(view) => set({ view: view as BlockItem['view'] })} />}
      </>}
      {def.uses.length ? <><DashboardChoice label={t('Filters', 'الفلاتر')} value={draft.settings ? 'own' : 'follow'}
        options={[{ value: 'follow', label: t('Follow the dashboard’s filters', 'تتبع فلاتر اللوحة') }, { value: 'own', label: t('Its own filter', 'فلتر خاص بها') }]}
        onChange={(next) => set({ settings: next === 'own' ? { ...blockSettings(draft, settings) } : undefined })} />
        {draft.settings && <SettingsForm settings={blockSettings(draft, settings)} onChange={(next) => set({ settings: next })} filters={def.uses} options={options} campaigns={campaigns} />}</> : <p>{t('This report keeps its own filters.', 'هذا التقرير له فلاتره الخاصة.')}</p>}
      <Button tone="quiet" onClick={() => setDraft({ kind: 'block', id: item.id, block: item.block })}>{t('Back to the original', 'إرجاع الأصل')}</Button></fieldset>
    </div>
  </TaskPage>;
}
