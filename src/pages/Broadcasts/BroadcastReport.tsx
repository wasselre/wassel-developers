/**
 * One broadcast's report (docs/manychat-broadcasts.md). ManyChat's own send
 * status per contact, every button each client tapped, what those clients did
 * later, and the clients who need follow-up. Unknown or not-yet-collected data
 * is shown as such — never as "no response".
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Link2, Loader2, RefreshCw, TriangleAlert } from 'lucide-react';
import BroadcastFollowUp from './BroadcastFollowUp';
import { broadcastError, type BroadcastRecipient, type BroadcastReport as Report, type BroadcastsApi } from '@/lib/broadcasts/client';
import { ACTIVITIES, branches, GROUPS, NO_BUTTON, RESPONSES, select, type ActivityKey, type Selection } from '@/lib/broadcasts/report';

const REFRESH_MS = 3 * 60_000;
const WINDOWS = [3, 7, 14, 30];
const num = (n: number, isAr: boolean) => n.toLocaleString(isAr ? 'ar-SA' : 'en-US');
const when = (iso: string | null | undefined, isAr: boolean) => (iso ? new Date(iso).toLocaleString(isAr ? 'ar-SA' : 'en-GB', {
  timeZone: 'Asia/Riyadh', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const share = (n: number, of: number, isAr: boolean) => {
  if (!of || !n) return '';
  const p = Math.round((n / of) * 100);
  return p === 0 ? (isAr ? 'أقل من ١٪' : '<1%') : isAr ? `${num(p, isAr)}٪` : `${p}%`;
};

function Tile({ label, n, of, isAr, hint, onClick, active, muted }: { label: string; n: number | null; of?: number; isAr: boolean; hint?: string; onClick?: () => void; active?: boolean; muted?: boolean }) {
  const body = <>
    <span className="text-[11px] text-charcoal/60 block">{label}</span>
    {n === null ? <span className="text-sm text-charcoal/45">{isAr ? 'غير متاح بعد' : 'Not available yet'}</span>
      : <span className="flex items-baseline gap-1.5"><span className={`tabular-nums text-xl font-bold ${muted ? 'text-charcoal/60' : 'text-chocolate'}`}>{num(n, isAr)}</span>
        {of != null && <span className="text-[11px] text-charcoal/50 tabular-nums">{share(n, of, isAr)}</span>}</span>}
  </>;
  const cls = `rounded-xl border p-3 text-start ${active ? 'border-copper bg-copper/10' : 'border-sand bg-white'}`;
  return onClick ? <button type="button" title={hint} className={`${cls} hover:border-copper/60`} onClick={onClick}>{body}</button> : <div title={hint} className={cls}>{body}</div>;
}

/** Collector health and this broadcast's coverage, kept apart: a healthy collector does not mean every recipient is current. */
function Freshness({ report, isAr, api, onRequested }: { report: Report; isAr: boolean; api: BroadcastsApi; onRequested: () => void }) {
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const c = report.collector, cov = report.coverage, posts = report.manychat?.posts ?? [];
  const tone = c?.state === 'ok' ? 'bg-emerald-50 text-emerald-900 border-emerald-200' : 'bg-amber-50 text-amber-900 border-amber-200';
  const state = { ok: t('working', 'يعمل'), stale: t('no heartbeat — stopped?', 'لا نبض — متوقف؟'), degraded: t('behind or failing', 'متأخر أو يواجه أخطاء'), off: t('off', 'متوقف') }[c?.state ?? 'stale'];
  const mt = report.totals.manychat_totals;
  const mc = report.manychat;
  const [asking, setAsking] = useState(false);
  const auto = !!mc?.auto_until && Date.parse(mc.auto_until) > Date.now();
  const waiting = !!mc?.refresh_requested_at && (!mc.checked_at || Date.parse(mc.refresh_requested_at) > Date.parse(mc.checked_at));
  const ask = async () => { setAsking(true); try { await api.requestRefresh(report.id); onRequested(); } finally { setAsking(false); } };
  return <div className="grid gap-2 md:grid-cols-2 text-xs">
    <div className={`rounded-xl border px-3 py-2 ${tone}`}>
      <p className="font-bold">{t('ManyChat collector', 'جامع بيانات ManyChat')}: {state}</p>
      <p>{t('Last heartbeat', 'آخر نبض')} {when(c?.heartbeat_at, isAr)} · {t('last completed cycle', 'آخر دورة مكتملة')} {when(c?.last_cycle_at, isAr)}
        {c && c.backlog > 0 ? ` · ${t(`${c.backlog} conversations queued`, `${num(c.backlog, isAr)} محادثة بالانتظار`)}` : ''}</p>
    </div>
    <div className="rounded-xl border border-sand bg-white px-3 py-2">
      <p className="font-bold">{t('This broadcast’s data', 'بيانات هذا البث')}</p>
      <p>{mt?.source === 'manual' ? t(`Delivery numbers entered by ${mt.by ?? 'a manager'} ${when(mt.at, isAr)}`, `أرقام التسليم أدخلها ${mt.by ?? 'مدير'} ${when(mt.at, isAr)}`)
        : posts.length ? t(`Delivery numbers from ManyChat, read ${when(mt?.at, isAr)}`, `أرقام التسليم من ManyChat، قُرئت ${when(mt?.at, isAr)}`)
        : t('ManyChat broadcast not found yet (send it to this tag in ManyChat)', 'لم يُعثر على البث في ManyChat بعد (أرسله لهذا الوسم من ManyChat)')}
        {cov ? ` · ${t(`${cov.checked_since_send} of ${cov.recipients} chats read since the send`, `قُرئت ${num(cov.checked_since_send, isAr)} من ${num(cov.recipients, isAr)} محادثة منذ الإرسال`)}` : ''}</p>
      <p className="mt-1 flex flex-wrap items-center gap-2">{auto
        ? <span>{t(`Refreshes from ManyChat every 5 minutes until ${when(mc!.auto_until, isAr)}.`, `يُحدَّث من ManyChat كل ٥ دقائق حتى ${when(mc!.auto_until, isAr)}.`)}</span>
        : waiting ? <span>{t('Refresh requested — ManyChat is read on the next run (about 1–2 minutes).', 'طُلب التحديث — يُقرأ من ManyChat في الدورة القادمة (حوالي دقيقة أو دقيقتين).')}</span>
        : <button type="button" disabled={asking} className="text-copper font-semibold hover:underline inline-flex items-center gap-1" onClick={() => void ask()}>
            <RefreshCw size={12} />{t('Refresh from ManyChat', 'تحديث من ManyChat')}</button>}</p>
    </div>
  </div>;
}

