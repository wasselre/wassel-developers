import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { StatusChip } from '@/components/ui/standard/Chips';
import { useCustomerFence } from '../../public/CustomerStandard';
interface Props { scope: string; action: (current: () => boolean) => Promise<void>; failure: string; success?: string; label?: string; children: ReactNode }
/** Local feedback stays beside its action, inside the same dialog/focus boundary. */
export default function BrokerActionButton(props: Props) { return <ScopedAction key={props.scope} {...props} />; }
function ScopedAction({ scope, action, failure, success, label, children }: Props) {
  const current = useCustomerFence(scope), lock = useRef(false), latest = useRef(action); latest.current = action;
  const [busy, setBusy] = useState(false), [attempt, setAttempt] = useState(0), [failed, setFailed] = useState(false), [done, setDone] = useState(false);
  useEffect(() => { if (!done) return; const timer = setTimeout(() => setDone(false), 2000); return () => clearTimeout(timer); }, [done]);
  const run = async () => {
    if (!current() || lock.current) throw new Error(failure);
    lock.current = true; setBusy(true); setDone(false);
    try { await latest.current(current); if (!current()) return; setFailed(false); setDone(true); }
    catch { if (current()) { setFailed(true); setAttempt((value) => value + 1); } throw new Error(failure); }
    finally { lock.current = false; if (current()) setBusy(false); }
  };
  return <span className="customer-action"><Button tone="secondary" aria-label={label} busy={busy} onClick={() => { void run().catch(() => {}); }}>{children}</Button>
    {failed && <FailureBanner message={failure} attempt={attempt} onRetry={run} onClose={() => setFailed(false)} />}
    {done && success && <StatusChip tone="success">{success}</StatusChip>}
  </span>;
}
