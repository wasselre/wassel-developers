/**
 * Brokers → «القواعد» on the design standard: the same workspace settings, calls and permission as BrokerRulesPanel
 * (RulesPanels.tsx), which Settings and Collections keep using as it is. Opened with brokers.settings; the database
 * checks the same key (app_broker_rules, app_broker_action rules_save).
 */
import { useContext, useEffect, useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { StandardForm, Switch, TextField, useStandardForm } from '@/components/ui/standard/Field';
import { ScreenState } from '@/components/ui/standard/States';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useHas } from '@/lib/access/useAccess';
import { BrokersApiContext, type BrokerRules, type CommissionDue } from '@/lib/commerce/brokers';
import { Choice, FailureInView, MainAction, Note, Num, Section, nextFailure, readDecimal, refusalText, screenStatus, useLoad, useWords, type Failure } from './brokersStandard';

/** The question in each language's right count. */
export function applyQuestion(n: number, isAr: boolean): string {
  if (!isAr) return n === 1 ? 'Apply it to the 1 unpaid commission too?' : `Apply it to the ${n} unpaid commissions too?`;
  if (n === 1) return 'تطبيقه على العمولة غير المصروفة أيضاً؟';
  if (n === 2) return 'تطبيقه على العمولتين غير المصروفتين أيضاً؟';
  const hundreds = n % 100;
  return hundreds >= 3 && hundreds <= 10 ? `تطبيقه على ${n} عمولات غير مصروفة أيضاً؟` : `تطبيقه على ${n} عمولة غير مصروفة أيضاً؟`;
}

