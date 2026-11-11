import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, ChevronDown, ChevronUp, ClipboardList, Copy, RotateCcw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { serviceOn } from '@/lib/services';
import { getSetupStatus, skipSetupItem, unskipSetupItem } from '@/lib/setup/client';
import { setupItems, type SetupItem, type SetupStatusItem } from '@/lib/setup/items/index';
import { useAppStore } from '@/stores/appStore';
import CompanyDetailsCard from './CompanyDetailsCard';
import InviteTeamCard from './InviteTeamCard';
import { SetupError, SetupField, SetupStateChip, setupPanelClass, setupQuietButtonClass, setupSecondaryButtonClass, useSetupSkeleton } from './ui';

const labels: Record<string, [string, string]> = {
  technical: ['الشركة والفريق', 'Company and team'], sales: ['المبيعات', 'Sales'], marketing: ['التسويق', 'Marketing'],
  inventory: ['المشاريع والمخزون', 'Projects & Inventory'], property: ['إدارة الأملاك', 'Property management'],
  procurement: ['المشتريات', 'Procurement'], finance: ['المالية', 'Finance'], legal: ['الشؤون القانونية', 'Legal'],
  hr: ['الموارد البشرية', 'HR'], website: ['الموقع الإلكتروني', 'Website'],
};
type Row = Omit<SetupItem, 'module' | 'service'> & SetupStatusItem;

