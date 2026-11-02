/**
 * Sales → «الوسطاء» → «البوابة» (docs/sales/broker-portal.md): which projects each broker may
 * market (mandates), their portal links, what they opened, and the files approved for brokers.
 * Each part opens with its own permission and the database enforces it
 * (app_broker_portal_admin, app_broker_portal_action, app_broker_files_list).
 */
import { useCallback, useContext, useEffect, useState } from 'react';
import { Check, Copy, FileCheck2, KeyRound, Link2, Loader2, Plus, RefreshCw, ShieldOff } from 'lucide-react';
import {
  EVENT_LABEL, FILE_SECTIONS, FILE_SECTION_LABEL, LINK_STATE_LABEL, MANDATE_STATUS_LABEL, portalLinkFor, ReviewApiContext, suggestSection,
  type BrokerFileRow, type FileSection, type PortalBrokerDetail, type PortalOverview,
} from '@/lib/commerce/brokerPortal';
import { commerceError } from '@/lib/commerce/errors';
import { dayText } from '@/lib/commerce/format';
import { riyadhDay } from '@/lib/deals/deals';
import { Button, Field, inputClass } from '@/pages/Settings/Workspaces/ui';
import { ReasonForm } from './BrokersPage';

const LINK_TONE = { live: 'bg-emerald-100 text-emerald-800', revoked: 'bg-slate-100 text-slate-700', expired: 'bg-amber-100 text-amber-800' } as const;

