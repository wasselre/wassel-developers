/**
 * «الأهم», the main dashboard (owner, 20 October 2026): each department's
 * headline numbers for the period against the same days before it, and one
 * list to act on. Every number opens the records behind it (10 per page);
 * chats open in the app's chat pop-up. Clients tagged «تجاهل» in ManyChat and
 * test numbers are never counted (docs/sales/ignored-clients.md).
 */
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, RefreshCw, X } from 'lucide-react';
import { dashboardsApi, type DashboardsApi, type DrillKey, type DrillRow, type InterestedActivity, type InterestedPage, type KeyNumbers, type KeyWindow } from '@/lib/dashboards/client';
import { periodTimes, type TabPeriod } from '@/lib/dashboards/catalog';
import { resultLabel, taskTypeLabel } from '@/lib/dashboards/labels';
import { openManyChatPopup } from '@/lib/manychatPopup';
import ClientPagination from '@/pages/Clients/components/ClientPagination';
import { AdsPerAd, useAds, useFmt } from './AdsBlocks';

const ChatThreadModal = lazy(() => import('@/pages/Chats/components/ChatThreadModal'));
const err = (e: unknown) => (e instanceof Error ? e.message : String(e));
const pct = (a: number, b: number) => (b ? (a / b) * 100 : null);
const when = (iso: string | null | undefined, isAr: boolean) => (iso ? new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', {
  timeZone: 'Asia/Riyadh', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const RECORD_STATUS: Record<string, [string, string]> = {
  scheduled: ['Booked', 'مجدول'], confirmed: ['Confirmed', 'مؤكد'], rescheduled: ['Rescheduled', 'معاد جدولته'], completed: ['Done', 'منتهي'],
  no_show: ['No-show', 'لم يحضر'], cancelled: ['Cancelled', 'ملغي'], open: ['Open', 'مفتوح'], draft: ['Draft', 'مسودة'], active: ['Active', 'نشط'],
};
const recordStatus = (v: string, isAr: boolean) => (RECORD_STATUS[v] ? (isAr ? RECORD_STATUS[v][1] : RECORD_STATUS[v][0]) : resultLabel(v, isAr));
const clock = (s: number | null | undefined) => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : '—');

// one request per period and seed, shared by the blocks on screen, kept for two minutes
const cache = new Map<string, { at: number; p: Promise<KeyNumbers> }>();
function useKey(api: DashboardsApi, period: TabPeriod, seed: number) {
  const [data, setData] = useState<KeyNumbers | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true; setError('');
    const key = `${period}|${seed}`; let hit = cache.get(key);
    if (!hit || Date.now() - hit.at > 120_000) {
      const t = periodTimes(period);
      hit = { at: Date.now(), p: api.keyNumbers(t.from, t.to, seed) };
      cache.set(key, hit); hit.p.catch(() => cache.delete(key));
    }
    hit.p.then((d) => { if (live) setData(d); }, (e) => { if (live) setError(err(e)); });
    return () => { live = false; };
  }, [api, period, seed]);
  return { data, error };
}

/** Opens a chat in the pop-up: ManyChat's for the main number, the chat thread for a rep's line. */
function useChatPopup() {
  const [thread, setThread] = useState<string | null>(null);
  const open = (row: { line?: 'main' | 'rep'; contact_id?: string | null; chat_record_id?: string | null; name: string | null; client_id: string | null }) => {
    if (row.line === 'rep' && row.chat_record_id) setThread(row.chat_record_id);
    else if (row.contact_id) openManyChatPopup(row.contact_id, row.name ?? '', row.client_id ?? undefined);
  };
  const modal = thread ? <Suspense fallback={null}><ChatThreadModal recordId={thread} onClose={() => setThread(null)} /></Suspense> : null;
  return { open, modal };
}

