import { Fragment, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { ownQueuedWriteCount, saveQueuedWritesNow, useAppStore } from '@/stores/appStore';
import { isAuthAvailable } from '@/lib/auth';
import WhatsAppOwnerBell from '@/components/WhatsAppOwnerBell';
import WhatsAppLineNotices from '@/components/WhatsAppLineNotices';
import AiBillingNotices from '@/components/AiBillingNotices';
import BillingNotices from '@/components/billing/BillingNotices';
import WalletBadge from '@/components/billing/WalletBadge';
import CallingHealthBanner from '@/components/CallingHealthBanner';
// Each new workspace names its own title in its slot file (docs/shared-groundwork.md).
import { PROCUREMENT_HEADER } from '@/lib/procurement/navigation';
import { FINANCE_HEADER } from '@/lib/finance/navigation';
import { LEGAL_HEADER } from '@/lib/legal/navigation';
import { HR_HEADER } from '@/lib/hr/navigation';
import { BROKERS_HEADER } from '@/lib/brokers/navigation';
import { WHATSAPP_HEADER } from '@/lib/whatsapp/navigation';
import { Languages, Menu, User, LogOut, Loader2, Eye, X } from 'lucide-react';
import { backIcon } from '@/components/ui/standard/icons';
import { Overlay } from '@/components/ui/standard/Overlay';
import { arabicCount, CHANGES } from '@/lib/arabicCount';
import { useShellBarHeight } from './shellBarHeight';
import { useSectionPlacement } from './sectionPlacement';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useReturnTarget } from '@/lib/navigation/useReturnTarget';
import { PROJECTS_INVENTORY, clientPageKind, placeName, shellPlace, useOpenShellPage, useSectionNames, useShellBar, type PlaceContext } from './shellTrail';
import '@/components/ui/standard/tokens.css';
import './shell.css';

const WORKSPACE_HEADERS = [PROCUREMENT_HEADER, FINANCE_HEADER, LEGAL_HEADER, HR_HEADER, BROKERS_HEADER, WHATSAPP_HEADER];

interface HeaderProps {
  onMenuClick?: () => void;
  /** Hide the bar on phones (an open conversation owns the whole screen and
   *  has its own back arrow). Desktop always shows it. */
  hideOnPhone?: boolean;
  /** Whether sign-in is on; the app's own setting by default (the shell preview turns it on with no network). */
  authAvailable?: boolean;
}

