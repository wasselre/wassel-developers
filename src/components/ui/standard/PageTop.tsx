import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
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

/**
 * P13.S1 (owner approved 7 Dec 2026): the one-row page header's parts. Each is optional; a page that passes any of them
 * gets the one row, and a page that passes none keeps today's header exactly. TaskPage takes the same parts under the
 * same names for a record.
 */
export interface PageRowParts {
  /** P13.S7.1: the page's explanation behind an ⓘ beside the title. It replaces the subtitle line. */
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
  /**
   * A few quiet words at the row's end, just before the refresh icon, saying what moment or basis the page's figures
   * stand for, such as the time of its read («كما في: الثلاثاء 8 ديسمبر · 9:29 ص», PM Today, P13 round 1). Text on one
   * line, never a button, so it is not counted among the header's buttons (P13.S1.2); a note too long for its place ends
   * in «…» with the whole of it on hover, and says so in development. Never an explanation (that goes behind `help`,
   * P13.S7.1), a warning, a blocking reason or an action (those stay visible as their own line or banner, P13.S7.2,
   * S7.4). Meant for a row with few actions (a home page's refresh and one main button): beside views and three buttons
   * it would push the buttons under the title. On a phone it is kept, not dropped (P13.S8.1): PageTop adds it as the last
   * line of the ⓘ, or under the title when the page has no ⓘ. Write numbers in Latin digits; the note is isolated from
   * the row's direction, so a time or code inside it keeps its order (B6.6).
   */
  note?: string;
  /** P13.S1.2: a quiet refresh icon at the row's end, named «تحديث». */
  refresh?: PageRefresh;
  /** P13.S1.2: the page's one main button. On a phone it moves to the fixed bottom bar (P13.S9.2). */
  primary?: OverlayAction;
  /**
   * P13.S1.2: the row's one secondary button. On a phone it leads «إجراءات أخرى» in the bottom bar, greyed while busy;
   * a menu item shows no saved receipt, so there a `result` ends at once and the page shows the outcome in its content.
   */
  secondaryButton?: OverlayAction;
  /**
   * P13.S1.2: every other page action, in one «إجراءات أخرى» menu at the row's end (in the bottom bar on a phone). A
   * greyed item stays listed with its reason (P13.S1.4). Drawn only when it holds an item (P13.S1.8). So an action that
   * is not possible yet (a later stage, a missing step) stays in the list, greyed with its reason; leave out only what
   * the person's permissions refuse, so the menu does not come and go as the record moves (owner UI rule 3).
   */
  menu?: readonly ActionsMenuItem[];
  /**
   * When the row cannot hold everything, the views take the line under the title and the buttons stay beside it, instead
   * of the buttons standing alone under the views. Marketing's pages ask for it (MarketingPageHead).
   */
  viewsGiveWay?: boolean;
}

interface PageTopBase {
  title: ReactNode;
  /** A count beside the title ("العملاء 48", L1.1). */
  count?: number;
  /**
   * A line under the title. In the one-row header the page's explanation goes behind `help` instead (P13.S7.1); keep a
   * subtitle there only for a rule's own words (P13.S7.4), never beside an ⓘ that says the same.
   */
  subtitle?: ReactNode;
  breadcrumb?: Crumb[];
  /** The page top's utilities on a computer (the alerts bell), beside the breadcrumb so there is no second top bar. */
  utilities?: ReactNode;
  /** Phones show only the title (24 px); breadcrumb and action move out (F2, L1.2). */
  phone?: boolean;
  onNavigate?: Navigate;
}

/** No part of the one-row header. */
type WithoutRowParts = { [Part in keyof PageRowParts]?: undefined };

