/**
 * Sales → «الوسطاء» → «الطلبات» (docs/sales/brokers-and-collections.md): registration requests
 * a broker sent from the portal, and conflicts a colleague sent for review. Only a person
 * holding brokers.registrations.review turns one into a registration; the database shows what
 * they decide on (the client known before, the phone, other brokers) and keeps it
 * (app_broker_review_list, app_broker_review_action).
 *
 * On the design standard: the views by status, each request as a card with what was found, and its two answers; the
 * first request waiting has the screen's one main button. Approving opens a sheet with the choice and the reason.
 */
import { useContext, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { StandardForm, TextField, Tick, useStandardForm } from '@/components/ui/standard/Field';
import { icons } from '@/components/ui/standard/icons';
import { Overlay } from '@/components/ui/standard/Overlay';
import { EmptyState, ScreenState } from '@/components/ui/standard/States';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { ReviewApiContext, type RegistrationRequest, type RequestMatch, type RequestStatus } from '@/lib/commerce/brokerPortal';
import type { BrokerRules } from '@/lib/commerce/brokers';
import { FailureInView, Note, Num, PhoneText, ReasonSheet, SavedViews, dayLabel, nextFailure, refusalText, screenStatus, useLoad, useWords, type Failure } from './brokersStandard';
import { useListState } from '@/components/ui/standard/useListState';

const STATUSES: Array<{ key: RequestStatus; ar: string; en: string }> = [
  { key: 'pending', ar: 'بانتظار المراجعة', en: 'Waiting for review' },
  { key: 'approved', ar: 'معتمدة', en: 'Approved' },
  { key: 'rejected', ar: 'مرفوضة', en: 'Rejected' },
];

export function RequestsPanel() {
  const { isAr, t } = useWords();
  const api = useContext(ReviewApiContext);
  const list = useListState('broker-requests', { view: 'pending' });
  const status = (STATUSES.find((s) => s.key === list.view)?.key ?? 'pending') as RequestStatus;
  const { data, failure, loading, reload } = useLoad(() => api.requests(status), [api, status]);
  const [approving, setApproving] = useState<RegistrationRequest | null>(null);
  const [rejecting, setRejecting] = useState<RegistrationRequest | null>(null);
  const [closed, setClosed] = useState(0);
  const [done, setDone] = useState('');
  // BW-7: a result line belongs to the view it was said in, and goes when the next action starts.
  useEffect(() => { setDone(''); }, [status]);
  const requests = data?.requests ?? [];
  // BW-4: the main button goes to the first waiting request that can be approved (it has a matching client).
  const firstPending = requests.find((r) => r.status === 'pending' && r.matches.some((m) => m.client))?.id;
  return (
    <div className="brokers-screen">
      <Note box>{t('الطلب لا يمنح الوسيط شيئاً حتى يعتمده شخص. عند الاعتماد يُحفظ ما رأيته وسببك، ويبدأ التسجيل من يوم الاعتماد.',
        'A request gives the broker nothing until a person approves it. When you approve, what you saw and your reason are kept, and the registration starts on the day you approve.')}</Note>
      <SavedViews active={status} onChange={list.setView}
        views={STATUSES.map((s) => ({ key: s.key, label: isAr ? s.ar : s.en, count: s.key === status && data ? String(requests.length) : null }))} />
      <div className="brokers-toolbar">
        <Button tone="quiet" icon={<icons.retry />} busy={loading} onClick={() => { void reload().catch(() => undefined); }}>{t('تحديث', 'Refresh')}</Button>
      </div>
      <ScreenState
        status={screenStatus(data, failure)}
        loading={{ variant: 'cards', label: t('جارٍ التحميل…', 'Loading…') }}
        failed={{ message: failure?.message ?? '', attempt: failure?.attempt ?? 1, onRetry: () => reload() }}
      >
        {failure && data && failure.attempt !== closed && (
          <FailureBanner message={failure.message} attempt={failure.attempt} onRetry={() => reload()} onClose={() => setClosed(failure.attempt)} />
        )}
        {done && <p role="status" className="brokers-note brokers-note--success">{done}</p>}
        {requests.length === 0
          ? <EmptyState message={t('لا طلبات في هذا العرض.', 'No requests in this view.')} />
          : <ul className="brokers-list" aria-label={t('طلبات التسجيل', 'Registration requests')}>
            {requests.map((r) => <RequestCard key={r.id} r={r} main={r.id === firstPending} onApprove={() => { setDone(''); setApproving(r); }} onReject={() => { setDone(''); setRejecting(r); }} />)}
          </ul>}
      </ScreenState>
      {approving && data && <ApproveSheet r={approving} rules={data.rules} onClose={() => setApproving(null)} onDone={() => { setApproving(null); setDone(t('اعتُمد التسجيل.', 'The registration was approved.')); void reload().catch(() => undefined); }} />}
      <ReasonSheet open={Boolean(rejecting)} title={`${t('رفض الطلب', 'Reject the request')} · ${rejecting?.client_name ?? ''}`}
        label={t('سبب الرفض', 'Why is it rejected?')} action={t('رفض الطلب', 'Reject the request')}
        consequence={t('يُرفض الطلب ولا يُعاد فتحه، ولا يُسجَّل العميل لهذا الوسيط. يبقى الطلب في السجل مع السبب.', 'The request is rejected and cannot be reopened; the client is not registered for this broker. It stays on record with the reason.')}
        onSubmit={async (why) => { if (!rejecting) return; await api.requestAction('request_reject', { id: rejecting.id, reason: why }); setDone(t('رُفض الطلب.', 'The request was rejected.')); await reload().catch(() => undefined); }}
        onClose={() => setRejecting(null)} />
    </div>
  );
}

/** What was found for one candidate client (Q6). */
function Flags({ m }: { m: RequestMatch }) {
  const { lang, t } = useWords();
  const lines: Array<{ key: string; text: string; tone: 'warn' | 'danger' | 'success' }> = [];
  if (m.client_known_before) {
    lines.push({ key: 'known', tone: 'warn', text: t(`العميل موجود قبل الطلب (منذ ${dayLabel(m.client?.created_at, lang)})${m.client?.owner ? ` ومسؤوله ${m.client.owner}` : ''}.`,
      `The client existed before the request (since ${dayLabel(m.client?.created_at, lang)})${m.client?.owner ? `, owned by ${m.client.owner}` : ''}.`) });
  }
  if (!m.phone_matches) lines.push({ key: 'phone', tone: 'warn', text: t('رقم العميل المختار لا يطابق رقم الطلب.', 'The chosen client’s phone does not match the request.') });
  for (const o of m.other_brokers) {
    lines.push({ key: o.registration_id, tone: 'warn', text: t(`مسجّل لدى ${o.broker.name} لمشروع ${o.project.name ?? ''} حتى ${dayLabel(o.expires_at, lang)}.`,
      `Registered with ${o.broker.name} for ${o.project.name ?? 'a project'} until ${dayLabel(o.expires_at, lang)}.`) });
  }
  if (m.already_registered) lines.push({ key: 'already', tone: 'danger', text: t('هذا الوسيط سجّل هذا العميل لهذا المشروع من قبل.', 'This broker already has this client for this project.') });
  if (!lines.length) lines.push({ key: 'none', tone: 'success', text: t('لا تعارض.', 'No conflict.') });
  return <ul className="brokers-list">{lines.map((l) => <li key={l.key}><Note tone={l.tone}><Num>{l.text}</Num></Note></li>)}</ul>;
}

function RequestCard({ r, main, onApprove, onReject }: { r: RegistrationRequest; main: boolean; onApprove: () => void; onReject: () => void }) {
  const { lang, t } = useWords();
  const narrow = useNarrowScreen();
  const navigate = useNavigate();
  const matched = r.matches.some((m) => m.client);
  // BW-4 / U7: with no client to choose, the way forward is adding the client, not a sheet that cannot be approved.
  const addClient = () => navigate(`/model/clients/new?${new URLSearchParams({ name: r.client_name, phone: r.client_phone }).toString()}`);
  return (
    <li className="brokers-card" aria-labelledby={`request-${r.id}-title`}>
      <div className="brokers-card__head">
        <div className="brokers-card__text">
          <h3 id={`request-${r.id}-title`} className="brokers-card__title">{r.client_name}</h3>
          <PhoneText value={r.client_phone} call />
          <p className="brokers-card__meta">{[r.project.name, r.broker.name, r.broker.company].filter(Boolean).join(' · ')}</p>
          <p className="brokers-card__meta"><Num>{`${r.origin === 'portal' ? t('من بوابة الوسيط', 'From the broker’s portal') : t(`أرسله ${r.created_by ?? 'زميل'} للمراجعة`, `Sent for review by ${r.created_by ?? 'a colleague'}`)} · ${dayLabel(r.created_at, lang)}`}</Num></p>
        </div>
        {r.status === 'pending' && <div className="brokers-card__actions">
          {matched
            ? <Button tone={main ? 'main' : 'secondary'} icon={<icons.check />} fullWidth={narrow} aria-haspopup="dialog" onClick={onApprove}>{t('اعتماد', 'Approve')}</Button>
            : <Button tone="secondary" icon={<icons.plus />} fullWidth={narrow} onClick={addClient}>{t('إضافة العميل', 'Add the client')}</Button>}
          <Button tone="secondary" icon={<icons.close />} fullWidth={narrow} aria-haspopup="dialog" onClick={onReject}>{t('رفض', 'Reject')}</Button>
        </div>}
      </div>
      {r.note && <Note>{t('ملاحظة', 'Note')}: {r.note}</Note>}
      {r.status !== 'pending' && <Note><Num>{`${r.status === 'approved' ? t('اعتمده', 'Approved by') : t('رفضه', 'Rejected by')} ${r.reviewed_by ?? '—'} · ${dayLabel(r.reviewed_at, lang)}${r.decision_reason ? ` · ${r.decision_reason}` : ''}${r.review?.resolution === 'replace' ? ` · ${t('استُبدل تسجيل الوسيط السابق', 'the earlier broker’s registration was replaced')}` : ''}`}</Num></Note>}
      {r.status === 'pending' && r.matches.length === 0 && <Note tone="warn">{t('لا يوجد عميل بهذا الرقم بعد. أضف العميل أولاً من العملاء، ثم ارجع لاعتماد الطلب.', 'No client has this number yet. Add the client first from Clients, then come back to approve.')}</Note>}
      {r.status === 'pending' && r.matches.map((m) => m.client && (
        <div key={m.client.id} className="brokers-sheet">
          <p className="brokers-card__meta"><strong>{m.client.name ?? t('عميل', 'Client')}</strong></p>
          <Flags m={m} />
        </div>
      ))}
    </li>
  );
}

function ApproveSheet({ r, rules, onClose, onDone }: { r: RegistrationRequest; rules: BrokerRules; onClose: () => void; onDone: () => void }) {
  const { isAr, t } = useWords();
  const api = useContext(ReviewApiContext);
  const form = useStandardForm();
  const [client, setClient] = useState(r.matches[0]?.client?.id ?? '');
  const [replace, setReplace] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  useEffect(() => { setReplace(false); }, [client]);
  const match = r.matches.find((m) => m.client?.id === client) ?? null;
  const flagged = !!match && (match.client_known_before || !match.phone_matches || match.other_brokers.length > 0);
  const needsReplace = !!match && match.other_brokers.length > 0 && !rules.multiple_brokers;
  const blocked = !client ? t('اختر العميل.', 'Choose the client.')
    : needsReplace && !replace ? t('للعميل وسيط واحد فقط: اختر إنهاء تسجيل الوسيط السابق.', 'A client has one broker only: choose to end the earlier broker’s registration.')
      : undefined;
  const approve = async () => {
    if (blocked || busy || !form.check()) return;
    setBusy(true);
    try {
      await api.requestAction('request_approve', { id: r.id, client_id: client, reason, resolution: needsReplace && replace ? 'replace' : null });
      setFailure(null);
      onDone();
    } catch (error) {
      setFailure((c) => nextFailure(c, refusalText(error, isAr)));
    } finally { setBusy(false); }
  };
  const options = r.matches.flatMap((m) => (m.client ? [{ value: m.client.id, label: m.client.name ?? t('عميل', 'Client') }] : []));
  return (
    <Overlay open onClose={() => { if (!busy) onClose(); }} title={`${t('اعتماد التسجيل', 'Approve the registration')} · ${r.client_name}`} closeBlocked={busy}
      phonePresentation="full-screen"
      primary={{ label: t('اعتماد التسجيل', 'Approve the registration'), busy, disabledReason: blocked, onClick: () => approve() }}
      secondary={{ label: t('تراجع', 'Back'), onClick: () => { if (!busy) onClose(); } }}>
      <StandardForm form={form} className="brokers-sheet" onSubmit={() => { void approve(); }}>
        {failure && <FailureInView failure={failure} onClose={() => setFailure(null)} />}
        {options.length === 0
          ? <Note tone="warn">{t('لا يوجد عميل بهذا الرقم بعد. أضف العميل أولاً من العملاء، ثم ارجع لاعتماد الطلب.', 'No client has this number yet. Add the client first from Clients, then come back to approve.')}</Note>
          : <div className="brokers-choice">
            <span className="brokers-choice__label" aria-hidden="true">{t('العميل', 'Client')}</span>
            <ChoiceButtons label={t('العميل', 'Client')} options={options} value={client} onChange={setClient} />
          </div>}
        {match && <Flags m={match} />}
        {needsReplace && <Tick checked={replace} onChange={setReplace}
          label={t('للعميل وسيط واحد فقط: إنهاء تسجيل الوسيط السابق واعتماد هذا الطلب.', 'A client has one broker only: end the earlier broker’s registration and approve this request.')} />}
        <TextField label={flagged ? t('سبب الاعتماد (مطلوب)', 'Reason for approving (required)') : t('ملاحظة (اختيارية)', 'Note (optional)')}
          value={reason} maxLength={500} required={flagged} onChange={setReason} dir="auto"
          validate={(v) => (flagged && !v.trim() ? t('اكتب سبب الاعتماد.', 'Write the reason for approving.') : undefined)} />
      </StandardForm>
    </Overlay>
  );
}
