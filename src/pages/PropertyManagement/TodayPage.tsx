/**
 * Property management → «اليوم»: what needs a person now, in the caller's scope
 * (app_pm_today). Every list links to the section that acts on it. Repairs assigned to the
 * person open here, for their step, whether or not they hold the maintenance keys.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { dayText } from '@/lib/commerce/format';
import { EJAR_STATE, REQUEST_STATUS, URGENCY, word } from '@/lib/propertyManagement/labels';
import { Heading, Loading, Pill, Refusal, Section, usePmLoad, useIsAr, useT } from './parts';
import { RequestPanel } from './MaintenancePage';
import type { Row } from '@/lib/propertyManagement/api';
import { useCan } from '@/lib/access/useAccess';
import type { Scope } from '@/lib/access/types';
import { useAppStore } from '@/stores/appStore';

type List = Row[];

export default function TodayPage() {
  const isAr = useIsAr();
  const t = useT();
  const { data, error, loading, reload } = usePmLoad((api) => api.today(), []);
  const d = data as Record<string, unknown> | null;
  const list = (k: string) => ((d?.[k] as List | undefined) ?? []);
  const count = (k: string) => Number(d?.[k] ?? 0);
  // BW-SI1-6: app_pm_today counts units with no manager only for whoever sees every unit; for anyone else it is
  // always 0, so it is not shown to them. RV-FS-2: the server's pm_scope is 'all' for the Administrator profile too
  // (is_foundation_administrator), which the browser knows by that profile's own is_admin flag.
  const scope = useCan('property', 'pm.today.view');
  const administrator = useAppStore((state) => {
    const user = state.users.find((u) => u.id === state.currentUserId);
    return Boolean(user?.is_active && state.profiles.find((p) => p.id === user.profile_id)?.is_admin);
  });
  const everyUnit = seesEveryUnit(scope, administrator);
  return <section className="space-y-4" aria-label={t('اليوم', 'Today')}>
    <Heading eyebrow={t('إدارة الأملاك', 'PROPERTY MANAGEMENT')} title={t('اليوم', 'Today')} text={t('ما يحتاج إلى شخص الآن، ضمن ما يخصك.', 'What needs a person now, within what you look after.')} onReload={() => void reload()} loading={loading} />
    <Refusal text={error} />
    {!d && !error && <Loading />}
    {d && <div className="grid gap-3 lg:grid-cols-2">
      <MyRepairs />
      <Section title={t('عقود تنتهي قريباً', 'Leases ending soon')} actions={<Link className="text-xs underline" to="/property-management/leasing">{t('التأجير', 'Leasing')}</Link>}>
        {list('leases_ending').length === 0 ? <p className="text-xs text-charcoal/60">{t('لا شيء.', 'Nothing.')}</p> :
          <ul className="space-y-1 text-sm">{list('leases_ending').map((l) => <li key={String(l.id)}>{String(l.number)} · {String(l.unit ?? '')} · {dayText(l.ends_on, isAr)}</li>)}</ul>}
      </Section>
      <Section title={t('خروج لم يكتمل', 'Move-outs not finished')}>
        {list('move_outs_open').length === 0 ? <p className="text-xs text-charcoal/60">{t('لا شيء.', 'Nothing.')}</p> :
          <ul className="space-y-1 text-sm">{list('move_outs_open').map((l) => <li key={String(l.id)} className="flex flex-wrap items-center gap-2">
            {String(l.number)} · {String(l.unit ?? '')}
            <Pill tone="warn" text={l.moved_out ? t('ينقصه فحص التسليم', 'Move-out inspection missing') : t('المفاتيح لم تُسلّم', 'Keys not back')} />
          </li>)}</ul>}
      </Section>
      <Section title={t('إيجار', 'Ejar')} actions={<Link className="text-xs underline" to="/property-management/ejar">{t('إيجار', 'Ejar')}</Link>}>
        {list('ejar').length === 0 ? <p className="text-xs text-charcoal/60">{t('لا شيء.', 'Nothing.')}</p> :
          <ul className="space-y-1 text-sm">{list('ejar').map((e) => {
            const st = e.status as Row;
            return <li key={String(e.lease_id)} className="flex flex-wrap items-center gap-2">{String(e.number)}
              {e.missing_number ? <Pill tone="bad" text={t('رقم العقد ناقص', 'Contract number missing')} /> : null}
              {st?.state && st.state !== 'none' ? <Pill tone={st.stale ? 'warn' : 'info'} text={`${word(EJAR_STATE, String(st.state), isAr)}${st.stale ? t(' · قديم', ' · stale') : ''}`} /> : null}
            </li>;
          })}</ul>}
      </Section>
      <Section title={t('الصيانة', 'Repairs')} actions={<Link className="text-xs underline" to="/property-management/maintenance">{t('الصيانة', 'Maintenance')}</Link>}>
        {list('repairs').length === 0 ? <p className="text-xs text-charcoal/60">{t('لا شيء.', 'Nothing.')}</p> :
          <ul className="space-y-1 text-sm">{list('repairs').map((r) => <li key={String(r.id)} className="flex flex-wrap items-center gap-2">
            <Pill tone={r.urgency === 'emergency' ? 'bad' : r.urgency === 'high' ? 'warn' : 'quiet'} text={word(URGENCY, String(r.urgency), isAr)} />
            {String(r.title)} · {String(r.unit ?? '')} <Pill text={word(REQUEST_STATUS, String(r.status), isAr)} />
            {!r.assigned && <Pill tone="warn" text={t('بلا مسؤول', 'Unassigned')} />}
          </li>)}</ul>}
      </Section>
      <Section title={t('استفسارات ومعاينات', 'Enquiries and viewings')}>
        <p className="text-sm">{t('استفسارات حان موعدها', 'Enquiries due')}: <strong>{list('enquiries_due').length}</strong> · {t('معاينات اليوم', 'Viewings today')}: <strong>{list('viewings_today').length}</strong></p>
      </Section>
      <AgreementsAndUnits agreementsEnding={list('agreements_ending').length} unassigned={everyUnit ? count('units_unassigned') : null} />
      {d.rent_enabled ? <Section title={t('التحصيل والمالية', 'Rent and finance')} actions={<Link className="text-xs underline" to="/property-management/rent">{t('التحصيل', 'Rent')}</Link>}>
        <ul className="grid grid-cols-2 gap-1 text-sm">
          {'receipts_to_verify' in d && <li>{t('مقبوضات للتحقق', 'Receipts to verify')}: <strong>{count('receipts_to_verify')}</strong></li>}
          {'arrears' in d && <li>{t('عقود متأخرة', 'Leases in arrears')}: <strong>{count('arrears')}</strong></li>}
          {'promises_due' in d && <li>{t('وعود سداد حلّت', 'Promises due')}: <strong>{list('promises_due').length}</strong></li>}
          {'disputes_open' in d && <li>{t('اعتراضات مفتوحة', 'Open disputes')}: <strong>{count('disputes_open')}</strong></li>}
          {'bills_to_post' in d && <li>{t('فواتير للترحيل', 'Bills to post')}: <strong>{count('bills_to_post')}</strong></li>}
          {'bills_to_pay' in d && <li>{t('فواتير للسداد', 'Bills to pay')}: <strong>{count('bills_to_pay')}</strong></li>}
          {'settlements_to_approve' in d && <li>{t('تسويات للاعتماد', 'Settlements to approve')}: <strong>{count('settlements_to_approve')}</strong></li>}
          {'deposits_open' in d && <li>{t('تأمينات قيد التسوية', 'Deposits being settled')}: <strong>{count('deposits_open')}</strong></li>}
        </ul>
      </Section> : <Section title={t('التحصيل والمالية', 'Rent and finance')}><p className="text-xs text-charcoal/60">{t('متوقفة حتى يعتمد المحاسب القواعد.', 'Off until the accountant approves the rules.')}</p></Section>}
    </div>}
  </section>;
}

/** Whether app_pm_today counts the units with no manager for this person: pm_scope('pm.today.view') = 'all'. */
export function seesEveryUnit(scope: Scope, administrator: boolean): boolean {
  return administrator || scope === 'all';
}

