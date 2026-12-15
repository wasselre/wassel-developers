/**
 * A project's «التسويق» tab in Projects & Inventory (docs/marketing/results.md): who markets it, the facts marketing
 * quotes, its plan, how it compares with competitors, the demand it draws and where from, its campaigns, and what they
 * led to. Everything shows here: this is the project's one page. A part's own link opens it in the Marketing workspace,
 * for someone whose role opens that part; the database answers only with the parts the person may see
 * (projects.marketing_view, then each Marketing key).
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { rowById } from '@/lib/records/largeCollections';
import { optionForValue } from '@/lib/optionLabels';
import { BarList, ColumnChart } from '@/components/ui/standard/Charts';
import { KeyFigures } from '@/components/ui/standard/KeyFigure';
import { EmptyState, FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import type { StandardLanguage } from '@/components/ui/standard/language';
import { clientName } from '@/lib/marketingClients';
import { dayWords, monthWords, moneyWords, num, roasWords, sourceLabel, spendWords, useResultsApi, valueWords, type ProjectBrief, type ProjectFacts } from '@/lib/marketingResults';
import { factLabel, factValue, orderFacts } from '@/pages/Marketing/workspace/facts';
import { ResultsTable } from '@/pages/Marketing/results/ResultsTable';
import { isNoAccess, refusal, Section, useLoad } from '@/pages/Marketing/results/shared';

/** The project's units as Projects & Inventory counts them on the same page (`inventoryTotals`), so the tab and the list agree. */
export type TabUnitCounts = { total: number; available: number; requested: number; open: number };

