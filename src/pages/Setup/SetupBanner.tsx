import { useEffect, useState } from 'react';
import { ArrowRight, ListChecks, X } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useAccessStore } from '@/lib/access/useAccess';
import { appLocalStorage } from '@/lib/isolation/storage';
import { getSetupStatus } from '@/lib/setup/client';
import { setupBannerVisible, setupDeviceKey, shouldOpenSetupOnHome } from '@/lib/setup/home';
import type { SetupStatusItem } from '@/lib/setup/items';
import { setupProgress } from '@/lib/setup/progress';
import { useSetupAccess } from '@/lib/setup/useSetupAccess';
import { useAppStore } from '@/stores/appStore';

export default function SetupBanner() {
  const isAr = useAppStore((state) => state.language) === 'ar';
  const canView = useCanAccessPage('setup');
  const { canSkip } = useSetupAccess();
  const userId = useAccessStore((state) => state.me?.user_id ?? '');
  const navigate = useNavigate();
  const [items, setItems] = useState<SetupStatusItem[]>([]);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    if (!userId || !canView) { setItems([]); return; }
    let live = true;
    const visited = appLocalStorage.getItem(setupDeviceKey(userId, 'visited')) === '1';
    setHidden(appLocalStorage.getItem(setupDeviceKey(userId, 'hidden')) === '1');
    getSetupStatus().then((rows) => {
      if (!live) return;
      if (shouldOpenSetupOnHome(rows, canView, visited)) {
        appLocalStorage.setItem(setupDeviceKey(userId, 'visited'), '1');
        navigate('/setup', { replace: true });
        return;
      }
      setItems(rows);
    }).catch(() => { if (live) setItems([]); });
    return () => { live = false; };
  }, [canView, navigate, userId]);

  const hide = () => {
    if (!canSkip || !userId) return;
    appLocalStorage.setItem(setupDeviceKey(userId, 'hidden'), '1');
    setHidden(true);
  };
  if (!setupBannerVisible(items, canView, canSkip, hidden)) return null;
  const progress = setupProgress(items);
  const t = (ar: string, en: string) => isAr ? ar : en;
  return <section className="rounded-2xl border border-(--standard-border-20) bg-white px-4 py-2" aria-label={t('دليل البدء', 'Get started')}>
    <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1">
      <ListChecks size={20} className="shrink-0 text-(--standard-copper)" aria-hidden="true" />
      <Link to="/setup" className="flex min-h-11 min-w-0 flex-1 flex-wrap items-center gap-x-2 rounded-lg text-base text-(--standard-shade) focus:outline-none focus-visible:ring-2 focus-visible:ring-(--standard-copper)">
        <strong>{t('دليل البدء', 'Get started')}</strong>
        <bdi dir="ltr" className="text-(--standard-earth)">{progress.complete} / {progress.total}</bdi>
        {progress.skipped > 0 && <span className="text-sm text-(--standard-earth)">{t('غير مطلوب', 'Not needed')}: {progress.skipped}</span>}
        <ArrowRight size={20} className="shrink-0 text-(--standard-copper) rtl:rotate-180" aria-hidden="true" />
      </Link>
      {canSkip && <button type="button" className="inline-flex min-h-11 items-center gap-1 rounded-lg px-3 text-base font-bold text-(--standard-earth) hover:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-(--standard-copper)" onClick={hide}>
        <X size={20} aria-hidden="true" />{t('إخفاء', 'Hide')}
      </button>}
    </div>
  </section>;
}
