/**
 * Home's agent log: what the marketing agent did since yesterday and why, each with its outcome and a way to the work it
 * touched. Hidden without `agent_log.view`; filtered by the chosen marketing client.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { LoadingShapes } from '@/components/ui/standard/States';
import { useHas } from '@/lib/access/useAccess';
import { useMarketingClient } from '@/lib/marketingClients';
import { AREA, OUTCOME, REQUEST_STATUS, agentLogApi, plansRefusal, type AgentEntry } from '@/lib/marketingPlans';
import { useStudio } from '../StudioWorkspace';
import '../plans/plans.css';
import { whenText } from '../plans/PlansPage';

const PAGE = 8;

export function AgentLogCard() {
  const s = useStudio();
  const { ar, text } = s;
  const { clientId } = useMarketingClient();
  const canView = useHas('marketing', 'agent_log.view');
  const [entries, setEntries] = useState<AgentEntry[] | null>(null);
  const [since, setSince] = useState(0);
  const [end, setEnd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const ticket = useRef(0);
  const read = useCallback(async (before?: string) => {
    const mine = ++ticket.current;
    try {
      const log = await agentLogApi.list({ client: clientId, project: s.project || null, before: before ?? null, limit: PAGE });
      if (mine !== ticket.current) return true;
      setEntries((was) => (before ? [...(was ?? []), ...log.entries] : log.entries));
      if (!before) setSince(log.since_yesterday);
      setEnd(log.entries.length < PAGE);
      setFailure(null);
      return true;
    } catch (e) {
      console.error('[marketing] agent log', e);
      if (mine === ticket.current) setFailure((was) => ({ message: plansRefusal(e, ar, ['تعذّر تحميل سجل الوكيل.', 'The agent’s log could not be loaded.']), attempt: (was?.attempt ?? 0) + 1 }));
      return false;
    }
  }, [clientId, s.project, ar]);
  useEffect(() => { if (!canView) return undefined; setEntries(null); void read(); return () => { ticket.current += 1; }; }, [read, canView]);
  if (!canView) return null;

  const more = async () => { const last = entries?.[entries.length - 1]; if (!last) return; setBusy(true); try { await read(last.at); } finally { setBusy(false); } };
  return (
    <section className="mw-home-card" aria-labelledby="mw-agent">
      <div className="mw-home-card__head">
        <div className="mw-home-card__title"><h2 id="mw-agent">{since > 0 ? text(`ما فعله الوكيل منذ أمس (${since})`, `The agent since yesterday (${since})`) : text('سجل الوكيل', 'The agent’s log')}</h2>
          <HelpButton topic={text('سجل الوكيل', 'The agent’s log')}><p>{text('كل ما فعله وكيل التسويق ولماذا: ما أنجزه، وما اقترحه وينتظر قرارًا، وما أوقفه لأنه يحتاج قرارًا من الفريق. الوكيل الذكي لا يعتمد شيئًا بنفسه.',
            'Everything the marketing agent did and why: what it finished, what it proposed and awaits a decision, and what it held because it needs a person. The agent approves nothing itself.')}</p></HelpButton></div>
      </div>
      {failure ? <FailureBanner placement="in-place" attempt={failure.attempt} message={failure.message} onRetry={async () => { if (!await read()) throw new Error('marketing_agent_log_read_refused'); }} />
        : entries === null ? <LoadingShapes variant="list" rows={3} label={text('جارٍ تحميل سجل الوكيل', 'Loading the agent’s log')} />
          : entries.length === 0 ? <EmptyLine message={s.project ? text('لم يفعل الوكيل شيئًا لهذا المشروع بعد.', 'The agent has not done anything for this project yet.') : text('لم يفعل الوكيل شيئًا بعد.', 'The agent has not done anything yet.')} /> : (
            <>
              <ul className="mp-agent">
                {entries.map((e) => {
                  const [oa, oe, tone] = OUTCOME[e.outcome];
                  const request = e.request_status ? REQUEST_STATUS[e.request_status] : null;
                  const summary = ar ? e.summary_ar : e.summary_en;
                  return (
                    <li key={e.id} className="mp-agent__entry">
                      <span className="mp-agent__head">
                        <span className="mp-agent__what">{e.link ? <Link to={s.href(e.link)}>{summary}</Link> : summary}</span>
                        <StatusChip tone={request ? request[2] : tone}>{request ? (ar ? request[0] : request[1]) : ar ? oa : oe}</StatusChip>
                      </span>
                      {(ar ? e.reason_ar : e.reason_en ?? e.reason_ar) && <span className="mp-agent__why" dir="auto">{ar ? e.reason_ar : e.reason_en ?? e.reason_ar}</span>}
                      <span className="mp-agent__meta">{text(...AREA[e.area])}{e.project_name && <> · <bdi>{e.project_name}</bdi></>} · {whenText(e.at, ar)}</span>
                    </li>
                  );
                })}
              </ul>
              {!end && <div className="mw-home__more"><Button tone="quiet" busy={busy} onClick={more}>{text('عرض الأقدم', 'Older')}</Button></div>}
            </>
          )}
    </section>
  );
}
