import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, ChevronDown, ChevronUp, Copy, RotateCcw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { serviceOn } from '@/lib/services';
import { getSetupStatus, skipSetupItem, unskipSetupItem } from '@/lib/setup/client';
import { setupItems, type SetupItem, type SetupStatusItem } from '@/lib/setup/items/index';
import { setupProgress } from '@/lib/setup/progress';
import { useAppStore } from '@/stores/appStore';
import CompanyDetailsCard, { type SetupCompanyApi } from './CompanyDetailsCard';
import type { ComponentProps } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { PageTop } from '@/components/ui/standard/PageTop';
import { LoadingShapes, EmptyState, NoAccessState } from '@/components/ui/standard/States';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useOptionalUndo } from '@/components/ui/standard/UndoProvider';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { draftStorageKey, readDraft, writeDraft, removeDraft } from '@/components/ui/standard/drafts';
import InviteTeamCard from './InviteTeamCard';
import { SetupError, SetupField, SetupStateChip, setupPanelClass, setupSecondaryButtonClass, useSetupSkeleton } from './ui';

const labels: Record<string, [string, string]> = {
  technical: ['الشركة والفريق', 'Company and team'], sales: ['المبيعات', 'Sales'], marketing: ['التسويق', 'Marketing'],
  inventory: ['المشاريع والمخزون', 'Projects & Inventory'], property: ['إدارة الأملاك', 'Property management'],
  procurement: ['المشتريات', 'Procurement'], finance: ['المالية', 'Finance'], legal: ['الشؤون القانونية', 'Legal'],
  hr: ['الموارد البشرية', 'HR'], website: ['الموقع الإلكتروني', 'Website'],
};
type Row = Omit<SetupItem, 'module' | 'service'> & SetupStatusItem;

