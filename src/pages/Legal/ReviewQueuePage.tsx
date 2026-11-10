/**
 * Legal → «قائمة المراجعة»: what comes to Legal from Procurement, Property management and HR
 * (handoffs, taken on or refused by triage), requests with no reviewer yet, what is given to
 * the signed-in person, and what waits for clearance or a check of a signed copy.
 */
import { useContext, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { HANDOFF_STATUS_WORDS, INCOMING_SCOPE_WORDS, RECEIVER_OFF_WORDS } from '@/lib/handoffs/api';
import { useCan, useHas } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import { LegalApiContext } from '@/lib/legal/api';
import { AGREEMENT_STATUS, ORIGIN, REQUEST_STATUS, personName, riyadhDateTime, word } from '@/lib/legal/labels';
import { Empty, Heading, Loading, Pill, Refusal, Section, TextForm, useAct, useIsAr, useLegalLoad, useT } from './parts';

export default function ReviewQueuePage() {
  const t = useT();
  const isAr = useIsAr();
  const navigate = useNavigate();
  const api = useContext(LegalApiContext);
  const triage = useHas('legal', 'legal.triage');
  const todayOpen = useHas('legal', 'legal.today.view');
  // Below 'all' on the (scoped) receiving key, new incoming handoffs do not show here (owner decision D-6).
  const reach = useCan('legal', 'legal.agreements.view');
  const narrowReach = reach === 'own' || reach === 'team';
  const me = useAppStore((s) => s.currentUserId);
  const incoming = useLegalLoad((a) => (triage ? a.incoming() : Promise.resolve([])), [triage]);
  const unassigned = useLegalLoad((a) => (triage ? a.requests({ scope: 'unassigned' }) : Promise.resolve(null)), [triage]);
  const today = useLegalLoad((a) => (todayOpen ? a.today() : Promise.resolve(null)), [todayOpen]);
  const [refusing, setRefusing] = useState<string | null>(null);
  const { busy, error, act } = useAct();
  const reloadAll = () => { void incoming.reload(); void unassigned.reload(); void today.reload(); };
  return <section className="space-y-4" aria-label={t('قائمة المراجعة', 'Review queue')}>
    <Heading eyebrow={t('الشؤون القانونية', 'LEGAL')} title={t('قائمة المراجعة', 'Review queue')} onReload={reloadAll} loading={incoming.loading || today.loading}
      text={t('ما يصل من مساحات العمل الأخرى، وما ينتظر مراجعاً أو قراراً.', 'What other workspaces send, and what waits for a reviewer or a decision.')} />
    <Refusal text={error || incoming.error || unassigned.error || today.error} />
    {triage && <Section title={t('واردة من مساحات العمل الأخرى', 'Incoming from other workspaces')}>
      {narrowReach && <p className="text-[11px] text-amber-900">{INCOMING_SCOPE_WORDS[isAr ? 0 : 1]}</p>}
      {!incoming.data && <Loading />}
      {incoming.data && incoming.data.length === 0 && <Empty text={t('لا شيء وارد.', 'Nothing incoming.')} />}
      <ul className="grid gap-2">{incoming.data?.map((h) => <li key={h.id} className="min-w-0 rounded-lg border border-[#e3ccb866] p-2 text-xs">
        <div className="flex flex-wrap items-center gap-2"><strong>{isAr ? h.label_ar : h.label_en}</strong>
          <span className="text-charcoal/60">{word(ORIGIN, h.from_kind, isAr)} · {t('النسخة', 'version')} {h.source_version} · {personName(h.opened_by, isAr)} · {riyadhDateTime(h.opened_at, isAr)}</span>
          <Pill tone="info" text={HANDOFF_STATUS_WORDS[h.status][isAr ? 0 : 1]} /></div>
        <div className="mt-1 flex flex-wrap gap-2">
          {h.can.answer && <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.intake(h.id),
            (r) => navigate(`/legal/requests?open=${(r as { id: string }).id}`))}>{t('استلام', 'Take on')}</button>}
          {h.can.answer && <button type="button" className="app-secondary" onClick={() => setRefusing(refusing === h.id ? null : h.id)}>{t('ليست للشؤون القانونية', 'Not for Legal')}</button>}
          {!h.can.answer && <span className="text-[11px] text-charcoal/60">{!h.receiver_on ? RECEIVER_OFF_WORDS[isAr ? 0 : 1]
            : h.opened_by?.id === me ? t('أرسلتها بنفسك، فيستلمها زميل.', 'You sent it, so a colleague takes it on.')
              : t('يحتاج استلامها صلاحية الاستلام بمستوى «الكل».', 'Taking it on needs the receiving permission at “All”.')}</span>}
        </div>
        {refusing === h.id && <TextForm label={t('السبب (يقرؤه المرسل)', 'Reason (the sender reads it)')} action={t('رفض', 'Refuse')} onClose={() => setRefusing(null)}
          onSubmit={(v) => api.intakeRefuse(h.id, v).then(() => incoming.reload())} />}
      </li>)}</ul>
    </Section>}
    {triage && <Section title={t('طلبات دون مراجع', 'Requests with no reviewer')}>
      {unassigned.data && unassigned.data.requests.length === 0 && <Empty text={t('لا شيء.', 'Nothing.')} />}
      <ul className="grid gap-2">{unassigned.data?.requests.map((r) => <li key={r.id}><button type="button" className="flex w-full flex-wrap items-center gap-2 text-start text-xs" onClick={() => navigate(`/legal/requests?open=${r.id}`)}>
        <strong className="text-[#6B4226]">{r.number}</strong><span className="min-w-0 flex-1 break-words">{r.subject}</span><span className="text-charcoal/60">{personName(r.requester, isAr)}</span>
        <Pill tone="info" text={word(REQUEST_STATUS, r.status, isAr)} /></button></li>)}</ul>
    </Section>}
    {today.data && <>
      <Section title={t('أُسندت إليّ', 'Given to me')}>
        {today.data.assigned.length + today.data.reviewing.length === 0 && <Empty text={t('لا شيء مسند إليك.', 'Nothing given to you.')} />}
        <ul className="grid gap-2">
          {today.data.assigned.map((r) => <li key={r.id}><button type="button" className="flex w-full flex-wrap items-center gap-2 text-start text-xs" onClick={() => navigate(`/legal/requests?open=${r.id}`)}>
            <strong className="text-[#6B4226]">{r.number}</strong><span className="min-w-0 flex-1 break-words">{r.subject}</span><Pill tone="info" text={word(REQUEST_STATUS, r.status, isAr)} /></button></li>)}
          {today.data.reviewing.map((a) => <li key={a.id}><button type="button" className="flex w-full flex-wrap items-center gap-2 text-start text-xs" onClick={() => navigate(`/legal/agreements?open=${a.id}`)}>
            <strong className="text-[#6B4226]">{a.number}</strong><span className="min-w-0 flex-1 break-words">{a.title}</span><Pill tone="info" text={word(AGREEMENT_STATUS, a.status, isAr)} /></button></li>)}
        </ul>
      </Section>
      {today.data.to_clear && <Section title={t('بانتظار الإجازة', 'Waiting for clearance')}>
        {today.data.to_clear.length === 0 && <Empty text={t('لا شيء.', 'Nothing.')} />}
        <ul className="grid gap-2">{today.data.to_clear.map((a) => <li key={a.id}><button type="button" className="flex w-full flex-wrap items-center gap-2 text-start text-xs" onClick={() => navigate(`/legal/agreements?open=${a.id}`)}>
          <strong className="text-[#6B4226]">{a.number}</strong><span className="min-w-0 flex-1 break-words">{a.title}</span><span className="text-charcoal/60">{personName(a.reviewer, isAr)}</span></button></li>)}</ul>
      </Section>}
      {today.data.to_verify && <Section title={t('نسخ موقّعة بانتظار التحقق', 'Signed copies waiting to be checked')}>
        {today.data.to_verify.length === 0 && <Empty text={t('لا شيء.', 'Nothing.')} />}
        <ul className="grid gap-2">{today.data.to_verify.map((x) => <li key={x.copy.id}><button type="button" className="flex w-full flex-wrap items-center gap-2 text-start text-xs" onClick={() => navigate(`/legal/agreements?open=${x.agreement.id}`)}>
          <strong className="text-[#6B4226]">{x.agreement.number}</strong><span className="min-w-0 flex-1 break-words">{x.agreement.title}</span>
          <span className="text-charcoal/60">{personName(x.copy.uploaded_by, isAr)} · {riyadhDateTime(x.copy.uploaded_at, isAr)}</span></button></li>)}</ul>
      </Section>}
    </>}
  </section>;
}
