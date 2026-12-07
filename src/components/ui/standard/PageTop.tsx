import { Fragment, useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { RefreshCw } from 'lucide-react';
import { ActionsMenu, type ActionsMenuItem } from './ActionsMenu';
import { Button, IconButton } from './Button';
import { StatusChip, type StatusTone } from './Chips';
import { navigateOnClick } from './frameLinks';
import { HelpButton } from './HelpButton';
import { standardDirection, useStandardLanguage } from './language';
import { Num } from './Num';
import type { OverlayAction } from './Overlay';
import type { Navigate } from './useBackWithState';
import './tokens.css';
import './Frame.css';
import './PageTop.css';
import './PageTopRow.css';

export interface Crumb {
  label: string;
  /** Leave out for the current page. */
  href?: string;
  /**
   * Replaces following the link, for the page the person came from: pass useBackWithState's back() so the crumb
   * returns with the filters and scroll kept (F5). The href stays for open-in-new-tab.
   */
  onClick?: () => void;
}

/** A status tag on the header row (P13.S1.1), as on TaskPage. */
export interface PageTag { key: string; label: string; tone?: StatusTone }

/** The page's explanation behind an ⓘ beside its title (P13.S7.1): `topic` names it, `content` is the text. */
export interface PageHelp { topic: string; content: ReactNode }

/** The quiet refresh icon (P13.S1.2: not counted among the header's buttons). */
export interface PageRefresh { onClick: () => void; busy?: boolean }

export interface PageTopProps {
  title: ReactNode;
  /** A count beside the title ("العملاء 48", L1.1). */
  count?: number;
  /** A line under the title. On a P13 page its explanation goes behind `help` instead (P13.S7.1). */
  subtitle?: ReactNode;
  breadcrumb?: Crumb[];
  /** The one main button of the page, in the title row (L1.2). Dropped on a phone; a P13 page passes `primary`. */
  action?: ReactNode;
  /** The page top's utilities on a computer (the alerts bell), beside the breadcrumb so there is no second top bar. */
  utilities?: ReactNode;
  /** Phones show only the title (24 px); breadcrumb and action move out (F2, L1.2). */
  phone?: boolean;
  onNavigate?: Navigate;
  /*
   * P13.S1 (owner approved 7 Dec 2026): the one-row page header. Each part below is optional, and a page that passes
   * none of them keeps today's header exactly. TaskPage takes the same parts under the same names for a record.
   */
  /** P13.S7.1: the page's explanation behind an ⓘ beside the title. */
  help?: PageHelp;
  /** P13.S1.5: a quiet label beside the title naming what the page is («وحدة», «مالية المالك»). */
  kind?: string;
  /**
   * P13.S1.1: at most three status tags on the row; more belong in the page's details card. A phone keeps one: the
   * first danger tag, else the first (P13.S9.2). A tag with no tone is drawn in sand, never like the kind label.
   */
  tags?: readonly PageTag[];
  /** P13.S1.6: the page's own 2–3 views, a ViewSwitch, in the row (on a phone too), never a row of their own. */
  views?: ReactNode;
  /** P13.S1.2: a quiet refresh icon at the row's end, named «تحديث». */
  refresh?: PageRefresh;
  /** P13.S1.2: the page's one main button. On a phone it moves to the fixed bottom bar (P13.S9.2). */
  primary?: OverlayAction;
  /** P13.S1.2: the row's one secondary button. On a phone it leads «إجراءات أخرى» in the bottom bar. */
  secondaryButton?: OverlayAction;
  /**
   * P13.S1.2: every other page action, in one «إجراءات أخرى» menu at the row's end (in the bottom bar on a phone). A
   * greyed item stays listed with its reason (P13.S1.4). Drawn only when it holds an item (P13.S1.8).
   */
  menu?: readonly ActionsMenuItem[];
}

const MAX_TAGS = 3;

const TEXT = {
  ar: { breadcrumb: 'المسار', refresh: 'تحديث', working: 'جارٍ التنفيذ…' },
  en: { breadcrumb: 'Breadcrumb', refresh: 'Refresh', working: 'Working…' },
} as const;

export type PageRowParts = Pick<PageTopProps, 'help' | 'kind' | 'tags' | 'views' | 'refresh' | 'primary' | 'secondaryButton' | 'menu'>;

/** True when the page asks for the P13 one-row header (any of its parts); otherwise today's header is drawn. */
export function usesPageRow({ help, kind, tags, views, refresh, primary, secondaryButton, menu }: PageRowParts): boolean {
  return Boolean(help || kind || (tags && tags.length > 0) || views || refresh || primary || secondaryButton || (menu && menu.length > 0));
}

/** F2: on a computer, a breadcrumb (14 px) and the page title (28 px) with the title row's main button; no second top bar. */
export function PageTop(props: PageTopProps) {
  const { title, count, subtitle, breadcrumb, action, utilities, phone = false, onNavigate } = props;
  const language = useStandardLanguage();
  const crumbs = !phone && breadcrumb && breadcrumb.length > 0;
  const tools = !phone && utilities;
  const row = usesPageRow(props);
  return (
    <header className={`standard-page-top${phone ? ' standard-page-top--phone' : ''}${row ? ' standard-page-top--one-row' : ''}`} dir={standardDirection(language)}>
      {(crumbs || tools) && (
        <div className="standard-page-top__bar">
          {crumbs && breadcrumb ? (
            <nav className="standard-page-top__breadcrumb" aria-label={TEXT[language].breadcrumb}>
              <ol>
                {breadcrumb.map((crumb, index) => (
                  <Fragment key={`${crumb.label}-${index}`}>
                    {index > 0 && <li className="standard-page-top__separator" aria-hidden="true">·</li>}
                    <li>
                      {crumb.href
                        ? (
                          <a
                            href={crumb.href}
                            onClick={(event) => {
                              if (crumb.onClick) {
                                event.preventDefault();
                                crumb.onClick();
                                return;
                              }
                              navigateOnClick(crumb.href!, onNavigate)(event);
                            }}
                          >
                            {crumb.label}
                          </a>
                        )
                        : <span aria-current="page">{crumb.label}</span>}
                    </li>
                  </Fragment>
                ))}
              </ol>
            </nav>
          ) : <span />}
          {tools && <div className="standard-page-top__utilities">{utilities}</div>}
        </div>
      )}
      {row
        ? <PageRow {...props} phone={phone} />
        : (
          <div className="standard-page-top__row">
            <div className="standard-page-top__heading">
              <h1>
                {title}
                {count !== undefined && <> <Num className="standard-page-top__count">{count}</Num></>}
              </h1>
              {subtitle && <p className="standard-page-top__subtitle">{subtitle}</p>}
            </div>
            {!phone && action && <div className="standard-page-top__action">{action}</div>}
          </div>
        )}
    </header>
  );
}

/**
 * P13.S1: the title with its ⓘ, kind and up to three tags, the page's views, then at the row's end the quiet refresh
 * icon, one main button, one secondary button and «إجراءات أخرى». On a phone (P13.S9.2) the row keeps the title, one tag,
 * the views and the refresh icon; the main button and the menu (the secondary button first) go to the fixed bottom bar.
 */
function PageRow({ title, count, subtitle, action, phone = false, help, kind, tags = [], views, refresh, primary, secondaryButton, menu = [] }: PageTopProps) {
  const language = useStandardLanguage();
  useEffect(() => {
    if (tags.length > MAX_TAGS) console.error(`PageTop: ${tags.length} tags; the header row holds at most ${MAX_TAGS} (P13.S1.1). Put the rest in the details card.`);
  }, [tags.length]);
  const urgent = tags.find((tag) => tag.tone === 'danger') ?? tags[0];
  const shownTags = phone ? (urgent ? [urgent] : []) : tags.slice(0, MAX_TAGS);
  const main = primary && (
    <Button tone={primary.tone ?? 'main'} busy={primary.busy} result={primary.result} onResultEnd={primary.onResultEnd}
      disabledReason={primary.disabledReason} fullWidth={phone} onClick={primary.onClick}>{primary.label}</Button>
  );
  const second = !phone && secondaryButton && (
    <Button tone="secondary" busy={secondaryButton.busy} disabledReason={secondaryButton.disabledReason}
      onClick={secondaryButton.onClick}>{secondaryButton.label}</Button>
  );
  // A phone's bottom bar: the main button and «إجراءات أخرى», led by the secondary button, greyed while it runs.
  const phoneMenu: ActionsMenuItem[] = !phone ? [] : [
    ...(secondaryButton ? [{ key: 'page-top-secondary', label: secondaryButton.label,
      disabledReason: secondaryButton.busy ? TEXT[language].working : secondaryButton.disabledReason,
      onClick: () => { void secondaryButton.onClick(); } }] : []),
    ...menu,
  ];
  const reload = refresh && (
    <IconButton label={TEXT[language].refresh} icon={<RefreshCw />} className="standard-page-top__refresh"
      aria-disabled={refresh.busy || undefined} aria-busy={refresh.busy || undefined} data-busy={refresh.busy ? 'true' : undefined}
      onClick={() => { if (!refresh.busy) refresh.onClick(); }} />
  );
  const actions = !phone && (reload || action || main || second || menu.length > 0);
  const phoneBar = phone && (main || phoneMenu.length > 0);
  return (
    <>
      <div className="standard-page-top__row standard-page-top__row--one">
        <div className="standard-page-top__heading">
          <div className="standard-page-top__title-line">
            <h1>
              {title}
              {count !== undefined && <> <Num className="standard-page-top__count">{count}</Num></>}
            </h1>
            {help && <HelpButton topic={help.topic} className="standard-page-top__help">{help.content}</HelpButton>}
            {kind && <span className="standard-page-top__kind">{kind}</span>}
            {shownTags.length > 0 && (
              <span className="standard-page-top__tags">
                {shownTags.map((tag) => <StatusChip key={tag.key} tone={tag.tone ?? 'sand'}>{tag.label}</StatusChip>)}
              </span>
            )}
          </div>
          {subtitle && <p className="standard-page-top__subtitle">{subtitle}</p>}
        </div>
        {views && <div className="standard-page-top__views">{views}</div>}
        {phone && reload && <div className="standard-page-top__phone-tools">{reload}</div>}
        {actions && (
          <div className="standard-page-top__action standard-page-top__actions">
            {reload}
            {action}
            {main}
            {second}
            <ActionsMenu items={[...menu]} />
          </div>
        )}
      </div>
      {/* At the end of the page, after its content (P13.S9.1), with the space the fixed bar covers kept clear under it.
          The space sits right before the bar, so it also grows with a greyed button's reason line (Frame.css). */}
      {phoneBar && typeof document !== 'undefined' && createPortal(
        <div className="standard-page-top__phone-bar" dir={standardDirection(language)}>
          <div className="standard-page-top__bottom-space" aria-hidden="true" />
          <div className="standard-frame__bottom">
            <div className={`standard-frame__phone-action${phoneMenu.length > 0 ? ' standard-page-top__phone-actions' : ''}`}>
              {main}
              {phoneMenu.length > 0 && <ActionsMenu items={phoneMenu} />}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