export function ProjectMarketingTab({ projectId, language, units }: { projectId: string; language: StandardLanguage; units?: TabUnitCounts }) {
  const api = useResultsApi();
  const lang = language === 'ar' ? 'ar' : 'en';
  const ar = lang === 'ar';
  const t = (a: string, e: string) => (ar ? a : e);
  const load = useLoad(`project-marketing|${projectId}`, () => api.projectMarketing(projectId));
  if (load.state === 'loading') return <LoadingShapes variant="cards" />;
  if (load.state === 'failed') return isNoAccess(load.error) ? <NoAccessState message={refusal(load.error, lang, ['', ''])} />
    : <FailedState message={refusal(load.error, lang, ['تعذّر تحميل تسويق المشروع.', 'The project’s marketing could not be loaded.'])} onRetry={load.reload} />;
  const m = load.value;
  if (!m.visible) return <EmptyState message={t('هذا المشروع لعميل تسويق لست مسندًا إليه.', 'This project belongs to a marketing client you are not assigned to.')} />;
  const can = m.can ?? { results: false, facts: false, plans: false, market: false, campaigns: false };
  const q = `?project=${projectId}`;
  const open = (to: string) => <Link className="standard-button standard-button--secondary" to={to}>{t('فتح في التسويق', 'Open in Marketing')}</Link>;
  const r = m.results?.last_90_days;
  const demandMonths = m.demand?.months ?? [];
  return (
    <div className="pm-marketing">
      <p className="mr-quiet">{t(`يسوّقه: ${clientName(m.client ?? undefined, ar)}`, `Marketed for: ${clientName(m.client ?? undefined, ar)}`)}</p>
      {can.facts && m.facts && <FactsSection facts={m.facts} units={units} ar={ar} aside={open(`/m/projects/${projectId}`)} />}
      {can.plans && m.read?.plan && <BriefSection title={t('الخطة التسويقية', 'Marketing plan')} brief={m.plan ?? null} ar={ar}
        empty={t('لا خطة لهذا المشروع بعد.', 'No plan for this project yet.')} aside={open(m.plan?.link ?? `/m/plans${q}`)} />}
      {can.market && m.read?.competition && <BriefSection title={t('المقارنة بالمنافسين', 'Against competitors')} brief={m.competition ?? null} ar={ar}
        empty={t('لا منافسين مسجّلين لهذا المشروع بعد.', 'No competitors recorded for this project yet.')} aside={open(m.competition?.link ?? `/m/market${q}`)} />}
      {r && <Section title={t('آخر 90 يومًا', 'The last 90 days')} aside={can.results ? open(`/m/results${q}`) : undefined}>
        <KeyFigures label={t('نتائج آخر 90 يومًا', 'Results of the last 90 days')} items={[
          { key: 'interested', label: t('مهتمون جدد', 'New interested'), value: num(r.totals.interested) },
          { key: 'bookings', label: t('حجوزات موقّعة', 'Signed reservations'), value: num(r.totals.bookings) },
          { key: 'sales', label: t('مبيعات', 'Sales'), value: num(r.totals.sales), hint: r.totals.sales ? valueWords(r.totals, r.currency, lang) : undefined },
          { key: 'spend', label: t('الإنفاق', 'Spend'), value: spendWords(r.totals, r.currency, lang), kind: 'text', hint: `${t('العائد', 'Return')}: ${roasWords(r.totals, lang)}` },
        ]} />
      </Section>}
      {m.demand && <div className="mr-columns">
        {demandMonths.length > 0 && <Section title={t('الطلب كل شهر', 'Demand each month')}>
          <ColumnChart label={t('المهتمون الجدد بالمشروع كل شهر', 'New clients interested in the project each month')} format={(v) => num(v)}
            categories={demandMonths.map((d) => ({ key: d.month, label: monthWords(d.month, lang).split(' ')[0] ?? d.month, fullLabel: monthWords(d.month, lang) }))}
            series={[{ key: 'interested', label: t('مهتمون جدد', 'New interested'), tone: 'shade' }]}
            values={Object.fromEntries(demandMonths.map((d) => [d.month, { interested: d.interested }]))} />
        </Section>}
        {m.demand.sources_90_days.length > 0 && <Section title={t('من أين جاء المهتمون (90 يومًا)', 'Where the interested came from (90 days)')}>
          <BarList label={t('مصادر المهتمين بالمشروع', 'Sources of the project’s interested clients')} format={(v) => num(v)}
            items={m.demand.sources_90_days.map((s) => ({ key: s.key, label: sourceLabel(s.key, lang), value: s.clients, tone: s.key === 'not_recorded' ? 'quiet' as const : 'shade' as const }))} />
        </Section>}
      </div>}
      {m.campaigns && <Section title={t('الحملات', 'Campaigns')} aside={can.campaigns ? open(`/m/campaigns${q}`) : undefined}>
        {m.campaigns.length === 0 ? <p className="mr-quiet">{t('لا حملات لهذا المشروع بعد.', 'No campaigns for this project yet.')}</p>
          : <ul className="mr-list">{m.campaigns.map((c) => (
            <li key={c.id}>{can.campaigns ? <Link className="mr-row" to={`/m/campaigns/${c.id}`}><span className="mr-row__main"><span className="mr-row__title">{c.name}</span>
              <span className="mr-row__sub">{[c.starts_on, c.ends_on].filter(Boolean).map((d) => dayWords(d, lang)).join(' – ') || t('بلا تاريخ', 'No dates')}{c.archived ? t(' · مؤرشفة', ' · archived') : ''}</span></span></Link>
              : <span className="mr-row"><span className="mr-row__main"><span className="mr-row__title">{c.name}</span></span></span>}</li>
          ))}</ul>}
      </Section>}
      {r && r.rows.length > 0 && <Section title={t('ما أدّت إليه كل حملة (90 يومًا)', 'What each campaign led to (90 days)')}>
        <ResultsTable rows={r.rows} group="campaign" currency={r.currency} lang={lang} />
      </Section>}
      {!r && !m.demand && !m.campaigns && !m.facts && <EmptyState message={t('دورك لا يفتح أرقام التسويق لهذا المشروع.', 'Your role does not open this project’s marketing numbers.')} />}
    </div>
  );
}

