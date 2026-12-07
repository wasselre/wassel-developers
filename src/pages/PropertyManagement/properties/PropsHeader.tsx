/**
 * The header row of «الأملاك», a building and a unit (P13.S1, owner approved 7 Dec 2026), on the shared pieces:
 * Back as a quiet icon button at the row's start (P13.F4), the record's name with its kind as a quiet label (P13.S1.5),
 * at most three tags (P13.S1.1), the page's own views as a compact switch (P13.S1.6), a quiet refresh icon, at most one
 * secondary and one main button, and one «إجراءات أخرى» menu for every other page action, shown only when it holds one
 * (P13.S1.2, P13.S1.8). On a phone the header keeps the title, at most one tag and the switch; the main button and the
 * menu sit in the fixed bottom bar, and the secondary action and refresh join the menu (P13.S9.2). Layout only: every
 * action is the one the page had, behind the same permission (P13.S8).
 */
import type { ReactNode } from 'react';
import { Check, RefreshCw } from 'lucide-react';
import { ActionsMenu, type ActionsMenuItem } from '@/components/ui/standard/ActionsMenu';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { backIcon } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { PageTop, type Crumb } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useT } from '../parts';

/** A header button: what it says, what it does, and (when greyed) why, kept visible (P13.S1.4). */
export interface HeadAction {
  key: string;
  label: string;
  icon?: ReactNode;
  onClick: () => void;
  disabledReason?: string;
  busy?: boolean;
  opensDialog?: boolean;
  /**
   * Just saved through this action's form: the button says this («حُفظ») for a moment (P5.1). On a phone, where the
   * action sits in the menu, the header shows it as a status line instead, so the confirmation is never hidden.
   */
  saved?: string;
}

export function PropsHeader({ title, kind, back, breadcrumb, tags, phoneTag, views, help, refresh, main, secondary, more = [], headingRef }: {
  title: string;
  /** The record's kind beside its name, quietly («مبنى», «وحدة»). */
  kind?: string;
  /** Back, named for the page it returns to (P13.F4, owner rule 14). */
  back?: { label: string; onClick: () => void };
  /** Kept until the top bar shows the record's place (F3, given to standard-controls by the coordinator). */
  breadcrumb?: Crumb[];
  /** At most three; more belong in the details card (P13.S1.1). */
  tags?: ReactNode;
  /** The one tag a phone header keeps (P13.S9.2). */
  phoneTag?: ReactNode;
  /** The page's own views (ViewSwitch). */
  views?: ReactNode;
  /** The page's ⓘ (HelpButton), beside its title (P13.S7.1). */
  help?: ReactNode;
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
  const button = (a: HeadAction, tone: 'main' | 'secondary', full = false) => <Button key={a.key} tone={tone} icon={a.saved ? <Check aria-hidden="true" /> : a.icon} busy={a.busy} fullWidth={full}
    disabledReason={a.disabledReason} aria-haspopup={a.opensDialog ? 'dialog' : undefined} onClick={a.onClick}>{a.saved ?? a.label}</Button>;
  const refreshLabel = t('تحديث', 'Refresh');

  if (narrow) {
    // The secondary action and refresh join the menu on a phone; nothing is dropped (P13.S8.1).
    const phoneMore: ActionsMenuItem[] = [
      ...(secondary ? [{ key: secondary.key, label: secondary.label, onClick: secondary.onClick, disabledReason: secondary.disabledReason }] : []),
      ...more,
      ...(refresh ? [{ key: 'refresh', label: refreshLabel, onClick: refresh.onClick }] : []),
    ];
    const bar = main || phoneMore.length > 0;
    return <>
      <div className="pm-props__head pm-props__head--phone" ref={headingRef}>
        {back && <IconButton className="pm-props__back" label={back.label} icon={<Back />} onClick={back.onClick} />}
        <div className="pm-props__head-title"><PageTop phone title={title} /></div>
        {help}
        {phoneTag}
        {secondary?.saved && <span className="pm-props__saved" role="status"><Check aria-hidden="true" />{secondary.saved}</span>}
        {views}
      </div>
      {/* The page keeps its end clear of the bar with padding (properties.css), not a spacer here under the header. */}
      {bar && <>
        <div className="standard-frame__bottom"><div className="standard-frame__phone-action pm-props__phone-bar">
          {main && button(main, 'main', true)}
          {phoneMore.length > 0 && <ActionsMenu items={phoneMore} />}
        </div></div>
      </>}
    </>;
  }

  const tools = <div className="pm-props__head-tools">
    {views}
    {refresh && <IconButton label={refreshLabel} icon={<RefreshCw aria-hidden="true" />} aria-busy={refresh.busy || undefined} onClick={refresh.onClick} />}
    {more.length > 0 && <ActionsMenu items={more} />}
    {secondary && button(secondary, 'secondary')}
    {main && button(main, 'main')}
  </div>;
  return <div className="pm-props__head" ref={headingRef}>
    {back && <IconButton className="pm-props__back" label={back.label} icon={<Back />} onClick={back.onClick} />}
    <div className="pm-props__head-title">
      <PageTop breadcrumb={breadcrumb} title={<>{title}{kind && <span className="pm-props__kind"> {kind}</span>}</>}
        action={<div className="pm-props__head-end">{(help || tags) && <div className="pm-props__head-tags">{help}{tags}</div>}{tools}</div>} />
    </div>
  </div>;
}
