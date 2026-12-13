/**
 * Sales settings → «مبلغ العميل» (refunds.settings, docs/sales/deal-money.md): whether refunds, deductions and moves
 * need two people. One switch for the company, saved as it is pressed; the database keeps who changed it.
 */
import { useContext, useState } from 'react';
import { Switch } from '@/components/ui/standard/Field';
import { ScreenState } from '@/components/ui/standard/States';
import { commerceError } from '@/lib/commerce/errors';
import { DealMoneyApiContext } from '@/lib/deals/money';
import { FailureInView, nextFailure, refusalText, screenStatus, useLoad, useWords, type Failure } from '@/pages/Sales/Brokers/brokersStandard';

export function MoneyRules() {
  const { isAr, t } = useWords();
  const api = useContext(DealMoneyApiContext);
  const { data, failure: loadFailure, reload } = useLoad(() => api.rules(), [api]);
  const [saved, setSaved] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const save = async (two: boolean) => {
    if (busy) return;
    setBusy(true); setNotice(false);
    try { setSaved((await api.saveRules({ two_people: two })).two_people); setFailure(null); setNotice(true); }
    catch (e) { setFailure((f) => nextFailure(f, refusalText(e, isAr, 'save', commerceError))); }
    finally { setBusy(false); }
  };
  return (
    <ScreenState status={screenStatus(data, loadFailure)} loading={{ variant: 'form', label: t('جارٍ التحميل…', 'Loading…') }}
      failed={{ message: loadFailure?.message ?? '', attempt: loadFailure?.attempt ?? 1, onRetry: () => reload() }}>
      <div className="brokers-sheet">
        {failure && <FailureInView failure={failure} onClose={() => setFailure(null)} />}
        <Switch label={t('مبلغ العميل يحتاج شخصين', 'The client’s money needs two people')} checked={saved ?? data?.two_people ?? true} disabled={busy} onChange={(on) => { void save(on); }}
          description={t('الخصم والنقل وعدم الاسترداد يعتمدها غير من طلبها، والاسترداد يصرفه غير من اعتمده.',
            'Deductions, moves and «no refund» are approved by somebody other than who asked; a refund is paid by somebody other than who approved it.')} />
        {notice && !failure && <p role="status" className="brokers-note brokers-note--success">{t('تم الحفظ.', 'Saved.')}</p>}
      </div>
    </ScreenState>
  );
}
