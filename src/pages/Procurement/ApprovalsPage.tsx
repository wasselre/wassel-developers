/**
 * Procurement → «الاعتمادات»: the needs, awards and priced changes that wait for a second person.
 * Nobody approves their own request, their own recommendation or their own proposed change; such
 * items show here marked as theirs, without the buttons.
 */
import { useContext, useState } from 'react';
import { procSar as sar } from '@/lib/procurement/labels';
import { ProcApiContext } from '@/lib/procurement/api';
import { REQUEST_STAGE, personName, supplierName, word, changeArrow } from '@/lib/procurement/labels';
import { AmountBlock, ConfirmButton, Day, Empty, Heading, Loading, Note, OffBanner, Pill, QtyUnit, ReasonForm, Refusal, Section, useAct, useIsAr, useProcLoad, useT } from './parts';

export default function ApprovalsPage() {
  const t = useT();
  const isAr = useIsAr();
  const api = useContext(ProcApiContext);
  const { data, error, loading, reload } = useProcLoad((a) => a.approvals(), []);
  const [reject, setReject] = useState<{ kind: 'request' | 'award' | 'variation'; id: string; version?: number } | null>(null);
  const { busy, error: actError, act } = useAct();
  const done = async () => { setReject(null); await reload(); };
  const nothing = data && data.requests.length === 0 && data.awards.length === 0 && data.variations.length === 0;
  return <section className="space-y-4" aria-label={t('الاعتمادات', 'Approvals')}>
    <Heading title={t('الاعتمادات', 'Approvals')} text={t('لكل اعتماد شخص ثانٍ: لا يعتمد أحد طلبه أو توصيته أو تغييره.', 'Every approval is a second person: nobody approves their own request, recommendation or change.')} onReload={() => void reload()} loading={loading} />
    <OffBanner on={data?.can.on} />
    <Refusal text={error || actError} />
    {!data && !error && <Loading />}
    {nothing && <Empty text={t('لا شيء ينتظر اعتمادك.', 'Nothing waits for your approval.')} />}
    {data && data.can.requests && data.requests.length > 0 && <Section title={t('احتياجات بانتظار الاعتماد', 'Needs waiting for approval')}>
      <ul className="space-y-2 text-sm">{data.requests.map((r) => <li key={r.id} className="rounded-lg bg-[#f7f2ec] p-2">
        <p className="flex flex-wrap items-center gap-2"><strong>{r.number}</strong><span className="break-words">{r.title}</span><Pill tone="warn" text={word(REQUEST_STAGE, r.stage, isAr)} /></p>
        <p className="text-xs text-charcoal/70">{personName(r.requested_by, isAr)} · {r.project?.name ?? '—'} · <span dir="ltr">{r.cost_code ?? '—'}</span>{r.need_by ? <> · <Day value={r.need_by} /></> : null}</p>
        <ul className="mt-1 text-xs">{r.lines.map((l) => <li key={l.id}>{l.description} · <QtyUnit qty={l.qty} unit={l.unit} /></li>)}</ul>
        {r.can?.approve ? <div className="mt-2 flex flex-wrap gap-2">
          <ConfirmButton label={t('اعتماد', 'Approve')} busy={busy} question={t(`اعتماد احتياج ${r.number}: ${r.title}؟`, `Approve the need ${r.number}: ${r.title}?`)}
            onConfirm={() => void act(() => api.requestAction('approve', { id: r.id, version: r.version }), done)} />
          <button type="button" className="app-secondary" onClick={() => setReject({ kind: 'request', id: r.id, version: r.version })}>{t('رفض', 'Reject')}</button>
        </div> : <Note>{t('رفعتَ هذا الطلب، فيعتمده زميل آخر.', 'You raised this request, so a colleague approves it.')}</Note>}
        {reject?.kind === 'request' && reject.id === r.id && <ReasonForm label={t('سبب الرفض', 'Why is it rejected?')} action={t('رفض', 'Reject')} onClose={() => setReject(null)}
          onSubmit={async (note) => { await api.requestAction('reject', { id: r.id, version: r.version, note }); await done(); }} />}
      </li>)}</ul>
    </Section>}
    {data && data.can.awards && data.awards.length > 0 && <Section title={t('ترسيات بانتظار الاعتماد', 'Awards waiting for approval')}>
      <ul className="space-y-2 text-sm">{data.awards.map((a) => <li key={a.id} className="rounded-lg bg-[#f7f2ec] p-2">
        <p className="flex flex-wrap items-center gap-2"><strong>{a.package.number}</strong><span className="break-words">{a.package.title}</span></p>
        <p className="text-xs">{t('المورد الموصى به', 'Recommended supplier')}: <strong>{supplierName(a.supplier, isAr)}</strong> · {t('عرض', 'quote')} v{a.quote_version} · {t('نطاق', 'scope')} v{a.scope_version} · {personName(a.recommended_by, isAr)}</p>
        <p className="text-xs">{t('السبب', 'Reason')}: {a.reason}{a.single_source ? ` · ${t('مصدر وحيد', 'Single source')}: ${a.single_source_reason ?? ''}` : ''}</p>
        <ul className="mt-1 space-y-1 text-xs">{(a.comparison?.quotes ?? []).map((q) => <li key={q.quote_id} className={q.quote_id === a.quote_id ? 'font-semibold' : ''}>
          {supplierName(q.supplier, isAr)} v{q.version_no}: <AmountBlock amount={q.amount} compact /> · {t('المقارَن', 'compared')} {sar(q.compared_before_vat, isAr)}
          {q.lowest && <> <Pill tone="good" text={t('الأقل كاملاً', 'Lowest complete')} /></>}{q.missing_lines > 0 && <> <Pill tone="warn" text={t(`${q.missing_lines} بند لم يسعّر`, `${q.missing_lines} line(s) not quoted`)} /></>}
        </li>)}</ul>
        {!a.current && <Note tone="warn">{t('تغيّر النطاق أو العرض منذ التوصية؛ لا تُعتمد.', 'The scope or quote changed since it was recommended; it cannot be approved.')}</Note>}
        {a.mine ? <Note>{t('أوصيتَ بها أو رفعتَ طلباً في الحزمة، فيعتمدها زميل آخر.', 'You recommended it or raised a request in the package, so a colleague approves it.')}</Note>
          : a.current && <div className="mt-2 flex flex-wrap gap-2">
            <ConfirmButton label={t('اعتماد الترسية', 'Approve the award')} busy={busy}
              question={t(`ترسية ${a.package.number} على ${supplierName(a.supplier, true)} بإجمالي ${sar(a.comparison?.quotes.find((q) => q.quote_id === a.quote_id)?.amount.total, true)} شامل الضريبة؟`,
                `Award ${a.package.number} to ${supplierName(a.supplier, false)} for ${sar(a.comparison?.quotes.find((q) => q.quote_id === a.quote_id)?.amount.total, false)} with VAT?`)}
              onConfirm={() => void act(() => api.packageAction('award_decide', { award_id: a.id, approve: true }), done)} />
            <button type="button" className="app-secondary" onClick={() => setReject({ kind: 'award', id: a.id })}>{t('رفض', 'Reject')}</button>
          </div>}
        {reject?.kind === 'award' && reject.id === a.id && <ReasonForm label={t('سبب الرفض', 'Why is it rejected?')} action={t('رفض', 'Reject')} onClose={() => setReject(null)}
          onSubmit={async (note) => { await api.packageAction('award_decide', { award_id: a.id, approve: false, note }); await done(); }} />}
      </li>)}</ul>
    </Section>}
    {data && data.can.awards && data.variations.length > 0 && <Section title={t('تغييرات مسعّرة بانتظار الاعتماد', 'Priced changes waiting for approval')}>
      <ul className="space-y-2 text-sm">{data.variations.map((v) => <li key={v.id} className="rounded-lg bg-[#f7f2ec] p-2">
        <p className="flex flex-wrap items-center gap-2"><strong>{v.order.number}</strong><span>v{String(v.base_version)}</span><span>{supplierName(v.order.supplier, isAr)}</span></p>
        <p className="text-xs">{t('الفرق قبل الضريبة', 'Difference before VAT')} <strong>{sar(v.delta_before_vat, isAr)}</strong> · {t('ضريبته', 'its VAT')} {sar(v.delta_vat, isAr)} · {String(v.reason)} · {personName(v.proposed_by as never, isAr)}</p>
        <ul className="text-xs">{((v.changes as Array<Record<string, unknown>>) ?? []).map((c, i) => <li key={i}>
          {c.new ? <>{t('بند جديد', 'New line')}: {String((c.new as Record<string, unknown>).description)} · <bdi dir="ltr">{String((c.new as Record<string, unknown>).qty)}</bdi> × {sar((c.new as Record<string, unknown>).unit_price, isAr)}</>
            : <>{String(c.description)}: <bdi dir="ltr">{String(c.from_qty)}</bdi> {changeArrow(isAr)} <bdi dir="ltr">{String(c.qty)}</bdi> · {sar(c.from_unit_price, isAr)} {changeArrow(isAr)} {sar(c.unit_price, isAr)}</>}
        </li>)}</ul>
        {v.mine ? <Note>{t('اقترحتَ هذا التغيير، فيعتمده زميل آخر.', 'You proposed this change, so a colleague approves it.')}</Note> : <div className="mt-2 flex flex-wrap gap-2">
          <ConfirmButton label={t('اعتماد', 'Approve')} busy={busy}
            question={t(`اعتماد التغيير على ${v.order.number} بفرق ${sar(v.delta_before_vat, true)} قبل الضريبة؟ يُرسل الأمر للتمويل والمراجعة من جديد.`,
              `Approve the change to ${v.order.number}, a difference of ${sar(v.delta_before_vat, false)} before VAT? The order goes to funding and review again.`)}
            onConfirm={() => void act(() => api.orderAction('variation_decide', { variation_id: v.id, decision: 'approve' }), done)} />
          <button type="button" className="app-secondary" onClick={() => setReject({ kind: 'variation', id: v.id })}>{t('رفض', 'Reject')}</button>
        </div>}
        {reject?.kind === 'variation' && reject.id === v.id && <ReasonForm label={t('سبب الرفض', 'Why is it rejected?')} action={t('رفض', 'Reject')} onClose={() => setReject(null)}
          onSubmit={async (note) => { await api.orderAction('variation_decide', { variation_id: v.id, decision: 'reject', note }); await done(); }} />}
      </li>)}</ul>
    </Section>}
  </section>;
}
