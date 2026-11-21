/** The original custom-card JSON editor, presented as a current-page task. */
import { useCallback, useState } from 'react';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { TextField } from '@/components/ui/standard/Field';
import { TaskPage } from '@/components/ui/standard/TaskPage';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { userFacingMessage } from '@/components/ui/standard/UserFacingError';
import { useAppStore } from '@/stores/appStore';
import type { CardSpec, DashboardOptions, GroupKind, Measure } from '@/lib/dashboards/client';
import { BREAKDOWNS, BREAKDOWNS_FOR, GROUPS, MEASURES, VIEWS, VIEWS_FOR } from '@/lib/dashboards/labels';
import { DashboardChoice, DashboardMultiChoice } from './dashboardFields';
import { DashboardOutcome, useDashboardSession } from './DashboardSession';
import { useDashboardAuthority, useDashboardPrivate, useDashboardRead } from './dashboardPrivate';
import { useDashboardReaders } from './dashboardReaders';

export default function CardEditor({ initial, options, onSave, onCancel }: {
  initial: CardSpec; options: DashboardOptions | null; onSave: (card: CardSpec) => Promise<boolean | void>; onCancel: () => void;
}) {
  const ar = useAppStore((state) => state.language) === 'ar', t = (en: string, arabic: string) => ar ? arabic : en;
  const [card, setCard] = useDashboardPrivate<CardSpec>(`custom-card:${initial.id}`, () => initial);
  const set = (patch: Partial<CardSpec>) => setCard((old) => ({ ...old, ...patch }));
  const pair = (label: [string, string]) => ar ? label[1] : label[0];
  const [busy, setBusy] = useState(false), [saved, setSaved] = useState(false), [error, setError] = useState('');
  const scope = useDashboardAuthority(), readers = useDashboardReaders(), session = useDashboardSession();
  const read = useCallback(async () => card.group.kind === 'ads' && !card.group.in_period ? readers.links() : { links: [] }, [readers, card.group.kind, card.group.in_period]);
  const ads = useDashboardRead(`card-ads:${initial.id}:${card.group.kind}:${card.group.in_period}`, scope, read);
  const valid = !!card.title.trim() && (card.group.kind !== 'ads' || !!card.group.in_period || !!card.group.ad_tag_ids?.length || !!card.group.campaign_ids?.length);
  const save = async () => {
    if (!valid || busy || saved || session?.blocked) return;
    setBusy(true); setError('');
    try { if (await onSave({ ...card, title: card.title.trim() }) !== false) setSaved(true); }
    catch (reason) { setError(userFacingMessage(reason, t('The card could not be saved. Your choices are still here.', 'تعذّر حفظ البطاقة. اختياراتك ما زالت هنا.'))); }
    finally { setBusy(false); }
  };
  const chooseMeasure = (measure: Measure) => set({ measure, breakdown: BREAKDOWNS_FOR[measure][0], view: VIEWS_FOR[measure][0] });
  return <TaskPage title={t('Custom card', 'بطاقة مخصصة')} onClose={onCancel} closeBlocked={busy}
    primary={{ label: t('Save card', 'حفظ البطاقة'), onClick: save, busy, result: saved ? 'saved' : undefined, onResultEnd: onCancel,
      disabledReason: session?.blocked ? t('Check the previous change first.', 'تحقّق من التغيير السابق أولاً.') : !valid ? t('Add a title and choose at least one ad or campaign.', 'أضف عنواناً واختر إعلاناً أو حملة واحدة على الأقل.') : undefined }}>
    <div className="dashboard-stack"><DashboardOutcome />
      {error && <p role="alert" className="dashboard-error">{error}</p>}
      <fieldset className="dashboard-stack" disabled={busy || saved || session?.blocked}>
        <TextField label={t('Card title', 'عنوان البطاقة')} value={card.title} onChange={(title) => set({ title })} maxLength={80} required validate={(value) => value.trim() ? undefined : t('Enter a title.', 'اكتب عنواناً.')} />
        <DashboardChoice label={t('Which clients', 'أي عملاء')} options={(Object.keys(GROUPS) as GroupKind[]).map((value) => ({ value, label: pair(GROUPS[value]) }))} value={card.group.kind} onChange={(kind) => set({ group: { ...card.group, kind: kind as GroupKind } })} />
        {card.group.kind === 'new_arrivals' && <DashboardChoice label={t('First contact', 'التواصل الأول')} options={[
          { value: 'any', label: t('Any first contact', 'أي تواصل أول') }, { value: 'whatsapp', label: t('First WhatsApp', 'أول واتساب') },
          { value: 'call', label: t('First call', 'أول اتصال') }, { value: 'created', label: t('Added in the app', 'أضيف في النظام') },
        ]} value={card.group.channel ?? 'any'} onChange={(channel) => set({ group: { ...card.group, channel: channel as 'any' | 'whatsapp' | 'call' | 'created' } })} />}
        {card.group.kind === 'all' && <DashboardChoice label={t('Activity', 'النشاط')} options={[{ value: 'all', label: t('Everyone', 'الجميع') }, { value: 'active', label: t('Only clients active in the period', 'النشطون في الفترة فقط') }]} value={card.group.active ? 'active' : 'all'} onChange={(value) => set({ group: { ...card.group, active: value === 'active' ? true : undefined } })} />}
        {card.group.kind === 'ads' && <>
          <DashboardChoice label={t('Ad clients', 'عملاء الإعلانات')} options={[{ value: 'period', label: t('Everyone who came from an ad in the period', 'كل من جاء من إعلان في الفترة') }, { value: 'choose', label: t('Choose ads or campaigns', 'اختيار إعلانات أو حملات') }]} value={card.group.in_period ? 'period' : 'choose'} onChange={(value) => set({ group: { ...card.group, in_period: value === 'period' || undefined } })} />
          {!card.group.in_period && <>
            {!!ads.error && <FailureBanner message={t('Linked ads could not be loaded.', 'تعذّر تحميل الإعلانات المرتبطة.')} attempt={ads.attempt} placement="in-place" onRetry={() => ads.reload().then(() => undefined)} />}
            {ads.loading && <p role="status">{t('Loading ads…', 'جارٍ تحميل الإعلانات…')}</p>}
            {ads.data && !ads.data.links.length && <p>{t('No ads are linked yet (Marketing → campaign → Ad leads).', 'لا إعلانات مربوطة بعد (التسويق ← الحملة ← عملاء الإعلانات).')}</p>}
            <DashboardMultiChoice label={t('Campaigns', 'الحملات')} options={[...new Map((ads.data?.links ?? []).filter((ad) => ad.campaign_id).map((ad) => [ad.campaign_id as string, ad.campaign_name ?? ''])).entries()].map(([value, label]) => ({ value, label }))} value={card.group.campaign_ids ?? []} onChange={(campaign_ids) => set({ group: { ...card.group, campaign_ids } })} />
            <DashboardMultiChoice label={t('Ads', 'الإعلانات')} options={(ads.data?.links ?? []).map((ad) => ({ value: ad.id, label: `${ad.label} (${ad.contacts.toLocaleString('en-US')})` }))} value={card.group.ad_tag_ids ?? []} onChange={(ad_tag_ids) => set({ group: { ...card.group, ad_tag_ids } })} />
          </>}
        </>}
        {!!options?.owners.length && <DashboardMultiChoice label={t('Only clients owned by…', 'فقط عملاء…')} options={options.owners.map((owner) => ({ value: owner.id, label: owner.name }))} value={card.filters?.owners ?? []} emptyLabel={t('Everyone', 'الجميع')} onChange={(owners) => set({ filters: { ...card.filters, owners } })} />}
        <DashboardChoice label={t('When', 'متى')} options={[
          { value: '7d', label: t('Last 7 days', 'آخر 7 أيام') }, { value: '30d', label: t('Last 30 days', 'آخر 30 يوماً') }, { value: '90d', label: t('Last 90 days', 'آخر 90 يوماً') }, { value: 'custom', label: t('Dates…', 'تواريخ…') },
        ]} value={card.period.preset} onChange={(preset) => set({ period: { ...card.period, preset: preset as CardSpec['period']['preset'] } })} />
        {card.period.preset === 'custom' && <div className="dash-std__dates">
          <DatePicker label={t('From', 'من')} allowPast optional clearable value={card.period.from?.slice(0, 10) ?? ''} onChange={(value) => set({ period: { ...card.period, from: value ? `${value}T00:00:00+03:00` : undefined } })} />
          <DatePicker label={t('To (included)', 'إلى (شامل)')} allowPast optional clearable value={card.period.to?.slice(0, 10) ?? ''} onChange={(value) => set({ period: { ...card.period, to: value ? `${value}T23:59:59+03:00` : undefined } })} />
        </div>}
        <p className="dashboard-note">{card.group.kind === 'all' ? t('Activity in this period.', 'النشاط في هذه الفترة.') : t('Clients who joined the group in this period; their activity counts from the moment each one joined.', 'العملاء الذين انضموا للمجموعة في هذه الفترة؛ ويُحسب نشاط كل عميل من لحظة انضمامه.')}</p>
        <DashboardChoice label={t('What to see', 'ماذا تريد أن ترى')} options={(Object.keys(MEASURES) as Measure[]).map((value) => ({ value, label: pair(MEASURES[value]) }))} value={card.measure} onChange={(value) => chooseMeasure(value as Measure)} />
        {BREAKDOWNS_FOR[card.measure].length > 1 && <DashboardChoice label={t('By', 'حسب')} options={BREAKDOWNS_FOR[card.measure].map((value) => ({ value, label: pair(BREAKDOWNS[value]) }))} value={card.breakdown} onChange={(value) => set({ breakdown: value as CardSpec['breakdown'] })} />}
        {VIEWS_FOR[card.measure].length > 1 && <DashboardChoice label={t('Show as', 'اعرض كـ')} options={VIEWS_FOR[card.measure].map((value) => ({ value, label: pair(VIEWS[value]) }))} value={card.view} onChange={(value) => set({ view: value as CardSpec['view'] })} />}
      </fieldset>
    </div>
  </TaskPage>;
}
