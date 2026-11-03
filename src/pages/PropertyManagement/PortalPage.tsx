/**
 * The owner, tenant and contractor portal (app_pm_portal): only the signed-in person's own
 * units, lease and work, in the company's name. Each portal opens only with its switch on.
 */
import { useContext, useState } from 'react';
import { dayText, sar } from '@/lib/commerce/format';
import { PmApiContext, type Row } from '@/lib/propertyManagement/api';
import { DUE_KIND, LEASE_STATE, LEASE_STATUS, OCCUPANCY, REQUEST_STATUS, URGENCY, word } from '@/lib/propertyManagement/labels';
import { Empty, Loading, Pill, ReasonForm, Refusal, Section, text, useAct, useIsAr, usePmLoad, useT } from './parts';
import { SmallForm } from './RentPage';
import '../Sales/sales.css';

export default function PortalPage() {
  const isAr = useIsAr();
  const t = useT();
  const { data, error, reload } = usePmLoad((a) => a.portal(), []);
  const company = (data?.company ?? {}) as Row;
  return <div className="app-sales mx-auto max-w-3xl space-y-4 p-4" dir={isAr ? 'rtl' : 'ltr'}>
    <header className="space-y-1">
      <p className="app-eyebrow">{text(isAr ? company.display_name_ar : company.display_name_en) || t('البوابة', 'Portal')}</p>
      <h1 className="text-xl font-semibold text-[#6B4226]">{t('أهلاً', 'Welcome')} {text((data?.me as Row | undefined)?.name)}</h1>
    </header>
    <Refusal text={error} />
    {!data && !error && <Loading />}
    {data?.owner ? <OwnerView o={data.owner as Row} reload={reload} isAr={isAr} /> : null}
    {data?.tenant ? <TenantView v={data.tenant as Row} reload={reload} isAr={isAr} /> : null}
    {data?.contractor ? <ContractorView v={data.contractor as Row} reload={reload} isAr={isAr} /> : null}
    {data ? <FilesView isAr={isAr} /> : null}
  </div>;
}

/** What each file hangs on, as the portal calls it. */
const FILE_PLACE: Record<string, [string, string]> = {
  unit: ['الوحدة', 'Unit'], lease: ['العقد', 'Lease'], request: ['الصيانة', 'Repair'], quote: ['عرض السعر', 'Quote'], statement: ['كشف الحساب', 'Statement'],
};

/** The files the person's open portals show (app_pm_portal_files): nothing else reaches this list. */
function FilesView({ isAr }: { isAr: boolean }) {
  const t = useT();
  const api = useContext(PmApiContext);
  const { data, error } = usePmLoad((a) => a.portalFiles(), []);
  const { busy, error: openError, act } = useAct();
  const files = data ?? [];
  return <Section title={t('ملفاتي', 'My files')}>
    <Refusal text={error || openError} />
    {!data && !error && <Loading />}
    {data && files.length === 0 && <Empty text={t('لا ملفات.', 'No files.')} />}
    <ul className="space-y-1 text-sm">{files.map((f) => { const place = FILE_PLACE[String(f.entity)];
      return <li key={`${String(f.entity)}:${String(f.entity_id)}:${String(f.file_id)}`} className="flex flex-wrap items-center gap-2">
        {place ? <Pill text={isAr ? place[0] : place[1]} /> : null}
        <span className="min-w-0 break-words">{text(f.name)}</span>
        <span className="text-xs text-charcoal/60">{dayText(f.added_at, isAr)}</span>
        <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.openFile(String(f.file_id)))}>{t('فتح', 'Open')}</button>
      </li>; })}</ul>
  </Section>;
}

function OwnerView({ o, reload, isAr }: { o: Row; reload: () => Promise<void>; isAr: boolean }) {
  const t = useT();
  const api = useContext(PmApiContext);
  const [rejecting, setRejecting] = useState<Row | null>(null);
  const { busy, error, act } = useAct();
  const st = o.statement as Row | null;
  return <>
    <Section title={t('وحداتي', 'My units')}>
      {((o.units as Row[]) ?? []).length === 0 && <Empty text={t('لا وحدات.', 'No units.')} />}
      <ul className="space-y-1 text-sm">{((o.units as Row[]) ?? []).map((u) => <li key={String(u.id)} className="flex flex-wrap items-center gap-2">
        <strong>{text(u.label)}</strong> {String(u.share)}% <Pill text={word(OCCUPANCY, String(u.occupancy), isAr)} /> <Pill text={word(LEASE_STATE, String(u.lease_state), isAr)} />
        {u.lease ? <span className="text-xs">{text((u.lease as Row).tenant)} · {sar((u.lease as Row).annual_rent, isAr)} · {dayText((u.lease as Row).ends_on, isAr)}</span> : null}
      </li>)}</ul>
    </Section>
    <Section title={t('الصيانة', 'Repairs')}>
      {((o.requests as Row[]) ?? []).length === 0 && <Empty text={t('لا طلبات.', 'No requests.')} />}
      <ul className="space-y-2 text-sm">{((o.requests as Row[]) ?? []).map((r) => { const q = r.quote as Row | null; return <li key={String(r.id)} className="space-y-1">
        <div className="flex flex-wrap items-center gap-2"><strong>{text(r.title)}</strong> {text(r.unit)} <Pill text={word(REQUEST_STATUS, String(r.status), isAr)} /></div>
        {q && <div className="flex flex-wrap items-center gap-2 text-xs">{t('عرض السعر', 'Quote')} v{String(q.version_no)}: {sar(q.amount, isAr)} · {text(q.scope)}
          {Boolean(q.needs_owner) && q.status === 'submitted' && <>
            <button type="button" className="app-secondary" disabled={busy} onClick={() => void act(() => api.portalAction('approve_quote', { request_id: r.id, version_no: q.version_no }), reload)}>{t('أوافق', 'I approve')}</button>
            <button type="button" className="app-secondary" onClick={() => setRejecting({ ...r, version_no: q.version_no })}>{t('لا أوافق', 'I do not approve')}</button>
          </>}</div>}
      </li>; })}</ul>
      {rejecting && <ReasonForm label={t('لماذا؟', 'Why?')} action={t('إرسال', 'Send')} onClose={() => setRejecting(null)}
        onSubmit={async (reason) => { await api.portalAction('reject_quote', { request_id: rejecting.id, version_no: rejecting.version_no, reason }); setRejecting(null); await reload(); }} />}
      <Refusal text={error} />
    </Section>
    {st && <Section title={t('كشف حسابي هذا العام', 'My statement this year')}>
      <p className="text-sm">{t('مستحق لي في الدفاتر', 'Owed to me in the books')}: <strong>{sar(st.closing, isAr)}</strong> · {t('يمكن دفعه الآن', 'Can be paid now')}: <strong>{sar((st.position as Row).available, isAr)}</strong></p>
      <p className="text-xs text-charcoal/60">{t('الإيجار المستحق', 'Rent due')} {sar(st.rent_accrued, isAr)} · {t('الأتعاب', 'Fees')} {sar(st.fees, isAr)} · {t('المصروفات', 'Expenses')} {sar(st.expenses, isAr)} · {t('المدفوع لي', 'Paid to me')} {sar(st.settlements, isAr)}</p>
    </Section>}
  </>;
}

