import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { correctionApi, type CorrectionApi, type WaitingCorrection } from '@/lib/appSales/outcomeCorrection';
import { getOutcome } from '@/lib/salesProcess';
import { useAppStore } from '@/stores/appStore';
import CorrectOutcomeWindow from './CorrectOutcomeWindow';

/**
 * The client page's line about corrections waiting for the manager, and nothing when there are none. It also opens the
 * window a notice links to (?outcome=<follow-up>). One line for the page: <OutcomeRequestLine clientId={client.id} />.
 */
export function OutcomeRequestLine({ clientId, api = correctionApi }: { clientId: string; api?: CorrectionApi }) {
  const language = useStandardLanguage();
  const isAr = language === 'ar';
  const users = useAppStore((s) => s.users);
  const [params, setParams] = useSearchParams();
  const linked = params.get('outcome');
  const [waiting, setWaiting] = useState<{ approver: boolean; requests: WaitingCorrection[] }>({ approver: false, requests: [] });
  const [opened, setOpened] = useState<string | null>(null);
  // The line is an extra: where it cannot be read the page stays as it is.
  const load = useCallback(() => { void api.waiting(clientId).then(setWaiting, () => setWaiting({ approver: false, requests: [] })); }, [api, clientId]);
  useEffect(load, [load]);

  const outcome = (value: string | null) => { const o = getOutcome(value); return o ? (isAr ? o.label_ar : o.label_en) : value ?? ''; };
  const person = (id: string) => { const u = users.find((x) => x.id === id); return u ? (isAr ? u.name_ar || u.name_en : u.name_en || u.name_ar) : ''; };
  const current = opened ?? linked;
  const close = () => {
    setOpened(null);
    if (linked) setParams((old) => { const next = new URLSearchParams(old); next.delete('outcome'); return next; }, { replace: true });
    load();
  };
  return <>
    {waiting.requests.map((r) => (
      <div key={r.id} className="outcome-request" dir={standardDirection(language)} role="status" data-outcome-request>
        <p>
          {isAr ? 'تصحيح بانتظار المدير' : 'Correction waiting for the manager'}: {isAr ? `«${outcome(r.from)}» إلى «${outcome(r.to)}»` : `“${outcome(r.from)}” to “${outcome(r.to)}”`}
          {person(r.requested_by) && <><br /><span>{isAr ? 'طلبه' : 'Asked by'} {person(r.requested_by)}</span></>}
        </p>
        <Button tone="secondary" aria-haspopup="dialog" onClick={() => setOpened(r.followup_id)}>{waiting.approver ? (isAr ? 'مراجعة الطلب' : 'Review the request') : (isAr ? 'عرض الطلب' : 'View the request')}</Button>
      </div>
    ))}
    {current && <CorrectOutcomeWindow key={current} followupId={current} onClose={close} api={api} />}
  </>;
}