function ClientRow({ r, isAr, open }: { r: BroadcastRecipient; isAr: boolean; open: (id: string) => void }) {
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const resp = RESPONSES.find((x) => x.key === r.response);
  const did = ACTIVITIES.filter((a) => a.key !== 'typed' && a.test(r));
  const linked = (k: ActivityKey) => (k === 'booked' && r.booked.some((b) => b.linked)) || (k === 'linked_request');
  return <tr className="border-t border-sand/40 align-top">
    <td className="py-1.5 px-2">{r.client_id ? <button type="button" className="text-copper hover:underline text-start" onClick={() => open(r.client_id!)}>{r.name ?? '—'}</button> : r.name ?? '—'}
      <span className="block text-[11px] text-charcoal/50 tabular-nums" dir="ltr">{r.phone}</span></td>
    <td className="py-1.5 px-2 text-xs">{r.response === 'responded' ? (resp ? (isAr ? resp.ar : resp.en) : '') : t('No reply seen', 'لا رد')}
      {r.message_error != null && r.response !== 'responded' && <span className="block text-[10px] text-amber-800">{t('ManyChat reported a failure', 'سجّل ManyChat فشل الإرسال')}</span>}</td>
    <td className="py-1.5 px-2 text-xs">{r.taps.map((x, i) => <span key={i} className="block">{x.caption} <span className="text-charcoal/45">{when(x.at, isAr)}</span></span>)}
      {r.typed > 0 && <span className="block text-charcoal/70">{t(`wrote ${r.typed}`, `كتب ${num(r.typed, isAr)}`)}{!r.staff_reply_after_typed && ` · ${t('no staff reply', 'بلا رد')}`}</span>}</td>
    <td className="py-1.5 px-2"><span className="flex flex-wrap gap-1">{did.map((a) => <span key={a.key} className="text-[11px] rounded-full bg-cream border border-sand px-2 py-0.5 inline-flex items-center gap-1">
      {linked(a.key) && <Link2 size={10} className="text-copper" aria-label={t('linked to this broadcast', 'مرتبط بهذا البث')} />}{isAr ? a.ar : a.en}</span>)}
      {r.prior.open_appointment && <span className="text-[11px] rounded-full bg-sand/40 px-2 py-0.5">{t('had an appointment before', 'لديه موعد قبل البث')}</span>}</span></td>
    <td className="py-1.5 px-2 text-xs">{r.client?.stage ?? '—'}{r.client?.status ? <span className="block text-charcoal/50">{r.client.status}</span> : null}</td>
    <td className="py-1.5 px-2 text-xs">{r.client?.owner ?? '—'}</td>
    <td className="py-1.5 px-2 text-xs">{r.client?.next ? <>{when(r.client.next.at, isAr)}<span className="block text-charcoal/50">{r.client.next.rep ?? ''}</span></> : '—'}</td>
  </tr>;
}

