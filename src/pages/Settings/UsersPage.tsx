import { useEffect, useRef, useState } from 'react';
import { v4 as uuid } from 'uuid';
import { useTranslation } from 'react-i18next';
import { Plus, Pencil, Trash2, Link as LinkIcon, Power } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import { inviteUser, deleteAuthUser, isAuthAvailable } from '@/lib/auth';
import { Button } from '@/components/ui/standard/Button';
import { TextField, PhoneField, Tick } from '@/components/ui/standard/Field';
import { Overlay } from '@/components/ui/standard/Overlay';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { DataList } from '@/components/ui/standard/DataList';
import { ListControls } from '@/components/ui/standard/ListControls';
import { PageTop } from '@/components/ui/standard/PageTop';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useListState } from '@/components/ui/standard/useListState';
import { draftStorageKey, readDraft, writeDraft, removeDraft } from '@/components/ui/standard/drafts';
import BackToSettings from './components/BackToSettings';
import { useSettingsEmbedded } from './components/settingsEmbed';
import type { User, StoreMutationReason } from '@/types';
import { normalizeStaffPhone } from '@/lib/users/staffPhone';
import { confirmInvitationPerson } from '@/lib/users/invitations';
import InvitationLinkModal, { type InvitationLink } from './components/InvitationLinkModal';

function reasonToKey(reason: StoreMutationReason): string {
  switch (reason) {
    case 'self_delete': return 'access.cannot_delete_self';
    case 'last_admin': return 'access.cannot_delete_last_admin';
    case 'missing_profile': return 'access.profile_missing';
    case 'is_system': return 'access.cannot_delete_system_profile';
    case 'has_users': return 'access.cannot_delete_has_users';
  }
}
interface PersonDraft { name: string; email: string; phone: string; profileId: string; canPreview: boolean; sendInvite: boolean; id: string; createdAt: string }
const services = { isAuthAvailable, confirmInvitationPerson, inviteUser };
const fingerprint = (person: User) => JSON.stringify([person.id, person.name_ar, person.name_en, person.email, person.phone, person.profile_id, person.role_assignments, person.is_active, person.can_preview_profiles, person.auth_uid]);