export default function Header({ onMenuClick, hideOnPhone = false, authAvailable }: HeaderProps = {}) {
  const { t } = useTranslation();
  // Narrow selectors: the Header is ALWAYS mounted; a whole-store
  // `useAppStore()` re-rendered it on every store write app-wide. (2026-08
  // perf audit, Symptom B1.)
  const language = useAppStore((s) => s.language);
  const setLanguage = useAppStore((s) => s.setLanguage);
  const models = useAppStore((s) => s.models);
  const users = useAppStore((s) => s.users);
  const profiles = useAppStore((s) => s.profiles);
  const currentUserId = useAppStore((s) => s.currentUserId);
  const setCurrentUser = useAppStore((s) => s.setCurrentUser);
  const previewProfileId = useAppStore((s) => s.previewProfileId);
  const setPreviewProfile = useAppStore((s) => s.setPreviewProfile);
  const authEmail = useAppStore((s) => s.authEmail);
  const signOutAndClear = useAppStore((s) => s.signOutAndClear);
  const addToast = useAppStore((s) => s.addToast);
  const location = useLocation();
  const params = useParams();
  const navigate = useNavigate();
  const isAr = language === 'ar';
  const [signingOut, setSigningOut] = useState(false);
  const narrow = useNarrowScreen();

  const authOn = authAvailable ?? isAuthAvailable();
  const currentUser = users.find((u) => u.id === currentUserId) ?? null;
  const displayName = currentUser
    ? (isAr ? currentUser.name_ar : currentUser.name_en)
    : (authEmail ?? (isAr ? 'بدون صلاحية' : 'No access'));

  // ── Profile preview ("view app as") ─────────────────────────────────
  // Gated on the REAL user's explicit grant — never on the previewed
  // profile — so the switcher and exit control stay reachable while a
  // restricted profile is being previewed.
  const canPreview = currentUser?.can_preview_profiles === true;
  const realProfile = currentUser ? profiles.find((p) => p.id === currentUser.profile_id) ?? null : null;
  const previewProfile =
    canPreview && previewProfileId ? profiles.find((p) => p.id === previewProfileId) ?? null : null;
  // Non-admin grantees can't preview an admin profile — the server would
  // reject everything anyway (RLS runs as the real user); hiding the
  // option avoids a broken half-admin UI.
  const previewOptions = profiles.filter(
    (p) => p.id !== currentUser?.profile_id && (realProfile?.is_admin === true || !p.is_admin),
  );

  const toggleLanguage = (): void => {
    const newLang = language === 'ar' ? 'en' : 'ar';
    setLanguage(newLang);
    void import('@/lib/i18n').then((mod) => {
      void mod.default.changeLanguage(newLang);
    });
  };

  // BW-S7-4: signing out forgets this person's changes still waiting on the device, so it asks first.
  const shellBarRef = useShellBarHeight();
  const setToolsHost = useSectionPlacement((s) => s.setToolsHost);
  const [unsavedOnSignOut, setUnsavedOnSignOut] = useState(0);
  const [savingQueued, setSavingQueued] = useState(false);
  const handleSignOut = async (): Promise<void> => {
    const waiting = ownQueuedWriteCount();
    if (waiting > 0) { setAccountOpen(false); setUnsavedOnSignOut(waiting); return; }
    await signOutNow();
  };
  const waitForQueued = async (): Promise<void> => {
    setSavingQueued(true);
    const left = await saveQueuedWritesNow();
    setSavingQueued(false);
    setUnsavedOnSignOut(left);
    if (left === 0) addToast(isAr ? 'حُفظت كل التغييرات. يمكنك تسجيل الخروج الآن.' : 'Every change is saved. You can sign out now.', 'success');
  };
  const signOutNow = async (): Promise<void> => {
    setUnsavedOnSignOut(0);
    setSigningOut(true);
    await signOutAndClear();
    // The RequireAuth gate will redirect to /login as soon as authEmail
    // becomes null, so no explicit navigate() is required here.
    setSigningOut(false);
  };

  const unsavedQuestion = (
    <Overlay
      open={unsavedOnSignOut > 0}
      onClose={() => setUnsavedOnSignOut(0)}
      title={isAr ? `لديك ${arabicCount(unsavedOnSignOut, CHANGES)} لم ${unsavedOnSignOut === 1 ? 'يُحفظ' : 'تُحفظ'} بعد` : `You have ${unsavedOnSignOut} unsaved ${unsavedOnSignOut === 1 ? 'change' : 'changes'}`}
      primary={{ label: isAr ? 'انتظر حتى تُحفظ' : 'Wait until they are saved', busy: savingQueued, onClick: () => { void waitForQueued(); } }}
      secondary={{ label: isAr ? 'خروج وحذفها' : 'Sign out and discard them', onClick: () => { void signOutNow(); } }}
    >
      <p className="standard-field__hint">{isAr
        ? 'هذه التغييرات محفوظة على هذا الجهاز فقط وتنتظر الاتصال بالخادم. إن خرجت الآن تُحذف ولن تصل.'
        : 'These changes are only on this device, waiting for the server. If you sign out now they are deleted and never arrive.'}</p>
    </Overlay>
  );

  const getPageTitle = (): string => {
    const path = location.pathname;

    if (path === '/') return t('nav.home');
    if (path.startsWith('/builder')) return t('builder.title');
    if (path.startsWith('/workflow')) return t('workflow.title');
    if (path === '/settings') return isAr ? 'الإعدادات' : 'Settings';
    if (path.startsWith('/settings/translations')) return isAr ? 'إعدادات الترجمة' : 'Translation Settings';
    if (path.startsWith('/settings/team')) return isAr ? 'الفريق والصلاحيات' : 'Team & Access';
    if (path.startsWith('/settings/profiles')) return isAr ? 'مستوى الوصول' : 'Access level';
    if (path.startsWith('/settings/roles')) return isAr ? 'وظيفة المبيعات' : 'Sales job';
    if (path.startsWith('/settings/whatsapp')) return isAr ? 'واتساب' : 'WhatsApp';
    if (path.startsWith('/settings/calling')) return isAr ? 'الاتصال' : 'Calling';
    if (path.startsWith('/settings/health')) return isAr ? 'حالة النظام' : 'Company health';
    // Any other Settings page is under Settings, never "Home".
    if (path.startsWith('/settings/')) return isAr ? 'الإعدادات' : 'Settings';
    if (path === '/m' || path.startsWith('/m/')) return isAr ? 'التسويق' : 'Marketing';
    if (path === '/sales-workspace' || path.startsWith('/sales-workspace/')) return isAr ? 'المبيعات' : 'Sales';
    if (path === '/property-management' || path.startsWith('/property-management/')) return isAr ? 'إدارة الأملاك' : 'Property management';
    if (path === '/property-portal') return isAr ? 'بوابتي' : 'My portal';
    // UI-SI-15: Projects & Inventory is named, never "Home".
    if (path === PROJECTS_INVENTORY.route || path.startsWith(`${PROJECTS_INVENTORY.route}/`)) return isAr ? PROJECTS_INVENTORY.ar : PROJECTS_INVENTORY.en;
    for (const h of WORKSPACE_HEADERS) {
      if (path === h.route || path.startsWith(`${h.route}/`)) return isAr ? h.ar : h.en;
    }

    if (path.startsWith('/model/')) {
      const modelName = params.modelName ?? path.split('/')[2];
      const model = models.find((m) => m.name === modelName);
      if (model) {
        // A conversation is not a record being edited — the chat header under
        // this bar already names the person, so the bar just says «المحادثات».
        if (model.name === 'chats') return isAr ? model.label_ar : model.label_en;
        // A page not on the frame yet (a chat template) is named by its model, never «تعديل السجل — …» (DF-BW-2).
        if (path.endsWith('/new')) return isAr ? `إضافة إلى ${model.label_ar}` : `Add to ${model.label_en}`;
        return isAr ? model.label_ar : model.label_en;
      }
    }

    return t('nav.home');
  };

  // ── Profile-preview banner ── always visible while previewing, so the
  // user can never get "stuck" inside a restricted profile (the exit
  // button doesn't depend on any previewed permission).
  const previewBanner = previewProfile && (
    <div className="flex items-center justify-between gap-3 px-4 md:px-8 py-2 bg-gold/25 border-y border-gold/40">
      <span className="flex items-center gap-2 text-sm text-chocolate min-w-0">
        <Eye size={15} aria-hidden="true" className="text-terracotta shrink-0" />
        <span>
          {isAr ? (
            <>وضع المعاينة: أنت ترى التطبيق بصلاحيات «<b>{previewProfile.label_ar}</b>» — العرض فقط، وتبقى صلاحيات البيانات الفعلية كما هي.</>
          ) : (
            <>Preview mode: you are viewing the app as “<b>{previewProfile.label_en}</b>” — UI only; your real data access is unchanged.</>
          )}
        </span>
      </span>
      <button
        type="button"
        onClick={() => setPreviewProfile(null)}
        className="flex items-center gap-1 min-h-11 md:min-h-10 text-sm font-bold text-terracotta hover:text-chocolate shrink-0"
      >
        <X size={14} aria-hidden="true" />
        {isAr ? 'إنهاء المعاينة' : 'Exit preview'}
      </button>
    </div>
  );

  // ── Where the person is (shellTrail.ts) ─────────────────────────────
  // Routes on the standard frame draw their own page title, so the bar shows
  // the breadcrumb there (F2, B2.4) and never a second h1; every other route
  // keeps its title here until its screen moves to the standard.
  const lang = isAr ? 'ar' : 'en';
  const sectionNames = useSectionNames(lang);
  // The open page's own name and back, when it registered them (useShellPage): a record, a follow-up.
  const openPage = useOpenShellPage(location.pathname);
  const placeContext: PlaceContext = {
    modelLabel: (name) => {
      const model = models.find((m) => m.name === name);
      return model ? (isAr ? model.label_ar : model.label_en) : null;
    },
    pageName: openPage?.name,
    recordForm: openPage?.recordForm,
    // A client page is named by the client (D1-BW-3). Read when needed: the bar does not follow every record write.
    recordName: (name, id) => {
      const state = useAppStore.getState?.();
      const model = state?.models.find((m) => m.name === name);
      const row = model ? state?.records[model.id]?.find((r) => r.id === id) : undefined;
      const value = row?.data?.client_name ?? row?.data?.name ?? row?.data?.title;
      return typeof value === 'string' && value.trim() ? value.trim() : null;
    },
  };
  const place = shellPlace(location.pathname, lang, sectionNames, placeContext);
  // The bar frames this path and carries its back and breadcrumb, so the page draws neither (DB-UI-2, DB-UI-3); where
  // it keeps its old title, the page keeps its own (D1-BW-1).
  useShellBar(place ? location.pathname : null);
  // A record page's back goes where its own Back goes (useReturnTarget for its
  // model, or the page's own back with its guards), named for that page (F3, F5).
  const pathParts = location.pathname.split('/').filter(Boolean);
  const backTarget = useReturnTarget(pathParts[0] === 'model' && pathParts[1] ? pathParts[1] : 'clients');
  const backTo = openPage?.back ?? { href: backTarget, name: undefined, go: () => navigate(backTarget) };
  const backPlace = backTo.name ?? placeName(backTo.href, lang, sectionNames, placeContext);
  // Named for where it goes; plain «رجوع» when that page has no name here (never «رجوع إلى رجوع»).
  const back = {
    ...backTo,
    name: backPlace ?? (isAr ? 'رجوع' : 'Back'),
    label: backPlace ? (isAr ? `رجوع إلى ${backPlace}` : `Back to ${backPlace}`) : (isAr ? 'رجوع' : 'Back'),
  };
  /** A link in the bar leaves the page through the page's own guard (unsaved changes), when it has one. */
  const leaveTo = (href: string) => {
    if (openPage?.leave) openPage.leave(() => navigate(href));
    else navigate(href);
  };
  const Back = backIcon(isAr ? 'rtl' : 'ltr');
  // D1-BW-3: on a computer the breadcrumb leads to the trail's parent; when the page's back goes somewhere else (a
  // client page, a project), the bar also shows that back, as the phone bar does.
  const trailParent = place?.record ? [...place.trail].reverse().find((crumb) => crumb.href)?.href : undefined;
  const pathOf = (href: string) => (href.split(/[?#]/)[0] || '/').replace(/(.)\/+$/, '$1');
  // DF-RV-1: the client page draws its own «رجوع» on a computer (ClientDetailPage), so the bar adds none there.
  const pageHasOwnBack = clientPageKind(location.pathname) === 'record';
  const backElsewhere = Boolean(place?.record) && !pageHasOwnBack && (!trailParent || pathOf(back.href) !== pathOf(trailParent));
  // DF-BW-1: when the page's back goes to the trail's parent, that crumb goes exactly where back goes, query included
  // (My Work's lane «?work-view=all», a list's search), and through the page's own back.
  const trail = (place?.trail ?? []).map((crumb) => (place?.record && crumb.href && crumb.href === trailParent && pathOf(crumb.href) === pathOf(back.href)
    ? { ...crumb, href: back.href, back: true }
    : { ...crumb, back: false }));
  /**
   * The bar's back. On a phone it is named for where it goes (F3). On a computer it sits beside the breadcrumb, so it
   * shows the arrow and the short «رجوع» and keeps the full «رجوع إلى <place>» in its accessible name and tooltip: the
   * row stays one line with wide fonts too (CI's Linux, a person's own fonts).
   */
  const backLink = (computer: boolean) => (
    <a
      className="shell-bar__back"
      href={back.href}
      aria-label={back.label}
      title={computer ? back.label : undefined}
      onClick={(event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        back.go();
      }}
    >
      <Back aria-hidden="true" />
      <span>{computer ? (isAr ? 'رجوع' : 'Back') : back.name}</span>
    </a>
  );
  const [accountOpen, setAccountOpen] = useState(false);
  useEffect(() => { setAccountOpen(false); }, [location.pathname]);

  // The first choice is the person's own access, worded apart from the "My profile" row (SHELL-R1-02).
  const ownAccessLabel = isAr ? 'صلاحياتي' : 'My own access';
  const OWN_ACCESS = '__own__';
  /* Phone: the standard picker in the account sheet, never a browser dropdown (P4, SHELL-R1-02). Access levels are not
     remembered as recent choices. */
  const previewPicker = canPreview && previewOptions.length > 0 && (
    <SearchPicker
      label={isAr ? 'معاينة التطبيق بصلاحيات ملف شخصي آخر' : 'Preview the app as another profile'}
      options={[
        { value: OWN_ACCESS, label: ownAccessLabel },
        ...previewOptions.map((p) => ({ value: p.id, label: isAr ? p.label_ar : p.label_en })),
      ]}
      value={previewProfileId ?? OWN_ACCESS}
      onChange={(value) => setPreviewProfile(value === OWN_ACCESS ? null : value)}
      noRecent
    />
  );
  const previewSwitcher = !narrow && canPreview && previewOptions.length > 0 && (
    <select
      value={previewProfileId ?? ''}
      onChange={(e) => setPreviewProfile(e.target.value || null)}
      className={narrow ? '' : 'bg-transparent border-0 text-sm font-bold text-charcoal focus:ring-0 focus:outline-hidden cursor-pointer pe-5 appearance-none max-w-38 truncate'}
      style={narrow ? undefined : { backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 24 24' fill='none' stroke='%234A4E54' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")", backgroundRepeat: 'no-repeat', backgroundPosition: isAr ? '4px center' : 'calc(100% - 4px) center' }}
      aria-label={isAr ? 'معاينة كملف شخصي' : 'Preview as profile'}
    >
      <option value="">{ownAccessLabel}</option>
      {previewOptions.map((p) => (
        <option key={p.id} value={p.id}>
          {isAr ? p.label_ar : p.label_en}
        </option>
      ))}
    </select>
  );

  /* Dev / local mode: the user switcher stays for testing. */
  const devUserSwitcher = !authOn && users.length > 0 && (
    <select
      value={currentUserId ?? users[0]?.id ?? ''}
      onChange={(e) => {
        if (e.target.value) setCurrentUser(e.target.value);
      }}
      aria-label={isAr ? 'المستخدم' : 'User'}
      className={narrow ? '' : 'bg-transparent border-0 text-sm font-bold text-charcoal focus:ring-0 focus:outline-hidden cursor-pointer pe-5 appearance-none'}
      style={narrow ? undefined : { backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 24 24' fill='none' stroke='%234A4E54' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")", backgroundRepeat: 'no-repeat', backgroundPosition: isAr ? '4px center' : 'calc(100% - 4px) center' }}
    >
      {users.map((u) => (
        <option key={u.id} value={u.id}>
          {isAr ? u.name_ar : u.name_en}
        </option>
      ))}
    </select>
  );

  const signOutLabel = isAr ? 'تسجيل الخروج' : 'Sign out';
  const languageLabel = language === 'ar' ? 'English' : 'العربية';

  /* The notices other features raise; each renders nothing while it has nothing to say. */
  const notices = (
    <>
      {/* ── A dead WhatsApp line, for the people chosen in Settings ── */}
      <WhatsAppLineNotices />
      {/* ── AI ceiling, paused features and invoices, for the people AI alerts reach ── */}
      <AiBillingNotices />
      <BillingNotices />
      <WalletBadge />
    </>
  );

  const title = (
    <h1 className="shell-bar__name">{getPageTitle()}</h1>
  );

  const breadcrumb = place && (
    <nav className="shell-bar__breadcrumb" aria-label={isAr ? 'المسار' : 'Breadcrumb'}>
      <ol>
        {trail.map((crumb, index) => (
          <Fragment key={`${crumb.label}-${index}`}>
            {index > 0 && <li aria-hidden="true">·</li>}
            <li>
              {crumb.href
                ? <a href={crumb.href} onClick={(event) => {
                  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                  event.preventDefault();
                  if (crumb.back) back.go();
                  else leaveTo(crumb.href!);
                }}>{crumb.label}</a>
                : <span aria-current="page" title={crumb.label}>{crumb.label}</span>}
            </li>
          </Fragment>
        ))}
      </ol>
    </nav>
  );

  if (narrow) {
    // F3: 56 px, back on a record page or the menu elsewhere, and two icons:
    // clients waiting and the account sheet (account, preview, language, sign out).
    // P13: the bar is one row of 56 px. The notices other features raise (a dead WhatsApp line, AI or wallet notices)
    // are icons on a phone and sit in that row before the two icons, only while they have something to say; a strip
    // of their own under the bar made it a second row (owner coordinator, 8 Dec 2026).
    return (
      <header ref={hideOnPhone ? undefined : shellBarRef} className={`shell-bar shell-bar--phone safe-top sticky top-0 z-30 bg-cream-light/80 backdrop-blur-md ${hideOnPhone ? 'hidden' : ''}`} dir={isAr ? 'rtl' : 'ltr'}>
        <div className="shell-bar__row">
          <div className="shell-bar__start">
            {place?.record ? backLink(false) : (
              <>
                {onMenuClick && (
                  <button type="button" onClick={onMenuClick} className="shell-bar__icon" aria-label={isAr ? 'فتح القائمة' : 'Open menu'}>
                    <Menu aria-hidden="true" />
                  </button>
                )}
                {place ? <p className="shell-bar__name">{place.name}</p> : title}
              </>
            )}
          </div>
          <div className="shell-bar__tools">
            {notices}
            {/* ── Clients-waiting bell (owner WhatsApp inbox) ── */}
            <WhatsAppOwnerBell />
            <button
              type="button"
              className="shell-bar__icon"
              aria-haspopup="dialog"
              aria-expanded={accountOpen}
              aria-label={isAr ? 'الحساب واللغة' : 'Account and language'}
              onClick={() => setAccountOpen(true)}
            >
              {previewProfile ? <Eye aria-hidden="true" /> : <User aria-hidden="true" />}
            </button>
          </div>
        </div>
        <Overlay open={accountOpen} onClose={() => setAccountOpen(false)} title={isAr ? 'الحساب' : 'Account'} phonePresentation="sheet">
          <div className="shell-account" dir={isAr ? 'rtl' : 'ltr'}>
            <p className="shell-account__who">{displayName}</p>
            {/* A record page's bar carries back, not the menu (F3); the menu stays one step away here (BW-SH-2). */}
            {place?.record && onMenuClick && (
              <button type="button" className="shell-account__item" onClick={() => { setAccountOpen(false); onMenuClick(); }}>
                <Menu aria-hidden="true" />
                <span>{isAr ? 'القائمة' : 'Menu'}</span>
              </button>
            )}
            {authOn && authEmail && (
              <button type="button" className="shell-account__item" onClick={() => { setAccountOpen(false); navigate('/profile'); }}>
                <User aria-hidden="true" />
                <span>{isAr ? 'ملفي الشخصي' : 'My profile'}</span>
              </button>
            )}
            {devUserSwitcher && <label className="shell-account__preview"><span>{isAr ? 'المستخدم' : 'User'}</span>{devUserSwitcher}</label>}
            {previewPicker && <div className="shell-account__picker">{previewPicker}</div>}
            <button type="button" className="shell-account__item" lang={language === 'ar' ? 'en' : 'ar'} onClick={toggleLanguage}>
              <Languages aria-hidden="true" />
              <span>{languageLabel}</span>
            </button>
            {authOn && authEmail && (
              <button type="button" className="shell-account__item" disabled={signingOut} onClick={() => void handleSignOut()}>
                {signingOut ? <Loader2 aria-hidden="true" className="animate-spin" /> : <LogOut aria-hidden="true" />}
                <span>{signOutLabel}</span>
              </button>
            )}
          </div>
        </Overlay>
        <CallingHealthBanner />
        {previewBanner}
        {unsavedQuestion}
      </header>
    );
  }

  return (
    // `safe-top` keeps the header's contents clear of the notch when the app
    // runs standalone from the Home Screen; the translucent background still
    // extends up behind the status bar. Inert in a normal browser tab.
    <header ref={shellBarRef} className="shell-bar shell-bar--computer safe-top sticky top-0 z-30 bg-cream-light/80 backdrop-blur-md" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="shell-bar__row">
        <div className="shell-bar__start">
          {place && backElsewhere && backLink(true)}
          {place ? breadcrumb : title}
        </div>
        <div className="shell-bar__tools">
          {/* The open workspace's tools (Sales: «أدوات») while its sections are in the side menu (WorkspaceFrame.tsx). */}
          <div className="shell-bar__workspace-tools" ref={setToolsHost} />

          {/* ── Profile preview switcher (explicit per-user grant only) ── */}
          {previewSwitcher && (
            <div
              className={`shell-bar__preview flex items-center gap-1.5 pill ${previewProfile ? 'bg-gold/20 ring-1 ring-gold/50' : ''}`}
              title={`${isAr ? 'معاينة التطبيق بصلاحيات ملف شخصي آخر' : 'Preview the app as another profile'}${previewProfile ? `: ${isAr ? previewProfile.label_ar : previewProfile.label_en}` : ''}`}
            >
              <Eye size={14} aria-hidden="true" className={previewProfile ? 'text-terracotta' : 'text-charcoal/40'} />
              {previewSwitcher}
            </div>
          )}

          {/* ── Current user: with sign-in, a pill to /profile ── */}
          {authOn && authEmail && (
            <button
              type="button"
              onClick={() => navigate('/profile')}
              className="flex items-center justify-center gap-2 pill hover:bg-white/80 transition-colors"
              title={displayName === authEmail ? authEmail : `${displayName} · ${authEmail}`}
              aria-label={displayName}
            >
              <User size={14} aria-hidden="true" className="text-charcoal/40" />
              <span className="shell-bar__who text-sm font-bold text-charcoal">{displayName}</span>
            </button>
          )}
          {devUserSwitcher && (
            <div className="flex items-center gap-2 pill">
              <User size={14} aria-hidden="true" className="text-charcoal/40" />
              {devUserSwitcher}
            </div>
          )}

          {/* ── Sign out (only when auth is available and signed in) ─ */}
          {authOn && authEmail && (
            <button
              type="button"
              onClick={() => void handleSignOut()}
              disabled={signingOut}
              className="pill justify-center hover:bg-white/60 transition-colors disabled:opacity-40"
              title={signOutLabel}
              aria-label={signOutLabel}
            >
              {signingOut ? <Loader2 size={15} aria-hidden="true" className="animate-spin" /> : <LogOut size={15} aria-hidden="true" />}
            </button>
          )}

          {notices}

          {/* ── Clients-waiting bell (owner WhatsApp inbox) ───────── */}
          <WhatsAppOwnerBell />

          {/* ── Language toggle ───────────────────────────────────── */}
          <button type="button" onClick={toggleLanguage} className="shell-bar__language pill justify-center" aria-label={languageLabel}>
            <Languages size={15} aria-hidden="true" />
            {language === 'ar' ? 'EN' : 'AR'}
          </button>
        </div>
      </div>

      <CallingHealthBanner />

      {previewBanner}
      {unsavedQuestion}
    </header>
  );
}
