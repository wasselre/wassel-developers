import { useEffect, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import BackToSettings from './BackToSettings';
import { SettingsEmbedded } from './settingsEmbed';
import { Tabs } from '@/components/ui/standard/Tabs';

export interface SettingsTab {
  id: string;
  /** Its entry in PAGE_GRANTS. */
  page: string;
  /** Whether this person sees the tab; its permission, decided by the page that lists it. */
  allowed?: boolean;
  ar: string;
  en: string;
  icon: LucideIcon;
  render: () => ReactNode;
}

/**
 * A settings page made of tabs. The active tab lives in `?tab=` so a tab can be
 * linked to, bookmarked, and returned to from a sub-page (a profile / role
 * editor sends the admin back to `?tab=access` / `?tab=jobs`).
 */
export default function SettingsTabsShell({
  titleAr, titleEn, descAr, descEn, icon: Icon, color, tabs: allTabs,
}: {
  titleAr: string;
  titleEn: string;
  descAr: string;
  descEn: string;
  icon: LucideIcon;
  color: string;
  tabs: SettingsTab[];
}) {
  const isAr = useAppStore((s) => s.language === 'ar');
  const [params, setParams] = useSearchParams();
  const tabs = allTabs.filter((t) => t.allowed !== false);
  const requested = params.get('tab');
  const active = tabs.find((t) => t.id === requested) ?? tabs[0];
  // Once access is known, a `?tab=` this person may not open (or that does not exist) is replaced by
  // the tab actually shown, so the address never names a tab that is not on the screen.
  const accessKnown = useAccessStore((s) => s.status === 'ready');
  useEffect(() => {
    if (!accessKnown || !active || requested === null || requested === active.id) return;
    const next = new URLSearchParams(params);
    next.set('tab', active.id);
    setParams(next, { replace: true });
  }, [accessKnown, active?.id, requested, params, setParams]);
  // Workspace access may still be on its way: an owner reaches this before it lands.
  if (!active) return null;

  const select = (id: string) => {
    const next = new URLSearchParams(params);
    next.set('tab', id);
    setParams(next, { replace: true });
  };

  return (
    <div className="max-w-6xl">
      <BackToSettings />
      <div className="flex items-center gap-3 mb-5">
        <div className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0" style={{ backgroundColor: `${color}14` }}>
          <Icon size={24} style={{ color }} />
        </div>
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-chocolate">{isAr ? titleAr : titleEn}</h1>
          <p className="text-sm text-charcoal/45">{isAr ? descAr : descEn}</p>
        </div>
      </div>

      {/* The standard tabs (SPEC P6.1, P6.2): three plus «المزيد» on a phone, all visible and wrapping on a computer. */}
      <Tabs
        label={isAr ? titleAr : titleEn}
        selectedKey={active.id}
        onChange={select}
        items={tabs.map((t) => ({
          key: t.id,
          label: isAr ? t.ar : t.en,
          content: <SettingsEmbedded><div key={t.id}>{t.render()}</div></SettingsEmbedded>,
        }))}
      />
    </div>
  );
}
