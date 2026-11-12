/**
 * Sales → «الوسطاء» → «البوابة» (docs/sales/broker-portal.md): which projects each broker may
 * market (mandates), their portal links, what they opened, and the files approved for brokers.
 * Each part opens with its own permission and the database enforces it
 * (app_broker_portal_admin, app_broker_portal_action, app_broker_files_list).
 *
 * On the design standard: the brokers as a list; a broker and a project's files open as records in the page (C1: a
 * history entry, so the phone's back returns to the list; C2: focus on the record's title, and back on the row).
 */
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Copy, Link2, ShieldOff } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { DataList, type DataColumn, type DataRow } from '@/components/ui/standard/DataList';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { StandardForm, Switch, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { backIcon, icons } from '@/components/ui/standard/icons';
import { standardDirection } from '@/components/ui/standard/language';
import { ListControls } from '@/components/ui/standard/ListControls';
import { Overlay } from '@/components/ui/standard/Overlay';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { EmptyState, ScreenState } from '@/components/ui/standard/States';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { searchMatches } from '@/components/ui/standard/search';
import { useListState } from '@/components/ui/standard/useListState';
import {
  EVENT_LABEL, FILE_SECTIONS, FILE_SECTION_LABEL, LINK_STATE_LABEL, MANDATE_STATUS_LABEL, portalLinkFor, ReviewApiContext, suggestSection,
  type BrokerFileRow, type FileSection, type PortalBrokerRow, type PortalOverview,
} from '@/lib/commerce/brokerPortal';
import {
  Choice, Code, FailureInView, Note, Num, ReasonSheet, Section, countLabel, dayLabel, momentLabel, nextFailure, readDecimal, refusalText,
  restoreRowFocus, riyadhDayFrom, screenStatus, riyadhToday, useFocusTitle, useLoad, useRecordParam, useWords, type Failure,
} from './brokersStandard';

/** File kinds and categories in the person's words; an unknown word is shown as it came. */
const FILE_WORDS: Record<string, [string, string]> = {
  document: ['مستند', 'Document'], image: ['صورة', 'Image'], video: ['فيديو', 'Video'], audio: ['صوت', 'Audio'], other: ['ملف', 'File'],
  brochure: ['كتيب', 'Brochure'], unit_plan: ['مخطط وحدة', 'Unit plan'], floor_plan: ['مخطط دور', 'Floor plan'], design: ['تصميم', 'Design'],
  render: ['تصور', 'Render'], contract: ['عقد', 'Contract'], price_list: ['قائمة أسعار', 'Price list'], photo: ['صورة', 'Photo'],
};
const fileWord = (word: string | null, isAr: boolean) => (word ? FILE_WORDS[word]?.[isAr ? 0 : 1] ?? word : '');

/** The broker's activity is read newest first, at most this many (app_broker_portal_admin LIMIT 200). */
export const PORTAL_EVENTS_LIMIT = 200;

interface PortalRow extends DataRow { broker: PortalBrokerRow }

export function PortalPanel() {
  const { lang, t } = useWords();
  const api = useContext(ReviewApiContext);
  const brokerParam = useRecordParam('portal-broker');
  const filesParam = useRecordParam('portal-files');
  const { data, failure, loading, reload } = useLoad(() => api.portalOverview(), [api]);
  const list = useListState('portal', { pageSize: 50 });
  const [closed, setClosed] = useState(0);
  const lastOpened = useRef('');
  const open = brokerParam.value || filesParam.value;
  useEffect(() => {
    if (open || !lastOpened.current) return;
    const name = lastOpened.current;
    lastOpened.current = '';
    restoreRowFocus(name);
  }, [open]);

  if (data && brokerParam.value) {
    return <BrokerPortal key={brokerParam.value} brokerId={brokerParam.value} overview={data} onChanged={() => { void reload().catch(() => undefined); }} onBack={brokerParam.back} />;
  }
  if (data && filesParam.value) {
    const project = data.projects.find((p) => p.id === filesParam.value);
    return <ProjectFiles key={filesParam.value} projectId={filesParam.value} projectName={project?.name ?? ''} onBack={filesParam.back} />;
  }
  const brokers = data?.brokers ?? [];
  const rows: PortalRow[] = brokers.filter((b) => !list.search.trim() || searchMatches(list.search, b.name, b.company ?? '')).map((b) => ({ id: b.id, broker: b }));
  const columns: DataColumn<PortalRow>[] = [
    { key: 'name', label: t('الوسيط', 'Broker'), kind: 'text', primary: true, phone: 'title', value: (r) => [r.broker.name, r.broker.company].filter(Boolean).join(' · ') },
    { key: 'mandates', label: t('مشاريع مفوّضة', 'Mandated projects'), kind: 'text', phone: 'fact', value: (r) => r.broker.live_mandates,
      render: (r) => <Num>{r.broker.live_mandates}</Num> },
    { key: 'links', label: t('روابط تعمل', 'Live links'), kind: 'text', phone: 'fact', value: (r) => r.broker.live_links,
      render: (r) => <Num>{r.broker.live_links}</Num> },
    { key: 'opened', label: t('آخر فتح', 'Last opened'), kind: 'text', phone: 'fact', value: (r) => r.broker.last_opened_at,
      render: (r) => <Num>{r.broker.last_opened_at ? dayLabel(r.broker.last_opened_at, lang) : '—'}</Num> },
    { key: 'pending', label: t('الطلبات', 'Requests'), kind: 'status', phone: 'chip',
      value: (r) => (r.broker.pending_requests > 0 ? { label: t(`طلبات بانتظار المراجعة: ${r.broker.pending_requests}`, `${r.broker.pending_requests} request(s) to review`), tone: 'sand' as const } : ''),
      render: (r) => (r.broker.pending_requests > 0
        ? <StatusChip tone="sand"><Num>{t(`طلبات بانتظار المراجعة: ${r.broker.pending_requests}`, `${r.broker.pending_requests} request(s) to review`)}</Num></StatusChip>
        : <span>—</span>) },
  ];
  return (
    <div className="brokers-screen">
      <Note box>{t('يرى الوسيط عبر رابطه المشاريع التي فوّضته بها فقط: الوحدات المتاحة، والملفات التي اعتمدتها له، والأسعار إن سمحت بها. سحب الرابط أو التفويض أو إيقاف الوسيط يغلق البوابة من الطلب التالي. ما يفتحه الوسيط يُسجّل، ولا يمنحه أي حق في عمولة.',
        'Through their link a broker sees only the projects you mandated: available units, the files you approved for them, and prices if you allow them. Withdrawing the link or the mandate, or suspending the broker, closes the portal from the next request. What a broker opens is recorded and gives them no right to a commission.')}</Note>
      <ScreenState
        status={screenStatus(data, failure, brokers.length === 0)}
        loading={{ variant: 'list', label: t('جارٍ التحميل…', 'Loading…') }}
        empty={{ message: t('لا يوجد وسطاء بعد.', 'No brokers yet.') }}
        failed={{ message: failure?.message ?? '', attempt: failure?.attempt ?? 1, onRetry: () => reload() }}
      >
        <div className="brokers-screen">
          {data?.can.files && (
            <SearchPicker label={t('ملفات مشروع للوسطاء', 'A project’s files for brokers')} value="" recentKey="sales-brokers-project"
              placeholder={t('ملفات مشروع للوسطاء…', 'A project’s files for brokers…')}
              options={data.projects.map((p) => ({ value: p.id, label: p.name ?? p.id }))}
              onChange={(id) => { if (id) filesParam.open(id); }} />
          )}
          <ListControls views={[]} activeView="" onViewChange={() => undefined} search={list.search} onSearchChange={list.setSearch}
            searchLabel={t('بحث في الوسطاء', 'Search brokers')} searchPlaceholder={t('اسم الوسيط أو شركته', 'Broker or company name')}
            quickFilters={[]} activeFilters={list.filters} onActiveFiltersChange={list.setFilters} resultCount={rows.length} onClearFilters={list.clear} />
          <div className="brokers-toolbar">
            <Button tone="quiet" icon={<icons.retry />} busy={loading} onClick={() => { void reload().catch(() => undefined); }}>{t('تحديث', 'Refresh')}</Button>
          </div>
          {failure && data && failure.attempt !== closed && (
            <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={() => reload()} onClose={() => setClosed(failure.attempt)} />
          )}
          <DataList rows={rows} columns={columns} total={rows.length} filtered={list.filtered} resetKey={list.resetKey} limit={list.limit} onLimitChange={list.setLimit}
            onOpen={(r) => { lastOpened.current = r.broker.name; brokerParam.open(r.broker.id); }}
            empty={{ text: t('لا يوجد وسطاء بعد.', 'No brokers yet.') }} />
        </div>
      </ScreenState>
    </div>
  );
}

/** The record's top: back to the list (named as it is), then the title that takes focus (C2). */
function RecordTop({ title, back, onBack, children }: { title: string; back: string; onBack: () => void; children?: ReactNode }) {
  const { lang } = useWords();
  const Back = backIcon(standardDirection(lang));
  return (
    <div className="brokers-sheet">
      <div><Button tone="quiet" icon={<Back />} onClick={onBack}>{back}</Button></div>
      <h2 className="brokers-record-title" data-record-title>{title}</h2>
      {children}
    </div>
  );
}

function BrokerPortal({ brokerId, overview, onChanged, onBack }: { brokerId: string; overview: PortalOverview; onChanged: () => void; onBack: () => void }) {
  const { lang, t } = useWords();
  const narrow = useNarrowScreen();
  const api = useContext(ReviewApiContext);
  const { data: detail, failure, reload } = useLoad(() => api.portalBroker(brokerId), [api, brokerId]);
  const [sheet, setSheet] = useState<'mandate' | 'link' | null>(null);
  const [ending, setEnding] = useState<{ kind: 'mandate' | 'link'; id: string; name: string; hint?: string } | null>(null);
  const [issued, setIssued] = useState<{ url: string; expires_at: string; hint: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailure, setCopyFailure] = useState<Failure | null>(null);
  const broker = overview.brokers.find((b) => b.id === brokerId);
  useFocusTitle(Boolean(detail), '[data-record-title]');
  const changed = async () => { await reload().catch(() => undefined); onChanged(); };
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setCopyFailure(null); window.setTimeout(() => setCopied(false), 2000); }
    catch (e) { console.error('[broker-portal] copy failed:', e); setCopyFailure((c) => nextFailure(c, t('تعذّر النسخ؛ انسخ الرابط يدوياً.', 'Copying failed; copy the link by hand.'))); }
  };
  const title = `${broker?.name ?? ''}${broker && broker.status !== 'active' ? ` · ${t('غير نشط', 'not active')}` : ''}`;
  const mandateMain = Boolean(detail?.can.mandates);
  const events = detail?.events ?? [];
  return (
    <div className="brokers-screen" aria-label={broker?.name ?? ''} role="region">
      <RecordTop title={title} back={t('كل الوسطاء', 'All brokers')} onBack={onBack} />
      <ScreenState
        status={screenStatus(detail, failure)}
        loading={{ variant: 'record-body', label: t('جارٍ التحميل…', 'Loading…') }}
        failed={{ message: failure?.message ?? '', attempt: failure?.attempt ?? 1, onRetry: () => reload() }}
      >
        {detail && <>
          <Section id="portal-mandates" title={t('المشاريع المفوّض بها', 'Mandated projects')} count={detail.mandates.length}
            actions={detail.can.mandates ? <Button tone="main" icon={<icons.plus />} fullWidth={narrow} aria-haspopup="dialog" onClick={() => setSheet('mandate')}>{t('تفويض بمشروع', 'Mandate a project')}</Button> : undefined}>
            {detail.mandates.length === 0 && <Note>{t('لا مشاريع بعد: الوسيط لا يرى شيئاً.', 'No projects yet: the broker sees nothing.')}</Note>}
            <ul className="brokers-list">
              {detail.mandates.map((m) => <li key={m.id} className={`brokers-card${m.status !== 'active' ? ' brokers-card--quiet' : ''}`}>
                <div className="brokers-card__head">
                  <div className="brokers-card__text">
                    <h3 className="brokers-card__title">{m.project.name ?? m.project.id}</h3>
                    <p className="brokers-card__meta"><Num>{`${dayLabel(m.starts_on, lang)} – ${dayLabel(m.ends_on, lang)}`}</Num></p>
                    <p className="brokers-card__meta"><Num>{m.show_prices ? (m.prices_valid_until ? t(`الأسعار ظاهرة حتى ${dayLabel(m.prices_valid_until, lang)}`, `Prices shown until ${dayLabel(m.prices_valid_until, lang)}`) : t('الأسعار ظاهرة', 'Prices shown')) : t('الأسعار مخفية', 'Prices hidden')}</Num></p>
                  </div>
                  <div className="brokers-card__actions">
                    <StatusChip tone={m.live ? 'success' : 'quiet'}>{m.status === 'active' && !m.live ? t('خارج مدته', 'Outside its dates') : MANDATE_STATUS_LABEL[m.status][lang === 'ar' ? 0 : 1]}</StatusChip>
                    {detail.can.mandates && m.status === 'active' && <Button tone="secondary" icon={<ShieldOff aria-hidden="true" size={18} />} aria-haspopup="dialog"
                      aria-label={`${t('سحب', 'Withdraw')} ${m.project.name ?? ''}`} onClick={() => setEnding({ kind: 'mandate', id: m.id, name: m.project.name ?? '' })}>{t('سحب', 'Withdraw')}</Button>}
                  </div>
                </div>
                <Note><Num>{`${t('منحه', 'Granted by')} ${m.granted_by ?? '—'} · ${dayLabel(m.granted_at, lang)}${m.end_reason ? ` · ${m.end_reason === 'terms_changed' ? t('استُبدل بشروط جديدة', 'replaced by new terms') : m.end_reason}` : ''}${m.note ? ` · ${m.note}` : ''}`}</Num></Note>
              </li>)}
            </ul>
          </Section>

          <Section id="portal-links" title={t('روابط البوابة', 'Portal links')} count={detail.links.length}
            actions={detail.can.links ? <Button tone={mandateMain ? 'secondary' : 'main'} icon={<Link2 aria-hidden="true" size={18} />} fullWidth={narrow} aria-haspopup="dialog"
              onClick={() => { setIssued(null); setSheet('link'); }}>{t('رابط جديد', 'New link')}</Button> : undefined}>
            {issued && <div role="status" className="brokers-issued">
              <p><strong>{t('انسخ الرابط الآن: لا يُعرض مرة أخرى. أرسله إلى الوسيط بنفسك.', 'Copy the link now: it is not shown again. Send it to the broker yourself.')}</strong></p>
              <bdi dir="ltr" className="brokers-issued__link">{issued.url}</bdi>
              <div className="brokers-toolbar">
                <Button tone="secondary" icon={copied ? <icons.check /> : <Copy aria-hidden="true" size={18} />} onClick={() => { void copy(issued.url); }}>{copied ? t('نُسخ', 'Copied') : t('نسخ', 'Copy')}</Button>
              </div>
              <p><Num>{`${t('يعمل حتى', 'Works until')} ${dayLabel(issued.expires_at, lang)}`}</Num></p>
            </div>}
            {copyFailure && <FailureBanner message={copyFailure.message} attempt={copyFailure.attempt} onClose={() => setCopyFailure(null)} />}
            {detail.links.length === 0 && <Note>{t('لا روابط بعد.', 'No links yet.')}</Note>}
            <ul className="brokers-list">
              {detail.links.map((l) => <li key={l.id} className={`brokers-card${l.state !== 'live' ? ' brokers-card--quiet' : ''}`}>
                <div className="brokers-card__head">
                  <div className="brokers-card__text">
                    <h3 className="brokers-card__title"><Code>…{l.hint}</Code>{l.label ? ` · ${l.label}` : ''}</h3>
                    <p className="brokers-card__meta"><Num>{`${t('حتى', 'Until')} ${dayLabel(l.expires_at, lang)}`}</Num></p>
                    <p className="brokers-card__meta"><Num>{`${t(`فُتح ${l.open_count} مرة`, `Opened ${l.open_count} time(s)`)}${l.last_opened_at ? ` · ${dayLabel(l.last_opened_at, lang)}` : ''}`}</Num></p>
                  </div>
                  <div className="brokers-card__actions">
                    <StatusChip tone={l.state === 'live' ? 'success' : l.state === 'expired' ? 'sand' : 'quiet'}>{LINK_STATE_LABEL[l.state][lang === 'ar' ? 0 : 1]}</StatusChip>
                    {detail.can.links && l.state === 'live' && <Button tone="secondary" icon={<ShieldOff aria-hidden="true" size={18} />} aria-haspopup="dialog"
                      aria-label={`${t('سحب', 'Withdraw')} …${l.hint}`} onClick={() => setEnding({ kind: 'link', id: l.id, name: `…${l.hint}`, hint: l.hint })}>{t('سحب', 'Withdraw')}</Button>}
                  </div>
                </div>
                {l.revoke_reason && <Note>{t('سبب السحب', 'Withdrawn because')}: {l.revoke_reason}</Note>}
              </li>)}
            </ul>
          </Section>

          <Section id="portal-events" title={t('ما فعله الوسيط', 'What the broker did')} count={countLabel(events.length, PORTAL_EVENTS_LIMIT)}
            note={events.length >= PORTAL_EVENTS_LIMIT ? <Note>{t(`يظهر آخر ${PORTAL_EVENTS_LIMIT} فقط مما فعله الوسيط.`, `Only the latest ${PORTAL_EVENTS_LIMIT} of the broker’s actions show.`)}</Note> : undefined}>
            {events.length === 0 && <Note>{t('لا شيء بعد.', 'Nothing yet.')}</Note>}
            <ol className="brokers-timeline">
              {events.map((e, i) => <li key={`${e.at}-${i}`} className="brokers-timeline__item">
                <span className="brokers-timeline__what">{EVENT_LABEL[e.event][lang === 'ar' ? 0 : 1]}{[e.project, e.unit && t(`وحدة ${e.unit}`, `unit ${e.unit}`), e.file].filter(Boolean).length ? ` · ${[e.project, e.unit && t(`وحدة ${e.unit}`, `unit ${e.unit}`), e.file].filter(Boolean).join(' · ')}` : ''}</span>
                <span className="brokers-timeline__when"><Num>{momentLabel(e.at, lang)}</Num></span>
              </li>)}
            </ol>
          </Section>
        </>}
      </ScreenState>
      {sheet === 'mandate' && <MandateSheet brokerId={brokerId} projects={overview.projects} onClose={() => setSheet(null)} onSaved={async () => { setSheet(null); await changed(); }} />}
      {sheet === 'link' && <LinkSheet brokerId={brokerId} onClose={() => setSheet(null)}
        onIssued={async (token, expires) => { setSheet(null); setIssued({ url: portalLinkFor(token, window.location.origin), expires_at: expires, hint: token.slice(-4) }); await changed(); }} />}
      <ReasonSheet open={Boolean(ending)}
        title={ending?.kind === 'link' ? `${t('سحب الرابط', 'Withdraw the link')} · ${ending.name}` : `${t('سحب التفويض', 'Withdraw the mandate')} · ${ending?.name ?? ''}`}
        label={ending?.kind === 'link' ? t('سبب سحب الرابط', 'Why is this link withdrawn?') : t('سبب سحب التفويض', 'Why is this mandate withdrawn?')}
        action={ending?.kind === 'link' ? t('سحب الرابط', 'Withdraw the link') : t('سحب التفويض', 'Withdraw the mandate')}
        consequence={ending?.kind === 'link'
          ? t('يتوقف هذا الرابط من الطلب التالي ولا يعود يعمل؛ للوصول من جديد يلزم رابط جديد.', 'This link stops from the next request and never works again; a new link is needed for access.')
          : t('لا يرى الوسيط هذا المشروع من الطلب التالي؛ للعودة يلزم تفويض جديد.', 'The broker stops seeing this project from the next request; a new mandate is needed to bring it back.')}
        onSubmit={async (reason) => {
          if (!ending) return;
          await api.portalAction(ending.kind === 'link' ? 'link_revoke' : 'mandate_revoke', { id: ending.id, reason });
          // BW-5 / BW-5b: the withdrawn link is never left on screen to copy, but withdrawing an older link (the usual way
          // to replace one) keeps the new link's address shown. The list shows a link by its token's last 4 characters.
          if (ending.kind === 'link' && issued && ending.hint === issued.hint) { setIssued(null); setCopied(false); }
          await changed();
        }}
        onClose={() => setEnding(null)} />
    </div>
  );
}

