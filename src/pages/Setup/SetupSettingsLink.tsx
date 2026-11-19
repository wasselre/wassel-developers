import { useEffect, useState } from 'react';
import { ChevronRight, ListChecks } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useCanAccessPage } from '@/hooks/usePermission';
import { getSetupStatus } from '@/lib/setup/client';
import type { SetupStatusItem } from '@/lib/setup/items';
import { useAppStore } from '@/stores/appStore';

export default function SetupSettingsLink() {
  const isAr = useAppStore((state) => state.language) === 'ar';
  const canView = useCanAccessPage('setup');
  const [items, setItems] = useState<SetupStatusItem[] | null>(null);
  useEffect(() => {
    if (!canView) { setItems(null); return; }
    let live = true;
    getSetupStatus().then((rows) => { if (live) setItems(rows); }).catch(() => { if (live) setItems(null); });
    return () => { live = false; };
  }, [canView]);
  if (!canView) return null;
  const open = items?.filter((item) => item.required && item.state === 'open').length;
  return <Link to="/setup" className="card group flex w-full items-start gap-4 border-(--standard-border-20) p-5 text-start transition-colors hover:border-(--standard-border-30) focus:outline-none focus-visible:ring-2 focus-visible:ring-(--standard-copper)">
    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-(--standard-sand)"><ListChecks size={20} className="text-(--standard-copper)" aria-hidden="true" /></span>
    <span className="min-w-0 flex-1"><strong className="block font-bold text-(--standard-shade)">{isAr ? 'دليل البدء' : 'Get started'}</strong>
      <span className="mt-0.5 block text-lg leading-relaxed text-(--standard-earth)">{isAr ? 'تابع تجهيز مساحات العمل من البيانات المحفوظة.' : 'Track workspace readiness from saved business data.'}</span>
      {open !== undefined && <span className="mt-2 block text-sm font-bold text-(--standard-earth)">{isAr ? `عناصر مطلوبة مفتوحة: ${open}` : `Open required items: ${open}`}</span>}
    </span>
    <ChevronRight size={20} className="mt-1 shrink-0 text-(--standard-copper) rtl:rotate-180" aria-hidden="true" />
  </Link>;
}