const realApi = { get: getSetupStatus, skip: skipSetupItem, unskip: unskipSetupItem };
export interface SetupPageProps { api?: typeof realApi; companyApi?: SetupCompanyApi; invitations?: Pick<ComponentProps<typeof InviteTeamCard>, 'inviteMember' | 'loadConfig'> }
function SetupScreen({ api = realApi, companyApi, invitations }: SetupPageProps) {
  const narrow = useNarrowScreen(), undoBar = useOptionalUndo();
  const authUid = useAppStore((state) => state.authUid), draftKey = draftStorageKey(authUid, 'setup-reasons');
  const mounted = useRef(true), request = useRef(0), operation = useRef<number | null>(null), nextOperation = useRef(0);
  const currentActor = () => mounted.current && useAppStore.getState().authUid === authUid;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; request.current += 1; }; }, []);
  const isAr = useAppStore((state) => state.language) === 'ar';
  const [status, setStatus] = useState<SetupStatusItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState<unknown>(null), [readAttempt, setReadAttempt] = useState(0), [readDismissed, setReadDismissed] = useState(false);
  const [actionError, setActionError] = useState(''), [actionAttempt, setActionAttempt] = useState(0);
  const retryAction = useRef<(() => Promise<boolean>) | null>(null);
  const [busy, setBusy] = useState('');
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [reasons, setReasons] = useState<Record<string, string>>(() => { const value = authUid ? readDraft<Record<string, unknown>>(draftKey, null)?.value : null; return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) : {}; });
  const reasonsRef = useRef(reasons); reasonsRef.current = reasons;
  useEffect(() => { if (!authUid) return; if (Object.keys(reasons).length) writeDraft(draftKey, reasons, null); else removeDraft(draftKey); }, [authUid, draftKey, reasons]);
  const [copied, setCopied] = useState(false);
  const t = (ar: string, en: string) => isAr ? ar : en;
  const skeleton = useSetupSkeleton(loading);

  const load = useCallback(async () => {
    const ticket = ++request.current; setLoading(true);
    try { const result = await api.get(); if (!currentActor() || ticket !== request.current) return false; setStatus(result); setReadError(null); setReadDismissed(false); return true; }
    catch (cause) { if (currentActor() && ticket === request.current) { setReadError(cause); setReadAttempt((value) => value + 1); setReadDismissed(false); } return false; }
    finally { if (currentActor() && ticket === request.current) setLoading(false); }
  }, [api, authUid]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (!copied) return; const timer = window.setTimeout(() => setCopied(false), 2000); return () => window.clearTimeout(timer); }, [copied]);

  const rows = useMemo<Row[]>(() => (status ?? []).flatMap((state) => {
    const item = setupItems().find((candidate) => candidate.key === state.key);
    if (!item || (item.service && !serviceOn(item.service))) return [];
    return [{ ...item, ...state }];
  }), [status]);
  const optional = rows.filter((item) => !item.required).length;
  const progress = setupProgress(rows);
  const groups = useMemo(() => {
    const map = new Map<string, Row[]>();
    for (const item of rows.filter((candidate) => candidate.kind !== 'technical')) map.set(item.kind, [...(map.get(item.kind) ?? []), item]);
    return [...map.entries()];
  }, [rows]);
  const company = status?.find((item) => item.key === 'company_details');
  const team = status?.find((item) => item.key === 'team_invited');
  const rowsRef = useRef(rows); rowsRef.current = rows;
  const readDenied = readError instanceof Error && /permission[_ ]required|permission denied|42501/i.test(readError.message);
  const readMessage = t('تعذّرت قراءة تقدم الإعداد. بياناتك السابقة ما زالت هنا؛ أعد المحاولة.', 'Setup progress could not be read. Your previous entry is still here; try again.');

  const changeSkip = async (item: Row, skipped: boolean, fromUndo = false, restoredReason?: string): Promise<boolean> => {
    const latest = rowsRef.current.find((row) => row.key === item.key);
    if (operation.current !== null || !currentActor() || !latest?.can_skip || latest.state === 'done') return false;
    const run = ++nextOperation.current; operation.current = run; setBusy(item.key); setActionAttempt((value) => value + 1);
    const reason = restoredReason ?? reasonsRef.current[item.key]?.trim() ?? '';
    const previousReason = latest.reason ?? '';
    try {
      if (skipped) await api.unskip(item.key); else await api.skip(item.key, reason);
      if (!currentActor()) return false;
      setStatus((current) => current?.map((row) => row.key === item.key ? { ...row, state: skipped ? 'open' : 'skipped', reason: skipped ? null : reason } : row) ?? null);
      setReasons((current) => { const next = { ...current }; delete next[item.key]; return next; });
      setActionError(''); retryAction.current = null;
      // Only the write holds the action lock: Undo stays usable while the read-only refresh runs.
      if (operation.current === run) { operation.current = null; setBusy(''); }
      if (!fromUndo) undoBar?.show({ message: skipped
        ? t(`أصبح «${item.labelAr}» مطلوباً مرة أخرى.`, `“${item.labelEn}” is needed again.`)
        : t(`حُدد «${item.labelAr}» بأنه غير مطلوب.`, `“${item.labelEn}” was marked as not needed.`), duration: 5000,
        undo: async () => { if (!await changeSkip(item, !skipped, true, skipped ? previousReason : undefined)) throw new UserFacingError(t('تعذّر التراجع عن التغيير. تحقّق من الاتصال والصلاحية وأعد المحاولة.', 'The change could not be undone. Check your connection and access, then try again.')); } });
      void load(); return true;
    } catch {
      if (currentActor() && !fromUndo) { setActionError(t('لم يتأكد تغيير العنصر. السبب الذي أدخلته ما زال هنا؛ أعد المحاولة أو حدّث التقدم.', 'The item change was not confirmed. Your reason is still here; retry or refresh progress.')); retryAction.current = () => changeSkip(item, skipped); }
      return false;
    } finally { if (operation.current === run) { operation.current = null; if (currentActor()) setBusy(''); } }
  };
  const copyRequest = async (): Promise<boolean> => {
    const text = t('أحتاج صلاحية دليل البدء وإعدادات مساحة العمل التي سأجهزها.', 'I need Get started access and settings access for the workspace I will prepare.');
    try { await navigator.clipboard.writeText(text); if (!currentActor()) return false; setCopied(true); setActionError(''); retryAction.current = null; return true; }
    catch { if (currentActor()) { setCopied(false); setActionError(t('لم يُنسخ الطلب. انسخ نص الطلب الظاهر وأرسله لمدير النظام.', 'The request was not copied. Copy the visible request and send it to a system administrator.')); setActionAttempt((value) => value + 1); retryAction.current = copyRequest; } return false; }
  };
  const refreshProgress = async () => { if (!await load()) throw new UserFacingError(readMessage); };

  return <div className="mx-auto max-w-5xl space-y-6 px-4 pb-24 pt-6 sm:px-8" style={{ fontFamily: 'var(--standard-font-family)' }} dir={isAr ? 'rtl' : 'ltr'}>
    {narrow && <Link to="/" className={setupSecondaryButtonClass}>{t('الرئيسية', 'Home')}</Link>}
    <PageTop phone={narrow} title={t('دليل البدء', 'Get started')} subtitle={t('تكتمل العناصر تلقائياً عندما تحفظ البيانات الفعلية في كل مساحة عمل.', 'Items complete automatically when you save the real data in each workspace.')} breadcrumb={[{ label: t('الرئيسية', 'Home'), href: '/' }, { label: t('دليل البدء', 'Get started') }]} />
    {readDenied ? <NoAccessState message={t('لا تملك صلاحية قراءة دليل البدء. اطلب الوصول من مدير النظام.', 'You do not have access to Get started. Ask a system administrator.')} /> : <>
    {readError !== null && !readDismissed && <SetupError attempt={readAttempt} retry={t('إعادة المحاولة', 'Try again')} onRetry={load} onClose={status ? () => setReadDismissed(true) : undefined}>{readMessage}</SetupError>}
    {actionError && <SetupError attempt={actionAttempt} retry={retryAction.current ? t('إعادة المحاولة', 'Try again') : undefined} onRetry={retryAction.current ? async () => { if (!await retryAction.current!()) throw new UserFacingError(actionError); } : undefined} onClose={() => setActionError('')}>{actionError}</SetupError>}
    {!status && skeleton && <LoadingShapes variant="cards" delay={0} />}

    {status && <>
      <section className={setupPanelClass} aria-label={t('تقدم الإعداد', 'Setup progress')}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3 text-base">
          <h2 className="text-xl font-bold text-(--standard-shade)">{t('العناصر المطلوبة', 'Required items')}</h2>
          <span><bdi dir="ltr">{progress.complete} / {progress.total} · {progress.percent}%</bdi>{progress.skipped > 0 && <span className="ms-3 text-(--standard-earth)">{t(`غير مطلوب: ${progress.skipped}`, `Not needed: ${progress.skipped}`)}</span>}{optional > 0 && <span className="ms-3 text-(--standard-earth)">{t(`اختياري: ${optional}`, `Optional: ${optional}`)}</span>}</span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-(--standard-sand)" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent}>
          <div className="h-full rounded-full bg-(--standard-earth)" style={{ width: `${progress.percent}%` }} />
        </div>
      </section>
      {company && <CompanyDetailsCard item={company} onSaved={refreshProgress} api={companyApi} />}
      {team && <InviteTeamCard item={team} onSaved={refreshProgress} {...invitations} />}
      {!rows.length && <section className={`${setupPanelClass} text-center`}><EmptyState message={t('اطلب من مدير النظام منحك دليل البدء وإعدادات مساحة العمل التي ستجهزها.', 'Ask a system administrator for Get started and settings access to the workspace you will prepare.')} />
        <p className="mt-3 text-lg text-(--standard-shade)">{t('أحتاج صلاحية دليل البدء وإعدادات مساحة العمل التي سأجهزها.', 'I need Get started access and settings access for the workspace I will prepare.')}</p>
        <Button fullWidth={narrow} className="mt-4" icon={copied ? <Check size={20} aria-hidden /> : <Copy size={20} aria-hidden />} onClick={copyRequest}>{copied ? t('نُسخ طلب الصلاحية', 'Access request copied') : t('نسخ طلب الصلاحية', 'Copy access request')}</Button>
      </section>}
      {groups.map(([kind, items]) => {
        const [nameAr, nameEn] = labels[kind] ?? [kind, kind];
        const groupProgress = setupProgress(items);
        const groupOptional = items.filter((item) => !item.required).length;
        return <section key={kind} className="overflow-hidden rounded-2xl border border-(--standard-border-20) bg-white">
          <h2><button type="button" className="flex min-h-16 w-full items-center justify-between gap-3 p-4 text-start focus:outline-none focus-visible:ring-2 focus-visible:ring-(--standard-copper)" onClick={() => setClosed((value) => ({ ...value, [kind]: !value[kind] }))} aria-expanded={!closed[kind]}>
            <span><strong className="block text-xl text-(--standard-shade)">{t(nameAr, nameEn)}</strong><span className="text-sm text-(--standard-earth)"><bdi dir="ltr">{groupProgress.complete} / {groupProgress.total}</bdi>{groupProgress.skipped > 0 && ` · ${t(`غير مطلوب: ${groupProgress.skipped}`, `Not needed: ${groupProgress.skipped}`)}`}{groupOptional > 0 && ` · ${t(`اختياري: ${groupOptional}`, `optional: ${groupOptional}`)}`}</span></span>
            {closed[kind] ? <ChevronDown size={20} className="text-(--standard-copper)" aria-hidden="true" /> : <ChevronUp size={20} className="text-(--standard-copper)" aria-hidden="true" />}
          </button></h2>
          {!closed[kind] && <div className="divide-y divide-[rgba(107,66,38,0.10)] border-t border-[rgba(107,66,38,0.10)]">
            {kind === 'property' && <p className="bg-(--standard-cream) p-4 text-base leading-7 text-(--standard-earth)">{t('يبقى الإيجار متوقفاً حتى يسجل المحاسب قواعد القيد ومن اعتمدها.', 'Rent stays off until an accountant’s posting rules and their approver are recorded.')}</p>}
            {items.map((item) => <article key={item.key} className="flex flex-col gap-4 p-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2"><h3 className="text-lg font-bold text-(--standard-shade)">{t(item.labelAr, item.labelEn)}</h3><SetupStateChip state={item.state} isAr={isAr} />{!item.required && <span className="text-sm text-(--standard-earth)">{t('اختياري', 'Optional')}</span>}</div>
                <p className="mt-2 text-lg leading-7 text-(--standard-earth)">{t(item.hintAr, item.hintEn)}</p>
                {item.state === 'skipped' && item.reason && <p className="mt-1 text-sm text-(--standard-earth)">{item.reason}</p>}
                {item.can_skip && item.state === 'open' && <div className="mt-3 max-w-lg"><SetupField id={`skip-${item.key}`} label={t('سبب عدم الحاجة (اختياري)', 'Reason not needed (optional)')} value={reasons[item.key] ?? ''} maxLength={500} disabled={Boolean(busy)} onChange={(event) => setReasons((current) => ({ ...current, [item.key]: event.target.value }))} /></div>}
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <Link to={item.link} className={setupSecondaryButtonClass}>{t('انتقل إلى الصفحة', 'Go to page')}<ArrowRight size={20} className="rtl:rotate-180" aria-hidden="true" /></Link>
                {item.can_skip && item.state !== 'done' && <Button tone="quiet" busy={busy === item.key} disabled={Boolean(busy)} icon={item.state === 'skipped' ? <RotateCcw size={20} aria-hidden /> : undefined} onClick={async () => { await changeSkip(item, item.state === 'skipped'); }}>{item.state === 'skipped' ? t('مطلوب مرة أخرى', 'Needed after all') : t('غير مطلوب', 'Not needed')}</Button>}
              </div>
            </article>)}
          </div>}
        </section>;
      })}
    </>}
    </>}
  </div>;
}
export default function SetupPage(props: SetupPageProps = {}) {
  const uid = useAppStore((state) => state.authUid);
  return <SetupScreen key={uid ?? 'signed-out'} {...props} />;
}
