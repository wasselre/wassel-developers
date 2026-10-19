/**
 * The home page as a sales control room (docs/sales/home-page.md):
 * what needs attention now, how today or the last 7 days went against the
 * period before, where new clients came from, the team, hot clients with no
 * appointment, visits today and tomorrow, and projects. Every number and name
 * opens what is behind it. Accounts outside the Sales team see the quick
 * actions only.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CalendarClock, Flame, Loader2, MessageCircleWarning, PhoneMissed, Plus, RefreshCw, UserX } from 'lucide-react';
import Button from '@/components/ui/Button';
import { useAppStore } from '@/stores/appStore';
import { useFieldRep } from '@/lib/access/fieldRep';
import { change, homeApi, notSales, type HomeApi, type HomeList, type HomeNow, type HomePeriod, type HomeRange, type HomeRow } from '@/lib/home/client';
import { resultLabel, tapLabel, taskTypeLabel } from '@/lib/dashboards/labels';

const num = (n: number, isAr: boolean) => n.toLocaleString(isAr ? 'ar-SA' : 'en-US');
const when = (iso: string | null | undefined, isAr: boolean) => (iso ? new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', {
  timeZone: 'Asia/Riyadh', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const clock = (iso: string | null | undefined, isAr: boolean) => (iso ? new Date(iso).toLocaleTimeString(isAr ? 'ar-SA' : 'en-GB', {
  timeZone: 'Asia/Riyadh', hour: '2-digit', minute: '2-digit' }) : '—');
const riyadhDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });
const err = (e: unknown) => (e instanceof Error ? e.message : String(e));

type AttentionKey = 'overdue' | 'waiting' | 'missed_calls' | 'no_task';
const STATUS: Record<string, [string, string]> = {
  scheduled: ['Booked', 'مجدول'], confirmed: ['Confirmed', 'مؤكد'], rescheduled: ['Rescheduled', 'معاد جدولته'],
};
const SOURCES: Record<string, [string, string]> = {
  broadcast: ['Broadcasts', 'البث'], campaign: ['ManyChat campaigns', 'حملات ManyChat'], call: ['Calls', 'اتصالات'],
  manual: ['Added in the app', 'أضيف يدوياً'], whatsapp: ['WhatsApp bot', 'بوت واتساب'],
};

function Section({ title, hint, children, action }: { title: string; hint?: string; children: ReactNode; action?: ReactNode }) {
  return <section className="card p-4 sm:p-5 space-y-3">
    <div className="flex items-start justify-between gap-2">
      <div><h2 className="font-bold text-chocolate">{title}</h2>{hint && <p className="text-[11px] text-charcoal/50">{hint}</p>}</div>{action}
    </div>
    {children}
  </section>;
}

export function HomeView({ api = homeApi }: { api?: HomeApi }) {
  const { t: tr } = useTranslation();
  const navigate = useNavigate();
  const isAr = useAppStore((s) => s.language) === 'ar';
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const [range, setRange] = useState<HomeRange>('today');
  const [now, setNow] = useState<HomeNow | null>(null);
  const [period, setPeriod] = useState<HomePeriod | null>(null);
  const [error, setError] = useState('');
  const [blocked, setBlocked] = useState(false);
  const [open, setOpen] = useState<AttentionKey | null>(null);
  const [loading, setLoading] = useState(false);

  const fail = useCallback((e: unknown) => { if (notSales(e)) setBlocked(true); else setError(err(e)); }, []);
  const loadNow = useCallback(() => { setLoading(true); api.now().then(setNow, fail).finally(() => setLoading(false)); }, [api, fail]);
  useEffect(() => { loadNow(); }, [loadNow]);
  useEffect(() => { setPeriod(null); api.period(range).then(setPeriod, fail); }, [api, range, fail]);

  const openClient = (id: string | null | undefined) => id && navigate(`/model/clients/${id}`);
  const openTask = (id: string | undefined) => id && navigate(`/model/followups/${id}`);
  const hour = Number(new Date().toLocaleString('en-GB', { timeZone: 'Asia/Riyadh', hour: '2-digit', hour12: false }));

  const actions = <div className="flex flex-wrap gap-2">
    <Button onClick={() => navigate('/model/clients/new')}><Plus size={16} />{tr('home.new_client')}</Button>
    <Button variant="secondary" onClick={() => navigate('/model/followups/new')}><Plus size={16} />{tr('home.new_followup')}</Button>
  </div>;

  const header = <div className="flex flex-wrap items-end justify-between gap-3">
    <div>
      <h1 className="text-2xl font-bold text-chocolate">{hour < 12 ? t('Good morning', 'صباح الخير') : t('Good evening', 'مساء الخير')}</h1>
      <p className="text-sm text-charcoal/50">{new Date().toLocaleDateString(isAr ? 'ar-SA' : 'en-GB', { timeZone: 'Asia/Riyadh', weekday: 'long', day: 'numeric', month: 'long' })}</p>
    </div>
    {actions}
  </div>;

  if (blocked) return <div className="max-w-6xl space-y-6">{header}
    <p className="text-sm text-charcoal/60">{t('The sales overview is for the Sales team. Ask an administrator to add you to it.', 'ملخص المبيعات لفريق المبيعات. اطلب من مدير النظام إضافتك إليه.')}</p></div>;

  const attention: { key: AttentionKey; label: string; icon: typeof AlertTriangle; danger?: boolean }[] = [
    { key: 'overdue', label: t('Overdue tasks', 'مهام متأخرة'), icon: AlertTriangle, danger: true },
    { key: 'waiting', label: t('Waiting for a reply over an hour', 'ينتظر رداً أكثر من ساعة'), icon: MessageCircleWarning },
    { key: 'missed_calls', label: t('Missed calls not returned', 'مكالمات فائتة بلا رد'), icon: PhoneMissed },
    { key: 'no_task', label: t('Wrote or tapped, no task', 'تواصل ولا توجد له مهمة'), icon: UserX },
  ];
  const describe = (key: AttentionKey, r: HomeRow) => {
    if (key === 'overdue') return `${taskTypeLabel(r.type ?? '—', isAr)} · ${r.rep ?? t('Unassigned', 'غير مسندة')} · ${t('due', 'موعدها')} ${when(r.at, isAr)}`;
    if (key === 'waiting') return `${r.text ? `«${r.text}» · ` : ''}${when(r.at, isAr)}`;
    if (key === 'missed_calls') return `${when(r.at, isAr)} · ${r.rep ?? t('Unassigned', 'غير مسندة')}`;
    return `${r.what === 'message' ? t('WhatsApp message', 'رسالة واتساب') : r.what ?? ''} · ${when(r.at, isAr)}`;
  };
  const list: HomeList | null = now && open ? now[open] : null;

  const metrics: { key: keyof HomePeriod['now']; label: string }[] = [
    { key: 'new_clients', label: t('New clients', 'عملاء جدد') }, { key: 'reached', label: t('Reached', 'تم الوصول') },
    { key: 'booked', label: t('Appointments booked', 'مواعيد محجوزة') }, { key: 'visits', label: t('Visits', 'زيارات') },
    { key: 'reserved', label: t('Units reserved', 'حجز وحدات') },
  ];
  const vs = range === 'today' ? t('vs yesterday at this hour', 'مقارنة بأمس في نفس الوقت') : t('last 7 days vs the 7 before', 'آخر ٧ أيام مقارنة بالسبعة قبلها');
  const today = riyadhDay(new Date());
  const maxSource = Math.max(1, ...(period?.sources ?? []).map((s) => s.clients));

  return <div className="max-w-6xl space-y-5">
    {header}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}

    {/* 1 · what needs attention now */}
    <Section title={t('Needs attention now', 'يحتاج انتباهك الآن')} action={<button type="button" aria-label={t('Refresh', 'تحديث')} onClick={loadNow} className="text-charcoal/50"><RefreshCw size={15} className={loading ? 'animate-spin' : ''} /></button>}>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">{attention.map(({ key, label, icon: Icon, danger }) => {
        const n = now?.[key].count ?? null;
        const tone = !n ? 'bg-cream text-charcoal/60' : danger ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-800';
        return <button key={key} type="button" onClick={() => setOpen(open === key ? null : key)} aria-expanded={open === key}
          className={`rounded-xl p-3 text-start ${tone} ${open === key ? 'ring-2 ring-copper/50' : ''}`}>
          <span className="flex items-center gap-2 text-2xl font-bold tabular-nums">{n === null ? <Loader2 size={18} className="animate-spin" /> : num(n, isAr)}<Icon size={18} className="opacity-60" /></span>
          <span className="text-xs">{label}</span>
        </button>;
      })}</div>
      {list && open && <div className="rounded-xl border border-sand p-3">
        {list.rows.length ? <ul className="divide-y divide-sand/50 max-h-96 overflow-y-auto">{list.rows.map((r, i) => <li key={`${r.task_id ?? r.client_id}-${i}`}>
          <button type="button" className="w-full text-start py-2 hover:bg-cream/60 px-1 rounded" onClick={() => (r.task_id ? openTask(r.task_id) : openClient(r.client_id))}>
            <span className="font-semibold text-sm text-chocolate">{r.name || t('No name', 'بدون اسم')}</span>
            <span className="block text-xs text-charcoal/60">{describe(open, r)}</span>
          </button></li>)}</ul> : <p className="text-sm text-charcoal/50">{t('Nothing here now.', 'لا شيء هنا الآن.')}</p>}
        {list.count > list.rows.length && <p className="text-xs text-charcoal/50 pt-2">{t(`Showing ${list.rows.length} of ${list.count}.`, `يظهر ${num(list.rows.length, true)} من ${num(list.count, true)}.`)}</p>}
      </div>}
    </Section>

    {/* period switch */}
    <div className="flex items-center gap-2">
      {(['today', 'week'] as const).map((r) => <button key={r} type="button" onClick={() => setRange(r)}
        className={`rounded-full px-4 py-1.5 text-sm border ${range === r ? 'bg-chocolate text-white border-chocolate' : 'bg-white border-sand'}`}>
        {r === 'today' ? t('Today', 'اليوم') : t('Last 7 days', 'آخر ٧ أيام')}</button>)}
      {!period && <Loader2 size={15} className="animate-spin text-charcoal/50" />}
    </div>

    {/* 2 · this period against the one before */}
    <Section title={range === 'today' ? t('Today', 'اليوم') : t('Last 7 days', 'آخر ٧ أيام')} hint={vs}>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">{metrics.map(({ key, label }) => {
        const n = period?.now[key] ?? null; const b = period?.before[key] ?? 0; const c = n === null ? null : change(n, b);
        return <div key={key} className="rounded-xl bg-cream/70 p-3">
          <div className="text-xs text-charcoal/60">{label}</div>
          <div className="text-2xl font-bold text-chocolate tabular-nums">{n === null ? '…' : num(n, isAr)}</div>
          {c && <div className={`text-xs ${c.tone === 'up' ? 'text-emerald-700' : c.tone === 'down' ? 'text-red-700' : 'text-charcoal/50'}`}><span dir="ltr" className="inline-block">{c.text}</span> <span className="text-charcoal/40">({num(b, isAr)})</span></div>}
        </div>;
      })}</div>
    </Section>

    <div className="grid gap-5 lg:grid-cols-2">
      {/* 3 · where new clients came from */}
      <Section title={t('Where new clients came from', 'من أين جاء العملاء الجدد')} hint={t('And how many of them we contacted', 'وكم منهم تواصلنا معه')}>
        {period && !period.sources.length && <p className="text-sm text-charcoal/50">{t('No new clients in this period.', 'لا عملاء جدد في هذه الفترة.')}</p>}
        <div className="space-y-2">{period?.sources.map((s) => <div key={s.source} className="grid grid-cols-[7rem_1fr_auto] items-center gap-2 text-sm">
          <span>{isAr ? SOURCES[s.source]?.[1] : SOURCES[s.source]?.[0]}</span>
          <span className="h-2.5 rounded-full bg-sand/40 overflow-hidden"><span className="block h-full bg-copper" style={{ width: `${Math.round((s.clients / maxSource) * 100)}%` }} /></span>
          <span className="tabular-nums text-xs"><b>{num(s.clients, isAr)}</b> <span className={s.contacted < s.clients ? 'text-amber-700' : 'text-charcoal/50'}>· {t('contacted', 'تواصلنا مع')} {num(s.contacted, isAr)}</span></span>
        </div>)}</div>
      </Section>

      {/* 4 · the team */}
      <Section title={t('The team', 'الفريق')} hint={t('Done and calls in this period; due and overdue now', 'المنجزة والمكالمات في الفترة؛ المتبقية والمتأخرة الآن')}>
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead><tr className="text-xs text-charcoal/55">{[t('Person', 'الموظف'), t('Done', 'منجزة'), t('Due today', 'متبقية اليوم'), t('Overdue', 'متأخرة'), t('Calls', 'مكالمات'), t('Booked', 'مواعيد')].map((h) => <th key={h} className="text-start font-semibold py-1 px-1">{h}</th>)}</tr></thead>
          <tbody>{period?.team.map((r) => <tr key={r.user_id ?? 'none'} className="border-t border-sand/40">
            <td className="py-1.5 px-1">{r.user_id ? r.name : t('Unassigned', 'غير مسندة')}</td>
            <td className="px-1 tabular-nums">{num(r.done, isAr)}</td><td className="px-1 tabular-nums">{num(r.due, isAr)}</td>
            <td className={`px-1 tabular-nums ${r.overdue ? 'text-red-700 font-semibold' : ''}`}>{num(r.overdue, isAr)}</td>
            <td className="px-1 tabular-nums">{num(r.calls, isAr)}{r.calls ? <span className="text-charcoal/45"> ({num(r.connected, isAr)})</span> : null}</td>
            <td className="px-1 tabular-nums">{num(r.booked, isAr)}</td>
          </tr>)}</tbody></table></div>
      </Section>
    </div>

    <div className="grid gap-5 lg:grid-cols-2">
      {/* 5 · hot clients with no appointment */}
      <Section title={t('Hot clients with no appointment', 'عملاء ساخنون بلا موعد')} hint={t('Asked for a visit or sales, registered interest, or interested — last 48 hours', 'طلبوا زيارة أو المبيعات أو سجلوا اهتماماً أو كانت النتيجة مهتم — آخر ٤٨ ساعة')}
        action={now ? <span className="flex items-center gap-1 text-sm text-copper font-semibold"><Flame size={15} />{num(now.hot_count, isAr)}</span> : undefined}>
        {now && !now.hot.length && <p className="text-sm text-charcoal/50">{t('None right now.', 'لا أحد الآن.')}</p>}
        <ul className="divide-y divide-sand/50">{now?.hot.map((r) => <li key={r.client_id}><button type="button" className="w-full text-start py-2 px-1 hover:bg-cream/60 rounded" onClick={() => openClient(r.client_id)}>
          <span className="font-semibold text-sm text-chocolate">{r.name || t('No name', 'بدون اسم')}</span>
          <span className="block text-xs text-charcoal/60">{r.why?.startsWith('result:') ? resultLabel(r.why.slice(7), isAr) : tapLabel(r.why ?? '', isAr)} · {when(r.at, isAr)}</span>
        </button></li>)}</ul>
      </Section>

      {/* 6 · visits today and tomorrow */}
      <Section title={t('Visits today and tomorrow', 'الزيارات اليوم وغداً')}>
        {now && !now.visits.length && <p className="text-sm text-charcoal/50">{t('No visits booked for today or tomorrow.', 'لا زيارات محجوزة اليوم أو غداً.')}</p>}
        <ul className="divide-y divide-sand/50">{now?.visits.map((v) => <li key={v.id}><button type="button" className="w-full text-start py-2 px-1 hover:bg-cream/60 rounded flex items-center gap-3" onClick={() => navigate(`/model/appointments/${v.id}`)}>
          <CalendarClock size={16} className="text-copper shrink-0" />
          <span className="min-w-0"><span className="font-semibold text-sm text-chocolate">{v.at && riyadhDay(new Date(v.at)) !== today ? `${t('Tomorrow', 'غداً')} ` : ''}{clock(v.at, isAr)} · {v.name || t('No name', 'بدون اسم')}</span>
            <span className="block text-xs text-charcoal/60">{v.project ?? '—'} · {v.rep ?? t('Unassigned', 'غير مسندة')} · <span className={v.status === 'confirmed' ? 'text-emerald-700' : 'text-amber-700'}>{isAr ? STATUS[v.status]?.[1] ?? v.status : STATUS[v.status]?.[0] ?? v.status}</span></span></span>
        </button></li>)}</ul>
      </Section>
    </div>

    {/* 7 · projects */}
    <Section title={t('Projects', 'المشاريع')} hint={t('Interest is clients who tapped the project in the bot; units are still for sale', 'الاهتمام = عملاء ضغطوا على المشروع في البوت؛ الوحدات = المتاحة للبيع')}>
      <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead><tr className="text-xs text-charcoal/55">{[t('Project', 'المشروع'), t('Interest', 'اهتمام'), t('Booked', 'مواعيد'), t('Visits', 'زيارات'), t('Reserved', 'حجوزات'), t('Units for sale', 'وحدات متاحة')].map((h) => <th key={h} className="text-start font-semibold py-1 px-1">{h}</th>)}</tr></thead>
        <tbody>{period?.projects.map((p) => <tr key={p.id} className="border-t border-sand/40 hover:bg-cream/60 cursor-pointer" onClick={() => navigate(`/model/all_projects/${p.id}`)}>
          <td className="py-1.5 px-1 text-chocolate font-semibold">{p.name ?? '—'}</td>
          {[p.interest, p.booked, p.visits, p.reserved, p.units].map((n, i) => <td key={i} className="px-1 tabular-nums">{num(n, isAr)}</td>)}
        </tr>)}</tbody></table></div>
    </Section>
  </div>;
}

export default function HomePage() {
  // A field sales rep opens the app on My Work (owner, 2026-10-19; docs/sales/field-rep-view.md).
  // Until the answer is known the home page shows as usual, so nobody waits for it.
  const { fieldRep, known } = useFieldRep();
  if (known && fieldRep) return <Navigate to="/sales-workspace/work-queue" replace />;
  return <HomeView />;
}