function MandateSheet({ brokerId, projects, onClose, onSaved }: { brokerId: string; projects: PortalOverview['projects']; onClose: () => void; onSaved: () => Promise<void> }) {
  const { isAr, t } = useWords();
  const api = useContext(ReviewApiContext);
  const form = useStandardForm();
  const [project, setProject] = useState('');
  const [starts, setStarts] = useState(riyadhToday());
  const [ends, setEnds] = useState(riyadhDayFrom(90));
  const [prices, setPrices] = useState(false);
  const [pricesUntil, setPricesUntil] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const submit = async () => {
    if (!project || busy || !form.check()) return;
    setBusy(true);
    try {
      await api.portalAction('mandate_save', { broker_id: brokerId, project_id: project, starts_on: starts, ends_on: ends, show_prices: prices, prices_valid_until: prices ? pricesUntil || null : null, note });
      setFailure(null);
      await onSaved();
    } catch (error) {
      setFailure((c) => nextFailure(c, refusalText(error, isAr)));
      setBusy(false);
    }
  };
  return (
    <Overlay open onClose={() => { if (!busy) onClose(); }} title={t('تفويض بمشروع', 'Mandate a project')} closeBlocked={busy} phonePresentation="full-screen"
      primary={{ label: t('حفظ التفويض', 'Save the mandate'), busy, disabledReason: project ? undefined : t('اختر المشروع.', 'Choose the project.'), onClick: () => submit() }}
      secondary={{ label: t('إلغاء', 'Cancel'), onClick: () => { if (!busy) onClose(); } }}>
      <StandardForm form={form} className="brokers-sheet" onSubmit={() => { void submit(); }}>
        {failure && <FailureInView failure={failure} onClose={() => setFailure(null)} />}
        <SearchPicker label={t('المشروع', 'Project')} value={project} recentKey="sales-brokers-project" placeholder={t('اختر المشروع', 'Choose the project')}
          options={projects.map((p) => ({ value: p.id, label: p.name ?? p.id }))} onChange={(v) => setProject(v)} />
        <DatePicker label={t('من', 'From')} value={starts} allowPast onChange={(v) => { setStarts(v); if (ends && v > ends) setEnds(v); }} />
        <DatePicker label={t('حتى', 'Until')} value={ends} min={starts} onChange={setEnds} />
        <Switch label={t('إظهار الأسعار وخطط الدفع للوسيط', 'Show prices and payment plans to the broker')}
          description={t('تظهر طوال التفويض أو حتى اليوم الذي تختاره.', 'They show for the whole mandate or until the day you choose.')} checked={prices} onChange={setPrices} />
        {prices && <DatePicker label={t('آخر يوم تظهر فيه الأسعار (فارغ = طوال التفويض)', 'Last day prices show (empty = the whole mandate)')} value={pricesUntil}
          min={starts} max={ends} allowPast optional onChange={setPricesUntil} />}
        <TextField label={t('ملاحظة', 'Note')} value={note} maxLength={500} onChange={setNote} dir="auto" />
        <Note>{t('تفويض جديد للمشروع نفسه يستبدل القديم ويحفظه في السجل.', 'A new mandate for the same project replaces the old one and keeps it on record.')}</Note>
      </StandardForm>
    </Overlay>
  );
}

