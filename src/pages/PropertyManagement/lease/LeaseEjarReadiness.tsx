/**
 * The lease page's «إيجار» card, before a number is typed: whether the lease is ready for Ejar, how many details it
 * lacks by area, and «تجهيز العقد لإيجار», which opens the one task (EjarReadyTask). Shown only with
 * pm.ejar.readiness or pm.ejar.send; the read is the database's (app_pm_ejar_readiness), so nothing is decided here.
 */
import { useContext, useEffect, useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { EjarApiContext, READINESS_AREAS, type LeaseReadiness, type ReadinessArea } from '@/lib/propertyManagement/ejar';
import { usePmText } from '../standardPm';

const AREAS: ReadinessArea[] = ['property', 'unit', 'owner', 'tenant', 'lease', 'office'];

/** "2 · building, unit" style counts by area, blocking items only. */
export function missingByArea(r: LeaseReadiness, isAr: boolean): string {
  return AREAS.map((a) => [a, r.items.filter((i) => i.area === a && i.level === 'error').length] as const)
    .filter(([, n]) => n > 0).map(([a, n]) => `${READINESS_AREAS[a][isAr ? 0 : 1]} (${n})`).join('، ');
}

export function LeaseEjarReadiness({ leaseId, version, onOpen }: { leaseId: string; version: unknown; onOpen: () => void }) {
  const { t, isAr } = usePmText();
  const api = useContext(EjarApiContext);
  const [state, setState] = useState<{ data?: LeaseReadiness; failed?: boolean }>({});
  useEffect(() => {
    let live = true;
    setState({});
    api.readiness(leaseId).then((data) => { if (live) setState({ data }); }, () => { if (live) setState({ failed: true }); });
    return () => { live = false; };
  }, [api, leaseId, version]);
  const r = state.data;
  return <div className="pm-standard__form" aria-live="polite">
    <p className="pm-standard__note pm-lease__line">{state.failed
      ? t('تعذّر فحص جاهزية العقد لإيجار.', 'Could not check whether the lease is ready for Ejar.')
      : !r ? t('جارٍ فحص جاهزية العقد لإيجار…', 'Checking whether the lease is ready for Ejar…')
        : r.ready ? t('العقد جاهز لإيجار.', 'The lease is ready for Ejar.')
          : t(`ينقصه ${r.errors} لإيجار: ${missingByArea(r, isAr)}.`, `It lacks ${r.errors} for Ejar: ${missingByArea(r, isAr)}.`)}</p>
    {r && !r.ready && <div><Button tone="secondary" onClick={onOpen}>{t('تجهيز العقد لإيجار', 'Make the lease Ejar-ready')}</Button></div>}
  </div>;
}
