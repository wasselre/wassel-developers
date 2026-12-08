/**
 * The header row of «الأملاك», a building and a unit (P13.S1, owner approved 7 Dec 2026), drawn by the shared PageTop's
 * one-row parts: the record's name with its kind as a quiet label (P13.S1.5), its ⓘ, at most three tags (P13.S1.1), the
 * page's own views (P13.S1.6), the quiet refresh icon, one main and one secondary button and one «إجراءات أخرى» menu
 * for every other page action, shown only when it holds one (P13.S1.2, P13.S1.8). On a phone PageTop keeps the title,
 * one tag, the views and refresh, and puts the main button and the menu (the secondary action first) in the fixed bottom
 * bar (P13.S9.2). This file adds only what PageTop has no part for: Back as a quiet icon at the row's start (P13.F4),
 * and on a phone the «تم الحفظ» line, since the edit sits in the menu there (P5.1). Layout only: every action is the one
 * the page had, behind the same permission (P13.S8).
 */
import { Check } from 'lucide-react';
import type { ActionsMenuItem } from '@/components/ui/standard/ActionsMenu';
import { IconButton } from '@/components/ui/standard/Button';
import { backIcon } from '@/components/ui/standard/icons';
import { standardDirection, standardText, useStandardLanguage } from '@/components/ui/standard/language';
import type { OverlayAction } from '@/components/ui/standard/Overlay';
import { PageTop, type Crumb, type PageHelp, type PageTag } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useT } from '../parts';

/** A header button: what it says, what it does, and (when greyed) why, kept visible (P13.S1.4). */
export interface HeadAction {
  key: string;
  label: string;
  onClick: () => void;
  disabledReason?: string;
  busy?: boolean;
  /**
   * Just saved through this action's form: the button shows the shared «تم الحفظ» receipt (P5.1). On a phone, where the
   * action sits in the menu, the header shows it as a status line instead, so the confirmation is never hidden.
   */
  saved?: boolean;
}

const action = (a: HeadAction): OverlayAction => ({
  label: a.label, onClick: a.onClick, busy: a.busy, disabledReason: a.disabledReason, ...(a.saved ? { result: 'saved' as const } : {}),
});

export function PropsHeader({ title, kind, back, breadcrumb, tags, views, help, refresh, main, secondary, more = [], headingRef }: {
  title: string;
  /** The record's kind beside its name, quietly («مبنى», «وحدة»). */
  kind?: string;
  /** Back, named for the page it returns to (P13.F4, owner rule 14). */
  back?: { label: string; onClick: () => void };
  /** Kept until the top bar shows the record's place (F3, given to standard-controls by the coordinator). */
  breadcrumb?: Crumb[];
  /** At most three; more belong in the details card (P13.S1.1). A phone keeps the first danger tag, else the first. */
  tags?: readonly PageTag[];
  /** The page's own views (ViewSwitch). */
  views?: React.ReactNode;
  /** The page's explanation behind an ⓘ beside its title (P13.S7.1). */
  help?: PageHelp;
  refresh?: { busy?: boolean; onClick: () => void };
  main?: HeadAction | null;
  secondary?: HeadAction | null;
  more?: ActionsMenuItem[];
  headingRef?: React.Ref<HTMLDivElement>;
}) {
  const t = useT();
  const language = useStandardLanguage();
  const narrow = useNarrowScreen();
  const Back = backIcon(standardDirection(language));
  const saved = narrow && secondary?.saved;
  return <div className={`pm-props__head${narrow ? ' pm-props__head--phone' : ''}`} ref={headingRef}>
    {back && <IconButton className="pm-props__back" label={back.label} icon={<Back />} onClick={back.onClick} />}
    <div className="pm-props__head-title">
      <PageTop phone={narrow} title={title} breadcrumb={breadcrumb} kind={kind} help={help} tags={tags} views={views}
        refresh={refresh ? { onClick: refresh.onClick, busy: refresh.busy } : undefined}
        primary={main ? action(main) : undefined} secondaryButton={secondary ? action(secondary) : undefined} menu={more} />
    </div>
    {saved && <span className="pm-props__saved" role="status"><Check aria-hidden="true" />{t(standardText.ar.saved, standardText.en.saved)}</span>}
  </div>;
}