/** Change against the period before: percentage points for rates, percent for counts, minutes for times. */
function Change({ now, before, kind, lowerIsBetter = false }: { now: number | null; before: number | null; kind: 'points' | 'percent' | 'minutes'; lowerIsBetter?: boolean }) {
  const { isAr } = useFmt();
  if (now == null || before == null) return null;
  let d: number; let unit: string;
  if (kind === 'percent') { if (!before) return null; d = Math.round(((now - before) / before) * 100); unit = '%'; }
  else { d = Math.round(now - before); unit = kind === 'points' ? (isAr ? ' نقطة' : ' pt') : (isAr ? ' د' : ' min'); }
  if (!d) return <span className="text-xs text-charcoal/50">=</span>;
  const good = (d > 0) !== lowerIsBetter;
  return <span dir="ltr" className={`inline-block text-xs ${good ? 'text-emerald-700' : 'text-red-700'}`}>{d > 0 ? '+' : '−'}{Math.abs(d)}{unit}</span>;
}

/** A number; pressing it opens what is behind it. */
function Tile({ label, value, sub, change, active, onOpen }: { label: string; value: string; sub?: ReactNode; change?: ReactNode; active?: boolean; onOpen?: () => void }) {
  const body = <>
    <div className="text-xs text-charcoal/60">{label}</div>
    <div className="flex items-baseline gap-2"><span className="text-2xl font-bold text-chocolate tabular-nums">{value}</span>{change}</div>
    {sub && <div className="text-[11px] text-charcoal/55">{sub}</div>}
  </>;
  const cls = `rounded-xl bg-white border p-3 min-w-0 text-start ${active ? 'border-copper ring-2 ring-copper/30' : 'border-sand/50'}`;
  return onOpen ? <button type="button" aria-expanded={active} onClick={onOpen} className={`${cls} hover:border-copper/60`}>{body}</button> : <div className={cls}>{body}</div>;
}

function Wait({ error }: { error: string }) {
  if (error) return <p role="alert" className="text-sm text-red-700">{error}</p>;
  return <p className="text-sm text-charcoal/60 flex items-center gap-2"><Loader2 size={14} className="animate-spin" /></p>;
}

// ------------------------------------------------------------------ the records behind a number
const DRILL_LABEL: Record<DrillKey, [string, string]> = {
  calls_in_hours: ['Calls in working hours', 'المكالمات في الدوام'], calls_unanswered: ['Unanswered in working hours', 'غير المجابة في الدوام'], calls_outside: ['Outside working hours', 'خارج الدوام'],
  wa: ['All conversations', 'كل المحادثات'], wa_late: ['Not within an hour', 'لم يُرد خلال ساعة'], wa_unreplied: ['No reply', 'بلا رد'],
  tasks_due: ['Tasks due', 'المهام المستحقة'], tasks_not_done: ['Not completed', 'غير منجزة'], became_interested: ['Became interested', 'أصبحوا مهتمين'],
  closed: ['Closed won', 'مغلق ناجح'], booked: ['Appointments', 'المواعيد'], visited: ['Visits', 'الزيارات'], reserved: ['Reservations', 'الحجوزات'], leads: ['Leads from ads', 'العملاء من الإعلانات'],
};

