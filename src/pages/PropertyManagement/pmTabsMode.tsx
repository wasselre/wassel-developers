/**
 * «Show tabs / Hide tabs» for the Property management workspace (owner brief, 6 Dec 2026). Tabs: the sections across
 * the top, as before. Hidden: the sections are listed under «Property management» in the side menu, and each page opens
 * with no tab bar, so it starts at the top. The choice is kept per signed-in person on this device.
 */
import { useSyncExternalStore } from 'react';
import { NavLink } from 'react-router-dom';
import { PanelLeft, PanelTop } from 'lucide-react';
import { appLocalStorage } from '@/lib/isolation/storage';
import { useAppStore } from '@/stores/appStore';
import { useCanAccessPage } from '@/hooks/usePermission';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { PM_SECTIONS } from './sections';

export type PmTabsMode = 'tabs' | 'sidebar';
const listeners = new Set<() => void>();
const keyFor = (user: string | null | undefined) => `pm_tabs_mode:${user ?? 'signed-out'}`;
function read(user: string | null | undefined): PmTabsMode {
  try { return appLocalStorage.getItem(keyFor(user)) === 'sidebar' ? 'sidebar' : 'tabs'; } catch { return 'tabs'; }
}
export function setPmTabsMode(mode: PmTabsMode) {
  try { appLocalStorage.setItem(keyFor(useAppStore.getState().currentUserId), mode); } catch { /* the choice lasts this visit only */ }
  listeners.forEach((listener) => listener());
}
export function usePmTabsMode(): PmTabsMode {
  const user = useAppStore((s) => s.currentUserId);
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    const other = (event: StorageEvent) => { if (event.key?.endsWith(keyFor(user))) listener(); };
    window.addEventListener('storage', other);
    return () => { listeners.delete(listener); window.removeEventListener('storage', other); };
  }, () => read(user), () => 'tabs');
}

/** The switch itself: a quiet button that says what it will do. */
export function PmTabsToggle({ isAr, mode }: { isAr: boolean; mode: PmTabsMode }) {
  const hide = mode === 'tabs', narrow = useNarrowScreen();
  const label = hide ? (isAr ? 'إخفاء الأقسام' : 'Hide tabs') : (isAr ? 'إظهار الأقسام' : 'Show tabs');
  // On a phone the tab bar is tight: the switch is its icon alone (named for screen readers), so the open tab is not cut.
  if (narrow) return <IconButton label={label} icon={hide ? <PanelLeft aria-hidden="true" /> : <PanelTop aria-hidden="true" />} onClick={() => setPmTabsMode(hide ? 'sidebar' : 'tabs')} />;
  return <Button tone="quiet" icon={hide ? <PanelLeft aria-hidden="true" /> : <PanelTop aria-hidden="true" />} onClick={() => setPmTabsMode(hide ? 'sidebar' : 'tabs')}>
    {hide ? (isAr ? 'إخفاء الأقسام' : 'Hide tabs') : (isAr ? 'إظهار الأقسام' : 'Show tabs')}</Button>;
}

/** The sections under «Property management» in the side menu while the tabs are hidden, each only for who may open it. */
export function PmSidebarSections({ isAr, onNavigate }: { isAr: boolean; onNavigate?: () => void }) {
  const access: Record<string, boolean> = {
    today: useCanAccessPage('pm_today'), properties: useCanAccessPage('pm_properties'), people: useCanAccessPage('pm_people'),
    agreements: useCanAccessPage('pm_agreements'), leasing: useCanAccessPage('pm_leasing'), rent: useCanAccessPage('pm_rent'),
    finance: useCanAccessPage('pm_finance'), maintenance: useCanAccessPage('pm_maintenance'), ejar: useCanAccessPage('pm_ejar'),
    imports: useCanAccessPage('pm_imports'), settings: useCanAccessPage('pm_settings'), papers: useCanAccessPage('pm_papers'),
  };
  const shown = PM_SECTIONS.filter((section) => access[section.key]);
  if (!shown.length) return null;
  return <div className="ms-5 ps-3 border-s border-sand/20 space-y-0.5 mt-0.5" role="group" aria-label={isAr ? 'أقسام إدارة الأملاك' : 'Property management sections'}>
    {shown.map((section) => {
      const Icon = section.icon;
      return <NavLink key={section.key} to={`/property-management/${section.key}`} onClick={onNavigate} className={({ isActive }) => `nav-item text-sm ${isActive ? 'active' : ''}`}>
        <Icon size={16} aria-hidden="true" /><span>{isAr ? section.ar : section.en}</span></NavLink>;
    })}
    <button type="button" className="nav-item text-sm w-full" onClick={() => setPmTabsMode('tabs')}>
      <PanelTop size={16} aria-hidden="true" /><span>{isAr ? 'إظهار الأقسام أعلى الصفحة' : 'Show tabs at the top'}</span></button>
  </div>;
}
