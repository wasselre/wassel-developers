import { useEffect, type ReactNode } from 'react';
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
  useEffect(() => {
    if (!focus) return;
    const el = document.getElementById(`settings-section-${focus}`);
    if (!el || typeof el.scrollIntoView !== 'function') return;
    const land = () => el.scrollIntoView({ block: 'start' });
    land();
    // Sections above may still be loading and grow: land on it again while the layout settles, for at most 3 seconds,
    // and stop as soon as the person scrolls or taps themselves (BW F1).
    const body = el.parentElement;
    const observer = typeof ResizeObserver !== 'undefined' && body ? new ResizeObserver(() => land()) : null;
    if (observer && body) observer.observe(body);
    const stop = () => { observer?.disconnect(); window.removeEventListener('wheel', stop); window.removeEventListener('touchstart', stop); window.removeEventListener('keydown', stop); window.removeEventListener('pointerdown', stop); };
    window.addEventListener('wheel', stop, { passive: true });
    window.addEventListener('touchstart', stop, { passive: true });
    window.addEventListener('keydown', stop);
    window.addEventListener('pointerdown', stop);
    const done = window.setTimeout(stop, 3000);
    return () => { window.clearTimeout(done); stop(); };
  }, [focus]);
  if (!shown.length) return null;
  const side = !narrow && shown.length > 1;
  const body = (
    <div key="section-body" className="settings-std__body">
      {shown.map((s) => (
        <section key={s.id} id={`settings-section-${s.id}`} className="settings-std__section" aria-label={isAr ? s.ar : s.en}>
          {s.titled && <h2 className="settings-std__section-title">{isAr ? s.ar : s.en}</h2>}
          {s.render()}
        </section>
      ))}
    </div>
  );
  return (
    <div className={side ? "settings-std__layout" : undefined}>
      {side && <nav className="settings-std__side" aria-label={label}>
        <ol>
          {shown.map((s) => (
            <li key={s.id}>
              <a href={`#settings-section-${s.id}`} aria-current={focus === s.id ? 'true' : undefined}
                onClick={(event) => {
                  event.preventDefault();
                  document.getElementById(`settings-section-${s.id}`)?.scrollIntoView?.({ block: 'start' });
                  const next = new URLSearchParams(params);
                  next.set('section', s.id);
                  setParams(next, { replace: true });
                }}>{isAr ? s.ar : s.en}</a>
            </li>
          ))}
        </ol>
      </nav>}
      {body}
    </div>
  );
}