export function BrokerRulesStandard() {
  const { isAr, t } = useWords();
  const narrow = useNarrowScreen();
  const api = useContext(BrokersApiContext);
  const canEdit = useHas('brokers', 'brokerage.settings');
  const form = useStandardForm();
  const { data, failure: loadFailure, reload } = useLoad(() => api.rules(), [api]);
  const [days, setDays] = useState('');
  const [percent, setPercent] = useState('');
  const [multiple, setMultiple] = useState(false);
  const [due, setDue] = useState<CommissionDue>('title_transfer');
  // The rules as the database last answered: a change is measured against them.
  const [stored, setStored] = useState<BrokerRules | null>(null);
  const [apply, setApply] = useState(false);
  const [applied, setApplied] = useState(0);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<'saved' | undefined>();
  const [notice, setNotice] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const fill = (r: BrokerRules) => { setStored(r); setApply(false); setDays(String(r.registration_valid_days)); setPercent(String(Number(r.default_commission_percent))); setMultiple(r.multiple_brokers); if (r.commission_due) setDue(r.commission_due); };
  useEffect(() => { if (data) fill(data); }, [data]);
  const daysValue = readDecimal(days, { min: 1, max: 3650, decimals: 0, integer: true, isAr });
  const percentValue = readDecimal(percent, { min: 0, max: 100, decimals: 3, isAr });
  // The unpaid commissions a change could reach: those still waiting for the other moment.
  const other: CommissionDue = due === 'confirmation' ? 'title_transfer' : 'confirmation';
  const reach = stored?.commission_due && stored.commission_due !== due ? stored.unpaid?.[other] ?? 0 : 0;
  const save = async () => {
    if (!data || !form.check() || busy) return;
    setBusy(true);
    try {
      const next = await api.saveRules({ registration_valid_days: Number(daysValue.value), default_commission_percent: Number(percentValue.value), multiple_brokers: multiple,
        ...(stored?.commission_due ? { commission_due: due } : {}), ...(reach > 0 ? { apply_to_unpaid: apply } : {}) });
      setApplied(next.applied ?? 0);
      fill(next);
      setFailure(null);
      setSaved('saved');
      setNotice(true);
    } catch (error) {
      setFailure((c) => nextFailure(c, `${refusalText(error, isAr)} ${t('ما كتبته ما زال هنا.', 'What you wrote is still here.')}`));
    } finally { setBusy(false); }
  };
  const saveButton = canEdit && data
    ? <Button busy={busy} result={saved} onResultEnd={() => setSaved(undefined)} fullWidth={narrow} onClick={() => { void save(); }}>{t('حفظ', 'Save')}</Button>
    : null;
  return (
    <div className="brokers-screen">
      <ScreenState
        status={screenStatus(data, loadFailure)}
        loading={{ variant: 'form', label: t('جارٍ التحميل…', 'Loading…') }}
        failed={{ message: loadFailure?.message ?? '', attempt: loadFailure?.attempt ?? 1, onRetry: () => reload() }}
      >
        <Section id="broker-rules" title={t('قواعد الوسطاء والعمولات', 'Broker and commission rules')}
          note={<Note>{t('تسري على التسجيلات والعمولات الجديدة. العمولات التي أُنشئت من قبل تحتفظ بمبلغها.', 'They apply to new registrations and commissions. Commissions already created keep their amount.')}</Note>}>
          <StandardForm form={form} className="brokers-sheet" onSubmit={() => { void save(); }}>
            {notice && !failure && <p role="status" className="brokers-note brokers-note--success">{t('حُفظت القواعد.', 'Rules saved.')}{applied > 0 && <> <Num>{t(`طُبّق موعد الاستحقاق على ${applied} من العمولات غير المصروفة.`, `The new moment applies to ${applied} unpaid commission${applied === 1 ? '' : 's'}.`)}</Num></>}</p>}
            {failure && <FailureInView failure={failure} onRetry={() => save()} onClose={() => setFailure(null)} />}
            <div className="brokers-rules">
            <div className="brokers-sheet">
            <TextField label={t('مدة سريان التسجيل (أيام)', 'A registration stays valid for (days)')} inputMode="numeric" dir="ltr" value={days} disabled={!canEdit}
              required onChange={(v) => { setDays(v); setNotice(false); }} validate={() => daysValue.error} />
            <TextField label={t('العمولة الافتراضية (%)', 'Default commission (%)')} inputMode="decimal" dir="ltr" value={percent} disabled={!canEdit}
              required onChange={(v) => { setPercent(v); setNotice(false); }} validate={() => percentValue.error} />
            <Switch label={t('يمكن أن يكون للعميل أكثر من وسيط', 'A client can have more than one broker')}
              description={t('العمولة لأول تسجيل.', 'The earliest registration earns the commission.')} checked={multiple} disabled={!canEdit} onChange={(v) => { setMultiple(v); setNotice(false); }} />
            </div>
            {stored?.commission_due && <div>
              <Choice label={t('متى تُستحق العمولة', 'When is the commission due')} value={due} disabled={!canEdit} onChange={(v) => { setDue(v as CommissionDue); setApply(false); setNotice(false); }}
                options={[{ value: 'title_transfer', label: t('بعد الإفراغ', 'After the title transfer') }, { value: 'confirmation', label: t('بعد تأكيد الحجز', 'After the reservation is confirmed') }]} />
              <Note>{t('تُراجع العمولة وتُعتمد قبل ذلك، ولا تُصرف إلا بعد استحقاقها.', 'It can be reviewed and approved earlier, and is paid only once it is due.')}</Note>
            {reach > 0 && <div className="brokers-rules__ask" data-apply-unpaid>
              <Choice label={applyQuestion(reach, isAr)} value={apply ? 'yes' : 'no'} disabled={!canEdit || busy} onChange={(v) => setApply(v === 'yes')}
                options={[{ value: 'no', label: t('لا', 'No') }, { value: 'yes', label: t('نعم', 'Yes') }]} />
              <Note tone={apply ? 'warn' : undefined}>{!apply ? t('تبقى على موعدها الحالي.', 'They keep the moment they have now.')
                : due === 'confirmation' ? t('يمكن صرف المعتمد منها الآن، قبل الإفراغ.', 'The approved ones can be paid now, before the title transfer.')
                  : t('تنتظر الإفراغ قبل صرفها.', 'They will wait for the title transfer before they are paid.')}</Note>
            </div>}
            </div>}
            </div>
          </StandardForm>
          {!narrow && saveButton && <MainAction>{saveButton}</MainAction>}
        </Section>
      </ScreenState>
      {narrow && saveButton && <MainAction>{saveButton}</MainAction>}
    </div>
  );
}
