/**
 * WhatsApp workspace → «الخطوط» as two pages behind one compact switch (Saad, 12 Dec 2026; P13.S1.6; named for the two
 * products on 15 Dec 2026), the same shared ViewSwitch as Property Management → Today («نظرة عامة | المسند إليك»):
 *   «أرقام الموظفين»  the Business solution: staff numbers on the cloud phone, ordering one, who is told when one drops;
 *   «الأرقام الرسمية» the official numbers on Meta's platform: one line at a time, adding one, and sign-up readiness.
 * The chosen page lives in `?view=` so it can be linked to; an old `?section=` (from a link made before) opens the page that
 * holds it and lands on it. Each part keeps its own permission, as the sections did.
 */
import { useEffect, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { ViewSwitch, viewSwitchTabId } from '@/components/ui/standard/ViewSwitch';
import '@/components/ui/standard/tokens.css';
import './whatsappLines.css';

export type LinesView = 'wassel' | 'official';
export const LINES_SWITCH = 'wa-lines-view';
export const LINES_PANEL = 'wa-lines-panel';

/** One part of a page: its old section id (for links made before), whether this person may see it, and what it draws. */
export interface LinesPart { id: string; allowed: boolean; render: () => ReactNode }

/** Which page an address opens: `?view=`, else the page that holds an old `?section=`, else the first page this person has. */
export function linesViewOf(params: URLSearchParams, shown: LinesView[]): LinesView {
  const asked = params.get('view');
  const fromSection = params.get('section') === 'official' || params.get('section') === 'add-official' ? 'official' : params.get('section') ? 'wassel' : null;
  const want = asked === 'wassel' || asked === 'official' ? asked : fromSection;
  return want && shown.includes(want) ? want : shown[0] ?? 'wassel';
}

/** The switch, drawn only when this person has both pages (a lone view is not a choice). */
export function LinesViewSwitch({ shown }: { shown: LinesView[] }) {
  const ar = useAppStore((s) => s.language === 'ar');
  const [params, setParams] = useSearchParams();
  if (shown.length < 2) return null;
  const view = linesViewOf(params, shown);
  const choose = (key: string) => {
    const next = new URLSearchParams(params);
    next.set('view', key);
    next.delete('section');
    setParams(next, { replace: true });
  };
  return <ViewSwitch id={LINES_SWITCH} panelId={LINES_PANEL} label={ar ? 'صفحات الخطوط' : 'Line pages'} value={view} onChange={choose}
    items={[{ key: 'wassel', label: ar ? 'أرقام الموظفين' : 'Staff numbers' }, { key: 'official', label: ar ? 'الأرقام الرسمية' : 'Official numbers' }]} />;
}

interface LinesPages { wassel: { lines: LinesPart; order: LinesPart; alerts: LinesPart }; official: { lines: LinesPart; add: LinesPart; readiness: LinesPart } }

/** The pages this person has: a page shows when any of its parts is allowed. */
export function linesPagesShown(wassel: LinesPages['wassel'], official: LinesPages['official']): LinesView[] {
  return [...(Object.values(wassel).some((p) => p.allowed) ? ['wassel' as const] : []), ...(Object.values(official).some((p) => p.allowed) ? ['official' as const] : [])];
}

/**
 * The pages' parts. `wassel` is [lines, order a line, line alerts]; `official` is [official lines, add an official line,
 * sign-up readiness]. Laid out by width (P13.S4): the order card beside the alerts card, the official lines beside adding one.
 */
export default function WhatsAppLinesTab({ wassel, official, switchInHeader = false }: {
  wassel: { lines: LinesPart; order: LinesPart; alerts: LinesPart };
  official: { lines: LinesPart; add: LinesPart; readiness: LinesPart };
  /** True when the page header row already draws LinesViewSwitch (P13.S1.6). */
  switchInHeader?: boolean;
}) {
  const [params] = useSearchParams();
  const shown = linesPagesShown(wassel, official);
  const view = linesViewOf(params, shown);
  const focus = params.get('section');

  // A link to a part lands on it once the page has drawn it.
  useEffect(() => {
    if (!focus) return;
    const el = document.getElementById(`settings-section-${focus}`);
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'start' });
  }, [focus, view]);
  if (!shown.length) return null;

  const part = (p: LinesPart) => p.allowed
    ? <section key={p.id} id={`settings-section-${p.id}`} className="settings-std__section wa-view__part">{p.render()}</section>
    : null;
  /** A main part and the short ones beside it (main 2/3, side 1/3); one column when only one side is there. */
  const pair = (main: LinesPart, side: LinesPart[]) => {
    const sides = side.filter((p) => p.allowed);
    if (!main.allowed || !sides.length) return <>{part(main)}{sides.map(part)}</>;
    return <div className="wa-view__pair">{part(main)}<div className="wa-view__side">{sides.map(part)}</div></div>;
  };
  const body = view === 'official'
    ? pair(official.lines, [official.add, official.readiness])
    : <>{part(wassel.lines)}{pair(wassel.order, [wassel.alerts])}</>;

  return <div className="wa-view">
    {!switchInHeader && shown.length > 1 && <div className="wa-view__bar"><LinesViewSwitch shown={shown} /></div>}
    <div className="wa-view__body" role={shown.length > 1 ? 'tabpanel' : undefined} id={LINES_PANEL}
      aria-labelledby={shown.length > 1 ? viewSwitchTabId(LINES_SWITCH, view) : undefined}>{body}</div>
  </div>;
}
