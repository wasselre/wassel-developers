/**
 * Procurement → «الاعتمادات»: the needs, awards and priced changes that wait for a second person.
 * Nobody approves their own request, their own recommendation or their own proposed change; such
 * items show here marked as theirs, without the buttons.
 *
 * On the design standard: the page title and its line (PageTop), the five states (ScreenState), one card per kind of
 * approval, each item with its facts and its two actions. Approving cannot be undone, so it asks first and says what
 * it does (ConfirmAction, P3.2); rejecting asks for its reason in a sheet (ReasonSheet, L5). A refusal stays as a
 * banner with «إعادة المحاولة» (P5.3).
 */
import { useContext, useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { PageTop } from '@/components/ui/standard/PageTop';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { icons } from '@/components/ui/standard/icons';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { ProcApiContext } from '@/lib/procurement/api';
import { REQUEST_STAGE, changeArrow, personName, supplierName, word } from '@/lib/procurement/labels';
import {
  AmountShort, Card, Chip, Code, Day, LoadFailure, Money, Note, OffNote, QtyUnit, ReasonSheet, procMoney, useConfirmed, useProcData, useProcWords,
} from './standardParts';

type Asking = { kind: 'request' | 'award' | 'variation'; id: string; version?: number; title: string; consequence: string; action: string };
/** PR-UI-1: the sheet names what is rejected, as the approve question does, since on a phone it covers the card. */
type Rejecting = { kind: 'request' | 'award' | 'variation'; id: string; version?: number; title: string };

export default function ApprovalsPage() {
  const { t, isAr, dir } = useProcWords();
  const narrow = useNarrowScreen();
  const api = useContext(ProcApiContext);
  const loaded = useProcData((a) => a.approvals(), []);
  const data = loaded.data;
  const confirmed = useConfirmed();
  const [asking, setAsking] = useState<Asking | null>(null);
  const [rejecting, setRejecting] = useState<Rejecting | null>(null);
  const done = async () => { setAsking(null); setRejecting(null); await loaded.reload(); };
  const nothing = Boolean(data) && data!.requests.length === 0 && data!.awards.length === 0 && data!.variations.length === 0;
  const status: ScreenStatus = !data ? (loaded.error ? 'failed' : 'loading') : nothing ? 'empty' : 'ready';

  const approve = (a: Asking) => {
    if (a.kind === 'request') return api.requestAction('approve', { id: a.id, version: a.version });
    if (a.kind === 'award') return api.packageAction('award_decide', { award_id: a.id, approve: true });
    return api.orderAction('variation_decide', { variation_id: a.id, decision: 'approve' });
  };
  const reject = (r: Rejecting, note: string) => {
    if (r.kind === 'request') return api.requestAction('reject', { id: r.id, version: r.version, note });
    if (r.kind === 'award') return api.packageAction('award_decide', { award_id: r.id, approve: false, note });
    return api.orderAction('variation_decide', { variation_id: r.id, decision: 'reject', note });
  };
  const rejectButton = (r: Rejecting) => <Button tone="quiet" onClick={() => setRejecting(r)}>{t('رفض', 'Reject')}</Button>;

  return <div className="proc-std" dir={dir} aria-label={t('الاعتمادات', 'Approvals')}>
    <PageTop title={t('الاعتمادات', 'Approvals')} phone={narrow}
      help={{topic:t('الاعتمادات', 'Approvals'),content:<p>{t('لكل اعتماد شخص ثانٍ: لا يعتمد أحد طلبه أو توصيته أو تغييره.', 'Every approval is a second person: nobody approves their own request, recommendation or change.')}</p>}} />
    {data && <OffNote on={data.can.on} />}
    <ScreenState status={status}
      loading={{ variant: 'cards', label: t('جارٍ تحميل الاعتمادات', 'Loading approvals') }}
      empty={{ icon: icons.done, message: t('لا شيء ينتظر اعتمادك. سيظهر هنا كل احتياج أو ترسية أو تغيير مسعّر يحتاج شخصاً ثانياً.', 'Nothing waits for your approval. Every need, award or priced change that needs a second person will appear here.') }}
      failed={{ message: loaded.error || t('لم نتمكن من تحميل الاعتمادات. لم يتغير شيء. اضغط «إعادة المحاولة».', 'We could not load the approvals. Nothing changed. Press “Try again”.'), onRetry: loaded.retry, attempt: loaded.attempt }}>
      {data && <div className="proc-std-stack">
        <div className="proc-std-row">
          <Button tone="quiet" icon={<icons.retry />} busy={loaded.loading} onClick={() => void loaded.reload()}>{t('تحديث', 'Refresh')}</Button>
        </div>
        <LoadFailure loaded={loaded} />

        {data.can.requests && data.requests.length > 0 && <Card id="proc-approve-needs" title={t('احتياجات بانتظار الاعتماد', 'Needs waiting for approval')}>
          <ul className="proc-std-lines">{data.requests.map((r) => <li key={r.id} className="proc-std-stack">
            <div className="proc-std-row">
              <h3><Code>{r.number}</Code> <span>{r.title}</span></h3>
              <Chip tone="sand">{word(REQUEST_STAGE, r.stage, isAr)}</Chip>
            </div>
            <p className="proc-std-quiet">{personName(r.requested_by, isAr)} · {r.project?.name ?? '—'} · <Code>{r.cost_code ?? '—'}</Code>{r.need_by ? <> · <Day value={r.need_by} /></> : null}</p>
            <ul className="proc-std-plain">{r.lines.map((l) => <li key={l.id}>{l.description} · <QtyUnit qty={l.qty} unit={l.unit} /></li>)}</ul>
            {r.can?.approve
              ? <div className="proc-std-actions">
                <Button tone="secondary" icon={<icons.check />} onClick={() => setAsking({ kind: 'request', id: r.id, version: r.version, title: t('اعتماد الاحتياج', 'Approve the need'), action: t('اعتماد الاحتياج', 'Approve the need'),
                  consequence: t(`اعتماد احتياج ${r.number}: ${r.title}؟ يصبح جاهزاً لحزمة عروض.`, `Approve the need ${r.number}: ${r.title}? It becomes ready for a quotes package.`) })}>{t('اعتماد', 'Approve')}</Button>
                {rejectButton({ kind: 'request', id: r.id, version: r.version, title: t(`رفض الاحتياج ${r.number}: ${r.title}`, `Reject the need ${r.number}: ${r.title}`) })}
              </div>
              : <Note>{t('رفعتَ هذا الطلب، فيعتمده زميل آخر.', 'You raised this request, so a colleague approves it.')}</Note>}
          </li>)}</ul>
        </Card>}

        {data.can.awards && data.awards.length > 0 && <Card id="proc-approve-awards" title={t('ترسيات بانتظار الاعتماد', 'Awards waiting for approval')}>
          <ul className="proc-std-lines">{data.awards.map((a) => {
            const chosen = a.comparison?.quotes.find((q) => q.quote_id === a.quote_id);
            return <li key={a.id} className="proc-std-stack">
              <h3><Code>{a.package.number}</Code> <span>{a.package.title}</span></h3>
              <p>{t('المورد الموصى به', 'Recommended supplier')}: <strong>{supplierName(a.supplier, isAr)}</strong> · {t('عرض', 'quote')} <Code>{`v${a.quote_version}`}</Code> · {t('نطاق', 'scope')} <Code>{`v${a.scope_version}`}</Code> · {personName(a.recommended_by, isAr)}</p>
              <p>{t('السبب', 'Reason')}: {a.reason}{a.single_source ? ` · ${t('مصدر وحيد', 'Single source')}: ${a.single_source_reason ?? ''}` : ''}</p>
              <ul className="proc-std-plain">{(a.comparison?.quotes ?? []).map((q) => <li key={q.quote_id} className={q.quote_id === a.quote_id ? 'proc-std-strong' : undefined}>
                <span>{supplierName(q.supplier, isAr)} <Code>{`v${q.version_no}`}</Code>: </span><AmountShort amount={q.amount} /> · {t('المقارَن', 'compared')} <Money value={q.compared_before_vat} />
                {q.lowest && <> <Chip tone="success">{t('الأقل كاملاً', 'Lowest complete')}</Chip></>}
                {q.missing_lines > 0 && <> <Chip tone="sand">{t(`${q.missing_lines} بند لم يسعّر`, `${q.missing_lines} line(s) not quoted`)}</Chip></>}
              </li>)}</ul>
              {!a.current && <Note tone="warn">{t('تغيّر النطاق أو العرض منذ التوصية؛ لا تُعتمد.', 'The scope or quote changed since it was recommended; it cannot be approved.')}</Note>}
              {a.mine ? <Note>{t('أوصيتَ بها أو رفعتَ طلباً في الحزمة، فيعتمدها زميل آخر.', 'You recommended it or raised a request in the package, so a colleague approves it.')}</Note>
                : a.current && <div className="proc-std-actions">
                  <Button tone="secondary" icon={<icons.check />} onClick={() => setAsking({ kind: 'award', id: a.id, title: t('اعتماد الترسية', 'Approve the award'), action: t('اعتماد الترسية', 'Approve the award'),
                    consequence: t(`ترسية ${a.package.number} على ${supplierName(a.supplier, true)} بإجمالي ${procMoney(chosen?.amount.total, 'ar')} شامل الضريبة؟`,
                      `Award ${a.package.number} to ${supplierName(a.supplier, false)} for ${procMoney(chosen?.amount.total, 'en')} with VAT?`) })}>{t('اعتماد الترسية', 'Approve the award')}</Button>
                  {rejectButton({ kind: 'award', id: a.id, title: t(`رفض ترسية ${a.package.number} على ${supplierName(a.supplier, true)} بإجمالي ${procMoney(chosen?.amount.total, 'ar')}`, `Reject the award of ${a.package.number} to ${supplierName(a.supplier, false)} for ${procMoney(chosen?.amount.total, 'en')}`) })}
                </div>}
            </li>;
          })}</ul>
        </Card>}

        {data.can.awards && data.variations.length > 0 && <Card id="proc-approve-changes" title={t('تغييرات مسعّرة بانتظار الاعتماد', 'Priced changes waiting for approval')}>
          <ul className="proc-std-lines">{data.variations.map((v) => <li key={v.id} className="proc-std-stack">
            <h3><Code>{v.order.number}</Code> <Code>{`v${String(v.base_version)}`}</Code> <span>{supplierName(v.order.supplier, isAr)}</span></h3>
            <p>{t('الفرق قبل الضريبة', 'Difference before VAT')} <strong><Money value={v.delta_before_vat} /></strong> · {t('ضريبته', 'its VAT')} <Money value={v.delta_vat} /> · {String(v.reason)} · {personName(v.proposed_by as never, isAr)}</p>
            <ul className="proc-std-plain">{((v.changes as Array<Record<string, unknown>>) ?? []).map((c, i) => <li key={i}>
              {c.new ? <>{t('بند جديد', 'New line')}: {String((c.new as Record<string, unknown>).description)} · <bdi dir="ltr">{String((c.new as Record<string, unknown>).qty)}</bdi> × <Money value={(c.new as Record<string, unknown>).unit_price} /></>
                : <>{String(c.description)}: <bdi dir="ltr">{String(c.from_qty)}</bdi> {changeArrow(isAr)} <bdi dir="ltr">{String(c.qty)}</bdi> · <Money value={c.from_unit_price} /> {changeArrow(isAr)} <Money value={c.unit_price} /></>}
            </li>)}</ul>
            {v.mine ? <Note>{t('اقترحتَ هذا التغيير، فيعتمده زميل آخر.', 'You proposed this change, so a colleague approves it.')}</Note>
              : <div className="proc-std-actions">
                <Button tone="secondary" icon={<icons.check />} onClick={() => setAsking({ kind: 'variation', id: v.id, title: t('اعتماد التغيير المسعّر', 'Approve the priced change'), action: t('اعتماد التغيير', 'Approve the change'),
                  consequence: t(`اعتماد التغيير على ${v.order.number} بفرق ${procMoney(v.delta_before_vat, 'ar')} قبل الضريبة؟ يُرسل الأمر للتمويل والمراجعة من جديد.`,
                    `Approve the change to ${v.order.number}, a difference of ${procMoney(v.delta_before_vat, 'en')} before VAT? The order goes to funding and review again.`) })}>{t('اعتماد', 'Approve')}</Button>
                {rejectButton({ kind: 'variation', id: v.id, title: t(`رفض تغيير ${v.order.number} v${String(v.base_version)}`, `Reject the change to ${v.order.number} v${String(v.base_version)}`) })}
              </div>}
          </li>)}</ul>
        </Card>}
      </div>}
    </ScreenState>
    {asking && <ConfirmAction open onClose={() => setAsking(null)} title={asking.title} consequence={asking.consequence}
      actionLabel={asking.action} onConfirm={confirmed(async () => { await approve(asking); await done(); })} />}
    {rejecting && <ReasonSheet title={rejecting.title} label={t('سبب الرفض', 'Why is it rejected?')} action={t('رفض', 'Reject')}
      onClose={() => setRejecting(null)} onSubmit={async (note) => { await reject(rejecting, note); await done(); }} />}
  </div>;
}