function LinkSheet({ brokerId, onClose, onIssued }: { brokerId: string; onClose: () => void; onIssued: (token: string, expiresAt: string) => Promise<void> }) {
  const { isAr, t } = useWords();
  const api = useContext(ReviewApiContext);
  const form = useStandardForm();
  const [label, setLabel] = useState('');
  const [days, setDays] = useState('90');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const valid = readDecimal(days, { min: 1, max: 365, decimals: 0, integer: true, isAr });
  const submit = async () => {
    if (busy || !form.check()) return;
    setBusy(true);
    try {
      const out = await api.portalAction('link_issue', { broker_id: brokerId, label, valid_days: valid.value });
      setFailure(null);
      await onIssued(String(out.token), String(out.expires_at));
    } catch (error) {
      setFailure((c) => nextFailure(c, refusalText(error, isAr)));
      setBusy(false);
    }
  };
  return (
    <Overlay open onClose={() => { if (!busy) onClose(); }} title={t('رابط جديد', 'New link')} closeBlocked={busy}
      primary={{ label: t('إنشاء الرابط', 'Make the link'), busy, onClick: () => submit() }}
      secondary={{ label: t('إلغاء', 'Cancel'), onClick: () => { if (!busy) onClose(); } }}>
      <StandardForm form={form} className="brokers-sheet" onSubmit={() => { void submit(); }}>
        {failure && <FailureInView failure={failure} onClose={() => setFailure(null)} />}
        <TextField label={t('اسم يميّز الرابط (اختياري)', 'A name to tell it apart (optional)')} value={label} maxLength={80} onChange={setLabel} dir="auto" />
        <TextField label={t('يعمل لمدة (أيام)', 'Works for (days)')} value={days} inputMode="numeric" dir="ltr" required onChange={setDays} validate={() => valid.error} />
      </StandardForm>
    </Overlay>
  );
}