function Drill({ api, period, keys, initial, onClose }: { api: DashboardsApi; period: TabPeriod; keys: DrillKey[]; initial: DrillKey; onClose: () => void }) {
  const { num, t, isAr } = useFmt();
  const navigate = useNavigate();
  const chat = useChatPopup();
  const [key, setKey] = useState<DrillKey>(initial);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ total: number; rows: DrillRow[] } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { setKey(initial); setPage(1); }, [initial]);
  useEffect(() => {
    let live = true; setData(null); setError('');
    const tm = periodTimes(period);
    api.keyDrill(key, tm.from, tm.to, (page - 1) * 10).then((d) => { if (live) setData(d); }, (e) => { if (live) setError(err(e)); });
    return () => { live = false; };
  }, [api, period, key, page]);
  const open = (r: DrillRow) => {
    if (r.kind === 'chat') chat.open(r);
    else if (r.kind === 'call') navigate(`/model/phone_calls/${r.id}`);
    else if (r.kind === 'task') navigate(`/model/followups/${r.id}`);
    else if (r.kind === 'appointment') navigate(`/model/appointments/${r.id}`);
    else if (r.kind === 'visit') navigate(`/model/visits/${r.id}`);
    else if (r.kind === 'reservation') navigate(`/model/reservations/${r.id}`);
    else if (r.client_id) navigate(`/model/clients/${r.client_id}`);
  };
  const detail = (r: DrillRow): ReactNode => {
    switch (r.kind) {
      case 'call': return <>{when(r.at, isAr)} · {r.answered ? t('answered', 'مجابة') : <span className="text-red-700">{t('not answered', 'لم يُرد')}</span>} · {clock(r.seconds)}{r.agent ? ` · ${r.agent}` : ''}</>;
      case 'chat': return <>{r.line === 'rep' ? t('rep’s line', 'خط المندوب') : t('main number', 'الرقم الموحد')} · {when(r.at, isAr)} · {r.minutes != null ? t(`replied after ${r.minutes} min`, `رُدّ بعد ${num(r.minutes)} د`) : <span className="text-red-700">{t('no reply', 'بلا رد')}</span>}</>;
      case 'task': return <>{taskTypeLabel(r.type ?? '—', isAr)} · {t('due', 'موعدها')} {when(r.at, isAr)} · {r.status === 'completed' ? `${t('done', 'منجزة')} ${when(r.done_at, isAr)}${r.result ? ` · ${resultLabel(r.result, isAr)}` : ''}` : <span className="text-red-700">{t('not done', 'غير منجزة')}</span>}{r.rep ? ` · ${r.rep}` : ''}</>;
      case 'client': return <>{when(r.at, isAr)}{r.by ? ` · ${r.by}` : ''} · {t('now', 'الآن')}: {r.stage ?? '—'}</>;
      case 'lead': return <>{r.ad ?? '—'} · {when(r.at, isAr)}{r.new_client ? ` · ${t('new client', 'عميل جديد')}` : ''} · {r.stage ?? '—'}</>;
      default: return <>{when(r.when ?? r.at, isAr)}{r.status ? ` · ${recordStatus(r.status, isAr)}` : ''}</>;
    }
  };
  const pages = data ? Math.max(1, Math.ceil(data.total / 10)) : 1;
  return <div className="rounded-xl border border-copper/40 bg-white p-3 space-y-2">
    <div className="flex flex-wrap items-center gap-1.5">
      {keys.map((k) => <button key={k} type="button" onClick={() => { setKey(k); setPage(1); }}
        className={`rounded-full px-3 py-1 text-xs border ${key === k ? 'bg-chocolate text-white border-chocolate' : 'bg-white border-sand'}`}>{isAr ? DRILL_LABEL[k][1] : DRILL_LABEL[k][0]}</button>)}
      {data && <span className="text-xs text-charcoal/50">{num(data.total)}</span>}
      <button type="button" aria-label={t('Close', 'إغلاق')} className="ms-auto text-charcoal/50" onClick={onClose}><X size={15} /></button>
    </div>
    {!data ? <Wait error={error} /> : <>
      {!data.rows.length && <p className="text-sm text-charcoal/50">{t('Nothing here in this period.', 'لا شيء هنا في هذه الفترة.')}</p>}
      <ul className="divide-y divide-sand/40">{data.rows.map((r) => <li key={`${r.kind}-${r.id}`}><button type="button" className="w-full text-start py-1.5 px-1 hover:bg-cream/60 rounded" onClick={() => open(r)}>
        <span className="text-sm font-semibold text-chocolate">{r.name || t('No name', 'بدون اسم')}</span>
        <span className="block text-xs text-charcoal/60">{detail(r)}</span>
      </button></li>)}</ul>
      {data.total > 10 && <ClientPagination page={page} pageSize={10} pageCount={pages} total={data.total} start={(page - 1) * 10 + 1} end={Math.min(page * 10, data.total)} isAr={isAr} hidePageSize
        label={t('Pages', 'الصفحات')} onPageSizeChange={() => undefined} onPageChange={(p) => { if (Number.isFinite(p)) setPage(Math.min(Math.max(Math.trunc(p), 1), pages)); }} />}
    </>}
    {chat.modal}
  </div>;
}

