import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, Check } from 'lucide-react';
import Modal from '@/components/ui/Modal';
import { useHas } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import { planApi, type BillingNotice, type PlanApi } from '@/pages/Settings/Plan/planApi';
import { instantText } from '@/pages/Settings/Plan/planFormat';
import { PlanButton, usePlanLanguage } from '@/pages/Settings/Plan/planShared';

export default function BillingNotices({ api = planApi, intervalMs = 60_000 }: { api?: Pick<PlanApi, 'billingNotices' | 'readBillingNotice'>; intervalMs?: number }) {
  const { isAr, t } = usePlanLanguage();
  const isArabic = useAppStore((state) => state.language === 'ar');
  const allowed = useHas('technical', 'billing.view');
  const [notices, setNotices] = useState<BillingNotice[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');

  useEffect(() => {
    if (!allowed) { setNotices([]); setOpen(false); return; }
    let live = true;
    const read = async () => {
      try {
        const next = await api.billingNotices();
        if (live) setNotices(next);
      } catch {
        // A failed notice read stays silent and retains the last successful list.
      }
    };
    void read();
    const timer = setInterval(() => void read(), intervalMs);
    return () => { live = false; clearInterval(timer); };
  }, [allowed, api, intervalMs]);

  const markRead = async (id: string) => {
    if (busy) return;
    setBusy(id);
    try {
      await api.readBillingNotice(id);
      setNotices((current) => current.filter((notice) => notice.id !== id));
    } catch {
      // Keep the notice open so the person can retry marking it as read.
    } finally {
      setBusy('');
    }
  };

  if (!allowed || !notices.length) return null;
  const label = t('Billing notices', 'تنبيهات الفوترة');
  return <>
    <button type="button" aria-label={`${label}: ${notices.length}`} title={label} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(true)}
      className="pill relative min-h-11 min-w-11 justify-center gap-2 font-tajawal text-sm font-bold sm:min-h-10">
      <Bell size={20} aria-hidden="true" className="text-brand-earth" />
      <span aria-hidden="true" className="absolute -top-1 -end-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-earth px-1 text-xs font-bold text-brand-cream">{notices.length}</span>
    </button>
    <Modal open={open} onClose={() => setOpen(false)} title={label}>
      <ul className="divide-y divide-brand-earth/10" dir={isArabic ? 'rtl' : 'ltr'}>{notices.map((notice) => <li key={notice.id} className="py-4 first:pt-0 last:pb-0">
        <h3 className="text-base font-bold text-brand-earth">{isAr ? notice.title_ar || notice.title_en : notice.title_en || notice.title_ar}</h3>
        <p className="mt-2 whitespace-pre-wrap text-base leading-7 text-brand-shade">{isAr ? notice.body_ar || notice.body_en : notice.body_en || notice.body_ar}</p>
        <p className="mt-2 text-sm leading-6 text-brand-earth"><bdi>{instantText(notice.created_at, isAr)}</bdi></p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {notice.url?.startsWith('/') && <Link to={notice.url} onClick={() => setOpen(false)} className="inline-flex min-h-11 items-center text-base font-bold text-brand-earth underline underline-offset-4">{t('Open', 'فتح')}</Link>}
          <PlanButton tone="secondary" busy={busy === notice.id} disabled={busy !== ''} onClick={() => void markRead(notice.id)}><Check size={20} aria-hidden="true" />{t('Mark as read', 'تمت القراءة')}</PlanButton>
        </div>
      </li>)}</ul>
    </Modal>
  </>;
}