function TenantView({ v, reload, isAr }: { v: Row; reload: () => Promise<void>; isAr: boolean }) {
  const t = useT();
  const api = useContext(PmApiContext);
  const [reporting, setReporting] = useState<string | null>(null);
  return <>
    <Section title={t('عقدي', 'My lease')}>
      <ul className="space-y-2 text-sm">{((v.leases as Row[]) ?? []).map((l) => <li key={String(l.id)} className="space-y-1">
        <div className="flex flex-wrap items-center gap-2"><strong>{text(l.number)}</strong> {text(l.unit)} <Pill text={word(LEASE_STATUS, String(l.status), isAr)} />
          {dayText(l.starts_on, isAr)} → {dayText(l.ends_on, isAr)} {l.ejar_number ? `· ${t('إيجار', 'Ejar')} ${text(l.ejar_number)}` : ''}</div>
        {l.balance ? <p className="text-xs">{t('متأخر', 'Overdue')} <strong>{sar((l.balance as Row).overdue, isAr)}</strong></p> : null}
        {((l.dues as Row[] | null) ?? []).slice(0, 6).map((d, i) => <p key={i} className="text-xs">{dayText(d.due_on, isAr)} · {word(DUE_KIND, String(d.kind), isAr)} · {sar(d.left, isAr)}</p>)}
        {l.status === 'active' && <button type="button" className="app-secondary" onClick={() => setReporting(String(l.id))}>{t('بلاغ صيانة', 'Report a repair')}</button>}
        {reporting === l.id && <SmallForm fields={[['title', t('ما المشكلة', 'What is wrong')], ['description', t('تفاصيل', 'Details')]]}
          onSubmit={(f) => api.portalAction('report_repair', { lease_id: l.id, ...f })} onDone={async () => { setReporting(null); await reload(); }} />}
      </li>)}</ul>
    </Section>
    <Section title={t('بلاغاتي', 'My repair requests')}>
      <ul className="space-y-1 text-sm">{((v.requests as Row[]) ?? []).map((r) => <li key={String(r.id)}>{text(r.title)} <Pill text={word(REQUEST_STATUS, String(r.status), isAr)} /> <Pill text={word(URGENCY, String(r.urgency), isAr)} /></li>)}</ul>
    </Section>
  </>;
}

function ContractorView({ v, reload, isAr }: { v: Row; reload: () => Promise<void>; isAr: boolean }) {
  const t = useT();
  const api = useContext(PmApiContext);
  const [quoting, setQuoting] = useState<string | null>(null);
  return <Section title={t('الأعمال المسندة إليّ', 'Work assigned to me')}>
    {((v.requests as Row[]) ?? []).length === 0 && <Empty text={t('لا أعمال.', 'No work.')} />}
    <ul className="space-y-2 text-sm">{((v.requests as Row[]) ?? []).map((r) => <li key={String(r.id)} className="space-y-1">
      <div className="flex flex-wrap items-center gap-2"><strong>{text(r.title)}</strong> {text(r.place)} {text(r.address)} <Pill text={word(REQUEST_STATUS, String(r.status), isAr)} />
        {r.quote ? <span className="text-xs">{sar((r.quote as Row).amount, isAr)} · {String((r.quote as Row).status)}</span> : null}</div>
      {text(r.description) && <p className="text-xs">{text(r.description)}</p>}
      <button type="button" className="app-secondary" onClick={() => setQuoting(String(r.id))}>{t('إرسال عرض سعر', 'Send a quote')}</button>
      {quoting === r.id && <SmallForm fields={[['amount', t('المبلغ', 'Amount')], ['scope', t('ما يشمله العمل', 'What the work covers')]]}
        onSubmit={(f) => api.portalAction('submit_quote', { request_id: r.id, ...f })} onDone={async () => { setQuoting(null); await reload(); }} />}
    </li>)}</ul>
  </Section>;
}