/** ManyChat's Sent / Delivered / Read typed in by a manager (overrides the numbers read from ManyChat; empty clears). */
function ManualStats({ report, api, isAr, onSaved }: { report: Report; api: BroadcastsApi; isAr: boolean; onSaved: () => void }) {
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ sent: '', delivered: '', read: '' });
  const [error, setError] = useState('');
  const manual = report.totals.manychat_totals?.source === 'manual';
  const digits = (s: string) => s.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[^0-9]/g, '');
  const save = async (clear = false) => {
    setError('');
    try {
      await api.setStats(report.id, clear ? null : { sent: Number(v.sent), delivered: Number(v.delivered), read: Number(v.read) });
      setOpen(false); onSaved();
    } catch (e) { setError(broadcastError(e, isAr)); }
  };
  if (!open) return <button type="button" className="text-xs text-copper hover:underline" onClick={() => setOpen(true)}>
    {manual ? t('Edit the numbers entered', 'تعديل الأرقام المُدخلة') : t('Enter ManyChat’s numbers', 'إدخال أرقام ManyChat')}</button>;
  return <div className="flex flex-wrap items-end gap-2 text-xs">
    {(['sent', 'delivered', 'read'] as const).map((k) => <label key={k} className="grid gap-1">{{ sent: t('Sent', 'أُرسل'), delivered: t('Delivered', 'سُلّم'), read: t('Read', 'قُرئ') }[k]}
      <input className="form-input w-20" inputMode="numeric" dir="ltr" value={v[k]} onChange={(e) => setV((x) => ({ ...x, [k]: digits(e.target.value) }))} /></label>)}
    <button type="button" className="rounded-lg px-3 py-1.5 bg-copper text-white font-semibold disabled:opacity-50" disabled={!v.sent || !v.delivered || !v.read} onClick={() => void save()}>{t('Save', 'حفظ')}</button>
    {manual && <button type="button" className="rounded-lg px-3 py-1.5 border border-sand" onClick={() => void save(true)}>{t('Use ManyChat’s numbers', 'استخدم أرقام ManyChat')}</button>}
    <button type="button" className="text-charcoal/60" onClick={() => setOpen(false)}>{t('Cancel', 'إلغاء')}</button>
    {error && <span role="alert" className="text-red-700 w-full">{error}</span>}
  </div>;
}

