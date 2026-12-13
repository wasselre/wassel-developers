/**
 * A marketing page's head on one row (P13.S1): the title, its explanation behind ⓘ in place of the long sentence, the
 * page's own two or three views, one main button, one secondary and one menu. On a phone the buttons move to the bottom
 * bar. It is the shared PageTop with the app's words filled in; a page moves to it when its screen is redesigned, so
 * a page that still uses MarketingPageTitle looks as it did.
 */
import './MarketingPageHead.css';
import type { ReactNode } from 'react';
import type { ActionsMenuItem } from '@/components/ui/standard/ActionsMenu';
import { useStandardLanguage } from '@/components/ui/standard/language';
import type { OverlayAction } from '@/components/ui/standard/Overlay';
import { PageTop, type PageRefresh, type PageTag } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';

export interface MarketingPageHeadProps {
  title: string;
  /** The way back to the list, a link with its arrow. On a narrow page it shares its row with the buttons, and the title has the next. */
  back?: ReactNode;
  /** The page's explanation, behind ⓘ (P13.S7.1). A warning or a reason that applies now stays on the page (S7.4). */
  help?: ReactNode;
  /** A quiet word beside the title saying what the page is («حملة»). */
  kind?: string;
  /** At most three (P13.S1.1). */
  tags?: readonly PageTag[];
  /** The page's own views, a ViewSwitch (P13.S1.6). */
  views?: ReactNode;
  primary?: OverlayAction;
  secondary?: OverlayAction;
  /** Every other page action. A greyed one stays, with its reason. */
  menu?: readonly ActionsMenuItem[];
  refresh?: PageRefresh;
  /** A few quiet words at the row's end, such as when the figures were read. */
  note?: string;
}

export function MarketingPageHead({ title, back, help, kind, tags, views, primary, secondary, menu, refresh, note }: MarketingPageHeadProps) {
  const ar = useStandardLanguage() === 'ar';
  const top = (
    <PageTop title={title} phone={useNarrowScreen()} kind={kind} tags={tags} views={views} primary={primary} viewsGiveWay secondaryButton={secondary} menu={menu} refresh={refresh} note={note}
      help={help ? { topic: ar ? `صفحة ${title}` : `${title} page`, content: help } : undefined} />
  );
  return back ? <div className="marketing-head"><div className="marketing-head__row">{back}{top}</div></div> : top;
}
