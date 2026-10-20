/**
 * «الأهم», the main dashboard (owner, 20 October 2026): each department's
 * headline numbers for the period against the same days before it, and one
 * list to act on. Clients tagged «تجاهل» in ManyChat are never counted
 * (docs/sales/key-numbers.md).
 */
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, RefreshCw } from 'lucide-react';
import { dashboardsApi, type DashboardsApi, type InterestedClient, type KeyNumbers, type KeyWindow } from '@/lib/dashboards/client';
import { periodTimes, type TabPeriod } from '@/lib/dashboards/catalog';
import { resultLabel, taskTypeLabel } from '@/lib/dashboards/labels';
import ClientPagination from '@/pages/Clients/components/ClientPagination';
import { useAds, useFmt } from './AdsBlocks';

const err = (e: unknown) => (e instanceof Error ? e.message : String(e));
const pct = (a: number, b: number) => (b ? (a / b) * 100 : null);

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

function Tile({ label, value, sub, change }: { label: string; value: string; sub?: ReactNode; change?: ReactNode }) {
  return <div className="rounded-xl bg-white border border-sand/50 p-3 min-w-0">
    <div className="text-xs text-charcoal/60">{label}</div>
    <div className="flex items-baseline gap-2"><span className="text-2xl font-bold text-chocolate tabular-nums">{value}</span>{change}</div>
    {sub && <div className="text-[11px] text-charcoal/55">{sub}</div>}
  </div>;
}

function Wait({ error }: { error: string }) {
  if (error) return <p role="alert" className="text-sm text-red-700">{error}</p>;
  return <p className="text-sm text-charcoal/60 flex items-center gap-2"><Loader2 size={14} className="animate-spin" /></p>;
}

