/**
 * /profile — self-service page where the signed-in user can update their
 * own bilingual name, change their password, and (for admin profiles)
 * manage their MFA factor. Read-only display of profile + roles since
 * those are admin-managed.
 *
 * Why not put this in /settings/* — settings is already gated on
 * `is_admin`. /profile is the *one* page every signed-in user needs and
 * goes through `RequireAuth` (the layout-level guard) instead.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import { loadMyWorkspaceRoles, useSalesView, type MyWorkspaceRole, type SalesViewMode } from '@/lib/access/fieldRep';
import { normalizeStaffPhone } from '@/lib/users/staffPhone';
import { Button } from '@/components/ui/standard/Button';
import { TextField, PhoneField } from '@/components/ui/standard/Field';
import { PageTop } from '@/components/ui/standard/PageTop';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { LoadingShapes, NoAccessState } from '@/components/ui/standard/States';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import NotificationSettings from '@/components/NotificationSettings';
import { ShieldCheck } from 'lucide-react';
import './auth/account.css';
import { authFailureMessage } from './auth/messages';
import { draftStorageKey, readDraft, writeDraft, removeDraft } from '@/components/ui/standard/drafts';
import {
  updatePassword,
  listMfaFactors,
  unenrollMfaFactor,
  getCurrentAal,
  MIN_PASSWORD_LENGTH,
  isAuthAvailable,
  type MfaFactor,
} from '@/lib/auth';

export default function ProfilePage() {
  const navigate = useNavigate();
  const { language, authUid, currentUserId, users, profiles, roles, saveUser } = useAppStore();
  const isAr = language === 'ar';
  const narrow = useNarrowScreen();

  const me = users.find((u) => u.id === currentUserId) ?? null;
  const draftKey = draftStorageKey(authUid, `profile-details-${currentUserId ?? 'none'}`);
  const namePerson = useRef(me?.id); namePerson.current = me?.id;
  const myProfile = me ? profiles.find((p) => p.id === me.profile_id) ?? null : null;

  const [nameAr, setNameAr] = useState(me?.name_ar ?? '');
  const [nameEn, setNameEn] = useState(me?.name_en ?? '');
  const [phone, setPhone] = useState(me?.phone ?? '');
  // The store updates optimistically: only a server receipt advances the form's saved baseline.
  const [confirmedName, setConfirmedName] = useState(() => ({ id: me?.id, ar: me?.name_ar ?? '', en: me?.name_en ?? '', phone: me?.phone ?? '' }));
  useEffect(() => {
    type NameDraft = { ar: string; en: string; phone: string; confirmed: typeof confirmedName };
    const draft = authUid && me ? readDraft<NameDraft>(draftKey, null)?.value : null;
    const valid = draft && typeof draft.ar === 'string' && typeof draft.en === 'string' && typeof draft.phone === 'string'
      && draft.confirmed?.id === me?.id && typeof draft.confirmed.ar === 'string' && typeof draft.confirmed.en === 'string' && typeof draft.confirmed.phone === 'string';
    setNameAr(valid ? draft.ar : me?.name_ar ?? ''); setNameEn(valid ? draft.en : me?.name_en ?? ''); setPhone(valid ? draft.phone : me?.phone ?? '');
    setConfirmedName(valid ? draft.confirmed : { id: me?.id, ar: me?.name_ar ?? '', en: me?.name_en ?? '', phone: me?.phone ?? '' });
    setNameError(null); setNameSaved(false); setPhoneError(null); setSavingName(false);
  }, [me?.id, authUid, draftKey]);
  const changeName = (patch: Partial<{ ar: string; en: string; phone: string }>) => {
    const next = { ar: nameAr, en: nameEn, phone, ...patch };
    setNameAr(next.ar); setNameEn(next.en); setPhone(next.phone); setNameSaved(false);
    // Never keep passwords, recovery codes or verification methods in a draft.
    if (authUid && me) writeDraft(draftKey, { ...next, confirmed: confirmedName }, null);
  };

  // Team roles (Sales, Marketing) are kept per workspace, apart from the older app roles.
  const [teamRoles, setTeamRoles] = useState<MyWorkspaceRole[] | null>(null);
  useEffect(() => {
    if (!currentUserId) return;
    let cancelled = false;
    loadMyWorkspaceRoles(currentUserId).then((r) => { if (!cancelled) setTeamRoles(r); }, () => { if (!cancelled) setTeamRoles([]); });
    return () => { cancelled = true; };
  }, [currentUserId]);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [savingName, setSavingName] = useState(false);
  const [nameSaved, setNameSaved] = useState(false);
  const [nameAttempt, setNameAttempt] = useState(0);
  const [nameError, setNameError] = useState<string | null>(null);

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [pwError, setPwError] = useState<string | null>(null);
  const [savingPw, setSavingPw] = useState(false);
  const [passwordSaved, setPasswordSaved] = useState(false);
  const [passwordAttempt, setPasswordAttempt] = useState(0);
  const [pendingFactor, setPendingFactor] = useState<MfaFactor | null>(null);

  const [factors, setFactors] = useState<MfaFactor[]>([]);
  const [aal, setAal] = useState<'aal1' | 'aal2' | null>(null);
  const [mfaLoading, setMfaLoading] = useState(true);
  const [mfaError, setMfaError] = useState(false);
  const [mfaAttempt, setMfaAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!isAuthAvailable()) {
        if (!cancelled) {
          setMfaLoading(false);
        }
        return;
      }
      setMfaLoading(true);
      setMfaError(false);
      try {
        const [aalResult, factorsResult] = await Promise.all([getCurrentAal(), listMfaFactors()]);
        if (aalResult.error || factorsResult.error) throw new Error('Verification methods unavailable');
        if (cancelled) return;
        setAal((aalResult.currentLevel as 'aal1' | 'aal2' | null) ?? null);
        setFactors(factorsResult.factors);
      } catch {
        if (!cancelled) setMfaError(true);
      } finally { if (!cancelled) setMfaLoading(false); }
    })();
    return () => {
      cancelled = true;
    };
  }, [mfaAttempt]);

  if (!me) {
    return (
      <NoAccessState message={isAr ? 'تعذّر التعرف على حسابك. سجّل الدخول مرة أخرى أو تواصل مع مدير النظام.' : 'Your account could not be identified. Sign in again or contact your administrator.'} />
    );
  }

  const myRoles = roles.filter((r) =>
    me.role_assignments.some((ra) => ra.role_id === r.id),
  );

  const handleNameSave = async (e: FormEvent) => {
    e.preventDefault();
    if (savingName) return;
    setNameAttempt((n) => n + 1);
    const ph = normalizeStaffPhone(phone);
    if (!ph.ok) {
      setPhoneError(isAr ? ph.reason_ar : ph.reason_en);
      return;
    }
    setPhoneError(null);
    setNameError(null);
    setNameSaved(false);
    setSavingName(true);
    try {
    const result = saveUser({
      ...me,
      name_ar: nameAr.trim(),
      name_en: nameEn.trim(),
      phone: ph.value,
      updated_at: new Date().toISOString(),
    });
    const acknowledged = result.ok && (!result.persisted || await result.persisted);
    if (namePerson.current !== me.id) return;
    if (acknowledged) {
      removeDraft(draftKey);
      setNameAr(nameAr.trim()); setNameEn(nameEn.trim()); setPhone(ph.value ?? '');
      setConfirmedName({ id: me.id, ar: nameAr.trim(), en: nameEn.trim(), phone: ph.value ?? '' });
      setNameSaved(true);
    } else {
      setNameError(isAr ? 'لم تُحفظ بياناتك. ما أدخلته ما زال هنا؛ حاول مرة أخرى.' : 'Your details were not saved. Your entry is still here; try again.');
    }
    } catch {
      if (namePerson.current !== me.id) return;
      setNameError(isAr ? 'لم تُحفظ بياناتك. ما أدخلته ما زال هنا؛ حاول مرة أخرى.' : 'Your details were not saved. Your entry is still here; try again.');
    } finally { if (namePerson.current === me.id) setSavingName(false); }
  };

  const handlePasswordSave = async (e: FormEvent) => {
    e.preventDefault();
    setPwError(null);
    setPasswordAttempt((n) => n + 1);
    setPasswordSaved(false);
    if (password.length < MIN_PASSWORD_LENGTH) {
      setPwError(
        isAr
          ? `كلمة المرور يجب أن تكون ${MIN_PASSWORD_LENGTH} أحرف على الأقل.`
          : `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`,
      );
      return;
    }
    if (password !== confirm) {
      setPwError(isAr ? 'كلمتا المرور غير متطابقتين.' : 'Passwords do not match.');
      return;
    }
    setSavingPw(true);
    const result = await updatePassword(password).catch(() => ({ error: 'Request failed' }));
    setSavingPw(false);
    if (result.error) {
      setPwError(authFailureMessage(result.error, isAr));
      return;
    }
    setPassword('');
    setConfirm('');
    setPasswordSaved(true);
  };

  const handleUnenrollFactor = async (factorId: string) => {
    const { error } = await unenrollMfaFactor(factorId);
    if (error) {
      throw new UserFacingError(isAr ? 'لم تُحذف طريقة التحقق. حاول مرة أخرى.' : 'The verification method was not removed. Try again.');
    }
    // Removal is acknowledged. A subsequent list failure must not ask the person to delete it twice.
    setFactors((current) => current.filter((factor) => factor.id !== factorId));
    try {
      const refreshed = await listMfaFactors();
      if (refreshed.error) setMfaError(true);
      else setFactors(refreshed.factors);
    } catch { setMfaError(true); }
  };

  const nameSaveButton = <Button type="submit" form="profile-name-form" fullWidth={narrow} busy={savingName} result={nameSaved ? 'saved' : undefined} onResultEnd={() => setNameSaved(false)}
            disabledReason={confirmedName.id === me.id && nameAr === confirmedName.ar && nameEn === confirmedName.en && phone === confirmedName.phone ? (isAr ? 'لا توجد تغييرات للحفظ.' : 'There are no changes to save.') : undefined}>{isAr ? 'حفظ البيانات' : 'Save details'}</Button>;

  return (
    <div className={`standard-profile${narrow ? ' pb-[calc(72px+var(--standard-phone-action-extra,0px))]' : ''}`} dir={isAr ? 'rtl' : 'ltr'}>
      <PageTop phone={narrow} title={isAr ? 'ملفي الشخصي' : 'My profile'} />
      {narrow && <div className="standard-frame__bottom"><div className="standard-frame__phone-action">{nameSaveButton}</div></div>}
      <section className="standard-profile__section">
        <h2>{isAr ? 'الهوية' : 'Identity'}</h2>
        <Row label={isAr ? 'البريد الإلكتروني' : 'Email'} value={me.email} />
        <Row label={isAr ? 'الملف' : 'Profile'} value={myProfile ? (isAr ? myProfile.label_ar : myProfile.label_en) : '—'}
          badge={myProfile?.is_admin ? (isAr ? 'مسؤول' : 'Administrator') : null} />
        <Row label={isAr ? 'الأدوار' : 'Roles'} value={[...myRoles.map((r) => isAr ? r.label_ar : r.label_en), ...(teamRoles ?? []).map((r) => isAr ? r.name_ar : r.name_en)].filter(Boolean).join('، ') || (teamRoles === null ? '…' : '—')} />
        <Row label={isAr ? 'الحالة' : 'Status'} value={me.is_active ? (isAr ? 'نشط' : 'Active') : (isAr ? 'معطّل' : 'Inactive')} />
      </section>
      <SalesViewSetting isAr={isAr} />
      <NotificationSettings />
      <section className="standard-profile__section">
        <h2>{isAr ? 'الاسم ورقم الجوال' : 'Name and mobile number'}</h2>
        <form id="profile-name-form" onSubmit={(event) => { void handleNameSave(event); }} className="standard-account__form">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <TextField label={isAr ? 'الاسم بالعربية' : 'Name (Arabic)'} dir="rtl" value={nameAr} disabled={savingName} onChange={(value) => changeName({ ar: value })} />
            <TextField label={isAr ? 'الاسم بالإنجليزية' : 'Name (English)'} value={nameEn} disabled={savingName} onChange={(value) => changeName({ en: value })} />
          </div>
          <PhoneField label={isAr ? 'رقم الجوال' : 'Mobile number'} value={phone} disabled={savingName} onChange={(value) => { changeName({ phone: value }); setPhoneError(null); }} error={phoneError ?? undefined}
            hint={isAr ? 'يصلك عليه تنبيه العمليات عند تغيّر حالة عميلك في بوابات المطورين.' : 'Operations alerts you here when your client changes status in a developer portal.'} />
          {nameError && <FailureBanner attempt={nameAttempt} message={nameError} onClose={() => setNameError(null)} />}
          {!narrow && nameSaveButton}
        </form>
      </section>
      {isAuthAvailable() && <section className="standard-profile__section">
        <h2>{isAr ? 'كلمة المرور' : 'Password'}</h2>
        <form onSubmit={(e) => void handlePasswordSave(e)} className="standard-account__form">
          <TextField label={isAr ? 'كلمة المرور الجديدة' : 'New password'} type="password" autoComplete="new-password" dir="ltr" value={password} onChange={setPassword}
            hint={isAr ? `${MIN_PASSWORD_LENGTH} أحرف على الأقل` : `At least ${MIN_PASSWORD_LENGTH} characters`} disabled={savingPw} />
          <TextField label={isAr ? 'تأكيد كلمة المرور' : 'Confirm password'} type="password" autoComplete="new-password" dir="ltr" value={confirm} onChange={setConfirm} disabled={savingPw} />
          {pwError && <FailureBanner attempt={passwordAttempt} message={pwError} onClose={() => setPwError(null)} />}
          <Button type="submit" tone="secondary" busy={savingPw} disabled={!password} result={passwordSaved ? 'saved' : undefined} onResultEnd={() => setPasswordSaved(false)}>{isAr ? 'تحديث كلمة المرور' : 'Update password'}</Button>
        </form>
      </section>}
      {isAuthAvailable() && <section className="standard-profile__section">
        <h2>{isAr ? 'التحقق بخطوتين' : 'Two-step verification'}</h2>
        {mfaLoading ? <LoadingShapes variant="list" rows={1} label={isAr ? 'جارٍ تحميل طرق التحقق' : 'Loading verification methods'} />
          : mfaError ? <FailureBanner placement="in-place" attempt={mfaAttempt + 1}
            message={isAr ? 'تعذّر تحميل طرق التحقق. أعد المحاولة.' : 'Could not load verification methods. Try again.'}
            onRetry={() => setMfaAttempt((n) => n + 1)} />
          : factors.length === 0 ? <div className="standard-account__form">
            <p>{isAr ? 'تفعيل اختياري لزيادة الأمان.' : 'Optional. Set it up whenever you choose.'}</p>
            <Button tone="secondary" onClick={() => navigate('/auth/mfa-setup')}>{isAr ? 'تفعيل التحقق بخطوتين' : 'Set up two-step verification'}</Button>
          </div> : <div className="standard-account__form">
            <p><ShieldCheck size={18} aria-hidden className={factors.some((factor) => factor.status === 'verified') ? 'inline text-(--standard-success)' : 'inline text-(--standard-earth)'} /> {!factors.some((factor) => factor.status === 'verified') ? (isAr ? 'لم يكتمل إعداد التحقق.' : 'Verification setup is incomplete.') : aal === 'aal2' ? (isAr ? 'مفعّل وتم التحقق في هذه الجلسة.' : 'Enabled and verified this session.') : (isAr ? 'مفعّل ويحتاج تحققاً لهذه الجلسة.' : 'Enabled; verification is needed for this session.')}</p>
            {factors.map((factor) => <div key={factor.id} className="standard-profile__factor">
              <div><strong>{factor.friendly_name || (isAr ? 'تطبيق المصادقة' : 'Authenticator app')}</strong>
                <p>{factor.status === 'verified' ? (isAr ? 'تم التحقق' : 'Verified') : (isAr ? 'لم يكتمل الإعداد' : 'Setup incomplete')}</p>
              </div>
              <Button tone="secondary" onClick={() => setPendingFactor(factor)}>{isAr ? 'حذف طريقة التحقق' : 'Remove method'}</Button>
            </div>)}
            {myProfile?.is_admin && aal === 'aal1' && <p>{isAr ? 'ستُطلب منك المصادقة عند زيارة قسم إداري.' : 'You will be asked to verify when you visit an administrative area.'}</p>}
          </div>}
      </section>}
      <ConfirmAction open={pendingFactor !== null} onClose={() => setPendingFactor(null)}
        title={isAr ? 'حذف طريقة التحقق' : 'Remove verification method'}
        consequence={isAr ? 'ستُحذف طريقة التحقق هذه من حسابك، ولن يمكنك استخدامها لتأكيد الدخول. يمكنك إعداد طريقة جديدة لاحقاً.' : 'This verification method will be removed from your account and can no longer verify sign-in. You can set up a new method later.'}
        actionLabel={isAr ? 'حذف طريقة التحقق' : 'Remove verification method'}
        typeToConfirm={pendingFactor?.friendly_name || (isAr ? 'تطبيق المصادقة' : 'Authenticator app')}
        onConfirm={() => pendingFactor ? handleUnenrollFactor(pendingFactor.id) : undefined} />
    </div>
  );
}

function Row({ label, value, badge }: { label: string; value: string; badge?: string | null }) {
  return (
    <div className="flex items-center gap-3 text-base">
      <span className="text-(--standard-earth) w-24 shrink-0">{label}</span>
      <span className="text-(--standard-shade) flex-1 min-w-0 break-words">{value}</span>
      {badge && (
        <span className="text-sm font-bold text-(--standard-earth) bg-(--standard-sand) px-3 py-1 rounded-full">
          {badge}
        </span>
      )}
    </div>
  );
}

/** The Sales view on this device (docs/sales/field-rep-view.md). */
function SalesViewSetting({ isAr }: { isAr: boolean }) {
  const view = useSalesView();
  const inSales = useAccessStore((s) => !!s.me?.workspaces.some((w) => w.kind === 'sales' && w.member));
  if (!inSales) return null;
  const options: Array<{ mode: SalesViewMode; ar: string; en: string }> = [
    { mode: 'auto', ar: `تلقائي (${view.autoSimple ? 'المبسّط' : 'الكامل'} على هذا الجهاز)`, en: `Automatic (${view.autoSimple ? 'simple' : 'full'} on this device)` },
    { mode: 'simple', ar: 'المبسّط: عملي وواتساب فقط', en: 'Simple: My Work and WhatsApp only' },
    { mode: 'full', ar: 'الكامل: كل أقسام المبيعات', en: 'Full: every Sales section' },
  ];
  return (
    <section className="standard-profile__section">
      <h2>{isAr ? 'عرض المبيعات على هذا الجهاز' : 'Sales view on this device'}</h2>
      <p className="standard-profile__body">{isAr ? 'التلقائي: المبسّط على الجوال والكامل على الكمبيوتر. يُحفظ لهذا الجهاز فقط ولا يغيّر صلاحياتك.' : 'Automatic: simple on a phone, full on a computer. Your choice stays on this device and does not change your access.'}</p>
      <ChoiceButtons label={isAr ? 'عرض المبيعات' : 'Sales view'} options={options.map((o) => ({ value: o.mode, label: isAr ? o.ar : o.en }))}
        value={view.mode} onChange={(mode) => view.setMode(mode as SalesViewMode)} />
    </section>
  );
}
