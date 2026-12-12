import { useEffect, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, type LucideIcon } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useShellCarriesNavigation } from '@/components/layout/shellTrail';
import { SettingsEmbedded } from './settingsEmbed';
import SettingsSections, { type SettingsSection } from './SettingsSections';
import { Tabs } from '@/components/ui/standard/Tabs';
import '@/components/ui/standard/tokens.css';
import '../settings.css';

export type { SettingsSection } from './SettingsSections';

export interface SettingsTab {
  id: string;
  /** Its entry in PAGE_GRANTS. */
  page: string;
  /** Whether this person sees the tab; its permission, decided by the page that lists it. */
  allowed?: boolean;
  ar: string;
  en: string;
  icon?: LucideIcon;
  /** The tab's content, or `sections`: several short settings shown together, each with its own permission. */
  render?: () => ReactNode;
  sections?: SettingsSection[];
  /**
   * Optional: the tab's own 2–3 views (a ViewSwitch), drawn in the page header row while this tab is open (P13.S1.6),
   * never a row of their own. A tab without it renders exactly as before.
   */
  views?: ReactNode;
}

/** An old `?tab=` id that now lives inside another tab, optionally as one of its sections. */
export type SettingsTabAliases = Record<string, { tab: string; section?: string }>;

/**
 * A settings page made of tabs (design standard P6: three plus «المزيد» on a phone, all visible and wrapping on a
 * computer). The title sits on one row with its ⓘ, which holds the description (P13.S7.1); the app's top bar shows the
 * path «الإعدادات · <page>» once, so the page draws its own path only where no bar frames it, as in a design preview
 * (P13.F3, owner rule 9). The active tab lives in `?tab=` so a tab can be linked to, bookmarked and
 * returned to from a sub-page; `?section=` scrolls to a section inside it. Old tab ids in `aliases` are rewritten to
 * their new place, so links made before a page was regrouped keep working.
 */
export default function SettingsTabsShell({
  titleAr, titleEn, descAr, descEn, tabs: allTabs, aliases = {},
}: {
  titleAr: string;
  titleEn: string;
  descAr: string;
  descEn: string;
  /** Kept for callers; the standard page top draws no icon. */
  icon?: LucideIcon;
  color?: string;
  tabs: SettingsTab[];
  aliases?: SettingsTabAliases;
}) {
  const isAr = useAppStore((s) => s.language === 'ar');
  const narrow = useNarrowScreen();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const barCarriesPath = useShellCarriesNavigation(pathname);
  const [params, setParams] = useSearchParams();
  const tabs = allTabs.filter((t) => t.allowed !== false && (!t.sections || t.sections.some((s) => s.allowed !== false)));
  const rawRequested = params.get('tab');
  const alias = rawRequested ? aliases[rawRequested] : undefined;
  const requested = alias ? alias.tab : rawRequested;
  const focus = alias?.section ?? params.get('section');
  const active = tabs.find((t) => t.id === requested) ?? tabs[0];

  // An old id is rewritten at once to its new place (tab and section).
  useEffect(() => {
    if (!alias) return;
    const next = new URLSearchParams(params);
    next.set('tab', alias.tab);
    if (alias.section) next.set('section', alias.section); else next.delete('section');
    setParams(next, { replace: true });
  }, [alias?.tab, alias?.section, params, setParams]);
  // Once access is known, a `?tab=` this person may not open (or that does not exist) is replaced by
  // the tab actually shown, so the address never names a tab that is not on the screen.
  const accessKnown = useAccessStore((s) => s.status === 'ready');
  useEffect(() => {
    if (alias || !accessKnown || !active || rawRequested === null || rawRequested === active.id) return;
    const next = new URLSearchParams(params);
    next.set('tab', active.id);
    next.delete('section');
    setParams(next, { replace: true });
  }, [alias, accessKnown, active?.id, rawRequested, params, setParams]);
  // Workspace access may still be on its way: an owner reaches this before it lands.
  if (!active) return null;

  const select = (id: string) => {
    const next = new URLSearchParams(params);
    next.set('tab', id);
    next.delete('section');
    setParams(next, { replace: true });
  };
  const title = isAr ? titleAr : titleEn;
  const settingsLabel = isAr ? 'الإعدادات' : 'Settings';
  const Back = isAr ? ArrowRight : ArrowLeft;
  const content = (t: SettingsTab) => t.sections
    ? <SettingsSections label={isAr ? t.ar : t.en} sections={t.sections} focus={t.id === active.id ? focus : null} />
    : t.render?.();

  return (
    <div className={`settings-std${narrow ? ' settings-std--phone' : ''}`} style={{ maxWidth: '72rem' }}>
      {narrow && (
        <Link to="/settings" className="settings-std__more" style={{ alignSelf: 'flex-start', textDecoration: 'none' }}>
          <Back aria-hidden="true" /><span>{settingsLabel}</span>
        </Link>
      )}
      <PageTop title={title} help={{ topic: title, content: <p>{isAr ? descAr : descEn}</p> }} views={active.views} phone={narrow} onNavigate={(href) => navigate(href)}
        breadcrumb={barCarriesPath ? undefined : [{ label: settingsLabel, href: '/settings' }, { label: title }]} />
      {tabs.length === 1 ? (
        <SettingsEmbedded><div key={active.id}>{content(active)}</div></SettingsEmbedded>
      ) : (
        <Tabs
          label={title}
          selectedKey={active.id}
          onChange={select}
          items={tabs.map((t) => ({
            key: t.id,
            label: isAr ? t.ar : t.en,
            content: <SettingsEmbedded><div key={t.id}>{content(t)}</div></SettingsEmbedded>,
          }))}
        />
      )}
    </div>
  );
}
