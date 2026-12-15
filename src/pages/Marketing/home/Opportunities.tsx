/**
 * Home's market opportunities: the newest open opportunities the market agent or the team found, read from Market's own
 * reader (app_mkt_market_opportunities, docs/marketing/market.md), filtered by the chosen marketing client and project.
 * Each one says what it is, about which competitor and project, and when; deciding it happens on Market's page.
 * Hidden without Market's `market_watch.opportunities_view` or when the person cannot open that page (its module).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { StatusChip } from '@/components/ui/standard/Chips';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { LoadingShapes } from '@/components/ui/standard/States';
import { useHas } from '@/lib/access/useAccess';
import { useMarketingClient } from '@/lib/marketingClients';
import { ACTIONS, marketApi, opportunityHeadline, type Opportunity } from '@/lib/marketWatch';
import { plansRefusal } from '@/lib/marketingPlans';
import { useStudio } from '../StudioWorkspace';
import { useCanOpen } from '../workspace/context';
import '../plans/plans.css';
import { whenText } from '../plans/PlansPage';

const SHOWN = 4;
const PAGE = '/m/market/opportunities';

export function OpportunitiesCard() {
  const s = useStudio();
  const { ar, text } = s;
  const { clientId } = useMarketingClient();
  const canOpen = useCanOpen();
  const canView = useHas('marketing', 'market_watch.opportunities_view') && canOpen(PAGE);
  const [rows, setRows] = useState<Opportunity[] | null>(null);
  const [openCount, setOpenCount] = useState(0);
  const [failure, setFailure] = useState<{ message: string; attempt: number } | null>(null);
  const ticket = useRef(0);
  const read = useCallback(async () => {
    const mine = ++ticket.current;
    try {
      const list = await marketApi.opportunities(clientId, 'open');
      if (mine !== ticket.current) return true;
      setRows(list.opportunities);
      setOpenCount(list.counts.open);
      setFailure(null);
      return true;
    } catch (e) {
      console.error('[marketing] home opportunities', e);
      if (mine === ticket.current) setFailure((was) => ({ message: plansRefusal(e, ar, ['تعذّر تحميل فرص السوق.', 'Market opportunities could not be loaded.']), attempt: (was?.attempt ?? 0) + 1 }));
      return false;
    }
  }, [clientId, ar]);
  useEffect(() => { if (!canView) return undefined; setRows(null); void read(); return () => { ticket.current += 1; }; }, [read, canView]);
  if (!canView) return null;

  // The chosen project narrows the list the way Market's page does with ?project=, so the card and the page agree.
  const mine = rows?.filter((o) => !s.project || o.project_id === s.project) ?? null;
  const page = s.href(PAGE); // carries ?project= when a project is chosen
  // The reader counts every open opportunity; with a project chosen the count is of the rows it returned (its newest 300).
  const count = mine ? (s.project ? mine.length : openCount) : 0;
  return (
    <section className="mw-home-card" aria-labelledby="mw-opportunities">
      <div className="mw-home-card__head">
        <div className="mw-home-card__title"><h2 id="mw-opportunities">{count > 0 ? text(`فرص السوق (${count})`, `Market opportunities (${count})`) : text('فرص السوق', 'Market opportunities')}</h2>
          <HelpButton topic={text('فرص السوق', 'Market opportunities')}><p>{text('ما رصده وكيل السوق أو أضافه الفريق عن المنافسين ويستحق ردًّا: طلب محتوى أو مسودة حملة أو تعديل في الخطة. تُعتمد الفرصة أو تُستبعد من صفحة الفرص.',
            'What the market agent spotted, or the team added, about competitors that deserves a response: a content request, a draft campaign or a plan change. Approve or set one aside on the Opportunities page.')}</p></HelpButton></div>
        <Link className="standard-button standard-button--secondary" to={page}>{text('عرض الكل', 'Show all')}</Link>
      </div>
      {failure ? <FailureBanner placement="in-place" attempt={failure.attempt} message={failure.message} onRetry={async () => { if (!await read()) throw new Error('marketing_home_opportunities_read_refused'); }} />
        : mine === null ? <LoadingShapes variant="list" rows={2} label={text('جارٍ تحميل فرص السوق', 'Loading market opportunities')} />
          : mine.length === 0 ? <EmptyLine message={text('لا فرص مفتوحة الآن.', 'No open opportunities now.')} /> : (
            <ul className="mp-agent">
              {mine.slice(0, SHOWN).map((o) => {
                const headline = opportunityHeadline(o, ar ? 'ar' : 'en');
                // Say each name once: the headline usually names the competitor and the project already.
                const competitor = o.competitor_name && !headline.includes(o.competitor_name) ? o.competitor_name : null;
                const ours = o.project_name && !headline.includes(o.project_name) ? o.project_name : null;
                return (
                <li key={o.id} className="mp-agent__entry">
                  <span className="mp-agent__head">
                    <span className="mp-agent__what"><Link to={`${page}#${o.id}`}>{headline}</Link></span>
                    <StatusChip tone="sand">{text(...ACTIONS[o.action])}</StatusChip>
                  </span>
                  {o.why && <span className="mp-agent__why" dir="auto">{o.why}</span>}
                  <span className="mp-agent__meta">
                    {competitor && <><bdi>{competitor}</bdi> · </>}
                    {ours && <><bdi>{ours}</bdi> · </>}
                    {whenText(o.created_at, ar)}
                  </span>
                </li>
                );
              })}
            </ul>
          )}
    </section>
  );
}