export default function SetupPage() {
  const isAr = useAppStore((state) => state.language) === 'ar';
  const [status, setStatus] = useState<SetupStatusItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [skipKey, setSkipKey] = useState('');
  const [reason, setReason] = useState('');
  const [undo, setUndo] = useState('');
  const [undoLeft, setUndoLeft] = useState(5000);
  const [copied, setCopied] = useState(false);
  const t = (ar: string, en: string) => isAr ? ar : en;
  const skeleton = useSetupSkeleton(loading);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setStatus(await getSetupStatus()); }
    catch { setStatus(null); setError(isAr ? 'لم نتمكن من قراءة تقدم الإعداد. لم تتغير أي بيانات.' : 'We could not read setup progress. Nothing was changed.'); }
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

  const rows = useMemo<Row[]>(() => (status ?? []).flatMap((state) => {
    const item = setupItems().find((candidate) => candidate.key === state.key);
    if (!item || (item.service && !serviceOn(item.service))) return [];
    return [{ ...item, ...state }];
  }), [status]);
  const required = rows.filter((item) => item.required);
  const optional = rows.filter((item) => !item.required).length;
  const complete = required.filter((item) => item.state === 'done').length;
  const progress = required.length ? Math.round(complete / required.length * 100) : 0;
  const groups = useMemo(() => {
    const map = new Map<string, Row[]>();
    for (const item of rows.filter((candidate) => candidate.kind !== 'technical')) map.set(item.kind, [...(map.get(item.kind) ?? []), item]);
    return [...map.entries()];
  }, [rows]);
  const company = status?.find((item) => item.key === 'company_details');
  const team = status?.find((item) => item.key === 'team_invited');
  const undoItem = rows.find((item) => item.key === undo);

  const changeSkip = async (item: Row, skipped: boolean) => {
    setBusy(item.key); setError(''); setUndo('');
    try {
      if (skipped) await unskipSetupItem(item.key);
      else { await skipSetupItem(item.key, reason.trim()); setUndo(item.key); }
      setSkipKey(''); setReason('');
      await load();
    } catch { setError(t('لم يتغير العنصر. تحقق من الاتصال ثم أعد المحاولة.', 'The item was not changed. Check your connection and try again.')); }
    finally { setBusy(''); }
  };
  const copyRequest = async () => {
    const text = t('أحتاج صلاحية دليل البدء وإعدادات مساحة العمل التي سأجهزها.', 'I need Get started access and settings access for the workspace I will prepare.');
    try { await navigator.clipboard.writeText(text); setCopied(true); }
    catch { setError(t('لم يُنسخ الطلب. انسخ نص الطلب الظاهر وأرسله لمدير النظام.', 'The request was not copied. Copy the visible request and send it to a system administrator.')); }
  };

  return <div className="mx-auto max-w-5xl space-y-6 px-4 pb-24 pt-6 sm:px-8" dir={isAr ? 'rtl' : 'ltr'}>
    <header>
      <nav aria-label={t('مسار الصفحة', 'Breadcrumb')} className="text-sm text-[#6B4226]"><Link to="/" className="inline-flex min-h-11 items-center hover:underline">{t('الرئيسية', 'Home')}</Link><span aria-hidden="true"> / </span>{t('دليل البدء', 'Get started')}</nav>
      <h1 className="mt-2 text-2xl font-bold leading-8 text-[#302820] sm:text-3xl">{t('دليل البدء', 'Get started')}</h1>
      <p className="mt-2 max-w-3xl text-lg leading-7 text-[#6B4226]">{t('تكتمل العناصر تلقائياً عندما تحفظ البيانات الفعلية في كل مساحة عمل.', 'Items complete automatically when you save the real data in each workspace.')}</p>
    </header>

    {error && <SetupError retry={!status ? t('إعادة المحاولة', 'Try again') : undefined} onRetry={!status ? () => void load() : undefined}>{error}</SetupError>}
    {!status && skeleton && <div className="space-y-6" aria-label={t('جارٍ تحميل الإعداد', 'Loading setup')}>
      {[0, 1].map((key) => <div key={key} className={setupPanelClass}><div className="h-7 w-48 rounded-lg bg-[#E8D9C0]" /><div className="mt-6 grid gap-4 md:grid-cols-2"><div className="h-16 rounded-xl bg-[#E8D9C0]" /><div className="h-16 rounded-xl bg-[#E8D9C0]" /></div></div>)}
    </div>}
    {status && <>
      <section className={setupPanelClass} aria-label={t('تقدم الإعداد', 'Setup progress')}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3 text-base">
          <h2 className="font-bold text-[#302820]">{t('العناصر المطلوبة', 'Required items')}</h2>
          <span><bdi dir="ltr">{complete} / {required.length} · {progress}%</bdi>{optional > 0 && <span className="ms-3 text-[#6B4226]">{t(`اختياري: ${optional}`, `Optional: ${optional}`)}</span>}</span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-[#E8D9C0]" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
          <div className="h-full rounded-full bg-[#6B4226]" style={{ width: `${progress}%` }} />
        </div>
      </section>
      {company && <CompanyDetailsCard item={company} onSaved={load} />}
      {team && <InviteTeamCard item={team} onSaved={load} />}
      {!rows.length && <section className={`${setupPanelClass} text-center`}><ClipboardList size={32} className="mx-auto text-[#B8734F]" aria-hidden="true" />
        <h2 className="mt-3 text-xl font-bold text-[#302820]">{t('لا توجد عناصر متاحة لك', 'No setup items are available to you')}</h2>
        <p className="mx-auto mt-2 max-w-xl text-base text-[#6B4226]">{t('اطلب من مدير النظام منحك دليل البدء وإعدادات مساحة العمل التي ستجهزها.', 'Ask a system administrator for Get started and settings access to the workspace you will prepare.')}</p>
        <p className="mt-3 text-base text-[#302820]">{t('أحتاج صلاحية دليل البدء وإعدادات مساحة العمل التي سأجهزها.', 'I need Get started access and settings access for the workspace I will prepare.')}</p>
        <button type="button" className={`${setupSecondaryButtonClass} mt-4`} onClick={() => void copyRequest()}><Copy size={20} aria-hidden="true" />{copied ? t('نُسخ طلب الصلاحية', 'Access request copied') : t('نسخ طلب الصلاحية', 'Copy access request')}</button>
      </section>}
      {groups.map(([kind, items]) => {
        const [nameAr, nameEn] = labels[kind] ?? [kind, kind];
        const groupRequired = items.filter((item) => item.required);
        const groupDone = groupRequired.filter((item) => item.state === 'done').length;
        const groupOptional = items.filter((item) => !item.required).length;
        return <section key={kind} className="overflow-hidden rounded-2xl border border-[rgba(107,66,38,0.20)] bg-white">
          <h2><button type="button" className="flex min-h-16 w-full items-center justify-between gap-3 p-4 text-start focus:outline-none focus-visible:ring-2 focus-visible:ring-[#B8734F]" onClick={() => setClosed((value) => ({ ...value, [kind]: !value[kind] }))} aria-expanded={!closed[kind]}>
            <span><strong className="block text-xl text-[#302820]">{t(nameAr, nameEn)}</strong><span className="text-sm text-[#6B4226]"><bdi dir="ltr">{groupDone} / {groupRequired.length}</bdi>{groupOptional > 0 && ` · ${t(`اختياري: ${groupOptional}`, `optional: ${groupOptional}`)}`}</span></span>
            {closed[kind] ? <ChevronDown size={20} className="text-[#B8734F]" aria-hidden="true" /> : <ChevronUp size={20} className="text-[#B8734F]" aria-hidden="true" />}
          </button></h2>
          {!closed[kind] && <div className="divide-y divide-[rgba(107,66,38,0.10)] border-t border-[rgba(107,66,38,0.10)]">
            {kind === 'property' && <p className="bg-[#F8F5E9] p-4 text-base leading-7 text-[#6B4226]">{t('يبقى الإيجار متوقفاً حتى يسجل المحاسب قواعد القيد ومن اعتمدها.', 'Rent stays off until an accountant’s posting rules and their approver are recorded.')}</p>}
            {items.map((item) => <article key={item.key} className="flex flex-col gap-4 p-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2"><h3 className="text-lg font-bold text-[#302820]">{t(item.labelAr, item.labelEn)}</h3><SetupStateChip state={item.state} isAr={isAr} />{!item.required && <span className="text-sm text-[#6B4226]">{t('اختياري', 'Optional')}</span>}</div>
                <p className="mt-2 text-base leading-7 text-[#6B4226]">{t(item.hintAr, item.hintEn)}</p>
                {item.state === 'skipped' && item.reason && <p className="mt-1 text-sm text-[#6B4226]">{item.reason}</p>}
                {skipKey === item.key && <div className="mt-3 max-w-lg rounded-xl bg-[#F8F5E9] p-3"><SetupField id={`skip-${item.key}`} label={t('سبب عدم الحاجة (اختياري)', 'Reason not needed (optional)')} value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} />
                  <div className="mt-2 flex flex-wrap gap-2"><button type="button" className={setupSecondaryButtonClass} disabled={busy === item.key} onClick={() => void changeSkip(item, false)}>{t('تأكيد: غير مطلوب', 'Confirm: not needed')}</button><button type="button" className={setupQuietButtonClass} onClick={() => { setSkipKey(''); setReason(''); }}>{t('إلغاء', 'Cancel')}</button></div>
                </div>}
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <Link to={item.link} className={setupSecondaryButtonClass}>{t('انتقل إلى الصفحة', 'Go to page')}<ArrowRight size={20} className="rtl:rotate-180" aria-hidden="true" /></Link>
                {item.can_skip && item.state !== 'done' && <button type="button" className={setupQuietButtonClass} disabled={busy === item.key} onClick={() => {
                  if (item.state === 'skipped') void changeSkip(item, true);
                  else { setSkipKey(skipKey === item.key ? '' : item.key); setReason(''); }
                }}>{item.state === 'skipped' ? <><RotateCcw size={20} aria-hidden="true" />{t('مطلوب مرة أخرى', 'Needed after all')}</> : t('غير مطلوب', 'Not needed')}</button>}
              </div>
            </article>)}
          </div>}
        </section>;
      })}
    </>}
    {undo && undoItem && <div className="fixed inset-x-4 bottom-4 z-40 mx-auto max-w-3xl overflow-hidden rounded-xl bg-[#302820] text-[#F8F5E9] shadow-[0_8px_24px_rgba(48,40,32,0.12)]" role="status">
      <div className="flex min-h-14 flex-wrap items-center justify-between gap-2 px-4 py-2"><span className="text-base">{t(`حُدد «${undoItem.labelAr}» بأنه غير مطلوب.`, `“${undoItem.labelEn}” was marked as not needed.`)}</span><button type="button" className="min-h-11 rounded-lg px-3 text-base font-bold text-[#F8F5E9] underline focus:outline-none focus-visible:ring-2 focus-visible:ring-[#B8734F]" onClick={() => void changeSkip(undoItem, true)}>{t('تراجع', 'Undo')}</button></div>
      <div className="h-1 bg-[#B8734F]" style={{ width: `${undoLeft / 50}%` }} />
    </div>}
  </div>;
}