/** Which number is open, and the related lists offered with it. */
type Open = { initial: DrillKey; keys: DrillKey[] } | null;

// ------------------------------------------------------------------ customer service
export function KeyService({ period, api = dashboardsApi }: { period: TabPeriod; api?: DashboardsApi }) {
  const { num, t, isAr } = useFmt();
  const navigate = useNavigate();
  const chat = useChatPopup();
  const [seed, setSeed] = useState(0);
  const [open, setOpen] = useState<Open>(null);
  const { data, error } = useKey(api, period, seed);
  if (!data) return <Wait error={error} />;
  const n: KeyWindow = data.now, b: KeyWindow = data.before;
  const callRate = pct(n.calls_answered, n.calls_in_hours), callRateB = pct(b.calls_answered, b.calls_in_hours);
  const waRate = pct(n.wa_within_hour, n.wa_conversations), waRateB = pct(b.wa_within_hour, b.wa_conversations);
  const toggle = (o: NonNullable<Open>) => setOpen((x) => (x?.initial === o.initial ? null : o));
  const calls: DrillKey[] = ['calls_in_hours', 'calls_unanswered', 'calls_outside'], wa: DrillKey[] = ['wa', 'wa_late', 'wa_unreplied'];
  const more = <button type="button" className="text-xs text-copper inline-flex items-center gap-1" onClick={() => setSeed((s) => s + 1)}><RefreshCw size={12} />{t('Five more', 'خمس غيرها')}</button>;
  return <div className="space-y-3">
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <Tile label={t('Calls answered in working hours', 'نسبة الرد على المكالمات')} value={callRate == null ? '—' : `${num(callRate)}%`}
        change={<Change now={callRate} before={callRateB} kind="points" />} active={open?.initial === 'calls_in_hours'} onOpen={() => toggle({ initial: 'calls_in_hours', keys: calls })}
        sub={<>{t(`${n.calls_answered} of ${n.calls_in_hours} in hours`, `${num(n.calls_answered)} من ${num(n.calls_in_hours)} في الدوام`)} · {t(`outside hours ${n.calls_outside_answered}/${n.calls_outside}`, `خارج الدوام ${num(n.calls_outside_answered)}/${num(n.calls_outside)}`)}</>} />
      <Tile label={t('Average WhatsApp reply time', 'متوسط زمن الرد على واتساب')} value={n.wa_avg_minutes == null ? '—' : t(`${num(n.wa_avg_minutes)} min`, `${num(n.wa_avg_minutes)} د`)}
        change={<Change now={n.wa_avg_minutes} before={b.wa_avg_minutes} kind="minutes" lowerIsBetter />} active={open?.initial === 'wa'} onOpen={() => toggle({ initial: 'wa', keys: wa })}
        sub={<>{t('working-hours clock, by a person', 'من بدء الدوام، رد من موظف')}{b.wa_avg_minutes != null ? ` · ${t('before', 'قبلها')} ${num(b.wa_avg_minutes)}` : ''}</>} />
      <Tile label={t('WhatsApp replied within an hour', 'نسبة الرد على واتساب')} value={waRate == null ? '—' : `${num(waRate)}%`}
        change={<Change now={waRate} before={waRateB} kind="points" />} active={open?.initial === 'wa_late'} onOpen={() => toggle({ initial: 'wa_late', keys: wa })}
        sub={t(`${n.wa_within_hour} of ${n.wa_conversations} within a working hour · ${n.wa_replied} replied`, `${num(n.wa_within_hour)} من ${num(n.wa_conversations)} خلال ساعة عمل · ردّ على ${num(n.wa_replied)}`)} />
    </div>
    {open && <Drill api={api} period={period} keys={open.keys} initial={open.initial} onClose={() => setOpen(null)} />}
    <div className="grid gap-3 lg:grid-cols-2">
      <div className="rounded-xl bg-white border border-sand/50 p-3 space-y-1">
        <div className="flex items-center justify-between"><b className="text-sm text-chocolate">{t('Five random chats to review', 'محادثات عشوائية للمراجعة')}</b>{more}</div>
        {!data.chats.length && <p className="text-xs text-charcoal/50">{t('No conversations in this period.', 'لا محادثات في هذه الفترة.')}</p>}
        <ul className="divide-y divide-sand/40">{data.chats.map((c) => <li key={c.id}><button type="button" className="w-full text-start py-1.5 px-1 hover:bg-cream/60 rounded" onClick={() => chat.open(c)}>
          <span className="text-sm font-semibold text-chocolate">{c.name || t('No name', 'بدون اسم')}</span>
          <span className="block text-xs text-charcoal/60">{c.line === 'rep' ? t('rep’s line', 'خط المندوب') : t('main number', 'الرقم الموحد')} · {when(c.at, isAr)} · {c.minutes != null ? t(`replied after ${c.minutes} min`, `رُدّ بعد ${num(c.minutes)} د`) : <span className="text-red-700">{t('no reply', 'بلا رد')}</span>}</span>
        </button></li>)}</ul>
      </div>
      <div className="rounded-xl bg-white border border-sand/50 p-3 space-y-1">
        <div className="flex items-center justify-between"><b className="text-sm text-chocolate">{t('Five random calls to listen to', 'مكالمات عشوائية للاستماع')}</b>{more}</div>
        {!data.calls_sample.length && <p className="text-xs text-charcoal/50">{t('No answered calls in this period.', 'لا مكالمات مجابة في هذه الفترة.')}</p>}
        <ul className="divide-y divide-sand/40">{data.calls_sample.map((c) => <li key={c.id}><button type="button" className="w-full text-start py-1.5 px-1 hover:bg-cream/60 rounded" onClick={() => navigate(`/model/phone_calls/${c.id}`)}>
          <span className="text-sm font-semibold text-chocolate">{c.name || t('Unknown number', 'رقم غير معروف')}</span>
          <span className="block text-xs text-charcoal/60">{c.direction === 'inbound' ? t('in', 'وارد') : t('out', 'صادر')} · {when(c.at, isAr)} · {clock(c.seconds)}{c.agent ? ` · ${c.agent}` : ''} · {c.recorded ? t('recording', 'تسجيل') : t('no recording', 'بلا تسجيل')}</span>
        </button></li>)}</ul>
      </div>
    </div>
    {chat.modal}
  </div>;
}

