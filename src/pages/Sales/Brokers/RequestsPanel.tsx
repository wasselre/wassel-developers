/**
 * Sales → «الوسطاء» → «الطلبات» (docs/sales/brokers-and-collections.md): registration requests
 * a broker sent from the portal, and conflicts a colleague sent for review. Only a person
 * holding brokers.registrations.review turns one into a registration; the database shows what
 * they decide on (the client known before, the phone, other brokers) and keeps it
 * (app_broker_review_list, app_broker_review_action).
 */
import { useCallback, useContext, useEffect, useState } from 'react';
import { AlertTriangle, BadgeCheck, Inbox, Loader2, RefreshCw, XCircle } from 'lucide-react';
import { ReviewApiContext, type RegistrationRequest, type RequestMatch, type RequestStatus } from '@/lib/commerce/brokerPortal';
import type { BrokerRules } from '@/lib/commerce/brokers';
import { commerceError } from '@/lib/commerce/errors';
import { dayText } from '@/lib/commerce/format';
import { ReasonForm } from './BrokersPage';

const STATUSES: Array<{ key: RequestStatus; ar: string; en: string }> = [
  { key: 'pending', ar: 'بانتظار المراجعة', en: 'Waiting for review' },
  { key: 'approved', ar: 'معتمدة', en: 'Approved' },
  { key: 'rejected', ar: 'مرفوضة', en: 'Rejected' },
];

export function RequestsPanel({ isAr }: { isAr: boolean }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(ReviewApiContext);
  const [status, setStatus] = useState<RequestStatus>('pending');
  const [list, setList] = useState<{ requests: RegistrationRequest[]; rules: BrokerRules } | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    try { setList(await api.requests(status)); setError(''); } catch (e) { setError(commerceError(e, isAr)); }
    finally { setLoading(false); }
  }, [api, status, isAr]);
  useEffect(() => { void load(); }, [load]);

  return <div className="space-y-3">
    <p className="rounded-xl border border-[#e3ccb866] bg-white p-3 text-xs leading-6 text-charcoal/70">
      {t('الطلب لا يمنح الوسيط شيئاً حتى يعتمده شخص. عند الاعتماد يُحفظ ما رأيته وسببك، ويبدأ التسجيل من يوم الاعتماد.',
        'A request gives the broker nothing until a person approves it. When you approve, what you saw and your reason are kept, and the registration starts on the day you approve.')}
    </p>
    <div className="app-toolbar flex-wrap">
      {STATUSES.map((s) => <button key={s.key} type="button" aria-pressed={status === s.key} onClick={() => setStatus(s.key)}
        className={`rounded-xl border px-3 py-2 text-xs ${status === s.key ? 'border-[#6B4226] bg-[#6B4226] text-white' : 'border-[#e3ccb8aa] bg-white text-charcoal'}`}>{isAr ? s.ar : s.en}</button>)}
      <button type="button" className="app-secondary" onClick={() => void load()} disabled={loading}>{loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}{t('تحديث', 'Refresh')}</button>
    </div>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {!list && !error && <p className="flex items-center gap-2 text-sm text-charcoal/60"><Loader2 size={16} className="animate-spin" />{t('جارٍ التحميل…', 'Loading…')}</p>}
    {list && list.requests.length === 0 && <div className="app-empty"><Inbox size={28} /><p>{t('لا طلبات في هذا العرض.', 'No requests in this view.')}</p></div>}
    <ul className="grid gap-2" aria-label={t('طلبات التسجيل', 'Registration requests')}>
      {list?.requests.map((r) => <Request key={r.id} r={r} rules={list.rules} isAr={isAr} onChanged={() => void load()} />)}
    </ul>
  </div>;
}

function Flags({ m, isAr }: { m: RequestMatch; isAr: boolean }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  return <ul className="space-y-1">
    {m.client_known_before && <li className="flex items-start gap-1 text-amber-800"><AlertTriangle size={13} className="mt-0.5 shrink-0" />
      {t(`العميل موجود قبل الطلب (منذ ${dayText(m.client?.created_at ?? null, true)})${m.client?.owner ? ` ومسؤوله ${m.client.owner}` : ''}.`, `The client existed before the request (since ${dayText(m.client?.created_at ?? null, false)})${m.client?.owner ? `, owned by ${m.client.owner}` : ''}.`)}</li>}
    {!m.phone_matches && <li className="flex items-start gap-1 text-amber-800"><AlertTriangle size={13} className="mt-0.5 shrink-0" />{t('رقم العميل المختار لا يطابق رقم الطلب.', 'The chosen client’s phone does not match the request.')}</li>}
    {m.other_brokers.map((o) => <li key={o.registration_id} className="flex items-start gap-1 text-amber-800"><AlertTriangle size={13} className="mt-0.5 shrink-0" />
      {t(`مسجّل لدى ${o.broker.name} لمشروع ${o.project.name ?? ''} حتى ${dayText(o.expires_at, true)}.`, `Registered with ${o.broker.name} for ${o.project.name ?? 'a project'} until ${dayText(o.expires_at, false)}.`)}</li>)}
    {m.already_registered && <li className="text-red-700">{t('هذا الوسيط سجّل هذا العميل لهذا المشروع من قبل.', 'This broker already has this client for this project.')}</li>}
    {!m.client_known_before && m.phone_matches && m.other_brokers.length === 0 && !m.already_registered && <li className="text-emerald-800">{t('لا تعارض.', 'No conflict.')}</li>}
  </ul>;
}

