/**
 * My Work: one line at the top saying which duties I hold right now and until
 * when ("On duty now: WhatsApp · Inbound calls · … until 22:00"), or "Not on
 * duty — own follow-ups only" with when my next duty starts. From
 * app_my_duty (the duty roster); refreshed every minute while visible.
 */
import { useEffect, useState } from 'react';
import { BellRing, Coffee } from 'lucide-react';
import type { MyDuty } from '@/lib/access/types';
import { loadMyDuty, myDutyLine } from '@/lib/levelZero/duties';

export default function DutyLine({ isAr }: { isAr: boolean }) {
  const [duty, setDuty] = useState<MyDuty | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => loadMyDuty().then((d) => live && setDuty(d)).catch(() => live && setDuty(null));
    const refresh = () => { if (document.visibilityState === 'visible') void load(); };
    void load();
    const timer = setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { live = false; clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, []);
  if (!duty) return null;
  const line = myDutyLine(duty, isAr);
  return (
    <p role="status" data-testid="duty-line"
      className={`flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border px-3 py-2 mb-3 text-sm ${line.onDuty ? 'border-copper/30 bg-copper/5 text-chocolate' : 'border-sand bg-white text-charcoal/70'}`}>
      {line.onDuty ? <BellRing size={16} aria-hidden /> : <Coffee size={16} aria-hidden />}
      <span className="font-semibold min-w-0">{line.text}</span>
      {line.next && <span className="text-xs text-charcoal/60">{line.next}</span>}
    </p>
  );
}