// ------------------------------------------------------------------ sales
const ACTIVITY: { key: InterestedActivity; en: string; ar: string }[] = [
  { key: 'any', en: 'Any time', ar: 'أي وقت' }, { key: '24h', en: 'Last 24 hours', ar: 'آخر ٢٤ ساعة' }, { key: '7d', en: 'Last 7 days', ar: 'آخر ٧ أيام' },
  { key: '30d', en: 'Last 30 days', ar: 'آخر ٣٠ يوماً' }, { key: 'older', en: 'Over 30 days ago', ar: 'أقدم من ٣٠ يوماً' }, { key: 'none', en: 'No activity', ar: 'بلا نشاط' },
];
const NEXT: Record<string, [string, string]> = { call: ['Call', 'اتصال'], whatsapp: ['WhatsApp', 'واتساب'], visit: ['Visit', 'زيارة'], meeting: ['Meeting', 'اجتماع'], email: ['Email', 'بريد'] };

function InterestedList({ api }: { api: DashboardsApi }) {
  const { num, t, isAr } = useFmt();
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [project, setProject] = useState<string | null>(null);
  const [activity, setActivity] = useState<InterestedActivity>('any');
  const [data, setData] = useState<InterestedPage | null>(null);
  const [options, setOptions] = useState<InterestedPage['project_options']>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true; setError('');
    api.interested((page - 1) * 10, project, activity).then((d) => { if (live) { setData(d); if (d.project_options?.length) setOptions(d.project_options); } }, (e) => { if (live) setError(err(e)); });
    return () => { live = false; };
  }, [api, page, project, activity]);
  const next = (v: string) => (NEXT[v] ? (isAr ? NEXT[v][1] : NEXT[v][0]) : taskTypeLabel(v, isAr));
  if (!data) return <Wait error={error} />;
  const pages = Math.max(1, Math.ceil(data.total / 10));
  return <div className="rounded-xl bg-white border border-sand/50 p-3 space-y-2">
    <b className="text-sm text-chocolate">{t(`Interested clients (${data.total} of ${data.all})`, `العملاء المهتمون (${num(data.total)} من ${num(data.all)})`)}</b>
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <label className="flex items-center gap-1.5"><span className="text-charcoal/60">{t('Project', 'المشروع')}</span>
        <select className="form-input w-auto py-1 text-xs" value={project ?? ''} onChange={(e) => { setProject(e.target.value || null); setPage(1); }}>
          <option value="">{t('All projects', 'كل المشاريع')}</option>
          {options.map((o) => <option key={o.id} value={o.id}>{o.name} ({num(o.clients)})</option>)}
        </select></label>
      <span className="text-charcoal/60">{t('Last activity', 'آخر نشاط')}</span>
      {ACTIVITY.map((a) => <button key={a.key} type="button" onClick={() => { setActivity(a.key); setPage(1); }}
        className={`rounded-full px-2.5 py-1 border ${activity === a.key ? 'bg-chocolate text-white border-chocolate' : 'bg-white border-sand'}`}>{isAr ? a.ar : a.en}</button>)}
    </div>
    <p className="text-[11px] text-charcoal/50">{t('A client’s projects come from their bot taps, appointments, visits and the ad that brought them.', 'مشاريع العميل من ضغطاته في البوت ومواعيده وزياراته والإعلان الذي جاء منه.')}</p>
    <div className="overflow-x-auto"><table className="w-full text-sm">
      <thead><tr className="text-xs text-charcoal/55">{[t('Client', 'العميل'), t('Last action', 'آخر إجراء'), t('Next action', 'الإجراء التالي'), t('Last update', 'آخر تحديث')].map((h) => <th key={h} className="text-start font-semibold py-1 px-1">{h}</th>)}</tr></thead>
      <tbody>{data.clients.map((c) => <tr key={c.client_id} className="border-t border-sand/40 align-top hover:bg-cream/60 cursor-pointer" onClick={() => navigate(`/model/clients/${c.client_id}`)}>
        <td className="py-1.5 px-1"><span className="font-semibold text-chocolate">{c.name || t('No name', 'بدون اسم')}</span>{c.owner ? <span className="block text-[11px] text-charcoal/50">{c.owner}</span> : null}</td>
        <td className="px-1 text-xs">{c.last_action ? <>{taskTypeLabel(c.last_action.type ?? '—', isAr)}{c.last_action.result ? ` · ${resultLabel(c.last_action.result, isAr)}` : ''}<span className="block text-[11px] text-charcoal/50">{when(c.last_action.at, isAr)}</span></>
          : c.last_activity_at ? when(c.last_activity_at, isAr) : '—'}</td>
        <td className="px-1 text-xs">{c.next_action ? <>{next(c.next_action)}<span className={`block text-[11px] ${c.next_action_due_at && Date.parse(c.next_action_due_at) < Date.now() ? 'text-red-700' : 'text-charcoal/50'}`}>{when(c.next_action_due_at, isAr)}</span></>
          : <span className="text-red-700">{t('None', 'لا يوجد')}</span>}</td>
        <td className="px-1 text-xs">{when(c.updated_at, isAr)}</td>
      </tr>)}</tbody></table></div>
    {!data.clients.length && <p className="text-sm text-charcoal/50">{t('No interested clients match.', 'لا عملاء مهتمون مطابقون.')}</p>}
    {data.total > 10 && <ClientPagination page={page} pageSize={10} pageCount={pages} total={data.total} start={(page - 1) * 10 + 1} end={Math.min(page * 10, data.total)} isAr={isAr} hidePageSize
      label={t('Interested clients pages', 'صفحات العملاء المهتمين')} onPageSizeChange={() => undefined} onPageChange={(p) => { if (Number.isFinite(p)) setPage(Math.min(Math.max(Math.trunc(p), 1), pages)); }} />}
  </div>;
}