function ProjectFiles({ projectId, projectName, onBack }: { projectId: string; projectName: string; onBack: () => void }) {
  const { lang, isAr, t } = useWords();
  const api = useContext(ReviewApiContext);
  const { data: rows, failure, reload } = useLoad(() => api.brokerFiles(projectId), [api, projectId]);
  const [approving, setApproving] = useState<BrokerFileRow | null>(null);
  const [removing, setRemoving] = useState<BrokerFileRow | null>(null);
  useFocusTitle(Boolean(rows), '[data-record-title]');
  const approved = rows?.filter((f) => f.approval).length ?? 0;
  return (
    <div className="brokers-screen" role="region" aria-label={t('ملفات المشروع للوسطاء', 'The project’s files for brokers')}>
      <RecordTop title={projectName} back={t('رجوع', 'Back')} onBack={onBack}>
        <p className="brokers-card__meta"><Num>{t(`معتمد للوسطاء: ${approved}`, `${approved} approved for brokers`)}</Num></p>
      </RecordTop>
      <Note>{t('لا يرى الوسيط إلا ما تعتمده هنا. الملف المؤرشف أو المقيّد أو الممنوع إرساله لا يُعتمد، ويختفي من البوابة إن تغيّر لاحقاً.', 'A broker sees only what you approve here. An archived, restricted or not-for-sending file cannot be approved, and leaves the portal if it changes later.')}</Note>
      <ScreenState
        status={screenStatus(rows, failure)}
        loading={{ variant: 'list', label: t('جارٍ التحميل…', 'Loading…') }}
        failed={{ message: failure?.message ?? '', attempt: failure?.attempt ?? 1, onRetry: () => reload() }}
      >
        {rows && rows.length === 0 && <EmptyState message={t('لا ملفات مرتبطة بهذا المشروع أو وحداته.', 'No files are linked to this project or its units.')} />}
        <ul className="brokers-list">
          {rows?.map((f) => <li key={f.id} className="brokers-card">
            <div className="brokers-card__head">
              <div className="brokers-card__text">
                <h3 className="brokers-card__title">{f.name}</h3>
                <p className="brokers-card__meta">{[fileWord(f.kind, isAr), f.linked_to === 'unit' ? t('ملف وحدة', 'a unit’s file') : t('ملف المشروع', 'the project’s file'), fileWord(f.primary_category, isAr)].filter(Boolean).join(' · ')}</p>
              </div>
              <div className="brokers-card__actions">
                {!f.shareable && <StatusChip tone="quiet">{t('لا يُرسل', 'Not for sending')}</StatusChip>}
                {f.approval && <StatusChip tone="success">{`${FILE_SECTION_LABEL[f.approval.section][isAr ? 0 : 1]} · ${f.approval.approved_by ?? '—'}`}</StatusChip>}
                {f.approval && <Button tone="secondary" aria-haspopup="dialog" aria-label={`${t('إزالة', 'Remove')} ${f.name}`} onClick={() => setRemoving(f)}>{t('إزالة', 'Remove')}</Button>}
                {!f.approval && f.shareable && <Button tone="secondary" icon={<icons.check />} aria-haspopup="dialog" aria-label={`${t('اعتماد', 'Approve')} ${f.name}`} onClick={() => setApproving(f)}>{t('اعتماد', 'Approve')}</Button>}
              </div>
            </div>
            {!f.approval && f.shareable && <Note><Num>{`${t('القسم المقترح', 'Suggested section')}: ${FILE_SECTION_LABEL[suggestSection(f)][isAr ? 0 : 1]}`}</Num></Note>}
            {f.approval && <Note><Num>{dayLabel(f.approval.approved_at, lang)}</Num></Note>}
          </li>)}
        </ul>
      </ScreenState>
      {approving && <ApproveFileSheet file={approving} projectId={projectId} onClose={() => setApproving(null)} onDone={async () => { setApproving(null); await reload().catch(() => undefined); }} />}
      <ConfirmAction open={Boolean(removing)} onClose={() => setRemoving(null)} title={`${t('إزالة', 'Remove')} · ${removing?.name ?? ''}`}
        consequence={t('يختفي هذا الملف من بوابة الوسطاء من الطلب التالي، ويلزم اعتماده من جديد ليعود.', 'This file leaves the broker portal from the next request; it must be approved again to come back.')}
        actionLabel={t('إزالة من البوابة', 'Remove from the portal')}
        onConfirm={async () => {
          if (!removing?.approval) return;
          try { await api.portalAction('file_remove', { id: removing.approval.id }); }
          catch (error) { throw new UserFacingError(refusalText(error, isAr)); }
          setRemoving(null);
          await reload().catch(() => undefined);
        }} />
    </div>
  );
}