/** The facts marketing quotes, as they stand in the project now, and whether a person approved them as they stand. */
function FactsSection({ facts, units: counted, ar, aside }: { facts: ProjectFacts; units?: TabUnitCounts; ar: boolean; aside: ReactNode }) {
  const t = (a: string, e: string) => (ar ? a : e);
  const models = useAppStore((st) => st.models);
  const records = useAppStore((st) => st.records);
  const placeName = (id: unknown, model: 'cities' | 'districts') => {
    const m = models.find((x) => x.name === model);
    const row = m ? rowById(records[m.id], id) : undefined;
    const d = row?.data as Record<string, unknown> | undefined;
    const name = d && (ar ? d.name_ar ?? d.display_name ?? d.name_en : d.name_en ?? d.display_name ?? d.name_ar);
    return typeof name === 'string' && name.trim() ? name.trim() : null;
  };
  const projectFields = models.find((x) => x.name === 'all_projects')?.schema.sections.flatMap((section) => section.fields) ?? [];
  const optionWord = (key: string, v: unknown) => {
    const field = projectFields.find((f) => f.name === key);
    const opt = field ? optionForValue(field, v) : null;
    const label = opt && ((ar ? opt.label_ar : opt.label_en) || opt.label_ar);
    return label ? String(label) : null;
  };
  const keys = orderFacts(Object.keys(facts.quotable ?? {})).filter((k) => k !== 'project_name');
  // The units line counts the project's own units the way the project's list does, never the number stored on the
  // project record, which goes stale («8 available of 8» while one was requested).
  const units = counted && counted.total > 0
    ? t(`${num(counted.available)} متاحة من ${num(counted.total)}${counted.requested === 1 ? '، ووحدة واحدة عليها طلب حجز' : counted.requested ? `، و${num(counted.requested)} عليها طلب حجز` : ''}`,
      `${num(counted.available)} of ${num(counted.total)} available${counted.requested ? `; ${num(counted.requested)} reservation requested` : ''}`)
    : null;
  // Content counts a requested unit as available (_rollup_status_is, 20261007111625); say so when the numbers differ.
  const quoted = facts.counts?.available_units != null && Number.isFinite(Number(facts.counts.available_units)) ? Number(facts.counts.available_units) : null;
  const quotedNote = counted && counted.total > 0 && quoted != null && quoted !== counted.available
    ? (quoted === counted.available + counted.requested
      ? t(`يَعُدّ المحتوى الوحدات التي عليها طلب حجز ضمن المتاحة، فيذكر ${num(quoted)}.`, `Content counts units with a reservation request as available, so it says ${num(quoted)}.`)
      : t(`يذكر المحتوى أن المتاح ${num(quoted)}.`, `Content says ${num(quoted)} available.`)) : null;
  const approval = facts.approved_version == null ? t('لم يعتمدها أحد بعد.', 'Nobody has approved them yet.')
    : facts.current ? t(`معتمدة كما هي (${dayWords(facts.approved_at?.slice(0, 10) ?? null, 'ar')}).`, `Approved as they stand (${dayWords(facts.approved_at?.slice(0, 10) ?? null, 'en')}).`)
      : t('تغيّرت منذ آخر اعتماد، فراجعها قبل استعمالها في المحتوى.', 'They changed since they were last approved; check them before content uses them.');
  return <Section title={t('معلومات المشروع التسويقية', 'Marketing facts')} aside={aside}>
    <p className="mr-quiet">{approval}</p>
    {keys.length === 0 && !units ? <p className="mr-quiet">{t('لا معلومات في المشروع بعد.', 'The project has no facts yet.')}</p>
      : <dl className="pm-marketing__facts">
        {keys.map((k) => <div key={k}><dt>{factLabel(k, ar)}</dt><dd>{tabFactValue(k, facts.quotable[k], ar, placeName, optionWord)}</dd></div>)}
        {units && <div><dt>{t('الوحدات', 'Units')}</dt><dd>{units}</dd></div>}
      </dl>}
    {quotedNote && <p className="mr-quiet">{quotedNote}</p>}
  </Section>;
}

