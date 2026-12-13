/**
 * Cancelling a reservation from outside its deal (the unit's page): the same window as on the deal, so money the client
 * paid is always decided on. It reads the deal's money first; the database refuses a cancellation without a decision.
 */
import { useCallback, useContext, useEffect, useState } from 'react';
import { Overlay } from '@/components/ui/standard/Overlay';
import { LoadingShapes } from '@/components/ui/standard/States';
import { dealMoneyError } from '@/lib/deals/errors';
import { DealMoneyApiContext, type DealMoney } from '@/lib/deals/money';
import { FailureInView, nextFailure, refusalText, useWords, type Failure } from '@/pages/Sales/Brokers/brokersStandard';
import { MoneyDecision } from './MoneyDecision';

export function CancelReservation({ id, context, onCancel, onClose }: {
  id: string; context?: string; onCancel: (payload: Record<string, unknown>, after: string) => Promise<void>; onClose: () => void;
}) {
  const { isAr, t } = useWords();
  const api = useContext(DealMoneyApiContext);
  const [money, setMoney] = useState<DealMoney | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const title = t('إلغاء الحجز', 'Cancel the reservation');
  const load = useCallback(async () => {
    try { setMoney(await api.load(id)); setFailure(null); }
    catch (e) { setFailure((f) => nextFailure(f, refusalText(e, isAr, 'load', dealMoneyError))); }
  }, [api, id, isAr]);
  useEffect(() => { void load(); }, [load]);
  if (!money) return (
    <Overlay open title={title} onClose={onClose} secondary={{ label: t('تراجع', 'Back'), onClick: onClose }}>
      {failure ? <FailureInView failure={failure} onRetry={load} onClose={onClose} /> : <LoadingShapes variant="form" label={t('جارٍ التحميل…', 'Loading…')} />}
    </Overlay>
  );
  return <MoneyDecision mode="cancel" money={money.visible ? money : null} title={title} context={context} onSubmit={onCancel} onClose={onClose}
    onOpenReceipt={(file) => { void api.openFile(file).catch(() => undefined); }} />;
}
