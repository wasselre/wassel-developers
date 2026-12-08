/** Home's original pure sales control room, on the shared design standard. */
import { useCallback, useEffect, useId, useRef, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, CalendarClock, Flame, MessageCircleWarning, PhoneMissed, Plus, RefreshCw, UserX } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { DataList, type DataRow } from '@/components/ui/standard/DataList';
import { EmptyState, FailedState, LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { PageTop } from '@/components/ui/standard/PageTop';
import { Num } from '@/components/ui/standard/Num';
import { number } from '@/components/ui/standard/format';
import { formatDate, formatFull, formatTime, toDateValue, toTimeValue } from '@/components/ui/standard/dates';
import { openKeepingPlace, useBackWithState, useKeptState } from '@/components/ui/standard/useBackWithState';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { userFacingMessage } from '@/components/ui/standard/UserFacingError';
import { useAppStore } from '@/stores/appStore';
import { usePermission } from '@/hooks/usePermission';
import { change, homeApi, type HomeApi, type HomePeriod, type HomeRange, type HomeRow } from '@/lib/home/client';
import { resultLabel, tapLabel, taskTypeLabel } from '@/lib/dashboards/labels';
import { useHomeAuthority, useHomeLoad } from './homeDesign';
import './home.css';

type AttentionKey = 'overdue' | 'waiting' | 'missed_calls' | 'no_task';
const STATUS: Record<string, [string, string]> = {
  scheduled: ['Booked', 'مجدول'], confirmed: ['Confirmed', 'مؤكد'], rescheduled: ['Rescheduled', 'معاد جدولته'],
};
const SOURCES: Record<string, [string, string]> = {
  campaign: ['Ads', 'الإعلانات'], call: ['Calls', 'اتصالات'], manual: ['Added in the app', 'أضيف يدوياً'], whatsapp: ['WhatsApp', 'واتساب'],
};
function Section({ title, hint, children, action, className = '' }: { title: string; hint?: string; children: ReactNode; action?: ReactNode; className?: string }) {
  const id = useId();
  return <section className={`home-panel ${className}`} aria-labelledby={id}>
    <div className="home-panel__head"><div><h2 id={id}>{title}</h2>{hint && <p>{hint}</p>}</div>{action}</div>{children}
  </section>;
}

export function HomeGreeting() {
  const navigate = useNavigate(), phone = useNarrowScreen(), language = useAppStore((s) => s.language), isAr = language === 'ar';
  const t = (en: string, ar: string) => isAr ? ar : en;
  // Each quick action shows only to someone its form lets create the record: the record type's own edit key
  // (app_model_grants), the same check RecordFormPage makes; no new permission.
  const clientsId = useAppStore((s) => s.models.find((m) => m.name === 'clients')?.id ?? '');
  const followupsId = useAppStore((s) => s.models.find((m) => m.name === 'followups')?.id ?? '');
  const canNewClient = usePermission(clientsId, 'create') && !!clientsId;
  const canNewFollowup = usePermission(followupsId, 'create') && !!followupsId;
  const now = new Date(), hour = Number(now.toLocaleString('en-GB', { timeZone: 'Asia/Riyadh', hour: '2-digit', hour12: false }));
  return <div className="home-greeting">
    <PageTop title={hour < 12 ? t('Good morning', 'صباح الخير') : t('Good evening', 'مساء الخير')} phone={phone}
      subtitle={<Num>{formatDate(toDateValue(now), now, isAr ? 'ar' : 'en')}</Num>} />
    {(canNewClient || canNewFollowup) && <div className="home-greeting__actions">
      {canNewClient && <Button icon={<Plus />} onClick={() => openKeepingPlace('/model/clients/new', navigate)}>{t('New client', 'عميل جديد')}</Button>}
      {canNewFollowup && <Button tone={canNewClient ? 'secondary' : undefined} icon={<Plus />} onClick={() => openKeepingPlace('/model/followups/new', navigate)}>{t('New follow-up', 'متابعة جديدة')}</Button>}
    </div>}
  </div>;
}

/** bare is the actual dashboard slot: it retains the outer greeting and introduces no second main action/title. */
export function HomeView({ api = homeApi, bare = false }: { api?: HomeApi; bare?: boolean }) {
  const navigate = useNavigate(), language = useAppStore((s) => s.language), isAr = language === 'ar', lang = isAr ? 'ar' : 'en';
  const t = (en: string, ar: string) => isAr ? ar : en;
  const authority = useHomeAuthority(), [params, setParams] = useSearchParams();
  const range: HomeRange = params.get('home_range') === 'week' ? 'week' : 'today';
  const selected = params.get('home_attention');
  const open: AttentionKey | null = selected && ['overdue', 'waiting', 'missed_calls', 'no_task'].includes(selected) ? selected as AttentionKey : null;
  const update = (key: string, value: string | null) => { const next = new URLSearchParams(params); if (value) next.set(key, value); else next.delete(key); setParams(next, { replace: true }); };
  const readNow = useCallback(() => api.now(), [api]), readPeriod = useCallback(() => api.period(range), [api, range]);
  const liveNow = useHomeLoad(`now:${authority}`, authority, readNow), livePeriod = useHomeLoad(`period:${authority}:${range}`, authority, readPeriod);
  const now = liveNow.data, period = livePeriod.data, blocked = liveNow.blocked || livePeriod.blocked;
  const ready = (!liveNow.loading || !!now) && (!livePeriod.loading || !!period) && !blocked;
  useBackWithState({ fallbackHref: '/', navigate, ready });
  const [attentionLimit, setAttentionLimit] = useKeptState('home-attention-limit', 25);
  const [teamLimit, setTeamLimit] = useKeptState('home-team-limit', 25);
  const [projectLimit, setProjectLimit] = useKeptState('home-project-limit', 25);
  const [hotLimit, setHotLimit] = useKeptState('home-hot-limit', 25);
  const [visitLimit, setVisitLimit] = useKeptState('home-visit-limit', 25);
  const restoring = useRef(false);
  useEffect(() => {
    if (!ready || restoring.current) return;
    const entry = window.history.state?.homeFocus as { authority?: string; selector?: string } | undefined;
    if (!entry || entry.authority !== authority || !entry.selector) return;
    const target = document.querySelector<HTMLElement>(entry.selector);
    if (!target) return;
    restoring.current = true;
    const frame = requestAnimationFrame(() => target.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [ready, authority]);
  const go = (href: string) => {
    const current = document.activeElement;
    if (current instanceof HTMLElement) {
      const row = current.closest('[data-standard-row]'), group = current.closest('[data-home-list]');
      if (row && group) window.history.replaceState({ ...window.history.state, homeFocus: { authority,
        selector: `[data-home-list="${group.getAttribute('data-home-list')}"] [data-standard-row="${CSS.escape(row.getAttribute('data-standard-row') ?? '')}"] a, [data-home-list="${group.getAttribute('data-home-list')}"] [data-standard-row="${CSS.escape(row.getAttribute('data-standard-row') ?? '')}"] button` } }, '');
    }
    openKeepingPlace(href, navigate);
  };
  const moment = (iso: string | null | undefined) => iso && !Number.isNaN(Date.parse(iso)) ? formatFull(new Date(iso), new Date(), lang) : '—';
  const num = (value: number) => number(value, 0);
  const attention: { key: AttentionKey; label: string; icon: typeof AlertTriangle; danger?: boolean }[] = [
    { key: 'overdue', label: t('Overdue tasks', 'مهام متأخرة'), icon: AlertTriangle, danger: true },
    { key: 'waiting', label: t('Waiting for a reply over an hour', 'ينتظر رداً أكثر من ساعة'), icon: MessageCircleWarning },
    { key: 'missed_calls', label: t('Missed calls not returned', 'مكالمات فائتة بلا رد'), icon: PhoneMissed },
    { key: 'no_task', label: t('Wrote or tapped, no task', 'تواصل ولا توجد له مهمة'), icon: UserX },
  ];
  const describe = (key: AttentionKey, row: HomeRow) => {
    if (key === 'overdue') return `${taskTypeLabel(row.type ?? '—', isAr)} · ${row.rep ?? t('Unassigned', 'غير مسندة')} · ${t('due', 'موعدها')} ${moment(row.at)}`;
    if (key === 'waiting') return `${row.text ? `«${row.text}» · ` : ''}${moment(row.at)}`;
    if (key === 'missed_calls') return `${moment(row.at)} · ${row.rep ?? t('Unassigned', 'غير مسندة')}`;
    return `${row.what === 'message' ? t('WhatsApp message', 'رسالة واتساب') : row.what ?? ''} · ${moment(row.at)}`;
  };
  const readFailure = (error: unknown) => userFacingMessage(error, t('Could not load this report. Try again to reload it.', 'تعذّر تحميل التقرير. أعد المحاولة لتحديثه.'));
  const nowState = (children: ReactNode) => !now && liveNow.loading ? <LoadingShapes variant="cards" rows={4} /> : !now && liveNow.error ? <p className="home-note">{t('This report has not loaded. Use retry above to reload it.', 'لم يُحمّل هذا التقرير. أعد المحاولة من التنبيه أعلاه.')}</p> : children;
  const periodState = (children: ReactNode) => !period && livePeriod.loading ? <LoadingShapes variant="cards" rows={3} /> : !period && livePeriod.error ? <p className="home-note">{t('This report has not loaded. Use retry above to reload it.', 'لم يُحمّل هذا التقرير. أعد المحاولة من التنبيه أعلاه.')}</p> : children;
  const list = now && open ? now[open] : null;
  const listRows = (list?.rows ?? []).map((r, index) => ({ ...r, id: `${r.task_id ?? r.client_id ?? 'row'}-${index}`, name: r.name || t('No name', 'بدون اسم'), context: open ? describe(open, r) : '' }));
  const attentionHref = (row: typeof listRows[number]) => row.task_id ? `/model/followups/${row.task_id}` : row.client_id ? `/model/clients/${row.client_id}` : '';
  const metrics: { key: keyof HomePeriod['now']; label: string }[] = [
    { key: 'new_clients', label: t('New clients', 'عملاء جدد') }, { key: 'reached', label: t('Reached', 'تم الوصول') },
    { key: 'booked', label: t('Appointments booked', 'مواعيد محجوزة') }, { key: 'visits', label: t('Visits', 'زيارات') }, { key: 'reserved', label: t('Units reserved', 'حجز وحدات') },
  ];
  const team = (period?.team ?? []).map((row, i) => ({ ...row, id: row.user_id ?? `unassigned-${i}`, name: row.user_id ? row.name || '—' : t('Unassigned', 'غير مسندة'),
    work: `${t('Done', 'منجزة')}: ${num(row.done)} · ${t('Due today', 'متبقية اليوم')}: ${num(row.due)}`,
    contact: `${t('Calls', 'مكالمات')}: ${num(row.calls)}${row.calls ? ` (${num(row.connected)})` : ''} · ${t('Booked', 'مواعيد')}: ${num(row.booked)}` }));
  const projects = (period?.projects ?? []).map((row) => ({ ...row, name: row.name ?? '—', appointments: `${t('Booked', 'مواعيد')}: ${num(row.booked)} · ${t('Visits', 'زيارات')}: ${num(row.visits)}` }));
  const hot = (now?.hot ?? []).map((row, i) => ({ ...row, id: `${row.client_id ?? 'row'}-${i}`, name: row.name || t('No name', 'بدون اسم'),
    context: `${row.why?.startsWith('result:') ? resultLabel(row.why.slice(7), isAr) : tapLabel(row.why ?? '', isAr)} · ${moment(row.at)}` }));
  const visits = (now?.visits ?? []).map((row) => ({ ...row, name: row.name || t('No name', 'بدون اسم'),
    when: row.at && !Number.isNaN(Date.parse(row.at)) ? `${toDateValue(new Date(row.at)) !== toDateValue(new Date()) ? `${t('Tomorrow', 'غداً')} · ` : ''}${formatTime(toTimeValue(new Date(row.at)), lang)}` : '—',
    context: `${row.project ?? '—'} · ${row.rep ?? t('Unassigned', 'غير مسندة')}`, state: { label: isAr ? STATUS[row.status]?.[1] ?? row.status : STATUS[row.status]?.[0] ?? row.status, tone: row.status === 'confirmed' ? 'success' as const : 'pending' as const } }));
  const maxSource = Math.max(1, ...(period?.sources ?? []).map((row) => row.clients));
  return <div className={`home-view${bare ? ' home-view--bare' : ''}`} dir={isAr ? 'rtl' : 'ltr'}>
    {!bare && <HomeGreeting />}
    {blocked ? <NoAccessState message={t('The sales overview is for the Sales team. Ask an administrator to add you to it.', 'ملخص المبيعات لفريق المبيعات. اطلب من مدير النظام إضافتك إليه.')} /> : <>
      {(liveNow.error || livePeriod.error) && <FailedState message={readFailure(liveNow.error || livePeriod.error)} attempt={liveNow.attempt + livePeriod.attempt} onRetry={async () => { await Promise.all([liveNow.reload(), livePeriod.reload()]); }} />}
      <Section title={t('Needs attention now', 'يحتاج انتباهك الآن')} action={<IconButton icon={<RefreshCw />} label={t('Refresh', 'تحديث')} onClick={() => { void liveNow.reload().catch(() => undefined); }} disabled={liveNow.loading} />}>
        {nowState(<><div className="home-attention">{attention.map(({ key, label, icon: Icon, danger }) => <button key={key} type="button"
          data-home-attention={key} aria-expanded={open === key} onClick={() => { setAttentionLimit(25); update('home_attention', open === key ? null : key); }}
          className={`home-attention__card${danger && now?.[key].count ? ' home-attention__card--late' : ''}`}>
          <span><Num>{now ? num(now[key].count) : '—'}</Num><Icon aria-hidden="true" /></span><strong>{label}</strong></button>)}</div>
          {list && <div data-home-list="attention"><DataList rows={listRows} limit={attentionLimit} onLimitChange={setAttentionLimit} resetKey={open ?? ''}
            columns={[{ key: 'name', label: t('Client', 'العميل'), kind: 'text', primary: true, phone: 'title' }, { key: 'context', label: t('Details', 'التفاصيل'), kind: 'text', phone: 'fact' }]}
            onOpen={(row) => { const href = attentionHref(row); if (href) go(href); }} empty={{ text: t('Nothing here now.', 'لا شيء هنا الآن.') }} />
            {list.count > list.rows.length && <p className="home-note"><Num>{t(`Showing ${num(list.rows.length)} of ${num(list.count)}.`, `يظهر ${num(list.rows.length)} من ${num(list.count)}.`)}</Num></p>}</div>}
        </>)}
      </Section>
      <ChoiceButtons label={t('Report period', 'فترة التقرير')} value={range} onChange={(value) => update('home_range', value)}
        options={[{ value: 'today', label: t('Today', 'اليوم') }, { value: 'week', label: t('Last 7 days', 'آخر 7 أيام') }]} />
      {periodState(<>
        <Section title={range === 'today' ? t('Today', 'اليوم') : t('Last 7 days', 'آخر 7 أيام')}
          hint={range === 'today' ? t('vs yesterday at this hour', 'مقارنة بأمس في نفس الوقت') : t('last 7 days vs the 7 before', 'آخر 7 أيام مقارنة بالسبعة قبلها')}>
          <div className="home-metrics">{metrics.map(({ key, label }) => { const n = period?.now[key] ?? null, before = period?.before[key] ?? 0, difference = n === null ? null : change(n, before);
            return <div key={key} className="home-metric" data-home-metric={key}><span>{label}</span><strong><Num>{n === null ? '—' : num(n)}</Num></strong>
              {difference && <p className={`home-change home-change--${difference.tone}`}><Num>{difference.text}</Num> <span>(<Num>{num(before)}</Num>)</span></p>}</div>;
          })}</div>
        </Section>
        <Section title={t('Where new clients came from', 'من أين جاء العملاء الجدد')} hint={t('And how many of them we contacted', 'وكم منهم تواصلنا معه')}>
          {period && !period.sources.length && <EmptyState message={t('No new clients in this period.', 'لا عملاء جدد في هذه الفترة.')} />}
          <div className="home-sources">{period?.sources.map((row) => <div key={row.source} className="home-source"><strong>{isAr ? SOURCES[row.source]?.[1] : SOURCES[row.source]?.[0]}</strong>
            <p><Num>{num(row.clients)}</Num> · {t('contacted', 'تواصلنا مع')} <Num>{num(row.contacted)}</Num></p>
            <span className="home-source__bar" aria-hidden="true"><span style={{ width: `${Math.round(row.clients / maxSource * 100)}%` }} /></span></div>)}</div>
        </Section>
        <Section title={t('The team', 'الفريق')} hint={t('Done and calls in this period; due and overdue now', 'المنجزة والمكالمات في الفترة؛ المتبقية والمتأخرة الآن')}>
          <div data-home-list="team"><DataList rows={team} limit={teamLimit} onLimitChange={setTeamLimit} columns={[
            { key: 'name', label: t('Person', 'الموظف'), kind: 'text', primary: true, phone: 'title' },
            { key: 'done', label: t('Done', 'منجزة'), kind: 'number', phone: false }, { key: 'due', label: t('Due today', 'متبقية اليوم'), kind: 'number', phone: false },
            { key: 'work', label: t('Work', 'العمل'), kind: 'text', phone: 'fact', render: (row) => <Num>{row.work}</Num> },
            { key: 'overdue', label: t('Overdue', 'متأخرة'), kind: 'number', phone: 'fact' },
            { key: 'contact', label: t('Calls (connected) · booked', 'مكالمات (متصلة) · مواعيد'), kind: 'text', phone: 'fact', render: (row) => <Num>{row.contact}</Num> },
          ]} empty={{ text: t('No team activity in this period.', 'لا نشاط للفريق في هذه الفترة.') }} /></div>
        </Section>
      </>)}
      <Section title={t('Hot clients with no appointment', 'عملاء ساخنون بلا موعد')}
        hint={t('Asked for a visit or sales, registered interest, or interested — last 48 hours', 'طلبوا زيارة أو المبيعات أو سجلوا اهتماماً أو كانت النتيجة مهتم — آخر 48 ساعة')}
        action={now ? <span className="home-panel__count"><Flame aria-hidden="true" /><Num>{num(now.hot_count)}</Num></span> : undefined}>
        {nowState(<div data-home-list="hot"><DataList rows={hot} limit={hotLimit} onLimitChange={setHotLimit}
          columns={[{ key: 'name', label: t('Client', 'العميل'), kind: 'text', primary: true, phone: 'title' }, { key: 'context', label: t('Details', 'التفاصيل'), kind: 'text', phone: 'fact' }]}
          onOpen={(row) => { if (row.client_id) go(`/model/clients/${row.client_id}`); }} empty={{ text: t('None right now.', 'لا أحد الآن.') }} /></div>)}
      </Section>
      <Section title={t('Visits today and tomorrow', 'الزيارات اليوم وغداً')} action={<CalendarClock aria-hidden="true" />}>
        {nowState(<div data-home-list="visits"><DataList rows={visits} limit={visitLimit} onLimitChange={setVisitLimit} columns={[
          { key: 'name', label: t('Client', 'العميل'), kind: 'text', primary: true, phone: 'title' }, { key: 'when', label: t('Time', 'الوقت'), kind: 'text', phone: 'fact', render: (row) => <Num>{row.when}</Num> },
          { key: 'context', label: t('Project · person', 'المشروع · الموظف'), kind: 'text', phone: 'fact' }, { key: 'state', label: t('Status', 'الحالة'), kind: 'status', phone: 'chip' },
        ]} onOpen={(row) => go(`/model/appointments/${row.id}`)} empty={{ text: t('No visits booked for today or tomorrow.', 'لا زيارات محجوزة اليوم أو غداً.') }} /></div>)}
      </Section>
      {periodState(<Section title={t('Projects', 'المشاريع')} hint={t('Interest is clients who tapped the project in the bot; units are still for sale', 'الاهتمام = عملاء ضغطوا على المشروع في البوت؛ الوحدات = المتاحة للبيع')}>
        <div data-home-list="projects"><DataList rows={projects} limit={projectLimit} onLimitChange={setProjectLimit} columns={[
          { key: 'name', label: t('Project', 'المشروع'), kind: 'text', primary: true, phone: 'title' }, { key: 'interest', label: t('Interest', 'اهتمام'), kind: 'number', phone: 'number' },
          { key: 'appointments', label: t('Booked · visits', 'مواعيد · زيارات'), kind: 'text', phone: 'fact', render: (row: DataRow) => <Num>{String(row.appointments)}</Num> },
          { key: 'reserved', label: t('Reserved', 'حجوزات'), kind: 'number', phone: 'fact' }, { key: 'units', label: t('Units for sale', 'وحدات متاحة'), kind: 'number', phone: 'fact' },
        ]} onOpen={(row) => go(`/model/all_projects/${row.id}`)} empty={{ text: t('No project activity in this period.', 'لا نشاط للمشاريع في هذه الفترة.') }} /></div>
      </Section>)}
    </>}
  </div>;
}