export default function BroadcastReport({ id, api, isAr, onBack }: { id: string; api: BroadcastsApi; isAr: boolean; onBack: () => void }) {
  const navigate = useNavigate();
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const [days, setDays] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [sel, setSel] = useState<Selection>({});
  const [view, setView] = useState<'results' | 'followup'>('results');
  const load = useCallback(() => {
    setLoading(true);
    api.report(id, days).then((r) => { setReport(r); setError(''); }, (e) => setError(broadcastError(e, isAr))).finally(() => setLoading(false));
  }, [api, id, days, isAr]);
  useEffect(() => { load(); }, [load]);
  // Refresh while the page is open and visible; one report query every few minutes.
  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') load(); };
    const timer = setInterval(tick, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);
  const tree = useMemo(() => (report ? branches(report) : []), [report]);
  // With no filter, the list shows the clients who did something: replied, or any later activity.
  const rows = useMemo(() => (!report ? [] : Object.keys(sel).length ? select(report, sel)
    : report.recipients.filter((r) => r.in_app_list && (r.response === 'responded' || ACTIVITIES.some((a) => a.test(r))))), [report, sel]);
  const Back = isAr ? ArrowRight : ArrowLeft;
  if (error && !report) return <p role="alert" className="text-sm text-red-700">{error}</p>;
  if (!report) return <p className="text-sm text-charcoal/60 flex items-center gap-2"><Loader2 size={15} className="animate-spin" />{t('Loading results…', 'جارٍ تحميل النتائج…')}</p>;
  const x = report.totals, known = !!x.status_known, base = x.tagged, window = x.window_days ?? report.window_days ?? 7;
  const pick = (s: Selection) => setSel((cur) => (JSON.stringify(cur) === JSON.stringify(s) ? {} : s));
  const anchors = x.anchors ?? {};
  const estimated = (anchors.group_message ?? 0) + (anchors.tagging_estimate ?? 0);
  const saveWindow = async (d: number) => { setDays(d); try { await api.setWindow(id, d); setDays(null); } catch { /* the chosen window still applies to this view */ } };
  return <div className="space-y-4">
    <button type="button" className="text-sm text-copper inline-flex items-center gap-1" onClick={onBack}><Back size={14} />{t('All broadcasts', 'كل البث')}</button>
    <section className="card p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold text-chocolate text-lg">{report.label}{report.project_name ? ` · ${report.project_name}` : ''}</h2>
        <button type="button" onClick={load} className="text-xs text-copper inline-flex items-center gap-1" disabled={loading}>
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />{t('Updated', 'حُدّث')} {when(report.generated_at, isAr)}</button>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-charcoal/60">
        <span dir="ltr" className="font-mono">{report.tag_name}</span>
        {(report.manychat?.posts ?? []).map((p) => <span key={p.post_id}>· {t('ManyChat sent', 'أرسله ManyChat')} {when(p.sent_at, isAr)}</span>)}
        {x.templates.length > 0 && <span dir="ltr">· {x.templates.join(', ')}</span>}
      </div>
      <Freshness report={report} isAr={isAr} api={api} onRequested={load} />
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-charcoal/70">{t('Count activity for', 'احسب النشاط خلال')}</span>
        {WINDOWS.map((d) => <button key={d} type="button" onClick={() => void saveWindow(d)}
          className={`rounded-full px-2.5 py-0.5 border ${window === d ? 'bg-chocolate text-white border-chocolate' : 'bg-white border-sand'}`}>{t(`${d} days`, `${num(d, isAr)} أيام`)}</button>)}
        <span className="text-charcoal/55">{t('after each client’s send time.', 'بعد وقت إرسال كل عميل.')}</span>
        {estimated > 0 && <span className="text-amber-800 inline-flex items-center gap-1"><TriangleAlert size={12} />{t(
          `${estimated} clients use an estimated send time (another recipient’s, or the tagging time) until ManyChat’s send time is read.`,
          `${num(estimated, isAr)} عميل بوقت إرسال تقديري (من مستلم آخر أو وقت الوسم) حتى يُقرأ وقت الإرسال من ManyChat.`)}</span>}
      </div>
    </section>

    <section className="card p-5 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold text-chocolate text-sm">{t('Delivery (ManyChat totals)', 'التسليم (أرقام ManyChat)')}</h3>
        <ManualStats report={report} api={api} isAr={isAr} onSaved={load} />
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
        <Tile label={t('Targeted (app list)', 'المستهدفون (قائمة النظام)')} n={x.recipients} isAr={isAr} />
        <Tile label={t('Sent', 'أُرسل')} n={known ? x.sent ?? 0 : null} of={x.recipients} isAr={isAr} />
        <Tile label={t('Delivered', 'سُلّم')} n={known ? x.delivered ?? 0 : null} of={x.recipients} isAr={isAr} />
        <Tile label={t('Read', 'قُرئ')} n={known ? x.read ?? 0 : null} of={x.recipients} isAr={isAr} />
        <Tile label={t('Not sent (targeted − sent)', 'لم يُرسل (المستهدفون − أُرسل)')} n={known ? x.not_sent ?? 0 : null} isAr={isAr} muted />
        <Tile label={t('Not delivered (sent − delivered)', 'لم يُسلَّم (أُرسل − سُلّم)')} n={known ? x.not_delivered ?? 0 : null} isAr={isAr} muted />
        <Tile label={t('Not read (delivered − read)', 'لم يُقرأ (سُلّم − قُرئ)')} n={known ? x.not_read ?? 0 : null} isAr={isAr} muted />
      </div>
      {known && (x.sent ?? 0) > x.recipients && <p className="text-[11px] text-amber-800">{t('ManyChat sent to more contacts than the app list: someone else also has this tag in ManyChat.',
        'أرسل ManyChat لعدد أكبر من قائمة النظام: جهات أخرى تحمل هذا الوسم في ManyChat.')}</p>}
    </section>

    <section className="card p-5 space-y-2">
      <h3 className="font-bold text-chocolate text-sm">{t('Response', 'الاستجابة')}</h3>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <Tile label={t('Replied (tapped, wrote or used the bot)', 'تفاعل (ضغط أو كتب أو تابع مع البوت)')} n={x.responded ?? x.reacted} of={base} isAr={isAr}
          active={sel.response === 'responded'} onClick={() => pick({ response: 'responded' })} />
        <Tile label={t('Tapped a button (clients / taps)', 'ضغط زراً (عملاء / ضغطات)')} n={x.tapped} of={base} isAr={isAr} hint={t(`${x.tap_events ?? x.tapped} taps; ${x.multi_button ?? 0} clients tapped more than one button.`, `${num(x.tap_events ?? x.tapped, isAr)} ضغطة؛ ${num(x.multi_button ?? 0, isAr)} عميل ضغط أكثر من زر.`)} />
        <Tile label={t('Clicked (ManyChat)', 'نقر (ManyChat)')} n={known ? x.clicked ?? 0 : null} of={base} isAr={isAr} />
        <Tile label={t('No reply seen', 'لا رد')} n={x.no_reply ?? null} of={base} isAr={isAr} muted
          hint={t('Did not tap, write or use the bot: includes clients who never received or never read it.', 'لم يضغط أو يكتب أو يتابع مع البوت: يشمل من لم يستلم أو لم يقرأ.')} />
      </div>
    </section>

    <section className="card p-5 space-y-2">
      <h3 className="font-bold text-chocolate text-sm">{t('What clients did, by button', 'ماذا فعل العملاء حسب الزر')}</h3>
      <p className="text-[11px] text-charcoal/55">{t('A client who tapped two buttons appears under both. Columns are what the same clients did later in the window — not proof the button caused it. 🔗 = directly linked to this broadcast (bot request or task carrying its id).',
        'العميل الذي ضغط زرين يظهر تحت الاثنين. الأعمدة هي ما فعله نفس العملاء لاحقاً خلال المدة — وليست دليلاً على أن الزر سببها. 🔗 = مرتبط مباشرة بهذا البث (طلب من البوت أو مهمة تحمل رقمه).')}</p>
      <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead><tr className="text-xs text-charcoal/55">
          <th className="text-start font-semibold py-1.5 px-2">{t('Button', 'الزر')}</th>
          <th className="text-start font-semibold py-1.5 px-2 whitespace-nowrap">{t('Clients · taps', 'عملاء · ضغطات')}</th>
          {ACTIVITIES.map((a) => <th key={a.key} className="text-start font-semibold py-1.5 px-2 whitespace-nowrap">{isAr ? a.ar : a.en}</th>)}
        </tr></thead>
        <tbody>{tree.map((b) => <tr key={b.key} className={`border-t border-sand/40 ${b.key === NO_BUTTON ? 'text-charcoal/70' : ''}`}>
          <td className="py-2 px-2 font-semibold min-w-36">
            <button type="button" className={`text-start hover:underline ${sel.button === b.key && !sel.activity ? 'text-copper' : ''}`} onClick={() => pick({ button: b.key })}>
              {b.caption ?? t('No button tapped', 'لم يضغط أي زر')}</button></td>
          <td className="py-2 px-2 tabular-nums">{num(b.clients, isAr)}{b.taps > b.clients ? <span className="text-charcoal/45"> · {num(b.taps, isAr)}</span> : ''}
            <span className="block text-[11px] text-charcoal/45">{share(b.clients, base, isAr)}</span></td>
          {ACTIVITIES.map((a) => <td key={a.key} className="py-2 px-2 tabular-nums">{b.later[a.key] ? <button type="button" onClick={() => pick({ button: b.key, activity: a.key })}
            className={`hover:underline ${sel.button === b.key && sel.activity === a.key ? 'text-copper font-bold' : ''}`}>{num(b.later[a.key], isAr)}
            {b.linked[a.key] ? <span className="text-copper text-[11px]"> 🔗{num(b.linked[a.key]!, isAr)}</span> : null}</button> : <span className="text-charcoal/30">·</span>}</td>)}
        </tr>)}</tbody>
      </table></div>
    </section>

    <section className="card p-5 space-y-2">
      <h3 className="font-bold text-chocolate text-sm">{t('Needs follow-up', 'يحتاج متابعة')}</h3>
      <div className="flex flex-wrap gap-1.5">{GROUPS.map((g) => <button key={g.key} type="button" title={isAr ? g.hint[1] : g.hint[0]} onClick={() => pick({ group: g.key })}
        className={`rounded-full px-3 py-1 text-xs font-semibold border ${sel.group === g.key ? 'bg-chocolate text-white border-chocolate' : 'bg-white border-sand text-charcoal/75'}`}>
        {isAr ? g.ar : g.en} ({num(x.groups?.[g.key] ?? 0, isAr)})</button>)}</div>
      {sel.group && <p className="text-[11px] text-charcoal/55">{(() => { const g = GROUPS.find((y) => y.key === sel.group)!; return isAr ? g.hint[1] : g.hint[0]; })()}</p>}
    </section>

    <div role="tablist" className="flex gap-1 border-b border-sand/50">
      {([['results', 'Clients', 'العملاء'], ['followup', 'Tasks from the bot', 'مهام البوت']] as const).map(([key, en, ar]) =>
        <button key={key} role="tab" type="button" aria-selected={view === key} onClick={() => setView(key)}
          className={`px-3.5 py-2 text-sm border-b-2 -mb-px ${view === key ? 'border-copper text-copper font-bold' : 'border-transparent text-charcoal/60'}`}>{isAr ? ar : en}</button>)}
    </div>
    {view === 'followup' ? <BroadcastFollowUp id={id} api={api} isAr={isAr} /> : <section className="card p-5 space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-semibold">{t(`${rows.length} clients`, `${num(rows.length, isAr)} عميل`)}</span>
        {Object.keys(sel).length > 0 && <button type="button" className="rounded-full px-3 py-1 bg-copper/10 text-copper font-semibold" onClick={() => setSel({})}>{t('Clear filter', 'إزالة الفلتر')} ✕</button>}
      </div>
      <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead><tr className="text-xs text-charcoal/55">{[t('Client', 'العميل'), t('Delivery / response', 'التسليم / الاستجابة'), t('Buttons and messages', 'الأزرار والرسائل'),
          t('Later activity', 'النشاط اللاحق'), t('Stage', 'المرحلة'), t('Owner', 'المسؤول'), t('Next follow-up', 'المتابعة القادمة')].map((h) => <th key={h} className="text-start font-semibold py-1.5 px-2">{h}</th>)}</tr></thead>
        <tbody>{rows.slice(0, 500).map((r) => <ClientRow key={r.contact_id} r={r} isAr={isAr} open={(cid) => navigate(`/model/clients/${cid}`)} />)}</tbody>
      </table></div>
      {rows.length > 500 && <p className="text-xs text-charcoal/50">{t(`Showing 500 of ${rows.length}.`, `يظهر 500 من ${num(rows.length, isAr)}.`)}</p>}
      {!rows.length && <p className="text-sm text-charcoal/50">{t('No one here.', 'لا أحد هنا.')}</p>}
    </section>}
  </div>;
}