const when = (iso: string | null | undefined, isAr: boolean) => (iso ? new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', {
  timeZone: 'Asia/Riyadh', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

// ------------------------------------------------------------------ customer service
export function KeyService({ period, api = dashboardsApi }: { period: TabPeriod; api?: DashboardsApi }) {
  const { num, t, isAr } = useFmt();
  const navigate = useNavigate();
  const [seed, setSeed] = useState(0);
  const { data, error } = useKey(api, period, seed);
  if (!data) return <Wait error={error} />;
  const n: KeyWindow = data.now, b: KeyWindow = data.before;
  const callRate = pct(n.calls_answered, n.calls_in_hours), callRateB = pct(b.calls_answered, b.calls_in_hours);
  const waRate = pct(n.wa_within_hour, n.wa_conversations), waRateB = pct(b.wa_within_hour, b.wa_conversations);
  const more = <button type="button" className="text-xs text-copper inline-flex items-center gap-1" onClick={() => setSeed((s) => s + 1)}><RefreshCw size={12} />{t('Five more', 'خمس غيرها')}</button>;
  return <div className="space-y-3">
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <Tile label={t('Calls answered in working hours', 'نسبة الرد على المكالمات')} value={callRate == null ? '—' : `${num(callRate)}%`}
        change={<Change now={callRate} before={callRateB} kind="points" />}
        sub={<>{t(`${n.calls_answered} of ${n.calls_in_hours} in hours`, `${num(n.calls_answered)} من ${num(n.calls_in_hours)} في الدوام`)} · {t(`outside hours ${n.calls_outside_answered}/${n.calls_outside}`, `خارج الدوام ${num(n.calls_outside_answered)}/${num(n.calls_outside)}`)}</>} />
      <Tile label={t('Average WhatsApp reply time', 'متوسط زمن الرد على واتساب')} value={n.wa_avg_minutes == null ? '—' : t(`${num(n.wa_avg_minutes)} min`, `${num(n.wa_avg_minutes)} د`)}
        change={<Change now={n.wa_avg_minutes} before={b.wa_avg_minutes} kind="minutes" lowerIsBetter />}
        sub={t('working-hours clock, by a person', 'من بدء الدوام، رد من موظف')} />
      <Tile label={t('WhatsApp replied within an hour', 'نسبة الرد على واتساب')} value={waRate == null ? '—' : `${num(waRate)}%`}
        change={<Change now={waRate} before={waRateB} kind="points" />}
        sub={t(`${n.wa_within_hour} of ${n.wa_conversations} within a working hour · ${n.wa_replied} replied`, `${num(n.wa_within_hour)} من ${num(n.wa_conversations)} خلال ساعة عمل · ردّ على ${num(n.wa_replied)}`)} />
    </div>
    <div className="grid gap-3 lg:grid-cols-2">
      <div className="rounded-xl bg-white border border-sand/50 p-3 space-y-1">
        <div className="flex items-center justify-between"><b className="text-sm text-chocolate">{t('Five random chats to review', 'محادثات عشوائية للمراجعة')}</b>{more}</div>
        {!data.chats.length && <p className="text-xs text-charcoal/50">{t('No conversations in this period.', 'لا محادثات في هذه الفترة.')}</p>}
        <ul className="divide-y divide-sand/40">{data.chats.map((c) => <li key={c.id}><button type="button" className="w-full text-start py-1.5 px-1 hover:bg-cream/60 rounded" onClick={() => c.client_id && navigate(`/model/clients/${c.client_id}`)}>
          <span className="text-sm font-semibold text-chocolate">{c.name || t('No name', 'بدون اسم')}</span>
          <span className="block text-xs text-charcoal/60">{c.line === 'rep' ? t('rep’s line', 'خط المندوب') : t('main number', 'الرقم الموحد')} · {when(c.at, isAr)} · {c.minutes != null ? t(`replied after ${c.minutes} min`, `رُدّ بعد ${num(c.minutes)} د`) : <span className="text-red-700">{t('no reply', 'بلا رد')}</span>}</span>
        </button></li>)}</ul>
      </div>
      <div className="rounded-xl bg-white border border-sand/50 p-3 space-y-1">
        <div className="flex items-center justify-between"><b className="text-sm text-chocolate">{t('Five random calls to listen to', 'مكالمات عشوائية للاستماع')}</b>{more}</div>
        {!data.calls_sample.length && <p className="text-xs text-charcoal/50">{t('No answered calls in this period.', 'لا مكالمات مجابة في هذه الفترة.')}</p>}
        <ul className="divide-y divide-sand/40">{data.calls_sample.map((c) => <li key={c.id}><button type="button" className="w-full text-start py-1.5 px-1 hover:bg-cream/60 rounded" onClick={() => navigate(`/model/phone_calls/${c.id}`)}>
          <span className="text-sm font-semibold text-chocolate">{c.name || t('Unknown number', 'رقم غير معروف')}</span>
          <span className="block text-xs text-charcoal/60">{c.direction === 'inbound' ? t('in', 'وارد') : t('out', 'صادر')} · {when(c.at, isAr)} · {c.seconds ? `${Math.floor(c.seconds / 60)}:${String(Math.round(c.seconds % 60)).padStart(2, '0')}` : '—'}{c.agent ? ` · ${c.agent}` : ''} · {c.recorded ? t('recording', 'تسجيل') : t('no recording', 'بلا تسجيل')}</span>
        </button></li>)}</ul>
      </div>
    </div>
  </div>;
}

// ------------------------------------------------------------------ sales
function InterestedList({ api }: { api: DashboardsApi }) {
  const { num, t, isAr } = useFmt();
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ total: number; clients: InterestedClient[] } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { let live = true; api.interested((page - 1) * 10).then((d) => { if (live) setData(d); }, (e) => { if (live) setError(err(e)); }); return () => { live = false; }; }, [api, page]);
  if (!data) return <Wait error={error} />;
  const pages = Math.max(1, Math.ceil(data.total / 10));
  return <div className="rounded-xl bg-white border border-sand/50 p-3 space-y-2">
    <b className="text-sm text-chocolate">{t(`Interested clients (${data.total})`, `العملاء المهتمون (${num(data.total)})`)}</b>
    <div className="overflow-x-auto"><table className="w-full text-sm">
      <thead><tr className="text-xs text-charcoal/55">{[t('Client', 'العميل'), t('Last action', 'آخر إجراء'), t('Next action', 'الإجراء التالي'), t('Last update', 'آخر تحديث')].map((h) => <th key={h} className="text-start font-semibold py-1 px-1">{h}</th>)}</tr></thead>
      <tbody>{data.clients.map((c) => <tr key={c.client_id} className="border-t border-sand/40 align-top hover:bg-cream/60 cursor-pointer" onClick={() => navigate(`/model/clients/${c.client_id}`)}>
        <td className="py-1.5 px-1"><span className="font-semibold text-chocolate">{c.name || t('No name', 'بدون اسم')}</span>{c.owner ? <span className="block text-[11px] text-charcoal/50">{c.owner}</span> : null}</td>
        <td className="px-1 text-xs">{c.last_action ? <>{taskTypeLabel(c.last_action.type ?? '—', isAr)}{c.last_action.result ? ` · ${resultLabel(c.last_action.result, isAr)}` : ''}<span className="block text-[11px] text-charcoal/50">{when(c.last_action.at, isAr)}</span></>
          : c.last_activity_at ? when(c.last_activity_at, isAr) : '—'}</td>
        <td className="px-1 text-xs">{c.next_action ? <>{taskTypeLabel(c.next_action, isAr)}<span className={`block text-[11px] ${c.next_action_due_at && Date.parse(c.next_action_due_at) < Date.now() ? 'text-red-700' : 'text-charcoal/50'}`}>{when(c.next_action_due_at, isAr)}</span></>
          : <span className="text-red-700">{t('None', 'لا يوجد')}</span>}</td>
        <td className="px-1 text-xs">{when(c.updated_at, isAr)}</td>
      </tr>)}</tbody></table></div>
    {data.total > 10 && <ClientPagination page={page} pageSize={10} pageCount={pages} total={data.total} start={(page - 1) * 10 + 1} end={Math.min(page * 10, data.total)} isAr={isAr} hidePageSize
      label={t('Interested clients pages', 'صفحات العملاء المهتمين')} onPageSizeChange={() => undefined} onPageChange={(p) => { if (Number.isFinite(p)) setPage(Math.min(Math.max(Math.trunc(p), 1), pages)); }} />}
  </div>;
}

