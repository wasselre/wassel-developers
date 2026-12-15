/**
 * /m/market/competitors/:competitorId: one competitor's file (P13.K1). Its projects with the latest price seen, the
 * district's price per metre from government data and our projects each competes with; everything recorded about it
 * over time, newest first; and the open opportunities the agent found in it.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { RecordLayout } from '@/components/ui/standard/RecordLayout';
import { KeyFigures } from '@/components/ui/standard/KeyFigure';
import { ActionsMenu } from '@/components/ui/standard/ActionsMenu';
import { Button } from '@/components/ui/standard/Button';
import { FilterChip, StatusChip } from '@/components/ui/standard/Chips';
import { LineChart } from '@/components/ui/standard/Charts';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { useUndoableAction } from '@/components/ui/standard/useUndoableAction';
import { moneyRounded } from '@/components/ui/standard/format';
import { clientName, useMarketingClient } from '@/lib/marketingClients';
import {
  ACTIONS, CHANNELS, COMPETITOR_KINDS, OBSERVATION_KINDS, STAGES, competitorName, day, marketApi, opportunityHeadline, priceText,
  refusal, say, type CompetitorFile, type CompetitorProject, type Observation, type ObservationKind,
} from '@/lib/marketWatch';
import { MarketingPageHead } from '../MarketingPageHead';
import { CompetitorDialog, ObservationDialog, PLATFORMS, ProjectDialog } from './forms';
import { BackLink, isNoAccess, sourceName, useMarketHref, useSources, useText } from './shared';
import './market.css';

type Dialog = { kind: 'competitor' } | { kind: 'project'; project?: CompetitorProject } | { kind: 'observation'; initial?: ObservationKind };

export function CompetitorFilePage() {
  const { competitorId = '' } = useParams();
  return <CompetitorFile key={competitorId} id={competitorId} />;
}

function CompetitorFile({ id }: { id: string }) {
  const { ar, t, language } = useText();
  const navigate = useNavigate();
  const href = useMarketHref();
  const { clients } = useMarketingClient();
  const { sources } = useSources();
  const { run: runUndoable } = useUndoableAction();
  const [file, setFile] = useState<CompetitorFile | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [actionError, setActionErrorText] = useState('');
  const [attempt, setAttempt] = useState(0);
  const setActionError = (text: string) => { setActionErrorText(text); if (text) setAttempt((n) => n + 1); };
  const [kinds, setKinds] = useState<ObservationKind[]>([]);
  const [shown, setShown] = useState(30);

  const load = useCallback(async () => {
    setFailed(null);
    try { setFile(await marketApi.competitorFile(id)); } catch (e) { setFailed(e); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  const observations = useMemo(() => (file?.observation_list ?? []).filter((o) => kinds.length === 0 || kinds.includes(o.kind)), [file, kinds]);
  const back = <BackLink to="/m/market" label={t('المنافسون', 'Competitors')} />;

  if (failed) {
    return <div className="mw-page mk-page"><MarketingPageHead title={t('ملف المنافس', 'Competitor file')} back={back} />{isNoAccess(failed)
      ? <NoAccessState message={t('لا تملك صلاحية عرض هذا المنافس.', 'You may not see this competitor.')} />
      : <FailedState message={refusal(failed, ar, ['تعذّر تحميل ملف المنافس.', 'The competitor file could not be loaded.'])} onRetry={() => void load()} />}</div>;
  }
  if (!file) return <div className="mw-page mk-page"><MarketingPageHead title={t('ملف المنافس', 'Competitor file')} back={back} /><LoadingShapes variant="record" /></div>;

  const can = file.can;
  const archived = Boolean(file.archived_at);
  const name = competitorName(file, ar);
  const client = clients.length > 1 ? clients.find((c) => c.id === file.client_id) : null;

  async function archive(next: boolean) {
    setActionError('');
    try {
      await runUndoable({
        action: async () => { await marketApi.archiveCompetitor(id, next); await load(); },
        undo: async () => { await marketApi.archiveCompetitor(id, !next); await load(); },
        message: next ? t(`أُرشف ${name}`, `${name} archived`) : t(`أُعيد ${name}`, `${name} restored`),
      });
    } catch (e) { setActionError(refusal(e, ar, ['تعذّر الحفظ. حاول مرة أخرى.', 'It could not be saved. Try again.'])); }
  }
  async function archiveProject(p: CompetitorProject, next: boolean) {
    setActionError('');
    const body = { id: p.id, competitor_id: id, name: p.name, city: p.city, district: p.district, unit_types: p.unit_types, stage: p.stage,
      licence: p.licence, url: p.url, our_project_ids: p.our_projects.map((o) => o.id), note: p.note };
    try {
      await runUndoable({
        action: async () => { await marketApi.saveProject({ ...body, archived: next }); await load(); },
        undo: async () => { await marketApi.saveProject({ ...body, archived: !next }); await load(); },
        message: next ? t(`أُرشف مشروع ${p.name}`, `${p.name} archived`) : t(`أُعيد مشروع ${p.name}`, `${p.name} restored`),
      });
    } catch (e) { setActionError(refusal(e, ar, ['تعذّر الحفظ. حاول مرة أخرى.', 'It could not be saved. Try again.'])); }
  }
  async function removeObservation(o: Observation) {
    setActionError('');
    try {
      await runUndoable({
        action: async () => { await marketApi.removeObservation(o.id, true); await load(); },
        undo: async () => { await marketApi.removeObservation(o.id, false); await load(); },
        message: t('حُذف الرصد', 'Record removed'),
      });
    } catch (e) { setActionError(refusal(e, ar, ['تعذّر الحذف. حاول مرة أخرى.', 'It could not be removed. Try again.'])); }
  }

  const recordReason = !can.observations_add ? t('التسجيل يحتاج صلاحية «تسجيل ما يفعله المنافسون».', 'Recording needs the Record what competitors do permission.')
    : archived ? t('أعد المنافس من الأرشيف أولًا.', 'Bring the competitor back first.') : undefined;
  const manageReason = !can.competitors_manage ? t('يحتاج صلاحية «إضافة المنافسين ومشاريعهم».', 'Needs the Add competitors permission.') : undefined;
  const projects = file.project_list;

  const head = (
    <MarketingPageHead title={name} back={back} kind={t('منافس', 'Competitor')}
      tags={[{ key: 'kind', label: say(COMPETITOR_KINDS[file.kind], ar) }, ...(archived ? [{ key: 'archived', label: t('مؤرشف', 'Archived') }] : []),
        ...(client ? [{ key: 'client', label: clientName(client, ar) }] : [])]}
      primary={{ label: t('سجّل ما رأيته', 'Record what you saw'), onClick: () => setDialog({ kind: 'observation' }), disabledReason: recordReason }}
      menu={[
        { key: 'project', label: t('إضافة مشروع', 'Add project'), onClick: () => setDialog({ kind: 'project' }),
          disabledReason: manageReason ?? (archived ? t('أعد المنافس من الأرشيف أولًا.', 'Bring the competitor back first.') : undefined) },
        { key: 'edit', label: t('تعديل البيانات', 'Edit details'), onClick: () => setDialog({ kind: 'competitor' }), disabledReason: manageReason },
        { key: 'archive', label: archived ? t('إخراجه من الأرشيف', 'Bring back') : t('أرشفة المنافس', 'Archive'), onClick: () => void archive(!archived), disabledReason: manageReason },
        { key: 'sources', label: t('المصادر المعتمدة', 'Approved sources'), onClick: () => navigate(href('/m/market/sources')) },
      ]}
      help={t('كل ما في الملف سجّله أحد الفريق من مصدر عام مع رابطه. يقرأ وكيل السوق الذكي الملف بعد كل رصد ويضيف الفرص.',
        'Everything here was recorded by someone on the team from a public source, with its link. The agent reads the file after each record and adds opportunities.')} />
  );

  const figures = (
    <KeyFigures label={t('ملخص المنافس', 'Competitor figures')} items={[
      { key: 'projects', label: t('المشاريع', 'Projects'), value: file.projects },
      { key: 'observations', label: t('ما رُصد في آخر 30 يومًا', 'Records in 30 days'), value: file.observations_30 },
      { key: 'ads', label: t('إعلانات آخر 30 يومًا', 'Ads in 30 days'), value: file.ads_30 },
      { key: 'price', label: t('أقل سعر رُصد', 'Lowest price seen'), value: file.price_from == null ? undefined : moneyRounded(file.price_from, language),
        hint: file.price_from == null ? t('لم يُسجَّل سعر', 'No price recorded') : undefined },
    ]} />
  );

  const main = (
    <>
      <section className="mk-section" aria-labelledby="mk-projects">
        <div className="mk-section__head"><h2 id="mk-projects">{t('مشاريعه', 'Its projects')}</h2>
          {projects.length > 0 && can.competitors_manage && !archived && (
            <Button tone="quiet" onClick={() => setDialog({ kind: 'project' })}>{t('إضافة مشروع', 'Add project')}</Button>
          )}
        </div>
        {projects.length === 0
          ? <EmptyLine message={t('لا مشاريع مسجّلة لهذا المنافس.', 'No projects recorded for this competitor.')}
              action={can.competitors_manage && !archived ? { label: t('إضافة مشروع', 'Add project'), onClick: () => setDialog({ kind: 'project' }) } : undefined} />
          : <ul className="mk-cards">{projects.map((p) => (
              <li key={p.id} className={`mk-card${p.archived_at ? ' mk-card--quiet' : ''}`}>
                <div className="mk-card__top">
                  <div>
                    <h3 className="mk-card__title"><bdi>{p.name}</bdi></h3>
                    <span className="mk-sub">{[p.district, p.city].filter(Boolean).join(ar ? '، ' : ', ') || t('المكان غير مسجّل', 'Place not recorded')}</span>
                  </div>
                  <div className="mk-chips">
                    {p.stage && <StatusChip>{say(STAGES[p.stage], ar)}</StatusChip>}
                    {p.archived_at && <StatusChip>{t('مؤرشف', 'Archived')}</StatusChip>}
                    {can.competitors_manage && (
                      <ActionsMenu compact label={t(`إجراءات مشروع ${p.name}`, `Actions for ${p.name}`)} items={[
                        { key: 'edit', label: t('تعديل', 'Edit'), onClick: () => setDialog({ kind: 'project', project: p }) },
                        { key: 'archive', label: p.archived_at ? t('إخراجه من الأرشيف', 'Bring back') : t('أرشفته', 'Archive'), onClick: () => void archiveProject(p, !p.archived_at) },
                      ]} />
                    )}
                  </div>
                </div>
                <dl className="mk-facts">
                  <div><dt>{t('آخر سعر رُصد', 'Latest price seen')}</dt><dd>{p.latest_price
                    ? <>{priceText(p.latest_price, language)} <span className="mk-sub">· {day(p.latest_price.observed_on, language)}</span></>
                    : t('لم يُسجَّل', 'Not recorded')}</dd></div>
                  {p.district && <div><dt>{t('متوسط سعر المتر في الحي', 'District average per m²')}</dt><dd>{p.district_price_per_metre
                    ? <>{moneyRounded(p.district_price_per_metre.value, language)} <span className="mk-sub">· {sourceName(sources, p.district_price_per_metre.source_key, ar)}، {day(p.district_price_per_metre.period_end, language)}</span></>
                    : t('لا رقم مسجّل للحي', 'No figure for the district')}</dd></div>}
                  <div><dt>{t('مشاريعنا التي ينافسها', 'Competes with our projects')}</dt><dd>{p.our_projects.length
                    ? p.our_projects.map((o) => o.name).join(ar ? '، ' : ', ')
                    : t('يُقارن بمشاريعنا في الحي نفسه', 'Compared with our projects in the same district')}</dd></div>
                  {p.unit_types.length > 0 && <div><dt>{t('الوحدات', 'Units')}</dt><dd>{p.unit_types.join(ar ? '، ' : ', ')}</dd></div>}
                  {p.licence && <div><dt>{t('ترخيص وافي', 'Wafi licence')}</dt><dd><bdi>{p.licence}</bdi></dd></div>}
                </dl>
                {p.prices.length >= 2 && (
                  <LineChart label={t(`السعر الأدنى المرصود لمشروع ${p.name}`, `Lowest price seen for ${p.name}`)} height={160}
                    format={(v) => moneyRounded(v, language)}
                    points={p.prices.map((x, i) => ({ key: `${x.observed_on}-${i}`, label: day(x.observed_on, language), value: x.price_from }))} />
                )}
                {p.url && <a className="standard-link mk-out" href={p.url} target="_blank" rel="noreferrer noopener">{t('صفحة المشروع', 'Project page')} <ExternalLink size={14} aria-hidden /></a>}
                {p.note && <p className="mk-card__body">{p.note}</p>}
              </li>
            ))}</ul>}
      </section>

      <section className="mk-section" aria-labelledby="mk-timeline">
        <div className="mk-section__head"><h2 id="mk-timeline">{t('ما رصدناه', 'What we recorded')}</h2></div>
        {file.observation_list.length > 0 && (
          <div className="mk-chips" role="group" aria-label={t('نوع الرصد', 'Kind of record')}>
            {(Object.keys(OBSERVATION_KINDS) as ObservationKind[]).filter((k) => file.observation_list.some((o) => o.kind === k)).map((k) => (
              <FilterChip key={k} pressed={kinds.includes(k)} onChange={(on) => setKinds(on ? [...kinds, k] : kinds.filter((x) => x !== k))}>
                {say(OBSERVATION_KINDS[k], ar)}
              </FilterChip>
            ))}
          </div>
        )}
        {file.observation_list.length === 0
          ? <EmptyLine message={t('لم يُسجَّل شيء عن هذا المنافس بعد.', 'Nothing recorded about this competitor yet.')}
              action={!recordReason ? { label: t('سجّل ما رأيته', 'Record what you saw'), onClick: () => setDialog({ kind: 'observation' }) } : undefined} />
          : observations.length === 0
            ? <EmptyLine message={t('لا رصد من هذا النوع.', 'No records of this kind.')} action={{ label: t('اعرض الكل', 'Show all'), onClick: () => setKinds([]) }} />
            : <>
                <ul className="mk-timeline">{observations.slice(0, shown).map((o) => (
                  <li key={o.id}>
                    <div className="mk-timeline__head">
                      <StatusChip tone={o.kind === 'ad' || o.kind === 'offer' ? 'sand' : 'quiet'}>{say(OBSERVATION_KINDS[o.kind], ar)}</StatusChip>
                      <span className="mk-timeline__when">{day(o.observed_on, language)}</span>
                      {o.project_name && <span className="mk-sub"><bdi>{o.project_name}</bdi></span>}
                      {o.channel && <span className="mk-sub">{say(CHANNELS[o.channel], ar)}</span>}
                    </div>
                    {(o.price_from != null || o.price_to != null || o.price_per_metre != null) && (
                      <p className="mk-card__body">{priceText(o, language)}{o.unit_type ? ` · ${o.unit_type}` : ''}</p>
                    )}
                    {o.message && <p className="mk-card__body">{o.message}</p>}
                    {o.offer && <p className="mk-card__body"><strong>{t('العرض: ', 'Offer: ')}</strong>{o.offer}</p>}
                    {(o.ad_licence || o.ad_last_seen) && (
                      <p className="mk-sub">{[o.ad_licence && `${t('ترخيص الإعلان', 'Ad licence')} ${o.ad_licence}`,
                        o.ad_last_seen && t(`آخر ظهور ${day(o.ad_last_seen, language)}`, `Last seen ${day(o.ad_last_seen, language)}`)].filter(Boolean).join(' · ')}</p>
                    )}
                    {o.note && <p className="mk-sub">{o.note}</p>}
                    <div className="mk-timeline__foot">
                      <span>
                        {o.source_url
                          ? <a className="standard-link mk-out" href={o.source_url} target="_blank" rel="noreferrer noopener">{sourceName(sources, o.source_key, ar)} <ExternalLink size={14} aria-hidden /></a>
                          : sourceName(sources, o.source_key, ar)}
                        {(o.recorded_by_name_ar || o.recorded_by_name_en) && <> · {t('سجّله', 'By')} {ar ? o.recorded_by_name_ar || o.recorded_by_name_en : o.recorded_by_name_en || o.recorded_by_name_ar}</>}
                      </span>
                      {(can.competitors_manage || (o.mine && can.observations_add)) && (
                        <ActionsMenu compact label={t(`إجراءات رصد ${say(OBSERVATION_KINDS[o.kind], true)} يوم ${day(o.observed_on, language)}`,
                            `Actions for the ${say(OBSERVATION_KINDS[o.kind], false).toLowerCase()} of ${day(o.observed_on, language)}`)}
                          items={[{ key: 'remove', label: t('حذف هذا الرصد', 'Remove this record'), onClick: () => void removeObservation(o) }]} />
                      )}
                    </div>
                  </li>
                ))}</ul>
                {observations.length > shown && (
                  <div><Button tone="secondary" onClick={() => setShown(shown + 30)}>{t('عرض المزيد', 'Show more')}</Button></div>
                )}
              </>}
      </section>
    </>
  );

  const side = (
    <>
      <section className="mk-section" aria-labelledby="mk-details">
        <div className="mk-section__head"><h2 id="mk-details">{t('بياناته', 'Details')}</h2></div>
        <dl className="mk-facts">
          {file.name_en && ar && <div><dt>{t('الاسم بالإنجليزية', 'Name in English')}</dt><dd><bdi>{file.name_en}</bdi></dd></div>}
          {file.name_ar && !ar && <div><dt>{t('الاسم بالعربية', 'Name in Arabic')}</dt><dd><bdi>{file.name_ar}</bdi></dd></div>}
          <div><dt>{t('المدن', 'Cities')}</dt><dd>{file.cities.length ? file.cities.join(ar ? '، ' : ', ') : t('غير مسجّلة', 'Not recorded')}</dd></div>
          {file.licence && <div><dt>{t('ترخيص فال', 'FAL licence')}</dt><dd><bdi>{file.licence}</bdi></dd></div>}
        </dl>
        {(file.website || file.accounts.length > 0) && (
          <ul className="mk-side-list">
            {file.website && <li><a className="standard-link mk-out" href={file.website} target="_blank" rel="noreferrer noopener">{t('الموقع', 'Website')} <ExternalLink size={14} aria-hidden /></a></li>}
            {file.accounts.map((a) => (
              <li key={a.url}><a className="standard-link mk-out" href={a.url} target="_blank" rel="noreferrer noopener">{a.platform === 'other' ? t('حساب', 'Account') : PLATFORMS.find(([k]) => k === a.platform)?.[1] ?? a.platform} <ExternalLink size={14} aria-hidden /></a></li>
            ))}
          </ul>
        )}
        {file.note && <dl className="mk-facts"><div><dt>{t('ملاحظة', 'Note')}</dt><dd>{file.note}</dd></div></dl>}
      </section>
      {file.opportunities && (
        <section className="mk-section" aria-labelledby="mk-opps">
          <div className="mk-section__head"><h2 id="mk-opps">{t('فرص مفتوحة', 'Open opportunities')}</h2></div>
          {file.opportunities.length === 0
            ? <p className="mk-note">{t('لا فرص مفتوحة عن هذا المنافس.', 'No open opportunities about this competitor.')}</p>
            : <ul className="mk-side-list">{file.opportunities.map((o) => (
                <li key={o.id}>
                  <Link className="standard-link mk-out" to={href(`/m/market/opportunities#${o.id}`)}>{opportunityHeadline(o, language)}</Link>
                  <div className="mk-sub">{say(ACTIONS[o.action], ar)}</div>
                </li>
              ))}</ul>}
        </section>
      )}
    </>
  );

  return (
    <div className="mw-page mk-page">
      {head}
      <RecordLayout
        above={<>
          {archived && <p className="mk-note" role="note">{t('هذا المنافس في الأرشيف: لا يُسجَّل عنه ولا يقرأه الوكيل حتى يُعاد.', 'This competitor is archived: nothing is recorded and the agent skips it until it is brought back.')}</p>}
          {actionError && <FailureBanner message={actionError} attempt={attempt} onClose={() => setActionError('')} />}
        </>}
        figures={figures} main={main} side={side} />
      {dialog?.kind === 'competitor' && (
        <CompetitorDialog open competitor={file} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); void load(); }} />
      )}
      {dialog?.kind === 'project' && (
        <ProjectDialog open competitorId={id} project={dialog.project} ourProjects={file.our_project_options}
          onClose={() => setDialog(null)} onSaved={() => { setDialog(null); void load(); }} />
      )}
      {dialog?.kind === 'observation' && (
        <ObservationDialog open competitorId={id} projects={projects} initialKind={dialog.initial} canAddProject={file.can.competitors_manage}
          onClose={() => setDialog(null)} onSaved={() => { setDialog(null); void load(); }} />
      )}
    </div>
  );
}