function ApproveFileSheet({ file, projectId, onClose, onDone }: { file: BrokerFileRow; projectId: string; onClose: () => void; onDone: () => Promise<void> }) {
  const { isAr, t } = useWords();
  const api = useContext(ReviewApiContext);
  const [section, setSection] = useState<FileSection>(suggestSection(file));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await api.portalAction('file_approve', { project_id: projectId, file_id: file.id, section });
      setFailure(null);
      await onDone();
    } catch (error) {
      setFailure((c) => nextFailure(c, refusalText(error, isAr)));
      setBusy(false);
    }
  };
  return (
    <Overlay open onClose={() => { if (!busy) onClose(); }} title={`${t('اعتماد', 'Approve')} · ${file.name}`} closeBlocked={busy}
      primary={{ label: t('اعتماد', 'Approve'), busy, onClick: () => submit() }}
      secondary={{ label: t('إلغاء', 'Cancel'), onClick: () => { if (!busy) onClose(); } }}>
      <div className="brokers-sheet">
        {failure && <FailureInView failure={failure} onClose={() => setFailure(null)} />}
        <Choice label={t('القسم', 'Section')} value={section} onChange={(v) => setSection(v as FileSection)}
          options={FILE_SECTIONS.map((s) => ({ value: s, label: FILE_SECTION_LABEL[s][isAr ? 0 : 1] }))} />
      </div>
    </Overlay>
  );
}
