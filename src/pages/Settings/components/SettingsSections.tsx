import { useEffect, useRef, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import '@/components/ui/standard/tokens.css';
import '../settings.css';

export interface SettingsSection {
  id: string;
  /** Its entry in PAGE_GRANTS. */
  page: string;
  /** Whether this person sees the section; its own permission, decided by the page that lists it. */
  allowed?: boolean;
  ar: string;
  en: string;
  /** Draw the section's name as its title; leave false when the section's panel already draws its own. */
  titled?: boolean;
  render: () => ReactNode;
}

/**
 * Several short settings shown as sections of one page instead of tabs (owner, 17 Nov 2026; L7.1, P6.5): on a
 * computer a side list jumps to each section; on a phone they stack. `focus` names a section to scroll to (an old
 * `?tab=` link that now lands inside this page).
 */
export default function SettingsSections({ label, sections, focus }: { label: string; sections: SettingsSection[]; focus?: string | null }) {
  const isAr = useAppStore((s) => s.language === 'ar');
  const narrow = useNarrowScreen();
  const [params, setParams] = useSearchParams();
  const shown = sections.filter((s) => s.allowed !== false);
  const scrolled = useRef<string | null>(null);
  useEffect(() => {
    if (!focus || scrolled.current === focus) return;
    const el = document.getElementById(`settings-section-${focus}`);
    if (!el) return;
    scrolled.current = focus;
    if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'start' });
  }, [focus, shown.length]);
  if (!shown.length) return null;
  const side = !narrow && shown.length > 1;
  const body = (
    <div className="settings-std__body">
      {shown.map((s) => (
        <section key={s.id} id={`settings-section-${s.id}`} className="settings-std__section" aria-label={isAr ? s.ar : s.en}>
          {s.titled && <h2 className="settings-std__section-title">{isAr ? s.ar : s.en}</h2>}
          {s.render()}
        </section>
      ))}
    </div>
  );
  if (!side) return body;
  return (
    <div className="settings-std__layout">
      <nav className="settings-std__side" aria-label={label}>
        <ol>
          {shown.map((s) => (
            <li key={s.id}>
              <a href={`#settings-section-${s.id}`} aria-current={focus === s.id ? 'true' : undefined}
                onClick={(event) => {
                  event.preventDefault();
                  scrolled.current = s.id;
                  document.getElementById(`settings-section-${s.id}`)?.scrollIntoView?.({ block: 'start' });
                  const next = new URLSearchParams(params);
                  next.set('section', s.id);
                  setParams(next, { replace: true });
                }}>{isAr ? s.ar : s.en}</a>
            </li>
          ))}
        </ol>
      </nav>
      {body}
    </div>
  );
}