export function PortalPanel({ isAr }: { isAr: boolean }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(ReviewApiContext);
  const [overview, setOverview] = useState<PortalOverview | null>(null);
  const [picked, setPicked] = useState<string>('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [filesFor, setFilesFor] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try { setOverview(await api.portalOverview()); setError(''); } catch (e) { setError(commerceError(e, isAr)); }
    finally { setLoading(false); }
  }, [api, isAr]);
  useEffect(() => { void load(); }, [load]);

  return <div className="space-y-3">
    <p className="rounded-xl border border-[#e3ccb866] bg-white p-3 text-xs leading-6 text-charcoal/70">
      {t('يرى الوسيط عبر رابطه المشاريع التي فوّضته بها فقط: الوحدات المتاحة، والملفات التي اعتمدتها له، والأسعار إن سمحت بها. سحب الرابط أو التفويض أو إيقاف الوسيط يغلق البوابة من الطلب التالي. ما يفتحه الوسيط يُسجّل، ولا يمنحه أي حق في عمولة.',
        'Through their link a broker sees only the projects you mandated: available units, the files you approved for them, and prices if you allow them. Withdrawing the link or the mandate, or suspending the broker, closes the portal from the next request. What a broker opens is recorded and gives them no right to a commission.')}
    </p>
    <div className="app-toolbar flex-wrap">
      <select value={picked} onChange={(e) => setPicked(e.target.value)} aria-label={t('الوسيط', 'Broker')}>
        <option value="">{t('اختر وسيطاً', 'Choose a broker')}</option>
        {overview?.brokers.map((b) => <option key={b.id} value={b.id}>{[b.name, b.company].filter(Boolean).join(' · ')}</option>)}
      </select>
      {overview?.can.files && <select value={filesFor} onChange={(e) => setFilesFor(e.target.value)} aria-label={t('ملفات مشروع للوسطاء', 'A project’s files for brokers')}>
        <option value="">{t('ملفات مشروع للوسطاء…', 'A project’s files for brokers…')}</option>
        {overview.projects.map((p) => <option key={p.id} value={p.id}>{p.name ?? p.id}</option>)}
      </select>}
      <button type="button" className="app-secondary" onClick={() => void load()} disabled={loading}>{loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}{t('تحديث', 'Refresh')}</button>
    </div>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {!overview && !error && <p className="flex items-center gap-2 text-sm text-charcoal/60"><Loader2 size={16} className="animate-spin" />{t('جارٍ التحميل…', 'Loading…')}</p>}
    {overview && !picked && !filesFor && <ul className="grid gap-2" aria-label={t('الوسطاء والبوابة', 'Brokers and the portal')}>
      {overview.brokers.map((b) => <li key={b.id}><button type="button" onClick={() => setPicked(b.id)}
        className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-[#e3ccb866] bg-white p-3 text-start hover:border-[#6B4226]">
        <strong className="min-w-[160px] flex-1 text-sm text-[#6B4226]">{b.name}</strong>
        <span className="text-xs text-charcoal/70">{t(`مشاريع مفوّضة: ${b.live_mandates}`, `${b.live_mandates} mandated project(s)`)}</span>
        <span className="text-xs text-charcoal/70">{t(`روابط تعمل: ${b.live_links}`, `${b.live_links} live link(s)`)}</span>
        <span className="text-xs text-charcoal/70">{t('آخر فتح', 'Last opened')}: {b.last_opened_at ? dayText(b.last_opened_at, isAr) : '—'}</span>
        {b.pending_requests > 0 && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">{t(`طلبات بانتظار المراجعة: ${b.pending_requests}`, `${b.pending_requests} request(s) to review`)}</span>}
      </button></li>)}
      {overview.brokers.length === 0 && <li className="app-empty"><KeyRound size={28} /><p>{t('لا يوجد وسطاء بعد.', 'No brokers yet.')}</p></li>}
    </ul>}
    {overview && picked && <BrokerPortal key={picked} brokerId={picked} overview={overview} isAr={isAr} onChanged={() => void load()} onBack={() => setPicked('')} />}
    {overview && filesFor && !picked && <ProjectFiles key={filesFor} projectId={filesFor} projectName={overview.projects.find((p) => p.id === filesFor)?.name ?? ''} isAr={isAr} onBack={() => setFilesFor('')} />}
  </div>;
}

function BrokerPortal({ brokerId, overview, isAr, onChanged, onBack }: { brokerId: string; overview: PortalOverview; isAr: boolean; onChanged: () => void; onBack: () => void }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(ReviewApiContext);
  const [detail, setDetail] = useState<PortalBrokerDetail | null>(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState<'mandate' | 'link' | null>(null);
  const [ending, setEnding] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ url: string; expires_at: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const broker = overview.brokers.find((b) => b.id === brokerId);
  const load = useCallback(async () => {
    try { setDetail(await api.portalBroker(brokerId)); setError(''); } catch (e) { setError(commerceError(e, isAr)); }
  }, [api, brokerId, isAr]);
  useEffect(() => { void load(); }, [load]);
  const changed = async () => { await load(); onChanged(); };
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    catch (e) { console.error('[broker-portal] copy failed:', e); setError(t('تعذّر النسخ؛ انسخ الرابط يدوياً.', 'Copying failed; copy the link by hand.')); }
  };

  return <section className="space-y-3 rounded-xl border border-[#e3ccb866] bg-white p-3" aria-label={broker?.name ?? ''}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <strong className="text-sm text-[#6B4226]">{broker?.name}{broker && broker.status !== 'active' ? ` · ${t('غير نشط', 'not active')}` : ''}</strong>
      <button type="button" className="app-secondary" onClick={onBack}>{t('كل الوسطاء', 'All brokers')}</button>
    </div>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
    {!detail && !error && <p className="flex items-center gap-2 text-sm text-charcoal/60"><Loader2 size={16} className="animate-spin" />{t('جارٍ التحميل…', 'Loading…')}</p>}
    {detail && <>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{t('المشاريع المفوّض بها', 'Mandated projects')}</h3>
          {detail.can.mandates && <button type="button" className="app-secondary" onClick={() => setAdding(adding === 'mandate' ? null : 'mandate')}><Plus size={13} />{t('تفويض بمشروع', 'Mandate a project')}</button>}
        </div>
        {adding === 'mandate' && <MandateForm isAr={isAr} brokerId={brokerId} projects={overview.projects} onClose={() => setAdding(null)} onSaved={async () => { setAdding(null); await changed(); }} />}
        {detail.mandates.length === 0 && <p className="text-xs text-charcoal/60">{t('لا مشاريع بعد: الوسيط لا يرى شيئاً.', 'No projects yet: the broker sees nothing.')}</p>}
        <ul className="grid gap-2">
          {detail.mandates.map((m) => <li key={m.id} className="space-y-1 rounded-lg border border-sand/50 p-2 text-xs">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <strong className="flex-1">{m.project.name ?? m.project.id}</strong>
              <span>{dayText(m.starts_on, isAr)} → {dayText(m.ends_on, isAr)}</span>
              <span>{m.show_prices ? (m.prices_valid_until ? t(`الأسعار ظاهرة حتى ${dayText(m.prices_valid_until, true)}`, `Prices shown until ${dayText(m.prices_valid_until, false)}`) : t('الأسعار ظاهرة', 'Prices shown')) : t('الأسعار مخفية', 'Prices hidden')}</span>
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${m.live ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-700'}`}>{m.status === 'active' && !m.live ? t('خارج مدته', 'Outside its dates') : MANDATE_STATUS_LABEL[m.status][isAr ? 0 : 1]}</span>
              {detail.can.mandates && m.status === 'active' && <button type="button" className="app-secondary" onClick={() => setEnding(ending === m.id ? null : m.id)}><ShieldOff size={12} />{t('سحب', 'Withdraw')}</button>}
            </div>
            <p className="text-charcoal/55">{t('منحه', 'Granted by')} {m.granted_by ?? '—'} · {dayText(m.granted_at, isAr)}{m.end_reason ? ` · ${m.end_reason === 'terms_changed' ? t('استُبدل بشروط جديدة', 'replaced by new terms') : m.end_reason}` : ''}{m.note ? ` · ${m.note}` : ''}</p>
            {ending === m.id && <ReasonForm isAr={isAr} label={t('سبب سحب التفويض', 'Why is this mandate withdrawn?')} action={t('سحب التفويض', 'Withdraw the mandate')}
              onSubmit={async (reason) => { await api.portalAction('mandate_revoke', { id: m.id, reason }); setEnding(null); await changed(); }} onClose={() => setEnding(null)} />}
          </li>)}
        </ul>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{t('روابط البوابة', 'Portal links')}</h3>
          {detail.can.links && <button type="button" className="app-secondary" onClick={() => { setAdding(adding === 'link' ? null : 'link'); setIssued(null); }}><Link2 size={13} />{t('رابط جديد', 'New link')}</button>}
        </div>
        {adding === 'link' && <LinkForm isAr={isAr} brokerId={brokerId} onClose={() => setAdding(null)}
          onIssued={async (token, expires) => { setAdding(null); setIssued({ url: portalLinkFor(token, window.location.origin), expires_at: expires }); await changed(); }} />}
        {issued && <div role="status" className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-2 text-xs text-emerald-900">
          <p className="font-semibold">{t('انسخ الرابط الآن: لا يُعرض مرة أخرى. أرسله إلى الوسيط بنفسك.', 'Copy the link now: it is not shown again. Send it to the broker yourself.')}</p>
          <div className="flex flex-wrap items-center gap-2"><bdi dir="ltr" className="break-all rounded bg-white px-2 py-1 font-mono">{issued.url}</bdi>
            <button type="button" className="app-secondary" onClick={() => void copy(issued.url)}>{copied ? <Check size={13} /> : <Copy size={13} />}{copied ? t('نُسخ', 'Copied') : t('نسخ', 'Copy')}</button></div>
          <p>{t('يعمل حتى', 'Works until')} {dayText(issued.expires_at, isAr)}</p>
        </div>}
        {detail.links.length === 0 && <p className="text-xs text-charcoal/60">{t('لا روابط بعد.', 'No links yet.')}</p>}
        <ul className="grid gap-2">
          {detail.links.map((l) => <li key={l.id} className="space-y-1 rounded-lg border border-sand/50 p-2 text-xs">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <strong className="flex-1"><bdi dir="ltr">…{l.hint}</bdi>{l.label ? ` · ${l.label}` : ''}</strong>
              <span>{t('حتى', 'Until')} {dayText(l.expires_at, isAr)}</span>
              <span>{t(`فُتح ${l.open_count} مرة`, `Opened ${l.open_count} time(s)`)}{l.last_opened_at ? ` · ${dayText(l.last_opened_at, isAr)}` : ''}</span>
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${LINK_TONE[l.state]}`}>{LINK_STATE_LABEL[l.state][isAr ? 0 : 1]}</span>
              {detail.can.links && l.state === 'live' && <button type="button" className="app-secondary" onClick={() => setEnding(ending === l.id ? null : l.id)}><ShieldOff size={12} />{t('سحب', 'Withdraw')}</button>}
            </div>
            {l.revoke_reason && <p className="text-charcoal/55">{t('سبب السحب', 'Withdrawn because')}: {l.revoke_reason}</p>}
            {ending === l.id && <ReasonForm isAr={isAr} label={t('سبب سحب الرابط', 'Why is this link withdrawn?')} action={t('سحب الرابط', 'Withdraw the link')}
              onSubmit={async (reason) => { await api.portalAction('link_revoke', { id: l.id, reason }); setEnding(null); await changed(); }} onClose={() => setEnding(null)} />}
          </li>)}
        </ul>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t('ما فعله الوسيط', 'What the broker did')}</h3>
        {detail.events.length === 0 && <p className="text-xs text-charcoal/60">{t('لا شيء بعد.', 'Nothing yet.')}</p>}
        <ul className="max-h-72 space-y-1 overflow-y-auto text-xs">
          {detail.events.map((e, i) => <li key={`${e.at}-${i}`} className="flex flex-wrap gap-x-2 rounded bg-cream/40 px-2 py-1">
            <span className="text-charcoal/55">{dayText(e.at, isAr)} {new Date(e.at).toLocaleTimeString(isAr ? 'ar-SA' : 'en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Riyadh' })}</span>
            <span className="font-semibold">{EVENT_LABEL[e.event][isAr ? 0 : 1]}</span>
            <span className="text-charcoal/70">{[e.project, e.unit && t(`وحدة ${e.unit}`, `unit ${e.unit}`), e.file].filter(Boolean).join(' · ')}</span>
          </li>)}
        </ul>
      </div>
    </>}
  </section>;
}

function MandateForm({ isAr, brokerId, projects, onClose, onSaved }: { isAr: boolean; brokerId: string; projects: PortalOverview['projects']; onClose: () => void; onSaved: () => Promise<void> }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(ReviewApiContext);
  const today = riyadhDay(new Date());
  const [project, setProject] = useState('');
  const [starts, setStarts] = useState(today);
  const [ends, setEnds] = useState(riyadhDay(new Date(Date.now() + 90 * 86_400_000)));
  const [prices, setPrices] = useState(false);
  const [pricesUntil, setPricesUntil] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    setBusy(true); setError('');
    try {
      await api.portalAction('mandate_save', { broker_id: brokerId, project_id: project, starts_on: starts, ends_on: ends, show_prices: prices, prices_valid_until: prices ? pricesUntil || null : null, note });
      await onSaved();
    } catch (e) { setError(commerceError(e, isAr)); setBusy(false); }
  };
  return <form className="grid gap-3 rounded-lg bg-cream/40 p-3 sm:grid-cols-2" aria-label={t('تفويض بمشروع', 'Mandate a project')} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700 sm:col-span-2">{error}</p>}
    <Field label={t('المشروع', 'Project')}>
      <select className={inputClass} value={project} required onChange={(e) => setProject(e.target.value)}>
        <option value="">{t('اختر المشروع', 'Choose the project')}</option>
        {projects.map((p) => <option key={p.id} value={p.id}>{p.name ?? p.id}</option>)}
      </select></Field>
    <Field label={t('ملاحظة', 'Note')}><input className={inputClass} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></Field>
    <Field label={t('من', 'From')}><input type="date" className={inputClass} value={starts} onChange={(e) => setStarts(e.target.value)} required /></Field>
    <Field label={t('حتى', 'Until')}><input type="date" className={inputClass} value={ends} min={starts} onChange={(e) => setEnds(e.target.value)} required /></Field>
    <label className="flex items-center gap-2 text-xs sm:col-span-2"><input type="checkbox" checked={prices} onChange={(e) => setPrices(e.target.checked)} />{t('إظهار الأسعار وخطط الدفع للوسيط', 'Show prices and payment plans to the broker')}</label>
    {prices && <Field label={t('آخر يوم تظهر فيه الأسعار (فارغ = طوال التفويض)', 'Last day prices show (empty = the whole mandate)')}>
      <input type="date" className={inputClass} value={pricesUntil} min={starts} max={ends} onChange={(e) => setPricesUntil(e.target.value)} /></Field>}
    <p className="text-xs text-charcoal/60 sm:col-span-2">{t('تفويض جديد للمشروع نفسه يستبدل القديم ويحفظه في السجل.', 'A new mandate for the same project replaces the old one and keeps it on record.')}</p>
    <div className="flex gap-2 sm:col-span-2">
      <Button type="submit" disabled={busy || !project}><Check size={15} />{busy ? t('جارٍ الحفظ…', 'Saving…') : t('حفظ التفويض', 'Save the mandate')}</Button>
      <Button tone="secondary" onClick={onClose}>{t('إلغاء', 'Cancel')}</Button>
    </div>
  </form>;
}

function LinkForm({ isAr, brokerId, onClose, onIssued }: { isAr: boolean; brokerId: string; onClose: () => void; onIssued: (token: string, expiresAt: string) => Promise<void> }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(ReviewApiContext);
  const [label, setLabel] = useState('');
  const [days, setDays] = useState('90');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <form className="flex flex-wrap items-end gap-2 rounded-lg bg-cream/40 p-3" aria-label={t('رابط جديد', 'New link')} onSubmit={(e) => {
    e.preventDefault(); setBusy(true); setError('');
    api.portalAction('link_issue', { broker_id: brokerId, label, valid_days: days })
      .then((out) => onIssued(String(out.token), String(out.expires_at)))
      .catch((err: unknown) => { setError(commerceError(err, isAr)); setBusy(false); });
  }}>
    {error && <p role="alert" className="w-full text-xs text-red-700">{error}</p>}
    <label className="grid min-w-[160px] flex-1 gap-1 text-xs">{t('اسم يميّز الرابط (اختياري)', 'A name to tell it apart (optional)')}<input className="form-input w-full text-xs" value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} /></label>
    <label className="grid gap-1 text-xs">{t('يعمل لمدة (أيام)', 'Works for (days)')}<input type="number" min={1} max={365} className="form-input w-24 text-xs" value={days} onChange={(e) => setDays(e.target.value)} required /></label>
    <button type="submit" className="app-secondary" disabled={busy}><KeyRound size={13} />{t('إنشاء الرابط', 'Make the link')}</button>
    <button type="button" className="app-secondary" onClick={onClose}>{t('إلغاء', 'Cancel')}</button>
  </form>;
}

function ProjectFiles({ projectId, projectName, isAr, onBack }: { projectId: string; projectName: string; isAr: boolean; onBack: () => void }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(ReviewApiContext);
  const [rows, setRows] = useState<BrokerFileRow[] | null>(null);
  const [error, setError] = useState('');
  const [sections, setSections] = useState<Record<string, FileSection>>({});
  const [busy, setBusy] = useState('');
  const load = useCallback(async () => {
    try { setRows(await api.brokerFiles(projectId)); setError(''); } catch (e) { setError(commerceError(e, isAr)); }
  }, [api, projectId, isAr]);
  useEffect(() => { void load(); }, [load]);
  const act = async (id: string, fn: () => Promise<unknown>) => {
    setBusy(id); setError('');
    try { await fn(); await load(); } catch (e) { setError(commerceError(e, isAr)); } finally { setBusy(''); }
  };
  const approved = rows?.filter((f) => f.approval).length ?? 0;
  return <section className="space-y-3 rounded-xl border border-[#e3ccb866] bg-white p-3" aria-label={t('ملفات المشروع للوسطاء', 'The project’s files for brokers')}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <strong className="text-sm text-[#6B4226]">{projectName} · {t(`معتمد للوسطاء: ${approved}`, `${approved} approved for brokers`)}</strong>
      <button type="button" className="app-secondary" onClick={onBack}>{t('رجوع', 'Back')}</button>
    </div>
    <p className="text-xs text-charcoal/60">{t('لا يرى الوسيط إلا ما تعتمده هنا. الملف المؤرشف أو المقيّد أو الممنوع إرساله لا يُعتمد، ويختفي من البوابة إن تغيّر لاحقاً.', 'A broker sees only what you approve here. An archived, restricted or not-for-sending file cannot be approved, and leaves the portal if it changes later.')}</p>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
    {!rows && !error && <p className="flex items-center gap-2 text-sm text-charcoal/60"><Loader2 size={16} className="animate-spin" />{t('جارٍ التحميل…', 'Loading…')}</p>}
    {rows && rows.length === 0 && <p className="text-xs text-charcoal/60">{t('لا ملفات مرتبطة بهذا المشروع أو وحداته.', 'No files are linked to this project or its units.')}</p>}
    <ul className="grid gap-2">
      {rows?.map((f) => <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-sand/50 p-2 text-xs">
        <span className="min-w-[160px] flex-1"><strong className="block">{f.name}</strong>
          <small className="text-charcoal/55">{[f.kind, f.linked_to === 'unit' ? t('ملف وحدة', 'a unit’s file') : t('ملف المشروع', 'the project’s file'), f.primary_category].filter(Boolean).join(' · ')}</small></span>
        {!f.shareable && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700">{t('لا يُرسل', 'Not for sending')}</span>}
        {f.approval
          ? <>
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">{FILE_SECTION_LABEL[f.approval.section][isAr ? 0 : 1]} · {f.approval.approved_by ?? '—'}</span>
              <button type="button" className="app-secondary" disabled={busy === f.id} onClick={() => void act(f.id, () => api.portalAction('file_remove', { id: f.approval!.id }))}>{t('إزالة', 'Remove')}</button>
            </>
          : f.shareable && <>
              <select className="form-input text-xs" value={sections[f.id] ?? suggestSection(f)} onChange={(e) => setSections((s) => ({ ...s, [f.id]: e.target.value as FileSection }))} aria-label={t('القسم', 'Section')}>
                {FILE_SECTIONS.map((s) => <option key={s} value={s}>{FILE_SECTION_LABEL[s][isAr ? 0 : 1]}</option>)}
              </select>
              <button type="button" className="app-secondary" disabled={busy === f.id}
                onClick={() => void act(f.id, () => api.portalAction('file_approve', { project_id: projectId, file_id: f.id, section: sections[f.id] ?? suggestSection(f) }))}><FileCheck2 size={12} />{t('اعتماد', 'Approve')}</button>
            </>}
      </li>)}
    </ul>
  </section>;
}