export function KeySales({ period, api = dashboardsApi }: { period: TabPeriod; api?: DashboardsApi }) {
  const { num, t } = useFmt();
  const [open, setOpen] = useState<Open>(null);
  const { data, error } = useKey(api, period, 0);
  if (!data) return <Wait error={error} />;
  const n = data.now, b = data.before;
  const done = pct(n.tasks_done, n.tasks_due), doneB = pct(b.tasks_done, b.tasks_due);
  const toggle = (o: NonNullable<Open>) => setOpen((x) => (x?.initial === o.initial ? null : o));
  const results: DrillKey[] = ['booked', 'visited', 'reserved', 'closed'];
  const tiles: { label: string; value: string; change: ReactNode; sub: ReactNode; open: NonNullable<Open> }[] = [
    { label: t('Tasks completed', 'إنجاز المهام'), value: done == null ? '—' : `${num(done)}%`, change: <Change now={done} before={doneB} kind="points" />,
      sub: t(`${n.tasks_done} of ${n.tasks_due} due · ${n.tasks_same_day} on their day`, `${num(n.tasks_done)} من ${num(n.tasks_due)} · ${num(n.tasks_same_day)} في يومها`), open: { initial: 'tasks_due', keys: ['tasks_due', 'tasks_not_done'] } },
    { label: t('Interested', 'مهتمون'), value: num(data.interested_now), change: null, sub: t(`${n.became_interested} became interested in the period`, `${num(n.became_interested)} أصبحوا مهتمين في الفترة`), open: { initial: 'became_interested', keys: ['became_interested'] } },
    { label: t('Appointments', 'مواعيد'), value: num(n.booked), change: <Change now={n.booked} before={b.booked} kind="percent" />, sub: t(`before: ${b.booked}`, `قبلها: ${num(b.booked)}`), open: { initial: 'booked', keys: results } },
    { label: t('Visits', 'زيارات'), value: num(n.visited), change: <Change now={n.visited} before={b.visited} kind="percent" />, sub: t(`before: ${b.visited}`, `قبلها: ${num(b.visited)}`), open: { initial: 'visited', keys: results } },
    { label: t('Reservations', 'حجوزات'), value: num(n.reserved), change: <Change now={n.reserved} before={b.reserved} kind="percent" />, sub: t(`before: ${b.reserved}`, `قبلها: ${num(b.reserved)}`), open: { initial: 'reserved', keys: results } },
    { label: t('Closed won', 'مغلق ناجح'), value: num(n.closed), change: <Change now={n.closed} before={b.closed} kind="percent" />, sub: t('stage changes since 16 Oct', 'تغيّرات المرحلة منذ ١٦ أكتوبر'), open: { initial: 'closed', keys: results } },
  ];
  return <div className="space-y-3">
    <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">{tiles.map((x) => <Tile key={x.label} label={x.label} value={x.value} change={x.change} sub={x.sub}
      active={open?.initial === x.open.initial} onOpen={() => toggle(x.open)} />)}</div>
    {open && <Drill api={api} period={period} keys={open.keys} initial={open.initial} onClose={() => setOpen(null)} />}
    <InterestedList api={api} />
  </div>;
}