/**
 * Inside StandardFrame (design previews only today) the one row's phone bar is its own fixed bar: a frame that shows
 * its bottom menu on a phone would have the two overlap, and with `phoneTitle={false}` no phone header, and so no bar,
 * is drawn. A frame-based page that adopts the row needs StandardFrame to lift its bar first.
 *
 * `action` is the old header's slot: the one main button of the title row (L1.2), dropped on a phone, where
 * StandardFrame (or the page's own bar) moves it to the bottom. It never mixes with the row's buttons or tools
 * (P13.S1.2, S9.2): together they would draw two main buttons on a computer, or a page's own bottom bar beside the
 * row's. TypeScript refuses the mix; a P13 page passes `primary`, `secondaryButton` and `menu` (splitPageActions turns
 * an action list into them). `help` alone may stand beside `action`: the page's explanation moves behind the ⓘ
 * (P13.S7.1) while the page keeps its button and its own phone bar.
 */
export type PageTopProps = PageTopBase & (
  | ({ action?: ReactNode } & WithoutRowParts)
  | ({ action?: ReactNode; help?: PageHelp } & { [Part in Exclude<keyof PageRowParts, 'help'>]?: undefined })
  | ({ action?: undefined } & PageRowParts)
);

/** What PageRow reads: also an `action` that reached the one row past the types, so it can be refused out loud. */
type PageRowInput = PageTopBase & PageRowParts & { action?: ReactNode };

const MAX_TAGS = 3;
/** A note longer than this is no longer "a few words" (the row's note, P13.S1.2); PM Today's is 34. */
const NOTE_LENGTH = 48;

const TEXT = {
  ar: { breadcrumb: 'المسار', refresh: 'تحديث', working: 'جارٍ التنفيذ…' },
  en: { breadcrumb: 'Breadcrumb', refresh: 'Refresh', working: 'Working…' },
} as const;

/** True when the page asks for the P13 one-row header (any of its parts); otherwise today's header is drawn. */
export function usesPageRow({ help, kind, tags, views, note, refresh, primary, secondaryButton, menu }: PageRowParts): boolean {
  return Boolean(help || kind || (tags && tags.length > 0) || views || note || refresh || primary || secondaryButton || (menu && menu.length > 0));
}

/**
 * A page's action list as the one row's parts (P13.S1.2): the first action is the main button and the rest go in
 * «إجراءات أخرى», so the page draws no bottom bar of its own. Pass the actions the person's permissions allow.
 */
