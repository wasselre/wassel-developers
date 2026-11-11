import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Wallet } from 'lucide-react';
import { useHas } from '@/lib/access/useAccess';
import { useAppStore } from '@/stores/appStore';
import { money } from '@/pages/Settings/Plan/planFormat';
import { planApi, type PlanApi, type WalletSummary } from '@/pages/Settings/Plan/planApi';

export default function WalletBadge({ api = planApi, intervalMs = 600_000 }: { api?: Pick<PlanApi, 'summary'>; intervalMs?: number }) {
  const isAr = useAppStore((state) => state.language === 'ar');
  const allowed = useHas('technical', 'billing.view');
  const [summary, setSummary] = useState<WalletSummary | null>(null);

  useEffect(() => {
    if (!allowed) { setSummary(null); return; }
    let live = true;
    const read = async () => {
      try {
        const next = await api.summary();
        if (live) setSummary(next);
      } catch {
        // A header badge never interrupts the person's work because its read failed.
      }
    };
    void read();
    const timer = setInterval(() => void read(), intervalMs);
    return () => { live = false; clearInterval(timer); };
  }, [allowed, api, intervalMs]);

  if (!allowed || !summary || summary.shadow) return null;
  const owed = Number(summary.owed_sar) > 0;
  const readOnly = summary.state === 'read_only';
  if (!summary.low && !owed && summary.state !== 'grace' && !readOnly) return null;
  const fullLabel = readOnly
    ? (isAr ? 'تم إيقاف الخدمات المدفوعة الجديدة حتى سداد المبلغ المستحق' : 'New paid services are paused until the amount due is paid')
    : summary.state === 'grace' || owed
      ? (isAr ? `مبلغ مستحق ${money(summary.owed_sar, true)}` : `Amount due ${money(summary.owed_sar, false)}`)
      : (isAr ? 'الرصيد منخفض' : 'Low balance');
  const label = readOnly ? (isAr ? 'الخدمات المدفوعة متوقفة' : 'Paid services paused') : fullLabel;
  return <Link to="/settings/plan" aria-label={isAr ? `${fullLabel}، فتح الباقة والاستخدام` : `${fullLabel}, open Plan and usage`} title={fullLabel}
    className={`pill min-h-11 min-w-11 sm:min-h-10 justify-center gap-2 font-tajawal text-sm font-bold ${readOnly || owed ? 'bg-plan-danger-soft text-plan-danger' : 'bg-brand-sand text-brand-earth'}`}>
    <Wallet size={20} aria-hidden="true" /><span className="hidden max-w-56 truncate sm:inline">{label}</span>
  </Link>;
}
