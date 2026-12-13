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
import { Choice, FailureInView, MainAction, Note, Section, nextFailure, readDecimal, refusalText, screenStatus, useLoad, useWords, type Failure } from './brokersStandard';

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
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<'saved' | undefined>();
  const [notice, setNotice] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const fill = (r: BrokerRules) => { setDays(String(r.registration_valid_days)); setPercent(String(Number(r.default_commission_percent))); setMultiple(r.multiple_brokers); if (r.commission_due) setDue(r.commission_due); };
  useEffect(() => { if (data) fill(data); }, [data]);
  const daysValue = readDecimal(days, { min: 1, max: 3650, decimals: 0, integer: true, isAr });
  const percentValue = readDecimal(percent, { min: 0, max: 100, decimals: 3, isAr });
  const save = async () => {
    if (!data || !form.check() || busy) return;
    setBusy(true);
    try {
      const next = await api.saveRules({ ...data, registration_valid_days: Number(daysValue.value), default_commission_percent: Number(percentValue.value), multiple_brokers: multiple,
        ...(data.commission_due ? { commission_due: due } : {}) });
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
          note={<Note>{t('تسري على التسجيلات والعمولات الجديدة. لا تتغير العمولات التي أُنشئت من قبل.', 'They apply to new registrations and commissions. Commissions already created do not change.')}</Note>}>
          <StandardForm form={form} className="brokers-sheet" onSubmit={() => { void save(); }}>
            {notice && !failure && <p role="status" className="brokers-note brokers-note--success">{t('حُفظت القواعد.', 'Rules saved.')}</p>}
            {failure && <FailureInView failure={failure} onRetry={() => save()} onClose={() => setFailure(null)} />}
            <div className="brokers-rules">
            <TextField label={t('مدة سريان التسجيل (أيام)', 'A registration stays valid for (days)')} inputMode="numeric" dir="ltr" value={days} disabled={!canEdit}
              required onChange={(v) => { setDays(v); setNotice(false); }} validate={() => daysValue.error} />
            <TextField label={t('العمولة الافتراضية (%)', 'Default commission (%)')} inputMode="decimal" dir="ltr" value={percent} disabled={!canEdit}
              required onChange={(v) => { setPercent(v); setNotice(false); }} validate={() => percentValue.error} />
            {data?.commission_due && <div>
              <Choice label={t('متى تُستحق العمولة', 'When is the commission due')} value={due} disabled={!canEdit} onChange={(v) => { setDue(v as CommissionDue); setNotice(false); }}
                options={[{ value: 'title_transfer', label: t('بعد الإفراغ', 'After the title transfer') }, { value: 'confirmation', label: t('بعد تأكيد الحجز', 'After the reservation is confirmed') }]} />
              <Note>{t('تُراجع العمولة وتُعتمد قبل ذلك، ولا تُصرف إلا بعد استحقاقها.', 'It can be reviewed and approved earlier, and is paid only once it is due.')}</Note>
            </div>}
            <Switch label={t('يمكن أن يكون للعميل أكثر من وسيط', 'A client can have more than one broker')}
              description={t('العمولة لأول تسجيل.', 'The earliest registration earns the commission.')} checked={multiple} disabled={!canEdit} onChange={(v) => { setMultiple(v); setNotice(false); }} />
            </div>
          </StandardForm>
          {!narrow && saveButton && <MainAction>{saveButton}</MainAction>}
        </Section>
      </ScreenState>
      {narrow && saveButton && <MainAction>{saveButton}</MainAction>}
    </div>
  );
}
