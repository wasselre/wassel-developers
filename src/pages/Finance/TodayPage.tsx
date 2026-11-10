/**
 * Finance → «اليوم»: what needs a person now, in the caller's keys and scope (app_fin_today). Each
 * count links to the section that acts on it; a count the caller's keys do not cover is not shown.
 */
import { Link } from 'react-router-dom';
import type { BillRow } from '@/lib/finance/api';
import { BILL_STATUS, HOLD_KIND, word } from '@/lib/finance/labels';
import { money } from '@/lib/finance/money';
import { Heading, Loading, Note, Pill, Refusal, Section, nameOf, personName, useFinLoad, useIsAr, useT } from './parts';

function Count({ label, value, to }: { label: string; value: unknown; to: string }) {
  const n = Number(value ?? 0);
  return <li className="flex items-center justify-between gap-2 rounded-lg bg-cream/30 px-3 py-2 text-sm">
    <Link className="underline-offset-2 hover:underline" to={to}>{label}</Link>
    <strong className={n > 0 ? 'text-[#6B4226]' : 'text-charcoal/50'}>{n}</strong>
  </li>;
}

export default function TodayPage() {
  const isAr = useIsAr(); const t = useT();
  const { data: d, error, loading, reload } = useFinLoad((api) => api.today(), []);
  const has = (k: string) => !!d && k in d;
  const bills = (k: string) => ((d?.[k] as BillRow[] | undefined) ?? []);
  const budgets = (d?.budgets_to_approve as Array<{ version_id: string; version_no: number; project: { name: string | null } | null; prepared_by: { name: string | null; name_en: string | null } | null }> | undefined) ?? [];
  const limit = d?.limit as { limit: string | null } | undefined;
  return <section className="space-y-4" aria-label={t('اليوم', 'Today')}>
    <Heading eyebrow={t('المالية', 'FINANCE')} title={t('اليوم', 'Today')}
      text={d?.scope === 'own' ? t('ما يحتاج إليك الآن، من الفواتير التي سجّلتها.', 'What needs you now, from the bills you registered.') : t('ما يحتاج إلى شخص الآن.', 'What needs a person now.')}
      onReload={() => void reload()} loading={loading} />
    <Refusal text={error} />
    {!d && !error && <Loading />}
    {d && !d.enabled && <Note>{t('المالية متوقفة الآن: تُسجَّل الموافقات خارج التطبيق مع تاريخها لدى الجهة المرسِلة.', 'Finance is switched off: approvals are recorded outside the app, with their date, by the sending side.')}</Note>}
    {d && <div className="grid gap-3 lg:grid-cols-2">
      {(has('funding_waiting') || has('budgets_to_approve')) && <Section title={t('التمويل والميزانيات', 'Funding and budgets')}>
        <ul className="grid gap-2">
          {has('funding_waiting') && <Count label={t('طلبات تمويل بانتظار الرد', 'Funding requests to answer')} value={d.funding_waiting} to="/finance/costs" />}
          {has('funding_held') && <Count label={t('تمويل موقوف', 'Funding held')} value={d.funding_held} to="/finance/costs" />}
          {has('orders_to_commit') && <Count label={t('أوامر صادرة بانتظار الالتزام', 'Issued orders to commit')} value={d.orders_to_commit} to="/finance/costs" />}
        </ul>
        {budgets.length > 0 && <div className="space-y-1">
          <p className="text-xs font-semibold">{t('نسخ ميزانية بانتظار اعتمادك', 'Budget versions waiting for your approval')}</p>
          <ul className="space-y-1 text-sm">{budgets.map((b) => <li key={b.version_id}>
            <Link className="underline" to="/finance/costs">{b.project?.name ?? '—'}</Link> · {t('نسخة', 'version')} {b.version_no} · {personName(b.prepared_by as never, isAr)}
          </li>)}</ul>
        </div>}
      </Section>}
      {has('bills_on_hold') && <Section title={t('الفواتير', 'Bills')} actions={<Link className="text-xs underline" to="/finance/bills">{t('الفواتير', 'Bills')}</Link>}>
        <ul className="grid gap-2">
          <Count label={t('استلامات وصلت من المشتريات', 'Deliveries from Procurement')} value={d.deliveries_waiting} to="/finance/bills" />
          <Count label={t('صيانة على حساب الشركة بلا فاتورة', 'Company-paid repairs without a bill')} value={d.repairs_waiting} to="/finance/bills" />
          <Count label={t('إيقافات قانونية جديدة', 'New legal holds')} value={d.legal_holds_waiting} to="/finance/bills" />
          <Count label={t('فواتير متأخرة عن الاستحقاق', 'Bills past their due date')} value={d.bills_overdue} to="/finance/bills" />
        </ul>
        <p className="text-xs font-semibold">{t('فواتير موقوفة', 'Bills on hold')}</p>
        {bills('bills_on_hold').length === 0 ? <p className="text-xs text-charcoal/60">{t('لا شيء.', 'Nothing.')}</p> :
          <ul className="space-y-1 text-sm">{bills('bills_on_hold').map((b) => <li key={b.id} className="flex flex-wrap items-center gap-2">
            <Link className="underline" to={`/finance/bills?bill=${b.id}`}>{b.ref}</Link> {nameOf(b.supplier, isAr)} · {money(b.amount?.total, isAr)}
            {b.hold_kinds.map((k) => <Pill key={k} tone="warn" text={word(HOLD_KIND, k, isAr)} />)}
          </li>)}</ul>}
      </Section>}
      {has('bills_to_approve') && <Section title={t('بانتظار اعتمادك', 'Waiting for your approval')}>
        <p className="text-xs text-charcoal/70">{limit?.limit ? `${t('حد اعتمادك', 'Your approval limit')}: ${money(limit.limit, isAr)}` : t('لا حد لاعتمادك.', 'You have no approval limit.')}</p>
        {bills('bills_to_approve').length === 0 ? <p className="text-xs text-charcoal/60">{t('لا شيء.', 'Nothing.')}</p> :
          <ul className="space-y-1 text-sm">{bills('bills_to_approve').map((b) => <li key={b.id} className="flex flex-wrap items-center gap-2">
            <Link className="underline" to={`/finance/bills?bill=${b.id}`}>{b.ref}</Link> {nameOf(b.supplier, isAr)} · {money(b.amount?.total, isAr)}
            <Pill tone="info" text={word(BILL_STATUS, b.status, isAr)} />
          </li>)}</ul>}
      </Section>}
      {(has('approved_not_exported') || has('exported_not_posted') || has('payments_to_approve') || has('payments_to_record') || has('bills_to_pay')) &&
        <Section title={t('التصدير والسداد', 'Exports and payments')}>
          <ul className="grid gap-2">
            {has('approved_not_exported') && <Count label={t('فواتير معتمدة لم تُصدَّر', 'Approved bills not exported')} value={d.approved_not_exported} to="/finance/exports" />}
            {has('exported_not_posted') && <Count label={t('مصدّرة بلا رقم في النظام المحاسبي', 'Exported, no accounting number yet')} value={d.exported_not_posted} to="/finance/exports" />}
            {has('bills_to_pay') && <Count label={t('فواتير مرحّلة يمكن طلب سدادها', 'Posted bills to request payment for')} value={d.bills_to_pay} to="/finance/payments" />}
            {has('payments_to_approve') && <Count label={t('طلبات سداد بانتظار اعتمادك', 'Payment requests for your approval')} value={d.payments_to_approve} to="/finance/payments" />}
            {has('payments_to_record') && <Count label={t('مدفوعات معتمدة بانتظار الإثبات', 'Approved payments waiting for evidence')} value={d.payments_to_record} to="/finance/payments" />}
          </ul>
        </Section>}
    </div>}
  </section>;
}