export function splitPageActions(actions: readonly ActionsMenuItem[]): Pick<PageRowParts, 'primary' | 'menu'> {
  const [first, ...rest] = actions;
  if (!first) return {};
  return { primary: { label: first.label, onClick: first.onClick, disabledReason: first.disabledReason }, menu: rest };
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
 * P13.S1: the title with its ⓘ, kind and up to three tags, the page's views, then at the row's end a quiet note, the
 * refresh icon, one main button, one secondary button and «إجراءات أخرى». On a phone (P13.S9.2) the row keeps the title,
 * one tag, the views and the refresh icon, with the note inside the ⓘ (under the title without one); the main button and
 * the menu (the secondary button first) go to the fixed bottom bar.
 */
function PageRow({ title, count, subtitle, action, phone = false, help, kind, tags = [], views, note, refresh, primary, secondaryButton, menu = [], viewsGiveWay = false }: PageRowInput) {
  const language = useStandardLanguage();
  const givenAction = action !== undefined && action !== null && action !== false;
  // Beside `help` alone the old action keeps its place at the row's end on a computer (the page draws it on a phone).
  const onlyHelp = !kind && tags.length === 0 && !views && !note && !refresh && !primary && !secondaryButton && menu.length === 0;
  const keptAction = givenAction && onlyHelp;
  const oldAction = givenAction && !onlyHelp;
  const explainedTwice = Boolean(subtitle) && Boolean(help);
  useEffect(() => {
    if (tags.length > MAX_TAGS) console.error(`PageTop: ${tags.length} tags; the header row holds at most ${MAX_TAGS} (P13.S1.1). Put the rest in the details card.`);
  }, [tags.length]);
  useEffect(() => {
    if (oldAction) console.error('PageTop: `action` is the old header\'s slot; it stands beside `help` alone and is not drawn with the one row\'s buttons or tools (P13.S1.2, S9.2). Pass the main button as `primary`, one more as `secondaryButton` and the rest in `menu`.');
  }, [oldAction]);
  useEffect(() => {
    if (explainedTwice) console.warn('PageTop: a subtitle and an ⓘ both explain this page. Put the explanation behind `help`; keep `subtitle` only for a rule\'s own words (P13.S7.1, S7.4).');
  }, [explainedTwice]);
  // A menu item shows no saved receipt, so on a phone the secondary action's result ends at once (the page shows it).
  const secondaryResult = phone ? secondaryButton?.result : undefined;
  const endSecondaryResult = secondaryButton?.onResultEnd;
  useEffect(() => {
    if (secondaryResult) endSecondaryResult?.();
  }, [secondaryResult, endSecondaryResult]);
  const urgent = tags.find((tag) => tag.tone === 'danger') ?? tags[0];
  const shownTags = phone ? (urgent ? [urgent] : []) : tags.slice(0, MAX_TAGS);
  const main = primary && (
    <Button tone={primary.tone ?? 'main'} busy={primary.busy} result={primary.result} onResultEnd={primary.onResultEnd}
      disabledReason={primary.disabledReason} fullWidth={phone} onClick={primary.onClick}>{primary.label}</Button>
  );
  const second = !phone && secondaryButton && (
    <Button tone="secondary" busy={secondaryButton.busy} result={secondaryButton.result} onResultEnd={secondaryButton.onResultEnd}
      disabledReason={secondaryButton.disabledReason} onClick={secondaryButton.onClick}>{secondaryButton.label}</Button>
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
  // The note is quiet text, not a button (P13.S1.2). A phone keeps it in the ⓘ, or under the title without one (S8.1).
  const quiet = !phone && note && <span className="standard-page-top__note" title={note}>{note}</span>;
  const phoneNote = phone && note ? note : '';
  const longNote = Boolean(note && note.length > NOTE_LENGTH);
  useEffect(() => {
    if (longNote) console.warn(`PageTop: a note of more than ${NOTE_LENGTH} characters. It says in a few words what the figures stand for (the time of the read); put an explanation behind \`help\` (P13.S1.2, S7.1).`);
  }, [longNote]);
  const actions = !phone && (quiet || reload || main || second || menu.length > 0 || keptAction);
  // UI-P13R8-3: when the row would wrap (English at about 1000 px holds a view switch, refresh, a main button and the
  // 162 px «More actions»), the menu shows its ⋯ icon alone before anything goes to a second line. The fit only steps
  // down; it is measured again from the words whenever the row widens, its text changes or the fonts arrive.
  const rowRef = useRef<HTMLDivElement>(null);
  // With `viewsGiveWay` there is one step more after it: the views go under the title. When even that
  // leaves the buttons no room beside the title, the views come back up: two lines, never three.
  const fitMenu = Boolean(actions) && !keptAction && menu.length > 0;
  const fitViews = viewsGiveWay && Boolean(actions) && !keptAction && Boolean(views);
  const fitSteps = Number(fitMenu) + Number(fitViews);
  const [fitStep, setFitStep] = useState(0);
  const compactMenu = fitMenu && fitStep > 0;
  const viewsUnder = fitViews && fitStep === fitSteps;
  const lastFitStep = fitSteps + Number(fitViews);
  const [fitPass, setFitPass] = useState(0);
  // Words that change (a language switch, a new label or tag) are measured again in full.
  const fitText = [language, typeof title === 'string' ? title : '', count ?? '', kind ?? '', note ?? '', primary?.label ?? '',
    secondaryButton?.label ?? '', ...tags.map((tag) => tag.label)].join('|');
  const measuredText = useRef(fitText);
  useLayoutEffect(() => {
    if (measuredText.current !== fitText) {
      measuredText.current = fitText;
      if (fitStep > 0) { setFitStep(0); return; }
    }
    const row = rowRef.current;
    if (fitStep >= lastFitStep || !row) return;
    const heading = row.querySelector('.standard-page-top__heading');
    const end = row.querySelector('.standard-page-top__actions');
    if (!heading || !end) return;
    if (end.getBoundingClientRect().top >= heading.getBoundingClientRect().bottom - 1) setFitStep(fitStep + 1);
  }, [lastFitStep, fitStep, fitPass, fitText]);
  useEffect(() => {
    const row = rowRef.current;
    if (fitSteps === 0 || !row) return;
    let width = row.getBoundingClientRect().width;
    let live = true;
    const again = () => { if (live) { setFitStep(0); setFitPass((pass) => pass + 1); } };
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
      const next = row.getBoundingClientRect().width;
      if (Math.abs(next - width) < 1) return;
      const wider = next > width;
      width = next;
      if (wider) again(); else setFitPass((pass) => pass + 1);
    }) : null;
    observer?.observe(row);
    if (typeof document !== 'undefined') void document.fonts?.ready.then(again);
    return () => { live = false; observer?.disconnect(); };
  }, [fitSteps]);
  const phoneBar = Boolean(phone && (main || phoneMenu.length > 0));
  // P13.S9.2: one fixed bottom bar. A page that also draws its own (PageActionsPhone, a second main button) is told.
  useEffect(() => {
    if (!phoneBar || typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
    const bars = document.querySelectorAll('.standard-frame__bottom > .standard-frame__phone-action').length;
    if (bars > 1) console.error(`PageTop: ${bars} fixed bottom bars on this phone page. The one-row header already puts the main button and «إجراءات أخرى» there (P13.S9.2); do not draw the page's own bar as well.`);
  }, [phoneBar]);
  return (
    <>
      <div ref={rowRef} className="standard-page-top__row standard-page-top__row--one">
        <div className="standard-page-top__heading">
          <div className="standard-page-top__title-line">
            {/* Together: a long title takes a second line with its ⓘ beside it; the ⓘ never drops to a line alone. */}
            <div className="standard-page-top__title-words">
              <h1>
                {title}
                {count !== undefined && <> <Num className="standard-page-top__count">{count}</Num></>}
              </h1>
              {help && (
                <HelpButton topic={help.topic} className="standard-page-top__help">
                  {help.content}
                  {phoneNote && <p className="standard-page-top__help-note">{phoneNote}</p>}
                </HelpButton>
              )}
            </div>
            {kind && <span className="standard-page-top__kind">{kind}</span>}
            {shownTags.length > 0 && (
              <span className="standard-page-top__tags">
                {shownTags.map((tag) => <StatusChip key={tag.key} tone={tag.tone ?? 'sand'}>{tag.label}</StatusChip>)}
              </span>
            )}
          </div>
          {subtitle && <p className="standard-page-top__subtitle">{subtitle}</p>}
          {phoneNote && !help && <p className="standard-page-top__note standard-page-top__note--line">{phoneNote}</p>}
        </div>
        {phone && reload && <div className="standard-page-top__phone-tools">{reload}</div>}
        {views && !viewsUnder && <div key="views" className="standard-page-top__views">{views}</div>}
        {actions && (
          <div key="actions" className="standard-page-top__action standard-page-top__actions">
            {keptAction ? action : (
              <>
                {quiet}
                {reload}
                {main}
                {second}
                <ActionsMenu items={[...menu]} compact={compactMenu} />
              </>
            )}
          </div>
        )}
        {/* After the buttons in the page too, so the keyboard goes the way the eye does. */}
        {views && viewsUnder && <div key="views" className="standard-page-top__views standard-page-top__views--under">{views}</div>}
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