function UsersEditor({ invitationServices = services, deleteIdentityService = deleteAuthUser }: {
  invitationServices?: typeof services; deleteIdentityService?: typeof deleteAuthUser;
} = {}) {
  const { t } = useTranslation();
  const { users, profiles, language, authUid, currentUserId, saveUser, deleteUser } = useAppStore();
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const actor = `${authUid ?? ''}/${currentUserId ?? ''}`;
  const currentActor = () => mounted.current && `${useAppStore.getState().authUid ?? ''}/${useAppStore.getState().currentUserId ?? ''}` === actor;
  const owner = useAccessStore((state) => state.me?.is_owner === true);
  const isAr = language === 'ar', narrow = useNarrowScreen(), embedded = useSettingsEmbedded();
  const text = (ar: string, en: string) => isAr ? ar : en;
  const label = (person: User) => (isAr ? person.name_ar || person.name_en : person.name_en || person.name_ar) || person.email;
  const list = useListState('people', { pageSize: 25, extras: ['status'] });
  const [showModal, setShowModal] = useState(false), [editing, setEditing] = useState<User | null>(null);
  const [form, setForm] = useState<PersonDraft>({ id: '', createdAt: '', name: '', email: '', phone: '', profileId: '', canPreview: false, sendInvite: false });
  const formLanguage = useRef(language), draftKey = useRef(''), currentForm = useRef(form); currentForm.current = form;
  const [saving, setSaving] = useState(false), [saved, setSaved] = useState(false), [formError, setFormError] = useState(''), [phoneError, setPhoneError] = useState('');
  const [attempt, setAttempt] = useState(0), [invitation, setInvitation] = useState<InvitationLink | null>(null);
  const [deleting, setDeleting] = useState<User | null>(null), [deactivating, setDeactivating] = useState<User | null>(null);
  const [actionBusy, setActionBusy] = useState(false), [actionError, setActionError] = useState(''), [pendingCleanup, setPendingCleanup] = useState<User | null>(null);
  const [pageError, setPageError] = useState(''), [pageAttempt, setPageAttempt] = useState(0), [resending, setResending] = useState<string | null>(null);
  const cleanupKey = draftStorageKey(authUid, 'people-login-cleanup');
  const operation = useRef(false), lastAcknowledged = useRef(''), rosterRemoved = useRef(new Set<string>());
  useEffect(() => {
    const saved = authUid ? readDraft<Pick<User, 'id' | 'name_ar' | 'name_en' | 'email' | 'auth_uid'>>(cleanupKey, null)?.value : null;
    if (!saved || !['id', 'name_ar', 'name_en', 'email'].every((key) => typeof saved[key as keyof typeof saved] === 'string') || (saved.auth_uid !== undefined && saved.auth_uid !== null && typeof saved.auth_uid !== 'string') || saved.id === currentUserId) return;
    const target: User = { id: saved.id, name_ar: saved.name_ar, name_en: saved.name_en, email: saved.email, auth_uid: saved.auth_uid, profile_id: '', role_assignments: [], is_active: false, created_at: '', updated_at: '' };
    rosterRemoved.current.add(target.id); setPendingCleanup(target);
  }, [authUid, currentUserId, cleanupKey]);
  const returnFocus = useRef<HTMLElement | null>(null), retryPage = useRef<(() => Promise<boolean>) | null>(null);
  const patch = (change: Partial<PersonDraft>) => {
    const next = { ...currentForm.current, ...change }; currentForm.current = next; setForm(next); setSaved(false);
    if (authUid) writeDraft(draftKey.current, next, null);
  };
  const open = (person: User | null) => {
    if (operation.current) return;
    returnFocus.current = document.activeElement as HTMLElement | null;
    formLanguage.current = language; draftKey.current = draftStorageKey(authUid, `people-${person?.id ?? 'new'}-${language}`);
    const cached = authUid ? readDraft<PersonDraft>(draftKey.current, null)?.value : null;
    const valid = cached && ['name', 'email', 'phone', 'profileId', 'id', 'createdAt'].every((key) => typeof cached[key as keyof PersonDraft] === 'string')
      && typeof cached.canPreview === 'boolean' && typeof cached.sendInvite === 'boolean';
    const initial: PersonDraft = {
      id: person?.id ?? (valid && /^[a-f\d-]{36}$/i.test(cached.id) ? cached.id : uuid()), createdAt: person?.created_at ?? (valid ? cached.createdAt : new Date().toISOString()),
      name: person ? (isAr ? person.name_ar : person.name_en) : '', email: person?.email ?? '', phone: person?.phone ?? '',
      profileId: person?.profile_id ?? profiles.find((profile) => !profile.is_admin)?.id ?? '', canPreview: person?.can_preview_profiles === true,
      sendInvite: !person && invitationServices.isAuthAvailable(),
    };
    const next = valid ? { ...initial, name: cached.name, email: cached.email, phone: cached.phone, profileId: cached.profileId,
      canPreview: cached.canPreview, sendInvite: !person && cached.sendInvite } : initial;
    setEditing(person); currentForm.current = next; setForm(next); setFormError(''); setPhoneError(''); setSaved(false); lastAcknowledged.current = ''; setShowModal(true);
  };
  const showInvitation = async (person: User, fromForm = false): Promise<boolean> => {
    if (!currentActor()) return false;
    const confirmed = await invitationServices.confirmInvitationPerson(person.id, person.email);
    if (!currentActor()) return false;
    if (confirmed) throw new UserFacingError(text('حُفظ الشخص، لكن تعذّر تأكيد بياناته للدعوة. أعد المحاولة.', 'The person was saved, but the invitation could not confirm their details. Try again.'));
    const result = await invitationServices.inviteUser(person.email);
    if (!currentActor()) return false;
    if (result.error || (!result.emailed && !result.invitationUrl)) throw new UserFacingError(text('حُفظ الشخص، لكن لم تُجهّز الدعوة. ما أدخلته ما زال هنا؛ أعد المحاولة.', 'The person was saved, but the invitation was not created. Your entry is still here; try again.'));
    if (result.authUid) useAppStore.setState((state) => ({ users: state.users.map((row) => row.id === person.id ? { ...row, auth_uid: result.authUid } : row) }));
    if (result.invitationUrl) {
      if (fromForm) { removeDraft(draftKey.current); setShowModal(false); }
      setInvitation({ email: person.email, url: result.invitationUrl });
    }
    if (result.emailed) useAppStore.getState().addToast(text('أُرسلت دعوة تسجيل الدخول إلى بريد الشخص.', 'The login invitation was emailed to the person.'), 'success');
    return result.emailed === true;
  };
  const save = async (): Promise<boolean> => {
    if (operation.current || !currentActor()) return false;
    const entry = currentForm.current;
    if (!entry.name.trim() || !entry.email.trim() || !entry.profileId) { setFormError(text('أكمل الاسم والبريد ونوع الحساب.', 'Complete the name, email and account type.')); return false; }
    const ph = normalizeStaffPhone(entry.phone);
    if (!ph.ok) { setPhoneError(isAr ? ph.reason_ar : ph.reason_en); return false; }
    const email = entry.email.trim().toLowerCase();
    if (users.some((person) => person.id !== entry.id && person.email.trim().toLowerCase() === email)) {
      setFormError(text('هذا البريد مسجل في قائمة الأشخاص. أنشئ الدعوة من الشخص الموجود.', 'This email is already in People. Create an invitation from the existing person.')); return false;
    }
    const base = useAppStore.getState().users.find((person) => person.id === entry.id) ?? editing;
    // Proper names are never auto-translated. An edit changes only the language named by this form.
    const names = editing ? { name_ar: formLanguage.current === 'ar' ? entry.name.trim() : base?.name_ar ?? '', name_en: formLanguage.current === 'en' ? entry.name.trim() : base?.name_en ?? '' }
      : { name_ar: entry.name.trim(), name_en: entry.name.trim() };
    const person: User = { id: entry.id, ...names, email, auth_uid: base?.auth_uid, phone: ph.value,
      profile_id: editing && !owner ? base?.profile_id ?? editing.profile_id : entry.profileId, role_assignments: base?.role_assignments ?? [],
      is_active: base?.is_active ?? true, can_preview_profiles: entry.canPreview, created_at: base?.created_at ?? entry.createdAt, updated_at: new Date().toISOString() };
    operation.current = true; setSaving(true); setSaved(false); setFormError(''); setPhoneError(''); setAttempt((value) => value + 1);
    try {
      if (lastAcknowledged.current !== fingerprint(person)) {
        const result = saveUser(person);
        if (!result.ok) throw new UserFacingError(t(reasonToKey(result.reason)));
        if (result.persisted && !await result.persisted) throw new UserFacingError(text('لم تُحفظ بيانات الشخص. ما أدخلته ما زال هنا؛ أعد المحاولة.', 'The person was not saved. Your entry is still here; try again.'));
        if (!currentActor()) return false;
        lastAcknowledged.current = fingerprint(person);
      }
      if (!editing && entry.sendInvite && invitationServices.isAuthAvailable()) {
        const emailed = await showInvitation(person, true);
        if (!currentActor()) return false;
        if (!emailed) return true; // The ready link is the next task, in its own shared overlay.
      }
      removeDraft(draftKey.current); setSaved(true); return true;
    } catch (error) {
      setFormError(error instanceof UserFacingError ? error.message : text('لم يكتمل الحفظ أو إعداد الدعوة. بياناتك ما زالت هنا؛ أعد المحاولة.', 'Saving or preparing the invitation did not finish. Your entry is still here; try again.'));
      return false;
    } finally { operation.current = false; setSaving(false); }
  };
  const resend = async (person: User): Promise<boolean> => {
    if (operation.current || !currentActor()) return false;
    if (!invitationServices.isAuthAvailable()) { setPageError(text('المصادقة غير مهيأة في هذه البيئة.', 'Authentication is not configured in this environment.')); return false; }
    operation.current = true; setResending(person.id); setPageError(''); setPageAttempt((value) => value + 1);
    try { await showInvitation(person); if (!currentActor()) return false; retryPage.current = null; return true; }
    catch { setPageError(text('لم تُجهّز الدعوة. لم تُرسل دعوة ناجحة؛ أعد المحاولة أو تواصل مع مالك النظام.', 'The invitation was not created. Try again or contact a system owner.')); retryPage.current = () => resend(person); return false; }
    finally { operation.current = false; setResending(null); }
  };
  const setActive = async (person: User, active: boolean): Promise<boolean> => {
    if (operation.current || !currentActor()) return false;
    operation.current = true; setActionBusy(true); setActionError('');
    const currentPerson = useAppStore.getState().users.find((row) => row.id === person.id) ?? person;
    const changed = { ...currentPerson, is_active: active, updated_at: new Date().toISOString() };
    const rollback = () => { if (currentActor()) useAppStore.setState((state) => ({ users: state.users.map((row) => row.id === person.id && row.updated_at === changed.updated_at ? { ...row, is_active: person.is_active } : row) })); };
    try {
      const result = saveUser(changed);
      if (!result.ok) throw new UserFacingError(t(reasonToKey(result.reason)));
      if (result.persisted && !await result.persisted) {
        rollback();
        throw new UserFacingError(text('لم تتغير حالة الشخص. أعد المحاولة.', 'The person’s status did not change. Try again.'));
      }
      if (!currentActor()) return false;
      setDeactivating(null); return true;
    } catch (error) { rollback(); setActionError(error instanceof UserFacingError ? error.message : text('لم تتغير حالة الشخص. أعد المحاولة.', 'The person’s status did not change. Try again.')); return false; }
    finally { operation.current = false; setActionBusy(false); }
  };
  const remove = async () => {
    if (!deleting || !currentActor()) return;
    const target = deleting;
    if (!rosterRemoved.current.has(target.id)) {
      const result = deleteUser(target.id);
      if (!result.ok) throw new UserFacingError(t(reasonToKey(result.reason)));
      if (result.persisted && !await result.persisted) throw new UserFacingError(text('لم يُحذف الشخص. لم تُحذف هوية الدخول؛ أعد المحاولة.', 'The person was not removed. Their login identity was not deleted. Try again.'));
      if (!currentActor()) return;
      rosterRemoved.current.add(target.id);
    }
    if (invitationServices.isAuthAvailable()) {
      try { const result = await deleteIdentityService(target.email, target.auth_uid ?? null); if (result.error) throw new Error('refused'); }
      catch { if (currentActor()) { setPendingCleanup(target); writeDraft(cleanupKey, { id: target.id, name_ar: target.name_ar, name_en: target.name_en, email: target.email, auth_uid: target.auth_uid }, null); } throw new UserFacingError(text('حُذف الشخص من القائمة، لكن لم تُحذف هوية الدخول. إعادة المحاولة تحذف هوية الدخول فقط.', 'The person left the roster, but the login identity was not deleted. Retry removes only the login identity.')); }
    }
    if (!currentActor()) return;
    removeDraft(cleanupKey); setPendingCleanup(null); setDeleting(null);
  };
  const status = list.extras.status || 'all', search = list.search.trim().toLowerCase();
  const filtered = users.filter((person) => (status === 'all' || person.is_active === (status === 'active')) && (!search || `${person.name_ar} ${person.name_en} ${person.email} ${person.phone ?? ''}`.toLowerCase().includes(search)));
  const rows = filtered.map((person) => ({ id: person.id, name: label(person), email: person.email, person,
    profile: profiles.find((profile) => profile.id === person.profile_id), active: person.is_active }));
  const newButton = <Button icon={<Plus size={20} aria-hidden />} fullWidth={narrow} disabledReason={!profiles.length ? text('أنشئ نوع حساب أولاً.', 'Create an account type first.') : operation.current ? text('انتظر حتى ينتهي الإجراء الجاري.', 'Wait for the current action to finish.') : undefined} onClick={() => open(null)}>{text('شخص جديد', 'New person')}</Button>;
  const accountOptions = profiles.filter((profile) => owner || !profile.is_admin || editing?.profile_id === profile.id).map((profile) => ({ value: profile.id, label: isAr ? profile.label_ar : profile.label_en, disabled: saving || saved || Boolean(editing && !owner) }));
  const effectiveProfile = editing && !owner ? editing.profile_id : form.profileId;
  const profileKnown = accountOptions.some((option) => option.value === effectiveProfile);
  const closeForm = () => { if (!saving) setShowModal(false); };
  return <div className={`max-w-6xl min-w-0 space-y-4${narrow ? ' pb-[calc(72px+var(--standard-phone-action-extra,0px))]' : ''}`} dir={isAr ? 'rtl' : 'ltr'}>
    <BackToSettings />
    {!embedded ? <PageTop title={text('الأشخاص', 'People')} phone={narrow} count={users.length} subtitle={text('حسابات الفريق ومستوى وصول كل شخص.', 'Team accounts and each person’s access level.')} action={newButton} /> : !narrow && <div className="flex justify-end">{newButton}</div>}
    {narrow && <div className="standard-frame__bottom"><div className="standard-frame__phone-action">{newButton}</div></div>}
    <ListControls views={[{ key: 'all', label: text('الكل', 'All'), count: users.length }, { key: 'active', label: text('نشط', 'Active'), count: users.filter((person) => person.is_active).length }, { key: 'inactive', label: text('غير نشط', 'Inactive'), count: users.filter((person) => !person.is_active).length }]}
      activeView={status} onViewChange={(value) => list.setExtra('status', value === 'all' ? '' : value)} search={list.search} onSearchChange={list.setSearch} searchLabel={text('بحث في الأشخاص', 'Search people')}
      quickFilters={[]} activeFilters={[]} onActiveFiltersChange={() => undefined} onClearFilters={list.clear} resultCount={rows.length} />
    {pageError && <FailureBanner message={pageError} attempt={pageAttempt} onClose={() => setPageError('')} onRetry={retryPage.current ? async () => { if (!await retryPage.current!()) throw new UserFacingError(pageError); } : undefined} />}
    {pendingCleanup && !deleting && <FailureBanner message={text('لم يكتمل حذف هوية الدخول لهذا الشخص. افتح سؤال الحذف لإكمالها.', 'Login identity removal is unfinished. Open the delete question to finish it.')} attempt={1} onClose={() => setPendingCleanup(null)} retryLabel={text('فتح سؤال الحذف', 'Open delete question')} onRetry={() => setDeleting(pendingCleanup)} />}
    <div aria-busy={Boolean(resending || actionBusy)} {...(resending || actionBusy ? { inert: '' } : {})}>
      <DataList rows={rows} columns={[
        { key: 'name', label: text('الاسم', 'Name'), kind: 'text', primary: true, phone: 'title' },
        { key: 'email', label: text('البريد الإلكتروني', 'Email'), kind: 'text', phone: 'fact' },
        { key: 'profile', label: text('نوع الحساب', 'Account type'), kind: 'text', phone: 'fact', value: (row) => row.profile ? (isAr ? row.profile.label_ar : row.profile.label_en) : '—' },
        { key: 'active', label: text('الحالة', 'Status'), kind: 'status', phone: 'chip', value: (row) => ({ label: row.active ? text('نشط', 'Active') : text('غير نشط', 'Inactive'), tone: row.active ? 'sand' : 'quiet' }) },
      ]} onOpen={(row) => open(row.person)} rowActions={(row) => [
        { key: 'edit', label: text('تعديل الشخص', 'Edit person'), icon: <Pencil size={18} aria-hidden />, onClick: () => open(row.person), next: true },
        ...(row.person.id !== currentUserId ? [{ key: 'active', label: row.active ? text('إلغاء التفعيل', 'Deactivate') : text('تفعيل', 'Activate'), icon: <Power size={18} aria-hidden />, onClick: () => {
          setActionError('');
          if (row.active) setDeactivating(row.person);
          else {
            const activate = async () => { const ok = await setActive(row.person, true); if (!ok) setPageError(text('لم تتغير حالة الشخص. أعد المحاولة.', 'The person’s status did not change. Try again.')); return ok; };
            retryPage.current = activate; setPageAttempt((value) => value + 1); void activate();
          }
        } }, { key: 'delete', label: text('حذف الشخص', 'Delete person'), icon: <Trash2 size={18} aria-hidden />, onClick: () => setDeleting(row.person) }] : []),
        ...(invitationServices.isAuthAvailable() && row.active ? [{ key: 'invite', label: text('إنشاء رابط دعوة', 'Create invitation link'), icon: <LinkIcon size={18} aria-hidden />, onClick: () => { void resend(row.person); } }] : []),
      ]} total={rows.length} limit={list.limit} onLimitChange={list.setLimit} sort={list.sort} onSortChange={list.setSort} filtered={Boolean(search || status !== 'all')}
        empty={{ text: text('سيظهر أعضاء الفريق هنا بعد إضافتهم.', 'Team members will appear here after they are added.') }} />
    </div>
    <Overlay open={showModal} onClose={closeForm} title={editing ? text('تعديل الشخص', 'Edit person') : text('شخص جديد', 'New person')} closeBlocked={saving}
      closeDisabledReason={saving ? text('انتظر حتى ينتهي الحفظ.', 'Wait for saving to finish.') : undefined}
      primary={{ label: text('حفظ', 'Save'), onClick: async () => { await save(); }, busy: saving, result: saved ? 'saved' : undefined, onResultEnd: () => setShowModal(false), disabledReason: !form.name.trim() || !form.email.trim() || !profileKnown ? text('أكمل الاسم والبريد ونوع الحساب المتاح.', 'Complete the name, email and available account type.') : undefined }}
      secondary={{ label: text('إلغاء', 'Cancel'), onClick: closeForm, disabledReason: saving ? text('انتظر حتى ينتهي الحفظ.', 'Wait for saving to finish.') : undefined }}>
      <div className="grid gap-4">
        {formError && <FailureBanner message={formError} attempt={attempt} onClose={() => setFormError('')} onRetry={async () => { if (!await save()) throw new UserFacingError(formError); }} />}
        <TextField label={`${text('الاسم', 'Name')} (${formLanguage.current === 'ar' ? text('العربية', 'Arabic') : text('الإنجليزية', 'English')})`} value={form.name} onChange={(name) => patch({ name })} required disabled={saving || saved} dir={formLanguage.current === 'ar' ? 'rtl' : 'ltr'} inputRef={(node) => node?.setAttribute('data-overlay-initial-focus', '')} />
        <TextField label={text('البريد الإلكتروني', 'Email')} value={form.email} onChange={(email) => patch({ email })} required type="email" dir="ltr" disabled={saving || saved} />
        <PhoneField label={text('رقم الجوال', 'Mobile number')} value={form.phone} onChange={(phone) => { patch({ phone }); setPhoneError(''); }} error={phoneError || undefined} disabled={saving || saved} />
        {accountOptions.length <= 7 ? <ChoiceButtons label={text('نوع الحساب', 'Account type')} value={effectiveProfile} options={accountOptions} onChange={(profileId) => patch({ profileId })} />
          : <SearchPicker label={text('نوع الحساب', 'Account type')} options={accountOptions} value={effectiveProfile} disabled={saving || saved || Boolean(editing && !owner)} onChange={(profileId) => patch({ profileId })} noRecent />}
        {editing && !owner && <p className="text-sm text-(--standard-earth)">{text('يغيّر مالك النظام نوع الحساب؛ تبقى بيانات الوصول كما هي.', 'A system owner changes the account type; access remains as it is.')}</p>}
        {!profileKnown && <p className="text-base text-(--standard-earth)">{text('نوع الحساب السابق غير متاح. اختر نوعاً متاحاً للحفظ.', 'The previous account type is unavailable. Choose an available type before saving.')}</p>}
        {!editing && invitationServices.isAuthAvailable() && <Tick className="w-full [&_.standard-tick__description]:whitespace-normal [&_.standard-tick__description]:overflow-visible" label={text('إنشاء رابط دعوة', 'Create invitation link')} description={text('بعد الحفظ يظهر رابط لتنسخه وتشاركه مع الشخص.', 'After saving, a link is ready to copy and share with the person.')} checked={form.sendInvite} onChange={(sendInvite) => patch({ sendInvite })} disabled={saving || saved} />}
        <Tick className="w-full [&_.standard-tick__description]:whitespace-normal [&_.standard-tick__description]:overflow-visible" label={text('السماح بمعاينة الملفات الشخصية', 'Allow profile preview')} description={text('معاينة واجهة التطبيق بصلاحيات ملف آخر؛ لا تتغير صلاحيات البيانات الفعلية.', 'Preview the interface as another profile; real data access is unchanged.')} checked={form.canPreview} onChange={(canPreview) => patch({ canPreview })} disabled={saving || saved} />
        <p className="text-base text-(--standard-earth)">{text('الأدوار والصلاحيات تُحدد لكل مساحة عمل من تبويب «مساحات العمل».', 'Roles and permissions are set per workspace in the Workspaces tab.')}</p>
      </div>
    </Overlay>
    {invitation && <InvitationLinkModal key={invitation.url} invitation={invitation} isAr={isAr} onClose={() => { setInvitation(null); window.setTimeout(() => returnFocus.current?.isConnected && returnFocus.current.focus(), 0); }} />}
    <ConfirmAction open={Boolean(deleting)} onClose={() => setDeleting(null)} title={text('حذف الشخص', 'Delete person')} consequence={text('يُحذف الشخص وهوية دخوله نهائياً. لا يمكن التراجع. إذا نجحت خطوة فقط، تعيد المحاولة الخطوة المتبقية.', 'The person and login identity are permanently removed. This cannot be undone. A retry completes only an unfinished step.')} typeToConfirm={deleting ? label(deleting) : undefined} actionLabel={text('حذف الشخص وهوية دخوله', 'Delete person and login identity')} onConfirm={remove} />
    <Overlay open={Boolean(deactivating)} onClose={() => { if (!actionBusy) setDeactivating(null); }} title={deactivating?.is_active ? text('إلغاء تفعيل الشخص', 'Deactivate person') : text('تفعيل الشخص', 'Activate person')} closeBlocked={actionBusy}
      primary={{ label: deactivating?.is_active ? text('إلغاء التفعيل', 'Deactivate') : text('تفعيل', 'Activate'), onClick: async () => { if (deactivating) await setActive(deactivating, !deactivating.is_active); }, busy: actionBusy }} secondary={{ label: text('إلغاء', 'Cancel'), onClick: () => setDeactivating(null), disabledReason: actionBusy ? text('انتظر حتى ينتهي الإجراء.', 'Wait for the action to finish.') : undefined }}>
      <p className="text-lg">{deactivating && label(deactivating)}</p><p className="mt-3 text-lg">{text('تبقى السجلات والأدوار السابقة محفوظة؛ تتغيّر حالة الحساب فقط.', 'Existing records and roles remain; only the account’s active status changes.')}</p>
      {actionError && <FailureBanner message={actionError} attempt={1} onClose={() => setActionError('')} onRetry={async () => { if (deactivating && !await setActive(deactivating, !deactivating.is_active)) throw new UserFacingError(actionError); }} />}
    </Overlay>
  </div>;
}

/** Changing the signed-in person also discards in-memory editor and partial cleanup state. */
export default function UsersPage(props: Parameters<typeof UsersEditor>[0] = {}) {
  const uid = useAppStore((state) => state.authUid), person = useAppStore((state) => state.currentUserId);
  return <UsersEditor key={`${uid ?? ''}/${person ?? ''}`} {...props} />;
}