// Only a fallback for a value the project model's own options do not label (UI-1): the company's labels come first.
const STATUS_WORDS: Record<string, [string, string]> = {
  available: ['متاح للبيع', 'For sale'], available_on_map: ['متاح على الخارطة', 'For sale off-plan'], upcoming: ['يُطرح قريبًا', 'Coming soon'],
  under_construction: ['تحت الإنشاء', 'Under construction'], ready: ['جاهز', 'Ready'], sold_out: ['مباع بالكامل', 'Sold out'],
  excavation: ['أعمال الحفر', 'Excavation'], foundations: ['أعمال الأساسات', 'Foundations'], structure: ['الهيكل الإنشائي', 'Structure'],
  finishing: ['التشطيبات', 'Finishing'], facade_installation: ['تركيب الواجهات', 'Facade installation'],
};
const UNIT_WORDS: Record<string, [string, string]> = {
  apartment: ['شقق', 'Apartments'], apartments: ['شقق', 'Apartments'], villa: ['فلل', 'Villas'], villas: ['فلل', 'Villas'],
  townhouse: ['تاون هاوس', 'Townhouses'], townhouses: ['تاون هاوس', 'Townhouses'], floor: ['أدوار', 'Full floors'], floors: ['أدوار', 'Full floors'],
  duplex: ['دبلكس', 'Duplexes'], penthouse: ['بنتهاوس', 'Penthouses'], studio: ['استوديوهات', 'Studios'],
};

/** The tab's wording of a fact: places by their names, options by the project model's own labels; a record id or option key is never shown. */
function tabFactValue(key: string, value: unknown, ar: boolean, placeName: (id: unknown, model: 'cities' | 'districts') => string | null,
  optionWord: (key: string, v: unknown) => string | null): string {
  const word = (map: Record<string, [string, string]>, v: unknown) => {
    if (typeof v !== 'string' || !v.trim()) return null;
    return optionWord(key, v) ?? (map[v] ? map[v][ar ? 0 : 1] : null);
  };
  if (key === 'location' && value && typeof value === 'object' && !Array.isArray(value)) {
    const loc = value as Record<string, unknown>;
    const parts = [placeName(loc.district, 'districts'), placeName(loc.city, 'cities')].filter(Boolean);
    return parts.length ? parts.join(ar ? '، ' : ', ') : '—';
  }
  if (key === 'project_status' || key === 'construction_status') return word(STATUS_WORDS, value) ?? '—';
  if (key === 'unit_types') {
    const values = Array.isArray(value) ? value : [value];
    const words = [...new Set(values.map((v) => word(UNIT_WORDS, v)).filter(Boolean))];
    return words.length ? words.join(ar ? '، ' : ', ') : '—';
  }
  return factValue(key, value, ar);
}

/** A brief's value as its kind says (never guessed from the label); not recorded reads «—», never 0. */
function briefValue(it: ProjectBrief['items'][number], ar: boolean): string {
  const v = it.value;
  if (v == null || v === '') return '—';
  const lang = ar ? 'ar' : 'en';
  // A label that already names the riyal («السعر (ر.س)») carries the unit once (P13.S3.3); the value is the number alone.
  const unitInLabel = /ر\.س|SAR/.test(ar ? it.label_ar : it.label_en);
  let text: string;
  if (it.kind === 'money' && typeof v === 'number') text = unitInLabel ? num(v) : moneyWords(v, 'SAR', lang);
  else if (it.kind === 'percent' && typeof v === 'number') text = `${v > 0 ? '+' : ''}${num(v)}%`;
  else if (it.kind === 'period' && typeof v === 'string' && v.includes('/')) {
    const [from = null, to = null] = v.split('/');
    text = `${dayWords(from, lang)} – ${dayWords(to, lang)}`;
  } else text = typeof v === 'number' ? num(v) : v;
  return it.as_of ? `${text} (${ar ? 'في' : 'as of'} ${dayWords(it.as_of.slice(0, 10), lang)})` : text;
}

/** A short summary another Marketing area gives for the project; said plainly when there is none. */
function BriefSection({ title, brief, ar, empty, aside }: { title: string; brief: ProjectBrief | null; ar: boolean; empty: string; aside: ReactNode }) {
  if (!brief) return <Section title={title} aside={aside}><p className="mr-quiet">{empty}</p></Section>;
  const head = [ar ? brief.title_ar : brief.title_en, ar ? brief.status_ar : brief.status_en].filter(Boolean).join(' · ');
  return <Section title={title} aside={aside}>
    {head && <p className="mr-quiet">{head}</p>}
    <dl className="pm-marketing__facts">
      {brief.items.slice(0, 6).map((it) => <div key={it.label_en}><dt>{ar ? it.label_ar : it.label_en}</dt><dd>{briefValue(it, ar)}</dd></div>)}
    </dl>
  </Section>;
}