/** «الاتفاقيات والوحدات»: `unassigned` is null when the person does not see every unit (the count would always be 0). */
export function AgreementsAndUnits({ agreementsEnding, unassigned }: { agreementsEnding: number; unassigned: number | null }) {
  const t = useT();
  return <Section title={t('الاتفاقيات والوحدات', 'Agreements and units')}>
    <p className="text-sm">{t('اتفاقيات تنتهي قريباً', 'Agreements ending soon')}: <strong>{agreementsEnding}</strong>
      {unassigned !== null && <> · {t('وحدات بلا مسؤول', 'Units with no manager')}: <strong>{unassigned}</strong></>}</p>
  </Section>;
}

/** The repairs assigned to the signed-in person, to open and complete here (rule 2: an assignee works their step). */
function MyRepairs() {
  const isAr = useIsAr();
  const t = useT();
  const { data, error, reload } = usePmLoad((api) => api.maintenance({ assigned: 'me' }), []);
  const [open, setOpen] = useState<string | null>(null);
  const list = (data?.requests as List | undefined) ?? [];
  // A refusal here means nothing is assigned to them and they hold no repairs key.
  if (error || list.length === 0) return null;
  return <div className="lg:col-span-2"><Section title={t('صيانة مسندة إليك', 'Repairs assigned to you')}>
    <ul className="space-y-2 text-sm">{list.map((r) => <li key={String(r.id)} className="rounded-lg border border-[#e3ccb866] p-2">
      <button type="button" className="flex w-full flex-wrap items-center gap-2 text-start" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : String(r.id))}>
        <Pill tone={r.urgency === 'emergency' ? 'bad' : r.urgency === 'high' ? 'warn' : 'quiet'} text={word(URGENCY, String(r.urgency), isAr)} />
        <strong className="min-w-0 break-words text-[#6B4226]">{String(r.title)}</strong><span className="text-xs">{String(r.unit ?? r.building ?? '')}</span>
        <Pill tone="info" text={word(REQUEST_STATUS, String(r.status), isAr)} />
      </button>
      {open === r.id && <RequestPanel id={String(r.id)} contractors={(data?.contractors as List | undefined) ?? []} onChanged={() => void reload()} />}
    </li>)}</ul>
  </Section></div>;
}
