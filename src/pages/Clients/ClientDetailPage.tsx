import '@/pages/Sales/sales.css';
import './ClientDetailPage.css';
import './clientRecord.css';
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams, useLocation, useNavigate } from 'react-router-dom';
import { Archive, ArchiveRestore, Calculator, Compass, KeyRound, MapPin, UserRoundCog } from 'lucide-react';
import { RouteToLeasingOverlay, routeToLeasingLabel, useCanRouteToLeasing } from '@/components/units/RouteToLeasing';
import { useAppStore } from '@/stores/appStore';
import { useCanAccessPage, useCanViewRecord, useCanEditRecord, usePermission } from '@/hooks/usePermission';
import { phoneFieldSlugs } from '@/lib/haberchat/normalize';
import { useHas } from '@/lib/access/useAccess';
import { telUrl } from '@/lib/phone';
import { serviceOn } from '@/lib/services';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { phone as formatPhone } from '@/components/ui/standard/format';
import { backIcon, icons } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { PageTop, type PageTag } from '@/components/ui/standard/PageTop';
import { RecordLayout } from '@/components/ui/standard/RecordLayout';
import { RecordContactBar, type RecordContactBarProps } from '@/components/ui/standard/RecordContactBar';
import { useNarrowPage, useNarrowScreen } from '@/components/ui/standard/responsive';
import { StageBar } from '@/components/ui/standard/StageBar';
import { ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { UserFacingError } from '@/components/ui/standard/UserFacingError';
import { cancelledOnRetire, RETIRE_TEXT, retireFailureText } from './lib/retire';
import type { AppRecord, SaveResult } from '@/types';
import { Tabs } from '@/components/ui/standard/Tabs';
import { useUndoableAction } from '@/components/ui/standard/useUndoableAction';
import { useBackWithState } from '@/components/ui/standard/useBackWithState';
import { useShellPage } from '@/components/layout/shellTrail';
import { FROM_CLIENT_PAGE, fromClientPage } from './lib/clientPageReturn';
// The generic form (?generic=1) is ~550 KB; the client workspace rarely opens it.
const RecordFormPage = lazy(() => import('@/pages/Records/RecordFormPage'));
import RecordFormModal from '@/pages/Records/components/RecordFormModal';
import { ChangeOwnerWindow } from '@/pages/Sales/ownerMove/ChangeOwnerWindow';
import QuickVisitModal from '@/pages/Followups/components/QuickVisitModal';
import QuickFollowupModal from '@/pages/Followups/components/QuickFollowupModal';
import { resolveClientView, isGenericMode, allFields, nonEmptyString, type ClientViewCtx } from './lib/clientView';
import { profileDestination, type ProfileTabKey } from './lib/profileNavigation';
import { getEntityFieldText, useRecordTranslationVersion } from '@/lib/recordTranslation/store';
import { useClientWhatsApp } from './lib/useClientWhatsApp';
import { OutcomeRequestLine } from './components/outcome/OutcomeRequestLine';
import RetireWindow from './components/retire/RetireWindow';
import OverviewTab, { LatestActivity } from './components/tabs/OverviewTab';
import ProfileTab from './components/tabs/ProfileTab';
import ActivityTab from './components/tabs/ActivityTab';
import LinkedRecordsTab from './components/tabs/LinkedRecordsTab';
import { useReturnTarget } from '@/lib/navigation/useReturnTarget';

type ClientTabKey = 'overview' | ProfileTabKey;
/**
 * Narrower than this (px), the page cannot hold the client and the side column, so it takes the squeezed layout: one
 * column, back and «الأدوات» in a small row, the contact buttons pinned in MAIN. It is the record layout's own two-column
 * limit (RecordLayout.css, 900), so no page width is left with one column and the contact buttons at the bottom (RV-CR-1).
 */
const SIDE_COLUMN_WIDTH = 900;
/** The phone contact bar's height (Frame.css .standard-contact-bar--bar), kept clear for the undo bar. */
// Kept here for its callers; the rule lives with the retire words (lib/retire.ts).
export { cancelledOnRetire };

const PHONE_CONTACT_BAR = 64;

const TEXT = {
  ar: {
    ...RETIRE_TEXT.ar,
    tabs: 'أقسام ملف العميل',
    overview: 'نظرة عامة',
    profile: 'ملف العميل',
    activity: 'النشاط',
    linked: 'السجلات المرتبطة',
    back: 'رجوع',
    backToWorkspace: 'العودة إلى ملف العميل',
    unnamed: 'عميل بدون اسم',
    noConsultant: 'بدون مستشار',
    retired: 'متقاعد',
    tools: 'الأدوات',
    toolsTitle: 'أدوات العميل',
    contact: 'التواصل مع العميل',
    stage: 'مرحلة العميل',
    nextFollowup: 'المتابعة التالية',
    noFollowup: 'لا توجد متابعة مفتوحة.',
    financing: 'حاسبة التمويل',
    findProjects: 'الباحث عن المشاريع',
    visit: 'تسجيل زيارة',
    visitRetired: 'العميل متقاعد: أعده بـ«إعادة تنشيط» أولاً، ثم سجّل الزيارة.',
    followupRetired: 'العميل متقاعد: أعده بـ«إعادة تنشيط» أولاً، ثم أضف المتابعة.',
    appointmentRetired: 'العميل متقاعد: أعده بـ«إعادة تنشيط» أولاً، ثم أضف الموعد.',
    followup: 'متابعة جديدة',
    appointment: 'موعد جديد',
    changeOwner: 'تغيير المسؤول',
    ownerChanged: (name: string, rep: string) => `نُقل \u2068${name}\u2069 إلى \u2068${rep}\u2069.`,
    advanced: 'العرض المتقدم',
    advancedHint: 'فتح نموذج السجل الكامل (تعديل وحذف)',
    unretire: 'إعادة تنشيط',
    noEdit: 'تحتاج صلاحية تعديل هذا العميل.',
    noPhone: 'لا يوجد رقم جوال لهذا العميل.',
    noAppointment: 'لا يمكنك إضافة موعد: تحتاج صلاحية تعديل هذا العميل.',
    unretiredDone: (name: string) => `أعدنا تنشيط ${name}. التراجع يعيده متقاعدًا ويُلغي أي متابعة جديدة.`,
    followupCreated: 'تم إنشاء المتابعة',
    followupAdded: (name: string) => `أُضيفت متابعة جديدة لـ\u2068${name}\u2069.`,
    followupAddedRouted: (name: string) => `أُضيفت متابعة جديدة لـ\u2068${name}\u2069، وتُسند حسب توزيع المبيعات.`,
    followupAddedTo: (name: string, rep: string) => `أُضيفت متابعة جديدة لـ\u2068${name}\u2069، وأُسندت إلى \u2068${rep}\u2069.`,
    appointmentCreated: 'تم إنشاء الموعد',
    loading: 'جارٍ تحميل ملف العميل',
    failed: 'تعذّر فتح ملف العميل: إعداد العملاء غير موجود. لم يتغير شيء. أعد المحاولة أو اطلب المساعدة من مدير مساحة العمل.',
    notFound: 'العميل غير موجود. ربما أُزيل أو أن الرابط غير صحيح.',
    backToClients: 'رجوع إلى العملاء',
    noAccess: 'لا تملك صلاحية عرض هذا العميل',
  },
  en: {
    ...RETIRE_TEXT.en,
    tabs: 'Client profile sections',
    overview: 'Overview',
    profile: 'Profile',
    activity: 'Activity',
    linked: 'Linked records',
    back: 'Back',
    backToWorkspace: 'Back to client workspace',
    unnamed: 'Unnamed client',
    noConsultant: 'No consultant',
    retired: 'Retired',
    tools: 'Tools',
    toolsTitle: 'Client tools',
    contact: 'Contact the client',
    stage: "The client's stage",
    nextFollowup: 'Next follow-up',
    noFollowup: 'No open follow-up.',
    financing: 'Financing',
    findProjects: 'Find projects',
    visit: 'Record a visit',
    visitRetired: 'This client is retired: bring them back with “Un-retire” first, then record the visit.',
    followupRetired: 'This client is retired: bring them back with “Un-retire” first, then add the follow-up.',
    appointmentRetired: 'This client is retired: bring them back with “Un-retire” first, then add the appointment.',
    followup: 'Follow-up',
    appointment: 'Appointment',
    changeOwner: 'Change owner',
    ownerChanged: (name: string, rep: string) => `\u2068${name}\u2069 moved to \u2068${rep}\u2069.`,
    advanced: 'Advanced view',
    advancedHint: 'Open the full record form (edit & delete)',
    unretire: 'Un-retire',
    noEdit: 'You need permission to edit this client.',
    noPhone: 'This client has no mobile number.',
    noAppointment: 'You cannot add an appointment: you need permission to edit this client.',
    unretiredDone: (name: string) => `Client un-retired: ${name}. Undo retires them again and cancels any new follow-up.`,
    followupCreated: 'Follow-up created',
    // The name is isolated (FSI … PDI), so an Arabic name reads in order inside the English line.
    followupAdded: (name: string) => `New follow-up added for \u2068${name}\u2069.`,
    followupAddedRouted: (name: string) => `New follow-up added for \u2068${name}\u2069; sales routing assigns the rep.`,
    followupAddedTo: (name: string, rep: string) => `New follow-up added for \u2068${name}\u2069, assigned to \u2068${rep}\u2069.`,
    appointmentCreated: 'Appointment created',
    loading: 'Loading the client',
    failed: 'Clients model not found. Nothing changed. Try again, or ask your workspace manager.',
    notFound: 'Client not found. It may have been removed, or the link is wrong.',
    backToClients: 'Back to clients',
    noAccess: 'You do not have permission to view this client',
  },
} as const;

/** Find the slug on `targetModel` that links back to clients (for create prefill). */
function clientLookupSlug(modelId: string | undefined, models: ClientViewCtx['models'], clientsModelId: string): string | null {
  const m = models.find((x) => x.id === modelId);
  if (!m) return null;
  return allFields(m).find((f) => f.type === 'lookup' && f.lookup_model_id === clientsModelId)?.name ?? null;
}

/** Runs `fn` once a closing standard pop-up has given focus back to its opener (Overlay restores it on a 0 ms timer). */
function afterOverlayClose(fn: () => void) {
  window.setTimeout(() => window.setTimeout(fn, 0), 0);
}

/** The stored stage of a client whose visit is booked: «تسجيل زيارة» comes first in their tools. */
const VISIT_STAGE = 'موعد زيارة';

/**
 * DB-BW-2: «تسجيل زيارة», «متابعة جديدة» and «موعد جديد» (tools and contact bar) are gated alike: first the permission
 * to edit this client, then a retired client, who gets no tasks until brought back. Undefined means the action is open.
 */
export function clientTaskBlocks(canEdit: boolean, isRetired: boolean, lang: 'ar' | 'en'): { visit?: string; followup?: string; appointment?: string } {
  const t = TEXT[lang];
  if (!canEdit) return { visit: t.noEdit, followup: t.noEdit, appointment: t.noEdit };
  if (isRetired) return { visit: t.visitRetired, followup: t.followupRetired, appointment: t.appointmentRetired };
  return {};
}

/** The retirement fields as they are now, to put back exactly on undo (is_retired and every retired_* key). */
function retirementFields(data: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(data).filter(([key]) => key === 'is_retired' || key.startsWith('retired_')));
}

