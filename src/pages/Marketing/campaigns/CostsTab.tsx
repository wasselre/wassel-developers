/**
 * «التكاليف»: what the campaign cost outside the ad platforms (billboard space, printing, an event), recorded by hand
 * so its spend and return count everything. Recording and deleting need the budget planning permission.
 */
import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { DataList, type DataColumn, type DataRow } from '@/components/ui/standard/DataList';
import { DatePicker } from '@/components/ui/standard/DatePicker';
import { DecimalMoneyField } from '@/components/ui/standard/DecimalMoneyField';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { FormRow, TextField } from '@/components/ui/standard/Field';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SelectField } from '@/components/ui/standard/SelectField';
import { toDateValue } from '@/components/ui/standard/dates';
import type { CampaignCost } from '@/lib/marketingCampaigns/api';
import { dateText, useStudio } from '../StudioWorkspace';
import type { TabProps } from './CampaignPage';
import { COST_KINDS, COST_WORDS, errorText, numberOrNull, say } from './words';

type Row = CampaignCost & DataRow;

export function CostsTab({ data, api, f, reload, ask }: TabProps) {
  const s = useStudio();
  const { ar, text: t } = s;
  const can = data.can.budget_plan;
  const [adding, setAdding] = useState(false);
  const columns: DataColumn<Row>[] = [
    { key: 'day', label: t('اليوم', 'Day'), kind: 'date', primary: true, phone: 'title', value: (r) => r.day, render: (r) => <span>{dateText(r.day, ar)}</span> },
    { key: 'kind', label: t('النوع', 'Kind'), kind: 'text', phone: 'fact', value: (r) => say(ar, COST_WORDS[r.kind], r.kind) },
    { key: 'amount', label: t('المبلغ', 'Amount'), kind: 'money', phone: 'number', value: (r) => r.amount },
    { key: 'note', label: t('ملاحظة', 'Note'), kind: 'text', phone: 'fact', value: (r) => [r.note, r.reference && `${t('المرجع', 'Ref.')} ${r.reference}`].filter(Boolean).join(' · ') || null },
  ];
  return (
    <section className="cmp-stack" aria-label={t('التكاليف', 'Costs')}>
      <div className="cmp-section-head">
        <h2>{t('تكاليف خارج المنصات', 'Costs outside the platforms')}</h2>
        <HelpButton topic={t('التكاليف', 'Costs')}>{t('سجّل هنا ما دفعتَه خارج منصات الإعلان: مساحة اللوحة، والطباعة، والإنتاج، والفعاليات، والرسائل النصية. يدخل في إنفاق الحملة وعائدها.', 'Record what you paid outside the ad platforms here: billboard space, printing, production, events and SMS. It counts in the campaign’s spend and return.')}</HelpButton>
        {can && <Button tone="secondary" icon={<Plus />} onClick={() => setAdding(true)}>{t('سجّل تكلفة', 'Record a cost')}</Button>}
      </div>
      {data.costs.length === 0
        ? <EmptyLine message={t('لا تكاليف مسجّلة. تظهر هنا تكاليف اللوحات والطباعة والفعاليات مع تاريخها.', 'No costs recorded. Billboard, printing and event costs appear here with their date.')}
            action={can ? { label: t('سجّل تكلفة', 'Record a cost'), onClick: () => setAdding(true) } : undefined} />
        : <DataList rows={data.costs as Row[]} columns={columns} autoMore={false} totalShownElsewhere rowActionsLabel={t('الإجراء', 'Action')}
            rowActions={can ? (r) => [{ key: 'delete', label: t(`احذف تكلفة ${dateText(r.day, ar)}`, `Delete the cost of ${dateText(r.day, ar)}`), text: t('احذف', 'Delete'), icon: <Trash2 />, opensDialog: true,
              onClick: () => ask({ title: t('حذف التكلفة', 'Delete the cost'), actionLabel: t('احذف التكلفة', 'Delete the cost'),
                consequence: t(`تُحذف تكلفة ${f.money(r.amount)} نهائياً وتنقص من إنفاق الحملة.`, `The cost of ${f.money(r.amount)} is deleted for good and taken out of the campaign’s spend.`),
                run: () => api.deleteCost(r.id) }) }] : undefined} />}
      {adding && <AddCost data={data} api={api} onClose={() => setAdding(false)} onSaved={reload} />}
    </section>
  );
}

function AddCost({ data, api, onClose, onSaved }: { data: TabProps['data']; api: TabProps['api']; onClose: () => void; onSaved: () => Promise<void> }) {
  const s = useStudio();
  const { ar, text: t } = s;
  const [day, setDay] = useState(toDateValue(new Date()));
  const [amount, setAmount] = useState('');
  const [kind, setKind] = useState<CampaignCost['kind']>(data.campaign.kind === 'offline' ? 'media' : 'other');
  const [note, setNote] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const value = numberOrNull(amount);
  const reason = value == null || value <= 0 ? t('اكتب المبلغ.', 'Enter the amount.') : undefined;
  async function save() {
    if (reason || value == null) return;
    setBusy(true);
    try {
      await api.saveCost({ campaign_id: data.campaign.id, amount: value, kind, day, note: note.trim() || undefined, reference: reference.trim() || undefined });
      await onSaved();
      onClose();
    } catch (e) {
      console.error('[campaigns] cost', e);
      setFailure((x) => ({ message: errorText(e, ar, ['لم تُحفظ التكلفة. ما كتبته ما زال هنا.', 'The cost was not saved. What you entered is still here.']), attempt: (x?.attempt ?? 0) + 1 }));
    } finally { setBusy(false); }
  }
  return (
    <Overlay open onClose={onClose} title={t('تسجيل تكلفة', 'Record a cost')} closeBlocked={busy}
      primary={{ label: t('سجّل التكلفة', 'Record the cost'), busy, disabledReason: reason, onClick: save }} secondary={{ label: t('إلغاء', 'Cancel'), onClick: onClose }}>
      <div className="cmp-form">
        {failure && <FailureBanner message={failure.message} attempt={failure.attempt} onClose={() => setFailure(null)} />}
        <FormRow keepTogether>
          <DatePicker label={t('اليوم', 'Day')} value={day} allowPast past onChange={setDay} />
          <DecimalMoneyField label={t('المبلغ', 'Amount')} required value={amount} onChange={setAmount} />
        </FormRow>
        <SelectField label={t('النوع', 'Kind')} value={kind} onChange={(v) => setKind(v as CampaignCost['kind'])} options={COST_KINDS.map((k) => ({ value: k, label: say(ar, COST_WORDS[k]) }))} />
        <FormRow>
          <TextField label={t('ملاحظة', 'Note')} optional value={note} onChange={setNote} />
          <TextField label={t('رقم الفاتورة أو المرجع', 'Invoice or reference')} optional value={reference} onChange={setReference} />
        </FormRow>
      </div>
    </Overlay>
  );
}
