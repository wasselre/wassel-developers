import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronRight, ChevronUp } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import { useCanAccessPage } from '@/hooks/usePermission';
import { canAccessPage } from '@/lib/permissions';
import { serviceOn } from '@/lib/services';
import { getSetupStatus } from '@/lib/setup/client';
import { PageTop } from '@/components/ui/standard/PageTop';
import { EmptyState } from '@/components/ui/standard/States';
import { Num } from '@/components/ui/standard/Num';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { visibleGroups, type SettingsItem } from './settingsHome';
import '@/components/ui/standard/tokens.css';
import './settings.css';

/** How many required set-up items are still open, for the «دليل البدء» row. */
function useOpenSetupItems(canView: boolean): number | null {
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => {
    if (!canView) { setOpen(null); return; }
    let live = true;
    getSetupStatus().then((rows) => { if (live) setOpen(rows.filter((r) => r.required && r.state === 'open').length); }).catch(() => { if (live) setOpen(null); });
    return () => { live = false; };
  }, [canView]);
  return open;
}

/**
 * The Settings home (design standard L7.1): seven groups, listed on the side on a computer and stacked on a phone.
 * Each row names a page and says in one line what it changes. «متقدم» stays closed until opened.
 */
export default function SettingsPage() {
  const { t } = useTranslation();
  const { language, currentUserId, users, profiles, previewProfileId } = useAppStore();
  const isAr = language === 'ar';
  const narrow = useNarrowScreen();

  // Re-render once workspace access arrives: it decides which rows show.
  useAccessStore((s) => s.me);
  const loadAccess = useAccessStore((s) => s.load);
  useEffect(() => { void loadAccess(); }, [loadAccess]);
  useCanAccessPage('settings_plan');
  const canSetup = useCanAccessPage('setup');
  const openSetup = useOpenSetupItems(canSetup);
  const canOpen = (item: SettingsItem) => (!item.service || serviceOn(item.service))
    && (item.page === 'setup' ? canSetup : canAccessPage(currentUserId, users, profiles, item.page, previewProfileId));
  const groups = visibleGroups(canOpen);
  // «متقدم» opens by itself when it is all this person has, or when a link names it.
  const onlyAdvanced = groups.length === 1 && groups[0]!.id === 'advanced';
  const [advancedOpen, setAdvancedOpen] = useState(() => typeof window !== 'undefined' && window.location.hash === '#settings-advanced');
  const showAdvanced = advancedOpen || onlyAdvanced;

  const title = isAr ? 'الإعدادات' : 'Settings';
  return (
    <div className={`settings-std${narrow ? ' settings-std--phone' : ''}`} dir={isAr ? 'rtl' : 'ltr'} lang={language}>
      <PageTop title={title} phone={narrow}
        subtitle={isAr ? 'الشركة والفريق والقنوات والباقة في مكان واحد' : 'The company, the team, channels and the plan in one place'} />

      {groups.length === 0 ? (
        <EmptyState message={t('access.settings_empty_for_role')} />
      ) : (
        <div className="settings-std__layout">
          {!narrow && (
            <nav className="settings-std__side" aria-label={title}>
              <ol>
                {groups.map((g) => (
                  <li key={g.id}><a href={`#settings-${g.id}`} onClick={() => { if (g.id === 'advanced') setAdvancedOpen(true); }}>{isAr ? g.ar : g.en}</a></li>
                ))}
              </ol>
            </nav>
          )}
          <div className="settings-std__body">
            {groups.map((g) => {
              const advanced = g.id === 'advanced';
              const shown = !advanced || showAdvanced;
              const headId = `settings-${g.id}-title`;
              return (
                <section key={g.id} id={`settings-${g.id}`} className="settings-std__group" aria-labelledby={headId}>
                  <div className="settings-std__group-head">
                    <h2 id={headId}>{isAr ? g.ar : g.en}</h2>
                    {advanced && !onlyAdvanced && (
                      <button type="button" className="settings-std__more" aria-expanded={shown} aria-controls="settings-advanced-rows"
                        onClick={() => setAdvancedOpen(!shown)}>
                        {shown ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
                        <span>{shown ? (isAr ? 'إخفاء' : 'Hide') : (isAr ? `عرض ${g.items.length}` : `Show ${g.items.length}`)}</span>
                      </button>
                    )}
                  </div>
                  {advanced && !shown && (
                    <p className="settings-std__hint">{isAr ? 'أدوات تُضبط مرة عند التجهيز أو عند مراجعة مشكلة.' : 'Tools set once at set-up, or opened to look into a problem.'}</p>
                  )}
                  {shown && (
                    <ul className="settings-std__rows" id={advanced ? 'settings-advanced-rows' : undefined}>
                      {g.items.map((item) => {
                        const Icon = item.icon;
                        const setupCount = item.page === 'setup' && openSetup !== null && openSetup > 0 ? openSetup : null;
                        return (
                          <li key={item.route}>
                            <Link to={item.route} className="settings-std__row">
                              <span className="settings-std__icon"><Icon aria-hidden="true" /></span>
                              <span className="settings-std__text">
                                <span className="settings-std__name">{isAr ? item.ar : item.en}</span>
                                <span className="settings-std__desc">{isAr ? item.descAr : item.descEn}</span>
                              </span>
                              {setupCount !== null && (
                                <span className="settings-std__count">{isAr ? <>باقي <Num>{setupCount}</Num></> : <><Num>{setupCount}</Num> left</>}</span>
                              )}
                              <ChevronRight className="settings-std__chevron" aria-hidden="true" />
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
