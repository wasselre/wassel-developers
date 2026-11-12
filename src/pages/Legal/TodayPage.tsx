/**
 * Legal → «اليوم»: what waits for the signed-in person (app_legal_today): their requests, the
 * reviews given to them, what waits for clearance, a signature or a check, and duties due
 * soon. Reminders appear here only; nothing is sent outside the app.
 */
import { Plus } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { Agreement, LegalRequest, Obligation } from '@/lib/legal/api';
import { AGREEMENT_STATUS, REQUEST_STATUS, personName, riyadhDay, word } from '@/lib/legal/labels';
import { Empty, Heading, Loading, Pill, Refusal, Section, useIsAr, useLegalLoad, useT } from './parts';

function addDays(day: string, n: number): string {
  const d = new Date(`${day.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export default function TodayPage() {
  const t = useT();
  const isAr = useIsAr();
  const navigate = useNavigate();
  const { data, error, loading, reload } = useLegalLoad((api) => api.today(), []);
  // Back from the opened record returns here (F5): the record reads this state (legalStandard.ts returnState).
  const open = (section: string, id: string) => navigate(`/legal/${section}?open=${id}`, { state: { from: '/legal/today', label: t('اليوم', 'Today') } });
  const requestRow = (r: LegalRequest) => <li key={r.id}><button type="button" className="flex w-full flex-wrap items-center gap-2 text-start text-xs" onClick={() => open('requests', r.id)}>
    <strong className="text-[#6B4226]">{r.number}</strong><span className="min-w-0 flex-1 break-words">{r.subject}</span>
    <Pill tone={r.status === 'needs_info' ? 'warn' : r.status === 'answered' ? 'good' : 'info'} text={word(REQUEST_STATUS, r.status, isAr)} />
  </button></li>;
  const agreementRow = (a: Agreement) => <li key={a.id}><button type="button" className="flex w-full flex-wrap items-center gap-2 text-start text-xs" onClick={() => open('agreements', a.id)}>
    <strong className="text-[#6B4226]">{a.number}</strong><span className="min-w-0 flex-1 break-words">{a.title}</span>
    <Pill tone="info" text={word(AGREEMENT_STATUS, a.status, isAr)} />
  </button></li>;
  const dutyRow = (o: Obligation) => <li key={o.id}><button type="button" className="flex w-full flex-wrap items-center gap-2 text-start text-xs" onClick={() => open('obligations', o.id)}>
    <span className="min-w-0 flex-1 break-words">{o.title}</span>
    <span className="text-charcoal/60">{personName(o.owner, isAr)}</span>
    <Pill tone={o.overdue ? 'bad' : 'warn'} text={`${o.overdue ? t('متأخر منذ', 'Overdue since') : t('مستحق', 'Due')} ${riyadhDay(o.due_on, isAr)}`} />
  </button></li>;
  return <section className="space-y-4" aria-label={t('اليوم', 'Today')}>
    <Heading eyebrow={t('الشؤون القانونية', 'LEGAL')} title={t('اليوم', 'Today')} onReload={() => void reload()} loading={loading}
      text={t('ما ينتظرك، والالتزامات المستحقة قريباً بتوقيت الرياض.', 'What waits for you, and duties due soon, on Riyadh time.')}>
      {data?.can.ask && <button type="button" className="app-secondary" onClick={() => navigate('/legal/requests?new=1')}><Plus size={14} />{t('اسأل الشؤون القانونية', 'Ask Legal')}</button>}
    </Heading>
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data && <div className="grid gap-3 lg:grid-cols-2">
      <Section title={t('طلباتي', 'My requests')}>
        {data.my_requests.length ? <ul className="grid gap-2">{data.my_requests.map(requestRow)}</ul> : <Empty text={t('لا توجد طلبات مفتوحة لك.', 'You have no open requests.')} />}
      </Section>
      <Section title={t('الالتزامات المستحقة', 'Duties due')}>
        {data.obligations.length ? <ul className="grid gap-2">{data.obligations.map(dutyRow)}</ul>
          : <Empty text={`${t('لا شيء مستحق حتى', 'Nothing due by')} ${riyadhDay(addDays(data.today, data.notice_days), isAr)}.`} />}
      </Section>
      {(data.assigned.length > 0 || data.reviewing.length > 0) && <Section title={t('أُسندت إليّ', 'Given to me')}>
        <ul className="grid gap-2">{data.assigned.map(requestRow)}{data.reviewing.map(agreementRow)}</ul>
      </Section>}
      {data.to_triage && <Section title={t('للاستلام والتوزيع', 'To take on and assign')}>
        <button type="button" className="app-secondary" onClick={() => navigate('/legal/review')}>
          {t('إحالات واردة', 'Incoming handoffs')}: {data.to_triage.handoffs} · {t('طلبات دون مراجع', 'Requests with no reviewer')}: {data.to_triage.requests}
        </button>
      </Section>}
      {data.to_clear && data.to_clear.length > 0 && <Section title={t('بانتظار الإجازة', 'Waiting for clearance')}><ul className="grid gap-2">{data.to_clear.map(agreementRow)}</ul></Section>}
      {data.to_sign && data.to_sign.length > 0 && <Section title={t('بانتظار قرار التوقيع', 'Waiting for a signing decision')}><ul className="grid gap-2">{data.to_sign.map(agreementRow)}</ul></Section>}
      {data.to_verify && data.to_verify.length > 0 && <Section title={t('نسخ موقّعة بانتظار التحقق', 'Signed copies waiting to be checked')}>
        <ul className="grid gap-2">{data.to_verify.map((x) => <li key={x.copy.id}><button type="button" className="flex w-full flex-wrap items-center gap-2 text-start text-xs"
          onClick={() => open('agreements', x.agreement.id)}><strong className="text-[#6B4226]">{x.agreement.number}</strong>
          <span className="min-w-0 flex-1 break-words">{x.agreement.title}</span><Pill tone="warn" text={t('بانتظار التحقق', 'Waiting to be checked')} /></button></li>)}</ul>
      </Section>}
    </div>}
  </section>;
}
