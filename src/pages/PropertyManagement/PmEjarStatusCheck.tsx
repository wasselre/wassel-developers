/**
 * «تحقق من إيجار» on a contract registered on Ejar: reads its status from Ejar (GetContractStatus,
 * UAT-22) through /api/ejar and records the answer in the step's history, beside what the person
 * recorded. Shown only while the Ejar service is on (rule 10) and to holders of `pm.ejar.send`; the
 * route and the database check the same key again.
 */
import { useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { useHas } from '@/lib/access/useAccess';
import { EJAR_SERVICE, contractStatusText, ejarRoute } from '@/lib/ejar/routeClient';
import type { Row } from '@/lib/propertyManagement/api';
import { serviceOn } from '@/lib/services';
import { PmCard, usePmText } from './standardPm';

/** The newest reading Ejar gave for this step, from its history. */
export function latestEjarReading(row: Row): { status: string; at: string } | null {
  const events = ((row.events ?? []) as Row[]).filter((e) => (e.details as Row | null)?.source === 'ejar');
  const last = events[events.length - 1];
  return last ? { status: String((last.details as Row).ejar_status), at: String(last.at) } : null;
}

export function checkableOnEjar(row: Row | null): boolean {
  return !!row && row.operation === 'register_contract' && row.state === 'confirmed' && !!row.external_id;
}

export function PmEjarStatusCheck({ row, onChecked }: { row: Row; onChecked: () => Promise<void> }) {
  const { t, isAr } = usePmText();
  const canSend = useHas('property', 'pm.ejar.send');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const [failures, setFailures] = useState(0);
  if (!checkableOnEjar(row) || !canSend || !serviceOn(EJAR_SERVICE)) return null;
  const reading = latestEjarReading(row);
  const check = async () => {
    setBusy(true); setFailure('');
    try { await ejarRoute('contract_status', { operationId: String(row.id) }, isAr); await onChecked(); }
    catch (e) { setFailure(e instanceof Error ? e.message : t('تعذّرت القراءة من إيجار.', 'Could not read from Ejar.')); setFailures((n) => n + 1); }
    finally { setBusy(false); }
  };
  return <PmCard title={t('الحالة في إيجار', 'Status on Ejar')}>
    <p>{reading ? <>{t('آخر قراءة من إيجار', 'Last read from Ejar')}: <strong>{contractStatusText(reading.status, isAr)}</strong></>
      : t('لم تُقرأ حالة هذا العقد من إيجار بعد.', 'This contract\'s status has not been read from Ejar yet.')}</p>
    {failure && <FailureBanner message={failure} attempt={failures} onClose={() => setFailure('')} onRetry={check} />}
    <Button tone="secondary" busy={busy} onClick={() => void check()}>{t('تحقق من إيجار', 'Check on Ejar')}</Button>
  </PmCard>;
}