// ------------------------------------------------------------------ marketing
export function KeyMarketing({ period, api = dashboardsApi }: { period: TabPeriod; api?: DashboardsApi }) {
  const { num, money, t } = useFmt();
  const [campaign, setCampaign] = useState<string | null>(null);
  const [open, setOpen] = useState<'leads' | 'ads' | null>(null);
  const { data, error } = useAds(api, period, campaign);
  if (!data) return <Wait error={error} />;
  const n = data.totals.now, b = data.totals.before, cur = data.currency;
  const ctr = pct(n.link_clicks, n.impressions), ctrB = pct(b.link_clicks, b.impressions);
  const cpl = n.leads ? n.spend / n.leads : null, cplB = b.leads ? b.spend / b.leads : null;
  const ranked = (min: number) => data.ads.filter((a) => a.leads >= min).sort((x, y) => x.spend / x.leads - y.spend / y.leads);
  const best = (ranked(2).length ? ranked(2) : ranked(1)).slice(0, 3);
  const flip = (k: 'leads' | 'ads') => setOpen((x) => (x === k ? null : k));
  return <div className="space-y-3">
    <label className="flex items-center gap-2 text-xs"><span className="text-charcoal/60">{t('Campaign', 'الحملة')}</span>
      <select className="form-input w-auto py-1 text-xs" value={campaign ?? ''} onChange={(e) => setCampaign(e.target.value || null)}>
        <option value="">{t('All campaigns', 'كل الحملات')}</option>
        {(data.campaign_options ?? []).map((c) => <option key={c.meta_id} value={c.meta_id}>{c.name ?? c.meta_id}{c.status === 'ACTIVE' ? '' : ` (${t('paused', 'متوقفة')})`}</option>)}
      </select></label>
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <Tile label={t('Leads from ads', 'العملاء من الإعلانات')} value={num(n.leads)} change={<Change now={n.leads} before={b.leads} kind="percent" />} sub={t(`${n.new_clients} new`, `${num(n.new_clients)} جدد`)}
        active={open === 'leads'} onOpen={() => flip('leads')} />
      <Tile label={t('Spend', 'الصرف')} value={money(n.spend, cur)} sub={t(`before: ${money(b.spend, cur)}`, `قبلها: ${money(b.spend, cur)}`)} active={open === 'ads'} onOpen={() => flip('ads')} />
      <Tile label="CTR" value={ctr == null ? '—' : `${num(ctr, 2)}%`} change={<Change now={ctr} before={ctrB} kind="percent" />} sub={t(`${n.link_clicks} clicks · ${n.impressions} impressions`, `${num(n.link_clicks)} نقرة · ${num(n.impressions)} ظهور`)}
        active={open === 'ads'} onOpen={() => flip('ads')} />
      <Tile label={t('Cost per lead', 'تكلفة العميل CPL')} value={money(cpl, cur)} change={<Change now={cpl} before={cplB} kind="percent" lowerIsBetter />} sub={t(`before: ${money(cplB, cur)}`, `قبلها: ${money(cplB, cur)}`)}
        active={open === 'ads'} onOpen={() => flip('ads')} />
    </div>
    {open === 'leads' && <Drill api={api} period={period} keys={['leads']} initial="leads" onClose={() => setOpen(null)} />}
    {open === 'ads' && <div className="rounded-xl border border-copper/40 bg-white p-3"><AdsPerAd period={period} api={api} campaign={campaign} /></div>}
    <div className="rounded-xl bg-white border border-sand/50 p-3 space-y-1">
      <b className="text-sm text-chocolate">{t('Best ads (lowest cost per lead)', 'أفضل الإعلانات (أقل تكلفة لكل عميل)')}</b>
      {!best.length && <p className="text-xs text-charcoal/50">{t('No ad brought a lead in this period.', 'لم يأتِ عميل من أي إعلان في هذه الفترة.')}</p>}
      <ol className="space-y-1">{best.map((a, i) => <li key={a.meta_id} className="text-sm flex flex-wrap items-baseline gap-x-2">
        <b className="text-chocolate">{num(i + 1)}.</b><span dir="ltr" className="font-semibold">{a.name ?? a.meta_id}</span>
        <span className="text-xs text-charcoal/60">{money(a.spend / a.leads, cur)} {t('per lead', 'للعميل')} · {num(a.leads)} {t('leads', 'عملاء')}{a.booked ? ` · ${num(a.booked)} ${t('booked', 'مواعيد')}` : ''}</span>
      </li>)}</ol>
    </div>
  </div>;
}
