import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, ExternalLink, RotateCcw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { serviceOn } from '@/lib/services';
import { getSetupStatus, skipSetupItem, unskipSetupItem } from '@/lib/setup/client';
import { setupItems, type SetupStatusItem } from '@/lib/setup/items/index';
import { setupProgress } from '@/lib/setup/progress';
import { useSetupAccess } from '@/lib/setup/useSetupAccess';
import { useAppStore } from '@/stores/appStore';
import CompanyDetailsCard from './CompanyDetailsCard';
import InviteTeamCard from './InviteTeamCard';
import { SetupError, SetupStateChip, setupPanelClass, setupQuietButtonClass, setupSecondaryButtonClass } from './ui';

const labels: Record<string, [string, string]> = {
  technical: ['الشركة والفريق', 'Company and team'], sales: ['المبيعات', 'Sales'], marketing: ['التسويق', 'Marketing'],
  inventory: ['المشاريع والمخزون', 'Projects & Inventory'], property: ['إدارة الأملاك', 'Property management'],
  procurement: ['المشتريات', 'Procurement'], finance: ['المالية', 'Finance'], legal: ['الشؤون القانونية', 'Legal'],
  hr: ['الموارد البشرية', 'HR'], website: ['الموقع الإلكتروني', 'Website'],
};