/** `?tab=` as today (profileDestination keeps the old eleven tabs' links), with no tab opening the overview. */
function tabDestination(requested: string | null): { tab: ClientTabKey; section?: string } {
  if (!requested || requested === 'overview') return { tab: 'overview' };
  return profileDestination(requested);
}

/**
 * Custom Client 360 cockpit — replaces the generic record form for clients, on the SPEC L2 record page: who the
 * client is, the next step, what they want, what was sent or done; contact actions in the phone bottom bar or the
 * computer side column; every field one tap away.
 *
 * Route usage passes NO props (reads the id from the URL). It can also be
 * embedded as an overlay (e.g. from the WhatsApp chat) by passing `clientId`
 * + `onClose`: the id then comes from the prop and Back closes the overlay
 * instead of navigating. All embedded behaviour is gated on `onClose` being set.
 */
export default function ClientDetailPage({ clientId, onClose }: { clientId?: string; onClose?: () => void } = {}) {
  const { recordId: routeRecordId } = useParams();
  const recordId = clientId ?? routeRecordId;
  const embedded = !!onClose;
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const users = useAppStore((s) => s.users);
  const language = useAppStore((s) => s.language);
  const initialized = useAppStore((s) => s.initialized);
  const currentUserId = useAppStore((s) => s.currentUserId);
  const addToast = useAppStore((s) => s.addToast);
  const unretireClient = useAppStore((s) => s.unretireClient);
  const saveRecord = useAppStore((s) => s.saveRecord);
  const isAr = language === 'ar';
  const lang = useStandardLanguage();
  const t = TEXT[lang];
  const direction = standardDirection(lang);
  const Back = backIcon(direction);
  const narrow = useNarrowScreen();
  // A tablet's page beside the open side menu has no room for the side column: its contact buttons come above the tabs.
  const [pageRef, squeezed] = useNarrowPage(SIDE_COLUMN_WIDTH);
  const slim = squeezed > 0 && !narrow;
  const backTarget = useReturnTarget('clients');
  const { run } = useUndoableAction();

  const generic = isGenericMode(searchParams);

  const clientsModel = useMemo(() => models.find((m) => m.name === 'clients') ?? null, [models]);
  const client = useMemo(
    () => (clientsModel ? (records[clientsModel.id] ?? []).find((r) => r.id === recordId) ?? null : null),
    [clientsModel, records, recordId],
  );

  // RV-D87-3 (owner rule 14, F5): the page opens at its top, and its back goes back in history when the person came from
  // inside the app, so the list they left comes back with its search, filters, place and focus; from a shared link it
  // goes to backTarget. The app's top bar (a phone's back) does the same through the page's registration.
  const { back } = useBackWithState({ fallbackHref: backTarget, navigate, ready: !embedded && Boolean(client) });
  useShellPage(embedded || !recordId ? null : { path: location.pathname, back: { href: backTarget, go: back } });

  const canView = useCanViewRecord(clientsModel ?? undefined, client ?? undefined);
  const canEdit = useCanEditRecord(clientsModel ?? undefined, client ?? undefined);
  // The financing calculator reads salary and debt data: only for profiles granted its page (as the old quick actions).
  const canFinance = useCanAccessPage('financing_calculator');
  // BW-SI1-3: recording a visit from the client, with the client filled in, for whoever may record one (as Sales tools).
  const visitsModelId = models.find((m) => m.name === 'visits')?.id ?? '';
  const canVisit = usePermission(visitsModelId, 'create') && Boolean(visitsModelId);
  const [showVisit, setShowVisit] = useState(false);
  // Only for whoever may change a client's owner; the server asks again.
  const canChangeOwner = useHas('sales', 'clients.reassign');
  const refreshRecord = useAppStore((s) => s.refreshRecordById);
  const [showOwner, setShowOwner] = useState(false);
  const [showLeasing, setShowLeasing] = useState(false);
  const canRouteToLeasing = useCanRouteToLeasing();

  const translationVersion = useRecordTranslationVersion();
  const ctx: ClientViewCtx = useMemo(
    () => ({ models, records, users, language, translate: getEntityFieldText }),
    // translationVersion: re-resolve name/geo/project names as translations hydrate.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [models, records, users, language, translationVersion],
  );
  const view = useMemo(() => (client ? resolveClientView(client, ctx) : null), [client, ctx]);

  const requestedTab = searchParams.get('tab');
  const destination = tabDestination(requestedTab);
  const [activeTab, setActiveTab] = useState<ClientTabKey>(destination.tab);
  const [section, setSection] = useState(destination.section);
  useEffect(() => {
    const next = tabDestination(requestedTab);
    setActiveTab(next.tab);
    setSection(next.section);
  }, [requestedTab, recordId]);
  useEffect(() => {
    if (activeTab === 'profile' && section) document.getElementById(`profile-${section}`)?.scrollIntoView({ block: 'start' });
  }, [activeTab, section, client?.id]);
  const [showFollowupModal, setShowFollowupModal] = useState(false);
  const [showApptModal, setShowApptModal] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [confirmRetire, setConfirmRetire] = useState(false);
  const [notice, setNotice] = useState('');
  /** The follow-up just added from «متابعة جديدة», whose routed rep the notice names once the store has it. */
  const [addedFollowup, setAddedFollowup] = useState<string | null>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const { openWhatsApp } = useClientWhatsApp();
  // The phone contact bar replaces the menu at the bottom (L2.4, F4): the undo bar is lifted above it, as StandardFrame does.
  const contactBarAtBottom = narrow && !embedded && !generic;
  useLayoutEffect(() => {
    if (!contactBarAtBottom || typeof document === 'undefined') return;
    const root = document.documentElement;
    const before = root.style.getPropertyValue('--standard-frame-bottom');
    root.style.setProperty('--standard-frame-bottom', `${PHONE_CONTACT_BAR}px`);
    return () => {
      if (before) root.style.setProperty('--standard-frame-bottom', before);
      else root.style.removeProperty('--standard-frame-bottom');
    };
  }, [contactBarAtBottom]);

  const followupsModelId = models.find((m) => m.name === 'followups')?.id;
  // DG-BW-1: once the store holds the added follow-up with the rep routing gave it, the notice names that rep.
  const addedRepId = addedFollowup && followupsModelId
    ? (records[followupsModelId] ?? []).find((r) => r.id === addedFollowup)?.data.sales_rep
    : undefined;
  const addedRep = typeof addedRepId === 'string' ? users.find((u) => u.id === addedRepId) : undefined;
  const addedRepName = addedRep ? ((lang === 'ar' ? addedRep.name_ar : addedRep.name_en) || addedRep.name_en || addedRep.name_ar || '') : '';
  const name = view?.name ?? t.unnamed;
  useEffect(() => {
    if (addedFollowup && addedRepName) setNotice(t.followupAddedTo(name, addedRepName));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the routed rep arrives
  }, [addedFollowup, addedRepName]);

  // Advanced view (`?generic=1`) — the raw record form, incl. the permission-gated
  // delete button. A slim bar on top routes back to the workspace view.
  if (generic) {
    // UI-BK-1: opened from this client's page, it returns by going back, so the client's own back still reaches the list.
    const backToWorkspace = () => {
      if (fromClientPage(location.state)) {
        navigate(-1);
        return;
      }
      const sp = new URLSearchParams(location.search);
      sp.delete('generic');
      navigate({ pathname: location.pathname, search: sp.toString() }, { replace: true });
    };
    return (
      <div>
        <div className="client-page__generic-bar" dir={direction}>
          <Button tone="secondary" icon={<Back />} onClick={backToWorkspace}>{t.backToWorkspace}</Button>
        </div>
        <Suspense fallback={null}><RecordFormPage /></Suspense>
      </div>
    );
  }

  const goBack = () => {
    if (embedded) onClose?.();
    else back();
  };
  const status: ScreenStatus = !clientsModel ? (initialized ? 'failed' : 'loading')
    : !client || !view ? (initialized ? 'empty' : 'loading')
      : !canView ? 'no-access'
        : 'ready';
  const ready = status === 'ready' && client && view && clientsModel;

  // Phones for the Call History panel (every phone-type field on the client).
  const phones = clientsModel && client
    ? phoneFieldSlugs(clientsModel).map((slug) => nonEmptyString(client.data[slug])).filter((p): p is string => !!p)
    : [];
  const appointmentsModelId = models.find((m) => m.name === 'appointments')?.id;
  const fuClientSlug = clientsModel ? clientLookupSlug(followupsModelId, models, clientsModel.id) : null;
  const apptClientSlug = clientsModel ? clientLookupSlug(appointmentsModelId, models, clientsModel.id) : null;
  const phoneHref = telUrl(view?.phone);

  const openFullForm = () => {
    if (!client) return;
    if (embedded) {
      onClose?.();
      navigate(`/model/clients/${client.id}?generic=1`);
      return;
    }
    const sp = new URLSearchParams(location.search);
    sp.set('generic', '1');
    navigate({ pathname: location.pathname, search: sp.toString() }, { state: FROM_CLIENT_PAGE });
  };
  const openTab = (tab: ClientTabKey, nextSection?: string) => {
    setActiveTab(tab);
    setSection(nextSection);
    if (!nextSection) tabsRef.current?.scrollIntoView?.({ block: 'start' });
  };
  const openNextFollowup = () => {
    if (view?.nextFollowupId) navigate(`/model/followups/${view.nextFollowupId}`);
  };
  const whatsApp = () => {
    if (!client || !view) return;
    if (!view.phone) {
      setNotice(t.noPhone);
      return;
    }
    setNotice('');
    openWhatsApp(client.id, view.phone);
  };
  const blocks = clientTaskBlocks(canEdit, !!view?.isRetired, lang);
  const newFollowup = () => {
    // DB-BW-2: a retired client gets no follow-ups, as the page says.
    if (blocks.followup) return;
    setNotice('');
    setShowFollowupModal(true);
  };
  const failure = (result: SaveResult | null) => retireFailureText(result, lang);
  // Said where the person is working: above the contact bar, or at the top of the side column (as F1).
  const retired = () => setNotice(t.retiredDone(name));
  /** Un-retire happens at once; «تراجع» puts back the exact retirement it replaced (P3.1, P5.2). */
  const unretire = async () => {
    if (!client || !clientsModel) return;
    const before = retirementFields(client.data);
    try {
      await run({
        action: async () => {
          const result = await unretireClient(client.id);
          if (result?.status !== 'saved') throw new UserFacingError(failure(result));
        },
        undo: async () => {
          const current = (useAppStore.getState().records[clientsModel.id] ?? []).find((r) => r.id === client.id);
          if (!current) return;
          const data = { ...current.data };
          for (const key of Object.keys(retirementFields(current.data))) if (!(key in before)) delete data[key];
          const restored: AppRecord = { ...current, data: { ...data, ...before } };
          const result = await saveRecord(restored, { expectedVersion: current.version ?? null });
          if (result.status !== 'saved') addToast(failure(result), 'error');
        },
        message: t.unretiredDone(name),
      });
    } catch (error) {
      addToast(error instanceof UserFacingError ? error.message : t.notSaved, 'error');
    }
  };
  /**
   * Closes the tools sheet first, so a form never opens on top of it (P3.6), and runs the tool once the sheet has given
   * focus back to «الأدوات» (it does so a moment after it closes): a pop-up the tool opens then keeps focus (UI-FS-01).
   */
  const fromTools = (action: () => void | Promise<void>) => () => {
    setToolsOpen(false);
    afterOverlayClose(() => { void action(); });
  };

  // DB-BW-2: an appointment is gated as «تسجيل زيارة» is, with the same reason for a retired client.
  const canAppoint = !blocks.appointment;
  const newAppointment = () => {
    if (!canEdit) setNotice(t.noAppointment);
    else if (blocks.appointment) setNotice(blocks.appointment);
    else {
      setNotice('');
      setShowApptModal(true);
    }
  };

  const contact: Omit<RecordContactBarProps, 'placement'> = phoneHref
    ? {
      call: { href: phoneHref, onClick: () => setNotice('') },
      whatsapp: { onClick: whatsApp, opensDialog: true },
      appointment: { onClick: newAppointment, opensDialog: canAppoint },
      activity: { onClick: () => openTab('activity') },
      file: { onClick: () => openTab('profile') },
    }
    : {
      call: { onClick: () => setNotice(t.noPhone) },
      whatsapp: { onClick: whatsApp },
      appointment: { onClick: newAppointment, opensDialog: canAppoint },
      activity: { onClick: () => openTab('activity') },
      file: { onClick: () => openTab('profile') },
    };

  const context = view
    ? [view.clientId, view.phone ? formatPhone(view.phone) : null, view.ownerName ?? t.noConsultant].filter((part): part is string => !!part)
    : [];
  const subtitle = context.length
    ? context.map((part, index) => <span key={`${part}-${index}`}>{index > 0 && ' · '}<Num>{part}</Num></span>)
    : undefined;

  const tabs = ready ? [
    {
      key: 'overview',
      label: t.overview,
      content: (
        <OverviewTab
          view={view}
          ctx={ctx}
          canEdit={canEdit}
          showLatest={narrow || slim}
          phoneHref={phoneHref}
          onWhatsApp={whatsApp}
          onOpenFollowup={openNextFollowup}
          onNewFollowup={newFollowup}
          onUnretire={() => { void unretire(); }}
          onOpenProfile={(next) => openTab('profile', next)}
          onOpenActivity={() => openTab('activity')}
        />
      ),
    },
    { key: 'profile', label: t.profile, content: <ProfileTab client={client} model={clientsModel} view={view} ctx={ctx} isAr={isAr} canEdit={canEdit} section={section} onOpenFullForm={openFullForm} /> },
    { key: 'activity', label: t.activity, content: <ActivityTab key={`${client.id}-${section ?? 'timeline'}`} view={view} ctx={ctx} modelId={clientsModel.id} phones={phones} isAr={isAr} initialSection={section} /> },
    { key: 'linked', label: t.linked, content: <LinkedRecordsTab key={`${client.id}-${section ?? 'records'}`} client={client} isAr={isAr} canEdit={canEdit} section={section} /> },
  ] : [];

  const showSide = !narrow && !slim;
  const tags: PageTag[] = view ? [
    ...(view.isRetired ? [{ key: 'retired', label: t.retired, tone: 'quiet' as const }] : []),
    ...(view.statusLabel ? [{ key: 'status', label: view.statusLabel, tone: 'sand' as const }] : []),
  ] : [];
  const bottomBar = contactBarAtBottom;
  // BW-FS-2/3: as its siblings, it needs edit on this client (visits follow clients.edit); a retired client is brought
  // back first, so the visit's follow-up never lands on a client hidden from every list.
  const visitTool = ready && (
    <Button tone="secondary" fullWidth icon={<MapPin aria-hidden="true" />} aria-haspopup="dialog"
      disabledReason={blocks.visit} onClick={fromTools(() => setShowVisit(true))}>{t.visit}</Button>
  );

  return (
    <div ref={pageRef} className={`client-page${slim ? ' client-page--slim' : ''}${embedded ? ' client-page--embedded' : ''}${narrow ? ' client-page--phone' : ' client-page--computer'}`} dir={direction}>
      {/* On a phone the app's top bar carries back, named for where it goes (the shell's record-page bar, F3), so the
          page drops its own; an embedded page (opened over a chat) keeps it, as it closes the overlay. On a phone the
          tools stay in this small row: the page's bottom bar is the contact bar (L2.4). A page squeezed beside the side
          menu or a pop-up keeps back and tools on this row too, so «الأدوات» never stands alone under the title (UI-CR-2). */}
      {(narrow || slim) && (
        <div className="client-page__top-row">
          {(!narrow || embedded) && <Button tone="quiet" icon={<Back />} onClick={goBack}>{t.back}</Button>}
          {ready && <Button tone="secondary" icon={<icons.more />} aria-haspopup="dialog" onClick={() => setToolsOpen(true)}>{t.tools}</Button>}
        </div>
      )}

      {/* P13.S1, L2.1: one header row on a computer: back, who the client is (name and one line of context), the client's
          status as tags and «الأدوات» as the row's one secondary button. */}
      <div className="client-record__head">
        {!narrow && !slim && <Button tone="quiet" icon={<Back />} onClick={goBack}>{t.back}</Button>}
        {ready && !narrow && !slim
          ? <PageTop title={<span className="client-record__name" title={name}>{name}</span>} subtitle={subtitle} tags={tags}
            secondaryButton={{ label: t.tools, onClick: () => setToolsOpen(true) }} />
          : <PageTop title={ready ? <span className="client-record__name" title={name}>{name}</span> : t.profile} subtitle={ready ? subtitle : undefined} phone={narrow} />}
      </div>
      {ready && (narrow || slim) && tags.length > 0 && (
        <div className="client-page__chips">{tags.map((tag) => <StatusChip key={tag.key} tone={tag.tone}>{tag.label}</StatusChip>)}</div>
      )}

      <ScreenState
        status={status}
        loading={{ variant: 'record-body', label: t.loading }}
        empty={{ message: t.notFound, action: { label: embedded ? t.back : t.backToClients, icon: <Back />, onClick: goBack } }}
        failed={{ message: t.failed, onRetry: () => { window.location.reload(); } }}
        noAccess={{ message: t.noAccess }}
      >
        {ready && (
          /* P13.K1 (Sales design move 2): the shared record layout. What applies now above; MAIN about two thirds (the
             stage, then the tabs); SIDE about one third (the contact buttons and the latest activity). On a phone or a
             narrow page SIDE is empty: the contact bar sits at the bottom (L2.4) and the overview shows the latest. */
          <RecordLayout
            className={`client-record${showSide ? '' : ' client-record--single'}`}
            above={<OutcomeRequestLine clientId={client.id} />}
            main={(
              <>
                {view.stage && <section className="client-record__stage" aria-label={t.stage}><StageBar stage={view.stage} /></section>}
                {((narrow && embedded) || slim) && <>{notice && <p className="client-page__notice client-page__notice--pinned" role="status">{notice}</p>}<RecordContactBar {...contact} placement="column" /></>}
                {/* The tabs and their panels are MAIN's content (P13.S1): the tab list is their head, not a row of its own. */}
                <div ref={tabsRef} className="client-page__tabs" data-space-content>
                  <Tabs label={t.tabs} items={tabs} selectedKey={activeTab} onChange={(key) => { setActiveTab(key as ClientTabKey); setSection(undefined); }} />
                </div>
              </>
            )}
            side={showSide ? (
              <aside className="client-record__side" aria-label={t.contact}>
                {notice && <p className="client-page__notice client-page__notice--pinned" role="status">{notice}</p>}
                <section className="client-record__contact"><RecordContactBar {...contact} placement="column" /></section>
                <LatestActivity view={view} ctx={ctx} onWhatsApp={whatsApp} />
              </aside>
            ) : null}
          />
        )}
      </ScreenState>

      {bottomBar && ready && (
        <>
          {/* Keeps the end of the page clear of the contact bar that replaces the phone menu (L2.4, F4). */}
          <div aria-hidden="true" className="client-page__bottom-space" />
          <div className="standard-frame__bottom">
            {notice && <p className="client-page__notice client-page__notice--pinned" role="status">{notice}</p>}
            <RecordContactBar {...contact} placement="bar" />
          </div>
        </>
      )}

      {ready && (
        <Overlay open={toolsOpen} onClose={() => setToolsOpen(false)} title={t.toolsTitle}>
          <div className="client-page__tools">
            {/* First when the client is due for their visit. */}
            {canVisit && view.stage === VISIT_STAGE && visitTool}
            <Button tone="secondary" fullWidth icon={<icons.tasks />} disabledReason={view.nextFollowupId ? undefined : t.noFollowup} onClick={fromTools(openNextFollowup)}>{t.nextFollowup}</Button>
            <Button tone="secondary" fullWidth icon={<icons.plus />} disabledReason={blocks.followup} onClick={fromTools(newFollowup)}>{t.followup}</Button>
            <Button tone="secondary" fullWidth icon={<icons.appointment />} disabledReason={blocks.appointment} onClick={fromTools(() => setShowApptModal(true))}>{t.appointment}</Button>
            {canVisit && view.stage !== VISIT_STAGE && visitTool}
            {serviceOn('/api/project-finder') && (
              <Button tone="secondary" fullWidth icon={<Compass aria-hidden="true" />} onClick={fromTools(() => navigate(`/model/clients/${view.id}/projects`, { state: FROM_CLIENT_PAGE }))}>{t.findProjects}</Button>
            )}
            {canFinance && (
              <Button tone="secondary" fullWidth icon={<Calculator aria-hidden="true" />} onClick={fromTools(() => navigate(`/financing?client=${view.id}`))}>{t.financing}</Button>
            )}
            {canChangeOwner && (
              <Button tone="secondary" fullWidth icon={<UserRoundCog aria-hidden="true" />} aria-haspopup="dialog" onClick={fromTools(() => setShowOwner(true))}>{t.changeOwner}</Button>
            )}
            {/* A client looking to rent goes to Property Management «التأجير والعقود» (docs/shared-unit.md). */}
            {canRouteToLeasing && (
              <Button tone="secondary" fullWidth icon={<KeyRound aria-hidden="true" />} aria-haspopup="dialog" onClick={fromTools(() => setShowLeasing(true))}>{routeToLeasingLabel(lang)}</Button>
            )}
            <Button tone="secondary" fullWidth icon={<icons.fileText />} title={t.advancedHint} onClick={fromTools(openFullForm)}>{t.advanced}</Button>
            <Button tone="secondary" fullWidth icon={view.isRetired ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />} disabledReason={canEdit ? undefined : t.noEdit} onClick={fromTools(() => (view.isRetired ? unretire() : setConfirmRetire(true)))}>
              {view.isRetired ? t.unretire : t.retire}
            </Button>
          </div>
        </Overlay>
      )}

      {ready && <RouteToLeasingOverlay open={showLeasing} from="client" refId={client.id} name={view.name} onClose={() => setShowLeasing(false)} />}

      {/* Retire cannot be undone (its open follow-ups are cancelled), so it asks first and says what is lost (P3.2). */}
      {ready && confirmRetire && <RetireWindow clientId={client.id} onClose={() => setConfirmRetire(false)} onRetired={retired} />}

      {/* Create follow-up */}
      {/* DB-BW-5: the short form (type, when, who, note); the full record form keeps every field. */}
      {ready && showFollowupModal && followupsModelId && (
        <QuickFollowupModal
          clientSlug={fuClientSlug}
          clientId={client.id}
          clientName={view.name}
          phone={phones[0] ?? null}
          onClose={() => setShowFollowupModal(false)}
          onSaved={(id, status) => {
            setShowFollowupModal(false);
            // D2-UI-4: said in the page's pinned notice (above the phone's contact bar), naming the client; no toast.
            // DG-BW-1: routing assigns the rep; the notice names the one the record got once the store has it.
            setNotice(status === 'queued' ? t.queued : t.followupAddedRouted(name));
            if (status === 'saved') setAddedFollowup(id);
          }}
        />
      )}

      {/* Record a visit, with this client filled in (BW-SI1-3) */}
      {ready && showVisit && (
        <QuickVisitModal
          clientId={client.id}
          clientName={view.name}
          phone={phones[0] ?? view.phone ?? null}
          salesRep={view.ownerId ?? currentUserId ?? null}
          followupId={null}
          onClose={() => setShowVisit(false)}
        />
      )}

      {ready && showOwner && (
        <ChangeOwnerWindow
          clientId={client.id}
          ownerId={view.ownerId ?? null}
          ownerName={view.ownerName ?? null}
          onClose={() => setShowOwner(false)}
          onMoved={(rep) => {
            setShowOwner(false);
            setNotice(t.ownerChanged(name, rep));
            void refreshRecord(client.id);
          }}
        />
      )}

      {/* Create appointment */}
      {ready && showApptModal && appointmentsModelId && (
        <RecordFormModal
          modelId={appointmentsModelId}
          recordId={null}
          prefill={{
            ...(apptClientSlug ? { [apptClientSlug]: client.id } : {}),
            phone_number: phones[0] ?? '',
            sales_rep: view.ownerId ?? currentUserId ?? null,
          }}
          onClose={() => setShowApptModal(false)}
          onSaved={() => {
            setShowApptModal(false);
            addToast(t.appointmentCreated, 'success');
          }}
        />
      )}
    </div>
  );
}
