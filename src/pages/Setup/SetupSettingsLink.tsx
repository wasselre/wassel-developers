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
  return <Link to="/setup" className="card group flex w-full items-start gap-4 p-5 text-start transition-all hover:border-copper/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-copper">
    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#E8D9C0]"><ListChecks size={20} className="text-[#6B4226]" aria-hidden="true" /></span>
    <span className="min-w-0 flex-1"><strong className="block font-bold text-charcoal group-hover:text-copper">{isAr ? 'دليل البدء' : 'Get started'}</strong>
      <span className="mt-0.5 block text-sm leading-relaxed text-charcoal/60">{isAr ? 'تابع تجهيز مساحات العمل من البيانات المحفوظة.' : 'Track workspace readiness from saved business data.'}</span>
      {open !== undefined && <span className="mt-2 block text-sm font-bold text-[#6B4226]">{isAr ? `عناصر مطلوبة مفتوحة: ${open}` : `Open required items: ${open}`}</span>}
    </span>
    <ChevronRight size={16} className="mt-1 shrink-0 text-charcoal/40 transition-colors group-hover:text-copper rtl:rotate-180" aria-hidden="true" />
  </Link>;
}