function Request({ r, rules, isAr, onChanged }: { r: RegistrationRequest; rules: BrokerRules; isAr: boolean; onChanged: () => void }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const api = useContext(ReviewApiContext);
  const [open, setOpen] = useState<'approve' | 'reject' | null>(null);
  const [client, setClient] = useState(r.matches[0]?.client?.id ?? '');
  const [replace, setReplace] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const match = r.matches.find((m) => m.client?.id === client) ?? null;
  const flagged = !!match && (match.client_known_before || !match.phone_matches || match.other_brokers.length > 0);
  const needsReplace = !!match && match.other_brokers.length > 0 && !rules.multiple_brokers;
  const approve = async () => {
    setBusy(true); setError('');
    try {
      await api.requestAction('request_approve', { id: r.id, client_id: client, reason, resolution: needsReplace && replace ? 'replace' : null });
      setOpen(null); onChanged();
    } catch (e) { setError(commerceError(e, isAr)); setBusy(false); }
  };
  return <li className="space-y-2 rounded-xl border border-[#e3ccb866] bg-white p-3 text-xs">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <span className="min-w-[180px] flex-1">
        <strong className="block text-sm text-[#6B4226]">{r.client_name} <bdi dir="ltr" className="text-xs font-normal text-charcoal/60">{r.client_phone}</bdi></strong>
        <small className="block text-charcoal/60">{[r.project.name, r.broker.name, r.broker.company].filter(Boolean).join(' · ')}</small>
      </span>
      <span className="text-charcoal/70">{r.origin === 'portal' ? t('من بوابة الوسيط', 'From the broker’s portal') : t(`أرسله ${r.created_by ?? 'زميل'} للمراجعة`, `Sent for review by ${r.created_by ?? 'a colleague'}`)} · {dayText(r.created_at, isAr)}</span>
      {r.status === 'pending' && <>
        <button type="button" className="app-secondary" onClick={() => setOpen(open === 'approve' ? null : 'approve')}><BadgeCheck size={13} />{t('اعتماد', 'Approve')}</button>
        <button type="button" className="app-secondary" onClick={() => setOpen(open === 'reject' ? null : 'reject')}><XCircle size={13} />{t('رفض', 'Reject')}</button>
      </>}
    </div>
    {r.note && <p className="text-charcoal/70">{t('ملاحظة', 'Note')}: {r.note}</p>}
    {r.status !== 'pending' && <p className="text-charcoal/60">{r.status === 'approved' ? t('اعتمده', 'Approved by') : t('رفضه', 'Rejected by')} {r.reviewed_by ?? '—'} · {dayText(r.reviewed_at, isAr)}{r.decision_reason ? ` · ${r.decision_reason}` : ''}
      {r.review?.resolution === 'replace' ? ` · ${t('استُبدل تسجيل الوسيط السابق', 'the earlier broker’s registration was replaced')}` : ''}</p>}
    {r.status === 'pending' && r.matches.length === 0 && <p className="rounded-lg bg-cream/40 p-2 text-charcoal/70">{t('لا يوجد عميل بهذا الرقم بعد. أضف العميل أولاً من العملاء، ثم ارجع لاعتماد الطلب.', 'No client has this number yet. Add the client first from Clients, then come back to approve.')}</p>}
    {r.status === 'pending' && r.matches.length > 0 && <div className="space-y-2 rounded-lg bg-cream/40 p-2">
      {r.matches.map((m) => m.client && <label key={m.client.id} className="flex items-start gap-2">
        <input type="radio" name={`req-${r.id}`} checked={client === m.client.id} onChange={() => setClient(m.client!.id)} className="mt-1" />
        <span className="flex-1"><strong>{m.client.name ?? t('عميل', 'Client')}</strong><Flags m={m} isAr={isAr} /></span>
      </label>)}
    </div>}
    {open === 'approve' && <form className="space-y-2 rounded-lg border border-sand/60 p-2" onSubmit={(e) => { e.preventDefault(); void approve(); }}>
      {needsReplace && <label className="flex items-center gap-2 text-amber-900"><input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
        {t('للعميل وسيط واحد فقط: إنهاء تسجيل الوسيط السابق واعتماد هذا الطلب.', 'A client has one broker only: end the earlier broker’s registration and approve this request.')}</label>}
      <label className="grid gap-1">{flagged ? t('سبب الاعتماد (مطلوب)', 'Reason for approving (required)') : t('ملاحظة (اختيارية)', 'Note (optional)')}
        <input className="form-input w-full text-xs" value={reason} maxLength={500} required={flagged} onChange={(e) => setReason(e.target.value)} /></label>
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" className="app-secondary" disabled={busy || !client || (flagged && !reason.trim()) || (needsReplace && !replace)}>{t('اعتماد التسجيل', 'Approve the registration')}</button>
        <button type="button" className="app-secondary" onClick={() => setOpen(null)}>{t('تراجع', 'Back')}</button>
      </div>
    </form>}
    {open === 'reject' && <ReasonForm isAr={isAr} label={t('سبب الرفض', 'Why is it rejected?')} action={t('رفض الطلب', 'Reject the request')}
      onSubmit={async (why) => { await api.requestAction('request_reject', { id: r.id, reason: why }); setOpen(null); onChanged(); }} onClose={() => setOpen(null)} />}
  </li>;
}