export default function SetupPage() {
  const isAr = useAppStore((state) => state.language) === 'ar';
  const { canSkip } = useSetupAccess();
  const [status, setStatus] = useState<SetupStatusItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [undo, setUndo] = useState('');
  const [undoLeft, setUndoLeft] = useState(5000);
  const t = (ar: string, en: string) => isAr ? ar : en;

  const load = useCallback(async () => {
    setError('');
    try { setStatus(await getSetupStatus()); }
    catch { setError(isAr ? 'لم نتمكن من قراءة تقدم الإعداد. لم تتغير أي بيانات.' : 'We could not read setup progress. Nothing was changed.'); }
    finally { setLoading(false); }
  }, [isAr]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!undo) return;
    setUndoLeft(5000);
    const started = Date.now();
    const timer = window.setInterval(() => {
      const remaining = Math.max(0, 5000 - (Date.now() - started));
      setUndoLeft(remaining);
      if (!remaining) { setUndo(''); window.clearInterval(timer); }
    }, 100);
    return () => window.clearInterval(timer);
  }, [undo]);

  const rows = useMemo(() => status.flatMap((state) => {
    const item = setupItems().find((candidate) => candidate.key === state.key);
    if (!item || (item.service && !serviceOn(item.service))) return [];
    return [{ ...item, ...state }];
  }), [status]);
  const required = rows.filter((item) => item.required);
  const { complete, percent: progress } = setupProgress(rows);
  const groups = useMemo(() => {
    const map = new Map<string, typeof rows>();
    for (const item of rows.filter((candidate) => candidate.kind !== 'technical')) map.set(item.kind, [...(map.get(item.kind) ?? []), item]);
    return [...map.entries()];
  }, [rows]);
  const company = status.find((item) => item.key === 'company_details');
  const team = status.find((item) => item.key === 'team_invited');

  const changeSkip = async (key: string, skipped: boolean) => {
    setBusy(key); setError(''); setUndo('');
    try {
      if (skipped) await unskipSetupItem(key);
      else { await skipSetupItem(key, ''); setUndo(key); }
      await load();
    } catch { setError(t('لم يتغير العنصر. تحقق من الاتصال ثم أعد المحاولة.', 'The item was not changed. Check your connection and try again.')); }
    finally { setBusy(''); }
  };

  return <div className="mx-auto max-w-5xl space-y-6 px-4 pb-24 pt-6 sm:px-8" dir={isAr ? 'rtl' : 'ltr'}>
    <header>
      <nav aria-label={t('مسار الصفحة', 'Breadcrumb')} className="text-sm text-[#6B4226]"><Link to="/" className="inline-flex min-h-11 items-center hover:underline">{t('الرئيسية', 'Home')}</Link><span aria-hidden="true"> / </span>{t('دليل البدء', 'Get started')}</nav>
      <h1 className="mt-2 text-2xl font-bold leading-8 text-[#302820] sm:text-3xl">{t('جهّز شركتك للعمل', 'Get your company ready')}</h1>
      <p className="mt-2 max-w-3xl text-lg leading-7 text-[#6B4226]">{t('تكتمل العناصر تلقائياً عندما تحفظ البيانات الفعلية في كل مساحة عمل.', 'Items complete automatically when you save the real data in each workspace.')}</p>
    </header>

    <section className={setupPanelClass} aria-label={t('تقدم الإعداد', 'Setup progress')}>
      <div className="mb-3 flex items-center justify-between gap-3 text-base">
        <h2 className="font-bold text-[#302820]">{t('التقدم', 'Progress')}</h2>
        <bdi dir="ltr">{complete} / {required.length} · {progress}%</bdi>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-[#E8D9C0]" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
        <div className="h-full rounded-full bg-[#6B4226]" style={{ width: `${progress}%` }} />
      </div>
    </section>

    {error && <SetupError retry={t('إعادة المحاولة', 'Try again')} onRetry={() => void load()}>{error}</SetupError>}
    {loading ? <div className="space-y-6" aria-label={t('جارٍ تحميل الإعداد', 'Loading setup')}>
      {[0, 1].map((key) => <div key={key} className={setupPanelClass}><div className="h-7 w-48 rounded-lg bg-[#E8D9C0]" /><div className="mt-6 grid gap-4 md:grid-cols-2"><div className="h-16 rounded-xl bg-[#E8D9C0]" /><div className="h-16 rounded-xl bg-[#E8D9C0]" /></div></div>)}
    </div> : <>
      {company && <CompanyDetailsCard item={company} onSaved={load} />}
      {team && <InviteTeamCard item={team} onSaved={load} />}
      {!rows.length && <section className={setupPanelClass}><h2 className="text-xl font-bold text-[#302820]">{t('لا توجد عناصر متاحة لك', 'No setup items are available to you')}</h2><p className="mt-2 text-base text-[#6B4226]">{t('اطلب من مدير النظام منحك إعدادات مساحة العمل التي ستجهزها.', 'Ask a system administrator for settings access to the workspace you will prepare.')}</p></section>}
      {groups.map(([kind, items]) => {
        const [nameAr, nameEn] = labels[kind] ?? [kind, kind];
        return <section key={kind} className="overflow-hidden rounded-2xl border border-[rgba(107,66,38,0.20)] bg-white">
          <h2>
            <button type="button" className="flex min-h-16 w-full items-center justify-between gap-3 p-4 text-start focus:outline-none focus-visible:ring-2 focus-visible:ring-[#B8734F]" onClick={() => setClosed((value) => ({ ...value, [kind]: !value[kind] }))} aria-expanded={!closed[kind]}>
              <span><strong className="block text-xl text-[#302820]">{t(nameAr, nameEn)}</strong><bdi className="text-sm text-[#6B4226]" dir="ltr">{items.filter((item) => item.state !== 'open').length} / {items.length}</bdi></span>
              {closed[kind] ? <ChevronDown size={20} className="text-[#B8734F]" aria-hidden="true" /> : <ChevronUp size={20} className="text-[#B8734F]" aria-hidden="true" />}
            </button>
          </h2>
          {!closed[kind] && <div className="divide-y divide-[rgba(107,66,38,0.10)] border-t border-[rgba(107,66,38,0.10)]">
            {kind === 'property' && <p className="bg-[#F8F5E9] p-4 text-base leading-7 text-[#6B4226]">{t('يبقى الإيجار متوقفاً حتى يسجل المحاسب قواعد القيد ومن اعتمدها.', 'Rent stays off until an accountant’s posting rules and their approver are recorded.')}</p>}
            {items.map((item) => <article key={item.key} className="flex flex-col gap-4 p-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-lg font-bold text-[#302820]">{t(item.labelAr, item.labelEn)}</h3>
                  <SetupStateChip state={item.state} isAr={isAr} />
                  {!item.required && <span className="text-sm text-[#6B4226]">{t('اختياري', 'Optional')}</span>}
                </div>
                <p className="mt-2 text-base leading-7 text-[#6B4226]">{t(item.hintAr, item.hintEn)}</p>
                {item.state === 'skipped' && item.reason && <p className="mt-1 text-sm text-[#6B4226]">{item.reason}</p>}
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <Link to={item.link} className={setupSecondaryButtonClass}>{t('فتح الإعدادات', 'Open settings')}<ExternalLink size={20} aria-hidden="true" /></Link>
                {canSkip && item.state !== 'done' && <button type="button" className={setupQuietButtonClass} disabled={busy === item.key} onClick={() => void changeSkip(item.key, item.state === 'skipped')}>
                  {item.state === 'skipped' ? <><RotateCcw size={20} aria-hidden="true" />{t('تراجع', 'Undo')}</> : t('غير مطلوب', 'Not needed')}
                </button>}
              </div>
            </article>)}
          </div>}
        </section>;
      })}
    </>}
    {undo && <div className="fixed inset-x-4 bottom-4 z-40 mx-auto max-w-3xl overflow-hidden rounded-xl bg-[#302820] text-[#F8F5E9] shadow-[0_8px_24px_rgba(48,40,32,0.12)]" role="status">
      <div className="flex min-h-14 flex-wrap items-center justify-between gap-2 px-4 py-2"><span className="text-base">{t('حُدد العنصر بأنه غير مطلوب.', 'Item marked as not needed.')}</span><button type="button" className="min-h-11 rounded-lg px-3 text-base font-bold text-[#F8F5E9] underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[#B8734F]" onClick={() => void changeSkip(undo, true)}>{t('تراجع', 'Undo')}</button></div>
      <div className="h-1 bg-[#B8734F]" style={{ width: `${undoLeft / 50}%` }} />
    </div>}
  </div>;
}