export function KeySales({ period, api = dashboardsApi }: { period: TabPeriod; api?: DashboardsApi }) {
  const { num, t } = useFmt();
  const { data, error } = useKey(api, period, 0);
  if (!data) return <Wait error={error} />;
  const n = data.now, b = data.before;
  const done = pct(n.tasks_done, n.tasks_due), doneB = pct(b.tasks_done, b.tasks_due);
  const tiles: [string, string, ReactNode, ReactNode][] = [
    [t('Tasks completed', 'إنجاز المهام'), done == null ? '—' : `${num(done)}%`, <Change now={done} before={doneB} kind="points" />,
      t(`${n.tasks_done} of ${n.tasks_due} due · ${n.tasks_same_day} on their day`, `${num(n.tasks_done)} من ${num(n.tasks_due)} · ${num(n.tasks_same_day)} في يومها`)],
    [t('Interested', 'مهتمون'), num(data.interested_now), null, t(`${n.became_interested} became interested in the period`, `${num(n.became_interested)} أصبحوا مهتمين في الفترة`)],
    [t('Appointments', 'مواعيد'), num(n.booked), <Change now={n.booked} before={b.booked} kind="percent" />, t(`before: ${b.booked}`, `قبلها: ${num(b.booked)}`)],
    [t('Visits', 'زيارات'), num(n.visited), <Change now={n.visited} before={b.visited} kind="percent" />, t(`before: ${b.visited}`, `قبلها: ${num(b.visited)}`)],
    [t('Reservations', 'حجوزات'), num(n.reserved), <Change now={n.reserved} before={b.reserved} kind="percent" />, t(`before: ${b.reserved}`, `قبلها: ${num(b.reserved)}`)],
    [t('Closed won', 'مغلق ناجح'), num(n.closed), <Change now={n.closed} before={b.closed} kind="percent" />, t('stage changes since 16 Oct', 'تغيّرات المرحلة منذ ١٦ أكتوبر')],
  ];
  return <div className="space-y-3">
    <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">{tiles.map(([l, v, c, s]) => <Tile key={l} label={l} value={v} change={c} sub={s} />)}</div>
    <InterestedList api={api} />
  </div>;
}

// ------------------------------------------------------------------ marketing
export function KeyMarketing({ period, api = dashboardsApi }: { period: TabPeriod; api?: DashboardsApi }) {
  const { num, money, t } = useFmt();
  const { data, error } = useAds(api, period);
  if (!data) return <Wait error={error} />;
  const n = data.totals.now, b = data.totals.before, cur = data.currency;
  const ctr = pct(n.link_clicks, n.impressions), ctrB = pct(b.link_clicks, b.impressions);
  const cpl = n.leads ? n.spend / n.leads : null, cplB = b.leads ? b.spend / b.leads : null;
  const ranked = (min: number) => data.ads.filter((a) => a.leads >= min).sort((x, y) => x.spend / x.leads - y.spend / y.leads);
  const best = (ranked(2).length ? ranked(2) : ranked(1)).slice(0, 3);
  return <div className="space-y-3">
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <Tile label={t('Leads from ads', 'العملاء من الإعلانات')} value={num(n.leads)} change={<Change now={n.leads} before={b.leads} kind="percent" />} sub={t(`${n.new_clients} new`, `${num(n.new_clients)} جدد`)} />
      <Tile label={t('Spend', 'الصرف')} value={money(n.spend, cur)} sub={t(`before: ${money(b.spend, cur)}`, `قبلها: ${money(b.spend, cur)}`)} />
      <Tile label="CTR" value={ctr == null ? '—' : `${num(ctr, 2)}%`} change={<Change now={ctr} before={ctrB} kind="percent" />} sub={t(`${n.link_clicks} clicks · ${n.impressions} impressions`, `${num(n.link_clicks)} نقرة · ${num(n.impressions)} ظهور`)} />
      <Tile label={t('Cost per lead', 'تكلفة العميل CPL')} value={money(cpl, cur)} change={<Change now={cpl} before={cplB} kind="percent" lowerIsBetter />} sub={t(`before: ${money(cplB, cur)}`, `قبلها: ${money(cplB, cur)}`)} />
    </div>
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
