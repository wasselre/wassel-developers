/**
 * /m/market/indicators: «مؤشرات الأحياء». District and city figures from government data (REGA, the Ministry of Justice,
 * GASTAT): the average price per metre, deals and rents around a competitor's project. They are public figures kept
 * once for the whole company, entered exactly as published with their source, period and link; nothing is fetched.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { ListControls } from '@/components/ui/standard/ListControls';
import { DataList, type DataColumn } from '@/components/ui/standard/DataList';
import { Overlay } from '@/components/ui/standard/Overlay';
import { Button } from '@/components/ui/standard/Button';
import { FormRow, TextField } from '@/components/ui/standard/Field';
import { SelectField } from '@/components/ui/standard/SelectField';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { toDateValue } from '@/components/ui/standard/dates';
import { FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { useUndoableAction } from '@/components/ui/standard/useUndoableAction';
import { searchMatches } from '@/components/ui/standard/search';
import {
  MEASURES, MEASURE_KEYS, day, marketApi, measureValue, readPastedRows, refusal, say,
  type IndicatorList, type IndicatorPlace, type IndicatorRow, type Measure, type MarketSource,
} from '@/lib/marketWatch';
import { MarketingPageHead } from '../MarketingPageHead';
import { isNoAccess, sourceName, useSources, useText } from './shared';
import './market.css';

type Row = IndicatorPlace & { id: string; [key: string]: unknown };
const SHOWN: Measure[] = ['sale_price_per_metre', 'deals_count', 'rent_average', 'price_index'];

export function IndicatorsPage() {
  const { ar, t, language } = useText();
  const { sources } = useSources();
  const [data, setData] = useState<IndicatorList | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [search, setSearch] = useState('');
  const [place, setPlace] = useState<IndicatorPlace | null>(null);
  const [adding, setAdding] = useState<'one' | 'paste' | null>(null);

  const load = useCallback(async () => {
    setFailed(null);
    try { setData(await marketApi.indicators(null, null)); } catch (e) { setFailed(e); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const rows = useMemo(() => (data?.places ?? [])
    .map((p) => ({ ...p, id: `${p.city}|${p.district ?? ''}` }) as Row)
    .filter((p) => !search.trim() || searchMatches(search, p.city, p.district ?? undefined)), [data, search]);

  const latestPeriod = (p: IndicatorPlace) => Object.values(p.latest).reduce<string | null>((m, x) => (x && (!m || x.period_end > m) ? x.period_end : m), null);
  const columns: DataColumn<Row>[] = [
    { key: 'place', label: t('الحي', 'District'), kind: 'text', primary: true, phone: 'title',
      value: (p) => (p.district ? `${p.district}${ar ? '، ' : ', '}${p.city}` : `${p.city} ${t('(المدينة كلها)', '(whole city)')}`) },
    ...SHOWN.map((m) => ({
      key: m, label: say(MEASURES[m], ar), kind: (m === 'deals_count' || m === 'price_index' ? 'number' : 'money') as 'number' | 'money', phone: 'fact' as const,
      value: (p: Row) => p.latest[m]?.value ?? null,
      render: (p: Row) => { const x = p.latest[m]; return x ? measureValue(m, x.value, language) : <span className="mk-sub">—</span>; },
    })),
    { key: 'period', label: t('أحدث فترة', 'Latest period'), kind: 'date', phone: 'fact', value: (p) => latestPeriod(p), render: (p) => day(latestPeriod(p), language) },
  ];

  const can = data?.can;
  const addReason = !can ? t('جارٍ التحميل…', 'Loading…') : !can.indicators_add ? t('يحتاج صلاحية «إدخال مؤشرات الأحياء».', 'Needs the Enter district figures permission.') : undefined;
  const head = (
    <MarketingPageHead title={t('مؤشرات الأحياء', 'District figures')}
      help={<>
        <p>{t('أرقام عامة من الجهات الحكومية: متوسط سعر المتر وعدد الصفقات والإيجارات لكل حي. تظهر في ملف المنافس بجانب أسعار مشاريعه.',
          'Public figures from government bodies: the average price per metre, deals and rents for each district. They show in a competitor’s file beside its projects’ prices.')}</p>
        <p>{t('تُدخل كما نُشرت دون تعديل، مع مصدرها وفترتها ورابطها، وتُنسب لجهتها. لا تُستعمل بيانات منصات تمنع شروطها مشاركتها.',
          'They are entered exactly as published, with their source, period and link, and credited to their publisher. Data whose terms forbid sharing is never used.')}</p>
      </>}
      primary={{ label: t('إضافة مؤشر', 'Add a figure'), onClick: () => setAdding('one'), disabledReason: addReason }}
      secondary={{ label: t('لصق صفوف ملف', 'Paste file rows'), onClick: () => setAdding('paste'), disabledReason: addReason }} />
  );

  if (failed) {
    return <div className="mw-page mk-page">{head}{isNoAccess(failed)
      ? <NoAccessState message={t('لا تملك صلاحية عرض مؤشرات الأحياء.', 'You may not see district figures.')} />
      : <FailedState message={t('تعذّر تحميل المؤشرات.', 'The figures could not be loaded.')} onRetry={() => void load()} />}</div>;
  }
  if (!data) return <div className="mw-page mk-page">{head}<LoadingShapes variant="list" label={t('جارٍ تحميل المؤشرات…', 'Loading figures…')} /></div>;

  return (
    <div className="mw-page mk-page">
      {head}
      <ListControls search={search} onSearchChange={setSearch} searchPlaceholder={t('ابحث بالمدينة أو الحي', 'Search by city or district')}
        quickFilters={[]} activeFilters={[]} onActiveFiltersChange={() => undefined} resultCount={rows.length} onClearFilters={() => setSearch('')} />
      <DataList rows={rows} columns={columns} onOpen={(p) => setPlace(p)} openCue filtered={Boolean(search)} keepPlace="market-indicators" totalShownElsewhere
        empty={{ text: t('لا مؤشرات بعد. أضف متوسط سعر المتر لأحياء مشاريعك من منصة المؤشرات العقارية، أو الصق صفوف ملف حكومي.',
          'No figures yet. Add the average price per metre for your projects’ districts from the Real Estate Indicators platform, or paste a government file’s rows.') }} />
      {place && <PlaceDialog place={place} canEdit={Boolean(can?.indicators_add)} sources={sources} onClose={() => setPlace(null)} onChanged={() => void load()} />}
      {adding && <AddFiguresDialog mode={adding} sources={sources} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); void load(); }} />}
    </div>
  );
}

function PlaceDialog({ place, canEdit, sources, onClose, onChanged }: {
  place: IndicatorPlace; canEdit: boolean; sources: MarketSource[] | null; onClose: () => void; onChanged: () => void;
}) {
  const { ar, t, language } = useText();
  const { run: runUndoable } = useUndoableAction();
  const [rows, setRows] = useState<IndicatorRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const load = useCallback(async () => {
    setFailed(false);
    try { setRows((await marketApi.indicators(place.city, place.district)).rows); } catch { setFailed(true); }
  }, [place.city, place.district]);
  useEffect(() => { void load(); }, [load]);

  async function remove(r: IndicatorRow, batch: boolean) {
    setError('');
    try {
      await runUndoable({
        action: async () => { await marketApi.removeIndicators(r.id, batch, true); await load(); onChanged(); },
        undo: async () => { await marketApi.removeIndicators(r.id, batch, false); await load(); onChanged(); },
        message: batch ? t('حُذف كل ما لُصق معه', 'The whole batch was removed') : t('حُذف المؤشر', 'Figure removed'),
      });
    } catch (e) { setError(refusal(e, ar, ['تعذّر الحذف. حاول مرة أخرى.', 'It could not be removed. Try again.'])); setAttempt((n) => n + 1); }
  }

  const name = place.district ? `${place.district}${ar ? '، ' : ', '}${place.city}` : place.city;
  return (
    <Overlay open onClose={onClose} title={name} size="wide" secondary={{ label: t('إغلاق', 'Close'), onClick: onClose }}>
      {error && <FailureBanner message={error} attempt={attempt} onClose={() => setError('')} />}
      {failed ? <FailedState message={t('تعذّر تحميل المؤشرات.', 'The figures could not be loaded.')} onRetry={() => void load()} />
        : !rows ? <LoadingShapes variant="list" rows={3} />
          : rows.length === 0 ? <p className="mk-note">{t('لا مؤشرات لهذا المكان.', 'No figures for this place.')}</p>
            : <ul className="mk-timeline">{rows.map((r) => (
                <li key={r.id}>
                  <div className="mk-timeline__head">
                    <strong>{say(MEASURES[r.measure], ar)}</strong>
                    <span>{measureValue(r.measure, r.value, language)}</span>
                    {r.property_type && <span className="mk-sub">{r.property_type}</span>}
                  </div>
                  <div className="mk-timeline__foot">
                    <span>
                      {day(r.period_start, language)} – {day(r.period_end, language)} ·{' '}
                      {r.source_url
                        ? <a className="standard-link mk-out" href={r.source_url} target="_blank" rel="noreferrer noopener">{sourceName(sources, r.source_key, ar)} <ExternalLink size={14} aria-hidden /></a>
                        : sourceName(sources, r.source_key, ar)}
                    </span>
                    {canEdit && (
                      <span className="mk-chips">
                        <Button tone="quiet" onClick={() => void remove(r, false)}>{t('حذف', 'Remove')}</Button>
                        {r.batch_id && <Button tone="quiet" onClick={() => void remove(r, true)}>{t('حذف دفعته كلها', 'Remove its whole batch')}</Button>}
                      </span>
                    )}
                  </div>
                </li>
              ))}</ul>}
    </Overlay>
  );
}

function AddFiguresDialog({ mode, sources, onClose, onSaved }: { mode: 'one' | 'paste'; sources: MarketSource[] | null; onClose: () => void; onSaved: () => void }) {
  const { ar, t } = useText();
  const today = toDateValue(new Date());
  const usable = (sources ?? []).filter((s) => s.in_use && s.covers.includes('indicator') && (mode === 'one' || s.access === 'open_data'));
  const [sourceKey, setSourceKey] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [city, setCity] = useState('');
  const [district, setDistrict] = useState('');
  const [propertyType, setPropertyType] = useState('');
  const [measure, setMeasure] = useState<Measure>('sale_price_per_metre');
  const [value, setValue] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const source = usable.find((s) => s.key === sourceKey) ?? null;
  const read = useMemo(() => (mode === 'paste' ? readPastedRows(pasted, ar) : null), [mode, pasted, ar]);

  async function save() {
    if (!source) { setError(t('اختر مصدر المؤشرات.', 'Choose where the figures come from.')); return; }
    if (source.access === 'manual' && !sourceUrl.trim()) { setError(t('أضف رابط الصفحة التي ظهر فيها الرقم.', 'Add the link to the page that shows the figure.')); return; }
    let rows;
    if (mode === 'paste') {
      if (!read || read.rows.length === 0) { setError(t('الصق صفوف الملف أولًا.', 'Paste the file’s rows first.')); return; }
      if (read.problems.length > 0) { setError(t('صحّح الصفوف المذكورة أولًا؛ لا يُحفظ شيء حتى تُقرأ كلها.', 'Fix the rows named first; nothing is saved until they all read.')); return; }
      rows = read.rows;
    } else {
      const v = value.replace(/[,\s]/g, '');
      if (!city.trim() || !/^\d+(\.\d+)?$/.test(v) || !start) { setError(t('اكتب المدينة والقيمة وبداية الفترة.', 'Write the city, the value and the period start.')); return; }
      rows = [{ city, district: district || null, property_type: propertyType || null, measure, value: v, period_start: start, period_end: end || start }];
    }
    setBusy(true); setError('');
    try { await marketApi.addIndicators(rows, source.key, sourceUrl || null); onSaved(); }
    catch (e) { setError(refusal(e, ar, ['تعذّر حفظ المؤشرات. حاول مرة أخرى.', 'The figures could not be saved. Try again.'])); }
    finally { setBusy(false); }
  }

  return (
    <Overlay open onClose={onClose} title={mode === 'one' ? t('إضافة مؤشر', 'Add a figure') : t('لصق صفوف ملف حكومي', 'Paste a government file’s rows')}
      primary={{ label: mode === 'paste' && read?.rows.length ? t(`حفظ الصفوف (${read.rows.length})`, `Save ${read.rows.length} rows`) : t('حفظ', 'Save'), onClick: save, busy,
        disabledReason: sources ? undefined : t('جارٍ تحميل المصادر…', 'Loading the sources…') }}
      secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose }}>
      <SelectField label={t('المصدر', 'Source')} value={sourceKey} onChange={setSourceKey}
        options={[{ value: '', label: t('اختر المصدر', 'Choose the source') }, ...usable.map((s) => ({ value: s.key, label: ar ? s.name_ar : s.name_en }))]} />
      {source && (
        <p className="mk-source-how">{ar ? source.how_ar : source.how_en}{' '}
          {source.url && <a className="standard-link mk-out" href={source.url} target="_blank" rel="noreferrer noopener">{t('افتح المصدر', 'Open the source')} <ExternalLink size={14} aria-hidden /></a>}</p>
      )}
      <TextField label={t('رابط الصفحة أو الملف', 'Page or file link')} value={sourceUrl} onChange={setSourceUrl} dir="ltr" type="url" placeholder="https://"
        optional={source ? source.access !== 'manual' : false} />
      {mode === 'one' ? (
        <>
          <FormRow>
            <TextField label={t('المدينة', 'City')} value={city} onChange={setCity} maxLength={80} />
            <TextField label={t('الحي', 'District')} value={district} onChange={setDistrict} maxLength={80} optional hint={t('اتركه فارغًا لرقم المدينة كلها.', 'Leave it empty for a whole-city figure.')} />
          </FormRow>
          <FormRow>
            <SelectField label={t('المقياس', 'Measure')} value={measure} onChange={(v) => setMeasure(v as Measure)}
              options={MEASURE_KEYS.map((m) => ({ value: m, label: say(MEASURES[m], ar) }))} />
            <TextField label={t('القيمة كما نُشرت', 'Value as published')} value={value} onChange={setValue} inputMode="decimal" dir="ltr" />
          </FormRow>
          <TextField label={t('نوع العقار', 'Property type')} value={propertyType} onChange={setPropertyType} maxLength={60} optional placeholder={t('مثل: شقة سكنية', 'Such as residential flat')} />
          <FormRow>
            <DatePicker label={t('بداية الفترة', 'Period start')} value={start} onChange={setStart} max={today} past />
            <DatePicker label={t('نهاية الفترة', 'Period end')} value={end} onChange={setEnd} min={start || undefined} optional clearable />
          </FormRow>
        </>
      ) : (
        <>
          <TextField label={t('صفوف الملف', 'The file’s rows')} value={pasted} onChange={setPasted} textarea rows={8} dir="auto"
            hint={t('صف لكل سطر، والأعمدة بالترتيب: المدينة، الحي، نوع العقار، المقياس، القيمة، بداية الفترة، نهايتها. التواريخ بصيغة 2026-01-31. المقاييس: سعر المتر، عدد الصفقات، قيمة الصفقات، متوسط الإيجار، الرقم القياسي.',
              'One row per line, columns in order: city, district, property type, measure, value, period start, period end. Dates like 2026-01-31. Measures: price per metre, deal count, deal value, rent, index.')} />
          {read && read.rows.length > 0 && read.problems.length === 0 && <p className="mk-note" role="status">{t(`عدد الصفوف المقروءة: ${read.rows.length}.`, `${read.rows.length} rows read.`)}</p>}
          {read && read.problems.length > 0 && (
            <ul className="mk-problems" aria-label={t('صفوف لم تُقرأ', 'Rows that did not read')}>
              {read.problems.slice(0, 10).map((p) => <li key={p.line}>{t(`السطر ${p.line}: ${p.text}`, `Line ${p.line}: ${p.text}`)}</li>)}
              {read.problems.length > 10 && <li>{t(`و${read.problems.length - 10} غيرها`, `and ${read.problems.length - 10} more`)}</li>}
            </ul>
          )}
        </>
      )}
      <p className="mk-note">{t('تُحفظ المؤشرات كما نُشرت دون تقريب أو تعديل، وتُنسب لجهتها.', 'Figures are kept exactly as published, unrounded and unchanged, and credited to their publisher.')}</p>
      {error && <p className="mk-error" role="alert">{error}</p>}
    </Overlay>
  );
}
