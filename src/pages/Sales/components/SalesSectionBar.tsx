/**
 * The Sales workspace's tab row with the Tools menu at its end, identical in
 * every section (owner, 2026-10-19): moving between My Work and WhatsApp on a
 * phone no longer moves the tabs or puts the Tools button over them.
 *
 * `field`: a field rep's two tabs, as one full-width switch (docs/sales/field-rep-view.md).
 */
import { useEffect, useRef } from 'react';
import type { LucideIcon } from 'lucide-react';
import SalesToolsMenu from './SalesToolsMenu';
import '../salesNav.css';

export interface SalesSection { key: string; page: string; icon: LucideIcon; ar: string; en: string }

export default function SalesSectionBar({ sections, active, isAr, field = false, onPick, className = '' }: {
  sections: readonly SalesSection[];
  active: string | undefined;
  isAr: boolean;
  field?: boolean;
  onPick: (key: string) => void;
  className?: string;
}) {
  const navRef = useRef<HTMLElement>(null);
  // Many tabs scroll sideways on a phone: keep the open one in view.
  useEffect(() => {
    navRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);
  return <div className={`app-section-bar${field ? ' field' : ''} ${className}`} dir={isAr ? 'rtl' : 'ltr'}>
    <nav ref={navRef} aria-label={isAr ? 'أقسام المبيعات' : 'Sales navigation'}>
      {sections.map((s) => <button type="button" key={s.key} aria-current={active === s.key ? 'page' : undefined} className={active === s.key ? 'active' : ''} onClick={() => onPick(s.key)}>
        <s.icon size={17} aria-hidden="true"/><span>{isAr ? s.ar : s.en}</span>
      </button>)}
    </nav>
    <div className="app-section-tools"><SalesToolsMenu/></div>
  </div>;
}
