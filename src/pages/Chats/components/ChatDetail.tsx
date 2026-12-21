import { appLocalStorage } from '../../../lib/isolation/storage';
import { lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useHas } from '@/lib/access/useAccess';
import { useInboxChatClient } from '../lib/chatClients';
import { useChatsBasePath } from '../chatsBasePath';
import { Sparkles, X, User, UserPlus, UserCheck, Megaphone, Contact, MoreVertical, MoreHorizontal, LayoutGrid, ChevronUp, ChevronDown, CheckCheck, RotateCcw, KeyRound, BadgeCheck } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { setOpenChatLine } from '@/lib/chat/openLine';
import type { AppRecord } from '@/types';
import { matchRecordByPhone, phoneFieldSlugs } from '@/lib/haberchat/normalize';
import { useIsMobile } from '@/hooks/useIsMobile';
// Heavy, only-when-opened overlays are lazy-loaded so the chats chunk stays
// lean — the client 360 cockpit, the
// projects/units browser and the record form load on demand, not with the
// conversation.
const ProjectsUnitsBrowser = lazy(() => import('./ProjectsUnitsBrowser'));
const ClientDetailPage = lazy(() => import('@/pages/Clients/ClientDetailPage'));
const RecordFormModal = lazy(() => import('@/pages/Records/components/RecordFormModal'));
const ProjectUnitsModal = lazy(() => import('@/pages/Followups/components/ProjectUnitsModal'));
const ProjectDetailPage = lazy(() => import('@/pages/Projects/ProjectDetailPage'));
import { saveClientOption } from '@/lib/matching/clientOptions';
import { chatPdfFromClient } from '@/lib/projects/sendPdfToChat';
import type { FinderMatch } from '@/lib/matching/projectFinder';
import MessageThread from './MessageThread';
import type { MessageProjectActions } from './MessageBubble';
import Composer, { OfflineChatDraft } from './Composer';
import OfficialChatBar from '@/pages/WhatsAppCloud/OfficialChatBar';
import ChatLineName from './ChatLineName';
import WasselLineActions from './WasselLineActions';
import StopLine from './StopLine';
import { whatsappReadiness } from '@/lib/whatsappReadiness';
import ClientAgentReview from '@/lib/whatsappAgent/ClientAgentReview';
import { ClientStatusPanel, type ClientPanelView } from './ClientStatusPanel';
import MainProjectInterest from '@/pages/Sales/components/MainProjectInterest';
import MaqsamCallButton from '@/components/MaqsamCallButton';
import { useCanEditRecord } from '@/hooks/usePermission';
import CompleteWhatsAppFollowupModal from './CompleteWhatsAppFollowupModal';
import LeadIntakeModal from './LeadIntakeModal';
import { useLinkedTo } from '@/lib/appSales/linkedPeople';
import { LinkedPersonNote } from '@/pages/Sales/components/LinkedPersonNote';
import ContactIntakeModal from './ContactIntakeModal';
import OfficerIntakeModal from './OfficerIntakeModal';
import LogInteractionModal from './LogInteractionModal';
import QuickAppointmentModal from '@/pages/Followups/components/QuickAppointmentModal';
import QuickVisitModal from '@/pages/Followups/components/QuickVisitModal';
import ChatToolsMenu, { consentHint, consentLabel } from './ChatToolsMenu';
import MarketingConsent from './MarketingConsent';
import ChatTaskBar from './ChatTaskBar';
import type { ChatOutcomeSuggestion } from '@/lib/chatSuggestions/client';
import { taskTypeLabel, useChatOutcomeSuggestion } from '../lib/useChatOutcomeSuggestion';
import { lateWords } from '@/components/ui/standard/dates';
import { readFollowupType } from '@/pages/Followups/lib/followupContext';
import { clientActiveOptionRefs } from '@/lib/matching/clientOptionIndex';
import { useModelsPending } from '@/lib/bootReadiness';
import { buildDetailedClientPrefChips, buildGeoNameMap, type ClientPrefDetailChip } from '../lib/prefChips';
import { resolveChatDisplayName } from '../lib/chatDisplayName';
import { isRetiredModel } from '@/lib/featureFlags';
import { resolveConversationIdentity, conversationIdentityMessage } from '../lib/conversationIdentity';
import { chatLineKindOf, chatLineRows, isOperationsChat, LINE_KIND_TONE, lineKind, lineKindLabel, lineMessageFilter, switcherLines, chatLines, lineGroupOf } from '../lib/chatLines';
import { deviceIdString } from '@/lib/haberchat/normalize';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { textIsCut, useFitSteps, useTextCut } from '@/components/ui/standard/fitSteps';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { EmptyState, LoadingShapes } from '@/components/ui/standard/States';
import { phone as formatPhone } from '@/components/ui/standard/format';
import { backIcon, icons } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import FullScreenLayer from './FullScreenLayer';
import { useHistoryLayer } from './historyLayer';
import { whenText } from './chatFormat';
import { afterOverlayClose } from './afterClose';
import { appointmentFollowupId, dueTime, otherOpenTasks as otherOpenTasksOf } from './chatTasks';
import { failureWords } from './failureWords';
import { saveConflictText } from '@/lib/parties/errors';
import { RouteToLeasingOverlay, routeToLeasingHint, routeToLeasingLabel, useCanRouteToLeasing } from '@/components/units/RouteToLeasing';
import './chats.css';

/** They land a moment after the first paint (lazyModels.PAINT_DEFERRED_MODEL_NAMES). */
const CLIENT_OPTIONS_MODELS = ['client_property_options'];

type ChatStatus = 'active' | 'resolved' | 'archived';

/** First id from a scalar or array id field. */
function firstId(v: unknown): string | null {
  if (Array.isArray(v)) return typeof v[0] === 'string' ? v[0] : null;
  return typeof v === 'string' && v ? v : null;
}

const TEXT = {
  ar: {
    notFound: 'المحادثة غير موجودة. قد تكون قد حُذفت أو لم تتم مزامنتها بعد.',
    backToChats: 'المحادثات',
    back: 'رجوع',
    viewClient: 'عرض ملف العميل',
    client: 'العميل',
    actions: 'إجراءات العميل والمشاريع',
    status: 'حالة المحادثة',
    more: 'حالة المحادثة',
    showTop: 'إظهار معلومات العميل والإجراءات',
    hideTop: 'إخفاء القسم العلوي لعرض المحادثة فقط',
    last: 'آخر رسالة: ',
    done: 'إنهاء المحادثة',
    reopen: 'إعادة فتح',
    agentReview: 'مراجعة مساعد المشاريع',
    clientPage: 'ملف العميل',
    projectPage: 'تفاصيل المشروع',
    optionFailed: 'تعذّرت إضافة الخيار',
    optionEliminated: 'مستبعد سابقًا من خيارات العميل — أعده من ملف العميل',
    dismiss: 'إخفاء',
    project: 'المشروع',
    opening: 'جارٍ الفتح',
    loadingIdentity: 'جارٍ تجهيز المحادثة',
    openTasks: 'المهام المفتوحة للعميل',
    moreActions: 'إجراءات أخرى',
    showActions: 'الإجراءات',
    currentTask: 'المهمة الحالية',
    due: 'الموعد: ',
    record: 'تسجيل النتيجة',
  },
  en: {
    notFound: 'Conversation not found. It may have been removed or not synced yet.',
    backToChats: 'Chats',
    back: 'Back',
    viewClient: 'View client profile',
    client: 'Client',
    actions: 'Client & project actions',
    status: 'Conversation status',
    more: 'Conversation status',
    showTop: 'Show client info & actions',
    hideTop: 'Hide the top section — show only the chat',
    last: 'Last: ',
    done: 'Done',
    reopen: 'Reopen',
    agentReview: 'Project agent review',
    clientPage: 'Client profile',
    projectPage: 'Project details',
    optionFailed: 'Could not add option',
    optionEliminated: 'Eliminated earlier from the client’s options — bring it back from the client’s page',
    dismiss: 'Dismiss',
    project: 'Project',
    opening: 'Opening',
    loadingIdentity: 'Preparing the conversation',
    openTasks: 'The client’s open tasks',
    moreActions: 'More actions',
    showActions: 'Actions',
    currentTask: 'Current task',
    due: 'Due: ',
    record: 'Record outcome',
  },
} as const;

/**
 * Right-pane conversation detail. Embedded inside ChatsSplitPage.
 * Renders the conversation header, scrolling thread, and composer in a
 * full-height flex column so the thread scrolls independently.
 *
 * Drawn with the design standard (SPEC §8, own layout): the header is the conversation's identity (name, status chip,
 * phone as «050 000 1234», last message in Riyadh time); the CRM actions are standard buttons (inline on a computer,
 * in one actions sheet on a phone, P3.6); the status is changed in the standard pop-up with its three choices (P4.1);
 * the composer's send is the one main button (P1.2). A record opened over the chat is a history entry (C1) and the
 * title takes focus when a conversation opens (C2).
 */
export default function ChatDetail({ recordId, line = null, onePane, onOpenLine, sidePanel = false }: {
  recordId: string;
  /** The page has room for the client status panel beside the chat (owner, Chats round 4). */
  sidePanel?: boolean;
  /** The line this conversation is open on, settled by ChatAtLine, which every screen mounts instead of this. Null
   *  only while the conversation or our lines are not known. */
  line?: string | null;
  /** Goes to the customer's chat on another line. */
  onOpenLine?: (line: string) => void;
  /** The page has room for one pane (a phone, or a tablet's page): the compact header with the way back to the list.
   *  Left out in a pop-up, which has no list beside it: then a phone's screen decides. */
  onePane?: boolean;
}) {
  const navigate = useNavigate();
  const chatsBase = useChatsBasePath();
  const isMobile = useIsMobile();
  const phoneScreen = useNarrowScreen();
  const narrow = onePane ?? phoneScreen;
  const language = useStandardLanguage();
  const isAr = language === 'ar';
  const t = TEXT[language];
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const markChatAsRead = useAppStore((s) => s.markChatAsRead);
  const patchChat = useAppStore((s) => s.patchChat);
  // Ending, reopening and archiving a conversation have their own permission (S1 access fixes, `conversations.close`,
  // seeded to everyone who may send); without it the status choices are not offered.
  const canClose = useHas('sales', 'conversations.close');
  const currentUserId = useAppStore((s) => s.currentUserId);
  const initialized = useAppStore((s) => s.initialized);

  const chatsModel = useMemo(() => models.find((m) => m.name === 'chats'), [models]);
  const record = useMemo(() => {
    if (!chatsModel) return null;
    return (records[chatsModel.id] ?? []).find((r) => r.id === recordId) ?? null;
  }, [chatsModel, records, recordId]);

  // ── Conversation identity ─────────────────────────────────────────
  // ONE explicit answer to "can this conversation be sent on, and with what?".
  // The composer is gated on it (and takes it by value), so a send can never
  // be dispatched against a half-resolved conversation — the race that made
  // messages vanish on freshly-created chats. See ../lib/conversationIdentity.
  const waDevices = useAppStore((s) => s.waDevices);
  const waDevicesLive = useAppStore((s) => s.waDevicesLive);
  const waDevicesLoaded = useAppStore((s) => s.waDevicesLoaded);
  // The open per-number chat: its number sends the replies and decides which
  // messages the thread shows. Only meaningful with more than one active
  // number and when this contact actually has a chat on that number.
  const switcher = useMemo(() => switcherLines(waDevices), [waDevices]);
  const lineRows = useMemo(() => {
    const rec = chatsModel ? (records[chatsModel.id] ?? []).find((r) => r.id === recordId) : undefined;
    return rec ? chatLineRows(rec.data as Record<string, unknown>, switcher) : [];
  }, [switcher, chatsModel, records, recordId]);
  // A customer with one chat with us keeps the whole conversation, whatever sessions its messages are on.
  const openLine = useMemo(() => (line && lineRows.length > 1 ? lineRows.find((row) => row.group === line) ?? null : null), [line, lineRows]);
  const lineGone = !!line && !switcher.some((d) => d.device_id === line);
  const threadLine = useMemo(
    () => (line && (openLine || lineGone) ? lineMessageFilter(line, switcher) : null),
    [line, openLine, lineGone, switcher],
  );
  const identity = useMemo(
    () =>
      resolveConversationIdentity({
        recordId,
        chatsModel,
        chatRecords: chatsModel ? records[chatsModel.id] ?? [] : [],
        waDevices,
        waDevicesLive,
        devicesLoaded: waDevicesLoaded,
        line,
      }),
    [recordId, chatsModel, records, waDevices, waDevicesLive, waDevicesLoaded, line],
  );

  const data = record?.data as Record<string, unknown> | undefined;
  // Which kind of line this chat is on, shown next to the name (owner, 2026-11-15): the reply line once known (the same
  // rule as the list, chatLineKindOf). Before that, only a line the company actually has: a guess would say «خط وصل»
  // on a chat whose number the app has not identified (post-deploy review BW-P1).
  const pendingLineId = line ?? deviceIdString(data?.device_id);
  const pendingLine = pendingLineId ? waDevices.find((d) => d.device_id === pendingLineId) : undefined;
  const chatLineKind = identity.status === 'ready'
    ? chatLineKindOf(identity.deviceId, waDevices, waDevicesLoaded)
    : pendingLine ? lineKind(pendingLine) : null;
  const companyHasOfficialLine = waDevices.some((d) => d.is_active && lineKind(d) === 'official');
  const chatWid = (data?.wid as string | undefined) ?? null;
  // Everything sent while this per-number chat is open leaves from its number
  // (text, attachments, project photos, PDFs) — see @/lib/chat/openLine.
  useEffect(() => (chatWid && line ? setOpenChatLine(chatWid, line) : undefined), [chatWid, line]);
  // The page names the line it answers from when the customer has more than one with us, or when theirs is off and the
  // answer leaves from another.
  const answerLine = identity.status === 'ready' ? switcher.find((d) => d.device_id === identity.deviceId) : undefined;
  const nameLine = !!answerLine && (lineRows.length > 1 || chatLines(data).some((id) => waDevices.some((d) => d.device_id === id && !d.is_active)));
  // A draft belongs to the line it was typed on. One typed while the customer had a single line stays with that line,
  // the first one the conversation was on.
  const draft = chatWid && openLine
    ? { key: `${chatWid}|${openLine.group}`, from: lineGroupOf(deviceIdString(data?.device_id), switcher) === openLine.group ? chatWid : null }
    : { key: chatWid ?? '', from: null };
  // `name` is resolved AFTER matchedContact below — a saved contact's name wins
  // over the WhatsApp push name. Declared here only for reading convenience.
  const phone = (data?.phone as string | null | undefined) ?? null;
  const kind = (data?.kind as string | null | undefined) ?? 'user';
  const status = (data?.status as string | null | undefined) ?? 'active';
  const lastMessageAt = (data?.last_message_at as string | null | undefined) ?? null;
  // The header shows the OPEN per-number chat's last message, not the
  // contact's latest on any number (that may belong to the other chat).
  const headerLastAt = openLine ? openLine.last_message_at : lastMessageAt;
  const storedClientLinkId = (data?.client_link as string | null | undefined) ?? null;
  // Look up the linked client. Prefer an explicit stored `client_link` (an
  // admin may have linked to someone other than the phone owner), but FALL
  // BACK to a live phone match — the same digits match used for contacts /
  // advertisers below — so an existing client always resolves even when
  // `client_link` was never persisted or got reverted by a record refetch
  // (the "existing client shows as new, flickers in then out" bug). Everything
  // downstream keys off the resolved id, so the linked-client header, the
  // client URL, and the active WhatsApp follow-up all light up from the live
  // match too. `records.clients` is already in the store — no round-trip.
  // An internal operations conversation (the open per-number chat is the
  // operations line, or every line of the contact is) is never a lead: no
  // client match, main project, agent review or client intake.
  const operationsChat = openLine
    ? switcher.some((d) => d.device_id === openLine.group && d.is_operations)
    : isOperationsChat(data, waDevices);
  const clientsModel = useMemo(() => models.find((m) => m.name === 'clients') ?? null, [models]);
  // A person linked to a client, with no profile of their own: their chat is never the client's, even where the client's
  // second number is this one and this browser linked them for a moment.
  const linkedTo = useLinkedTo(phone, !operationsChat).filter((person) => !person.has_profile);
  const isLinkedPerson = linkedTo.length > 0;
  const linkedClient = useMemo<AppRecord | null>(() => {
    if (!clientsModel || operationsChat || isLinkedPerson) return null;
    const clientRecords = records[clientsModel.id] ?? [];
    if (storedClientLinkId) {
      const stored = clientRecords.find((r) => r.id === storedClientLinkId);
      if (stored) return stored;
    }
    if (!phone) return null;
    return matchRecordByPhone(phone, clientRecords, phoneFieldSlugs(clientsModel));
  }, [clientsModel, records, storedClientLinkId, phone, operationsChat, isLinkedPerson]);
  const clientLinkId = linkedClient?.id ?? null;
  // A linked client this browser does not hold (the inbox key alone, or own/team clients): the server gives its name
  // within the person's chat scope, and the conversation never offers to add the customer again. Nothing else of the
  // client opens: its page, details and follow-ups still follow Sales `clients.*` (coordinator, 16 Dec).
  const unreadClientId = !linkedClient && clientsModel && !operationsChat && !isLinkedPerson && storedClientLinkId
    ? storedClientLinkId.toLowerCase() : null;
  const inboxClient = useInboxChatClient(unreadClientId);
  const clientUnread = inboxClient.status === 'found' || inboxClient.status === 'loading' || inboxClient.status === 'failed';
  const canEditClient = useCanEditRecord(clientsModel, linkedClient);
  const linkedClientData = linkedClient ? (linkedClient.data as Record<string, unknown>) : null;
  const linkedClientName =
    (linkedClientData?.client_name as string | null | undefined) ??
    (linkedClientData?.name as string | null | undefined) ??
    null;

  // Detailed preference chips for the linked client (unit type, budget,
  // bedrooms, area, location, direction, amenities, …). Same source data as
  // the list-pane chips, just the full set.
  const geoNames = useMemo(() => buildGeoNameMap(models, records), [models, records]);
  const prefChips = useMemo<ClientPrefDetailChip[]>(
    () => (linkedClientData ? buildDetailedClientPrefChips(linkedClientData, clientsModel, geoNames, isAr) : []),
    [linkedClientData, clientsModel, geoNames, isAr],
  );
  const preferredProjectIds = useMemo(() => clientLinkId ? clientActiveOptionRefs(models, records, clientLinkId, 'project').map(o => o.sourceId) : [], [models, records, clientLinkId]);
  // Client options land a moment after the first paint: until then the add
  // button cannot tell "already saved" from "new", so it shows as busy.
  const optionsPending = useModelsPending(CLIENT_OPTIONS_MODELS);

  // ── Project-message action buttons (finder-style, in the thread) ──────
  // A project message shows View-details / Add-to-options / Units on its bubble.
  // ChatDetail owns the handlers because it knows the linked client; MessageThread
  // just forwards them per message. Client-dependent buttons disable without a
  // linked client (operator choice, 2026-09-27).
  const allProjectsModel = useMemo(() => models.find((m) => m.name === 'all_projects') ?? null, [models]);
  const [unitsProject, setUnitsProject] = useState<{ id: string; name: string } | null>(null);
  const [detailsProjectId, setDetailsProjectId] = useState<string | null>(null);
  const projectLayer = useHistoryLayer('project-details');
  const [savingOptionId, setSavingOptionId] = useState<string | null>(null);
  // What the last «إضافة لخيارات العميل» said, per project, shown on that bubble's strip (UI-C5, BW-CH-3).
  const [optionNotices, setOptionNotices] = useState<Record<string, string>>({});
  const chatPdf = useMemo(() => chatPdfFromClient(linkedClient), [linkedClient]);

  const resolveProjectName = useCallback(
    (projectId: string): string => {
      const rec = allProjectsModel ? (records[allProjectsModel.id] ?? []).find((r) => r.id === projectId) : null;
      const d = rec?.data as Record<string, unknown> | undefined;
      return (d?.project_name as string) || (d?.name as string) || t.project;
    },
    [allProjectsModel, records, t.project],
  );

  const renderProjectActions = useCallback(
    (projectId: string): MessageProjectActions => ({
      clientLinked: !!clientLinkId,
      saved: !optionsPending && preferredProjectIds.includes(projectId),
      saving: optionsPending || savingOptionId === projectId,
      notice: optionNotices[projectId] || null,
      onDetails: () => { setDetailsProjectId(projectId); projectLayer.show(); },
      onUnits: () => setUnitsProject({ id: projectId, name: resolveProjectName(projectId) }),
      onAddOption: () => {
        if (!clientLinkId) return;
        setSavingOptionId(projectId);
        void (async () => {
          try {
            const res = await saveClientOption({
              clientId: clientLinkId,
              sourceType: 'project',
              sourceId: projectId,
              sourceName: resolveProjectName(projectId),
              addedFrom: 'manual',
            });
            // The button itself turns into «ضمن خيارات العميل» when it went through (P5.5); anything else is said on
            // the bubble's strip: a project eliminated earlier is not brought back here, and a refusal says why.
            const notice = res.outcome === 'eliminated_exists'
              ? t.optionEliminated
              : !res.ok
                ? `${t.optionFailed}: ${res.conflict ? saveConflictText(res.conflict, isAr) : failureWords(new Error(res.reason ?? ''), isAr)}`
                : '';
            setOptionNotices((current) => ({ ...current, [projectId]: notice }));
          } finally {
            setSavingOptionId(null);
          }
        })();
      },
    }),
    [clientLinkId, preferredProjectIds, optionsPending, savingOptionId, resolveProjectName, t.optionFailed, t.optionEliminated, projectLayer, optionNotices, isAr],
  );


  // Advertiser whose phone matches this chat — computed live (nothing is
  // stored on the chat), so a fresh REGA lookup links instantly. The model
  // refs are lifted so we have their ids for the in-chat record popups below.
  // Archived (D47): no model → no advertiser match → no link to an archived page.
  const advertisersModel = useMemo(
    () => (isRetiredModel('advertisers') ? null : models.find((m) => m.name === 'advertisers') ?? null),
    [models],
  );
  const contactsModel = useMemo(() => models.find((m) => m.name === 'contacts') ?? null, [models]);
  const matchedAdvertiser = useMemo(() => {
    if (!advertisersModel || !phone) return null;
    return matchRecordByPhone(phone, records[advertisersModel.id] ?? [], phoneFieldSlugs(advertisersModel));
  }, [advertisersModel, records, phone]);
  const matchedAdvertiserName = matchedAdvertiser
    ? ((matchedAdvertiser.data as Record<string, unknown>).name as string | null) ?? null
    : null;

  // Address-book contact whose phone matches this chat — computed live exactly
  // like the advertiser above, so a contact saved from this header links
  // instantly and a deleted one unlinks on its own. Nothing is stored on the
  // chat record.
  const matchedContact = useMemo(() => {
    if (!contactsModel || !phone) return null;
    return matchRecordByPhone(phone, records[contactsModel.id] ?? [], phoneFieldSlugs(contactsModel));
  }, [contactsModel, records, phone]);

  // Project officer whose phone matches this chat — a developer's/marketer's
  // coordinator we notify about client visits (the receiving end of "Notify
  // officer"). Matched live like the contact/advertiser above; nothing is stored
  // on the chat, so an officer saved from this header links instantly.
  const officersModel = useMemo(() => models.find((m) => m.name === 'project_officers') ?? null, [models]);
  const matchedOfficer = useMemo(() => {
    if (!officersModel || !phone) return null;
    return matchRecordByPhone(phone, records[officersModel.id] ?? [], phoneFieldSlugs(officersModel));
  }, [officersModel, records, phone]);
  const matchedOfficerName = matchedOfficer
    ? ((matchedOfficer.data as Record<string, unknown>).name as string | null) ?? null
    : null;

  // Our own name for this number (client, else contact, else project officer)
  // wins over the WhatsApp push name — see resolveChatDisplayName.
  const name = (inboxClient.status === 'found' ? inboxClient.name : null) ?? resolveChatDisplayName(data, matchedContact, linkedClient, matchedOfficer);

  // Collapse the conversation's top section (CRM actions, meta, preference
  // chips, study card) so the thread owns the height — especially useful in
  // split view where the chat column is narrow. Persisted; desktop-only effect.
  // Null until the person chooses: then every computer starts with it hidden (E1, Sales design move 3b: live chat is
  // full height, the messages start under one header row); «الإجراءات» shows it and the choice is remembered.
  const [headerChoice, setHeaderChoice] = useState<boolean | null>(() => {
    try {
      const stored = appLocalStorage.getItem('wassell_chat_header_collapsed');
      return stored === '1' ? true : stored === '0' ? false : null;
    } catch {
      return null;
    }
  });
  // The conversation pane itself (FCL-UI-5): a short pane, wherever it sits (a laptop, under the Sales shell), starts
  // with the top section hidden.
  const [detailEl, setDetailEl] = useState<HTMLDivElement | null>(null);
  const shortWindow = useShortPane(detailEl);
  const extraId = useId();
  const headerCollapsed = headerChoice ?? true;
  const toggleHeaderCollapsed = () => {
    const next = !headerCollapsed;
    setHeaderChoice(next);
    try {
      appLocalStorage.setItem('wassell_chat_header_collapsed', next ? '1' : '0');
    } catch {
      /* non-fatal */
    }
  };
  // Phone: the CRM actions and the conversation's status live in ONE actions sheet (keeps the header compact so the
  // thread owns the screen; P3.6 one pop-up). Computer: the status in the same sheet, opened from «حالة المحادثة».
  const [sheet, setSheet] = useState<'actions' | 'status' | null>(null);
  // "Complete WhatsApp Follow-Up" popup (shown when Done/Resolve is clicked and
  // an active WhatsApp follow-up exists for the linked client).
  const [showCompleteFollowup, setShowCompleteFollowup] = useState(false);
  // Assisted lead capture (unlinked chat → propose + approve a client).
  const [showLeadIntake, setShowLeadIntake] = useState(false);
  // Address-book capture (unlinked chat → save just a name + number).
  const [showContactIntake, setShowContactIntake] = useState(false);
  // Project-officer capture (unlinked chat → save a developer/marketer officer).
  const [showOfficerIntake, setShowOfficerIntake] = useState(false);
  const [showRouteToLeasing, setShowRouteToLeasing] = useState(false);
  // «الموافقة على التسويق»: for whoever holds a WhatsApp consent key (docs/whatsapp/workspace.md "Consent").
  const [showConsent, setShowConsent] = useState(false);
  const canConsentView = useHas('whatsapp', 'whatsapp.consent.view');
  const canConsentManage = useHas('whatsapp', 'whatsapp.consent.manage');
  const canConsentRecord = useHas('sales', 'conversations.consent_record');
  const canConsent = canConsentView || canConsentManage || canConsentRecord;
  const canRouteToLeasing = useCanRouteToLeasing();
  // "Log an interaction" — record an off-task call/visit result.
  const [showLogInteraction, setShowLogInteraction] = useState(false);
  // Book an appointment / record a visit straight from the conversation — the
  // same Quick modals the Follow-up Workspace uses, minus a source follow-up.
  const [showBookAppointment, setShowBookAppointment] = useState(false);
  const [showRecordVisit, setShowRecordVisit] = useState(false);
  // In-chat record popup for a matched CONTACT / ADVERTISER (a plain record with
  // no bespoke page). Opening it never navigates away — RecordFormModal overlay
  // with an "Open full page" escape hatch.
  const [recordPopup, setRecordPopup] = useState<
    { modelId: string; recordId: string; href: string } | null
  >(null);
  // The linked CLIENT opens the full 360 cockpit over the chat (the purpose-built page, not the generic form), as a
  // history entry of its own (C1): the phone's back returns to the conversation.
  const clientLayer = useHistoryLayer('client');
  // Projects & Units browser — its overlay lives HERE (not inside the sheet), so
  // closing the mobile action sheet can't unmount it before it opens.
  const [showProjectsBrowser, setShowProjectsBrowser] = useState(false);

  // The linked client's active WhatsApp follow-up (open/in_progress). Resolving
  // the chat should complete THIS task through the normal follow-up path rather
  // than silently closing the conversation. Prefer the task linked to this exact
  // chat (completed_by_chat_id); else the most recently created open one.
  const followupsModel = useMemo(() => models.find((m) => m.name === 'followups') ?? null, [models]);
  const activeWaFollowup = useMemo(() => {
    if (!followupsModel || !clientLinkId) return null;
    const rows = (records[followupsModel.id] ?? []).filter((r) => {
      const d = r.data as Record<string, unknown>;
      if (firstId(d.client_id) !== clientLinkId) return false;
      if (readFollowupType(d) !== 'whatsapp_follow_up') return false;
      const st = (typeof d.followup_status === 'string' && d.followup_status) ? d.followup_status : 'open';
      return st === 'open' || st === 'in_progress';
    });
    if (rows.length === 0) return null;
    const linked = rows.find((r) => (r.data as Record<string, unknown>).completed_by_chat_id === recordId);
    if (linked) return linked;
    return rows.slice().sort((a, b) => new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime())[0];
  }, [followupsModel, records, clientLinkId, recordId]);

  // The client's current open follow-up of ANY type, for the task bar. Same
  // rule as the AI lane's matcher (_cos_match_open_followup): a WhatsApp task
  // first, else the newest open task — so the bar and the suggestion always
  // point at the same task.
  const activeTask = useMemo(() => {
    if (activeWaFollowup) return activeWaFollowup;
    if (!followupsModel || !clientLinkId) return null;
    const rows = (records[followupsModel.id] ?? []).filter((r) => {
      const d = r.data as Record<string, unknown>;
      if (firstId(d.client_id) !== clientLinkId) return false;
      const st = (typeof d.followup_status === 'string' && d.followup_status) ? d.followup_status : 'open';
      return st === 'open' || st === 'in_progress';
    });
    if (rows.length === 0) return null;
    return rows.slice().sort((a, b) => new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime())[0];
  }, [activeWaFollowup, followupsModel, records, clientLinkId]);
  // BW-W3A-9: the client's other open tasks, most overdue first, so an older late task is never hidden behind the
  // newer one the bar shows.
  const otherOpenTasks = useMemo(
    () => (followupsModel ? otherOpenTasksOf(records[followupsModel.id] ?? [], clientLinkId, activeTask?.id ?? null) : []),
    [followupsModel, records, clientLinkId, activeTask],
  );
  // BW-FCL-2: the task whose outcome led to «حجز موعد»; the appointment is linked to it (null: the WhatsApp task).
  const [bookingTaskId, setBookingTaskId] = useState<string | null>(null);
  // FCL-UI-1: the actions a short window keeps off its one line.
  const [showMoreActions, setShowMoreActions] = useState(false);
  const [showOpenTasks, setShowOpenTasks] = useState(false);
  // Completion modal opened from the task bar / the AI card (never resolves the chat). `taskId`: another open task
  // chosen from the open tasks' list; none means the bar's task.
  const [taskOutcome, setTaskOutcome] = useState<{ suggestion: ChatOutcomeSuggestion | null; preselect: boolean; taskId?: string } | null>(null);
  const recordTaskOutcome = useCallback(
    (suggestion: ChatOutcomeSuggestion | null, preselect: boolean) => setTaskOutcome({ suggestion, preselect }),
    [],
  );
  const outcomeTask = taskOutcome?.taskId ? otherOpenTasks.find((r) => r.id === taskOutcome.taskId) ?? null : activeTask;
  // The AI's suggested outcome for activeTask — loaded ONCE here and shared by
  // the AI card's «النتائج» tab and the task bar's chip (one subscription).
  const outcomeSuggestion = useChatOutcomeSuggestion(clientLinkId, activeTask ?? null);
  // The agent review pop-up (the task bar's chip and «مراجعة المساعد»). The standard pop-up handles Escape and
  // returns focus to what opened it.
  const [showAgentReview, setShowAgentReview] = useState(false);
  // A result said in the conversation itself (a logged interaction), above the message box — never a toast over it.
  const [detailNotice, setDetailNotice] = useState<{ text: string; tone: 'success' | 'info' } | null>(null);
  // UI-M1: on a phone with the keyboard up, the chips and the task bar fold away so the thread keeps its height.
  const [composerFocused, setComposerFocused] = useState(false);

  // Resolve-or-prompt: closing a chat with an active WhatsApp follow-up opens
  // the completion popup instead of silently resolving. Reopen / archive and
  // chats with no active follow-up take the direct patchChat path.
  const requestStatusChange = async (next: ChatStatus) => {
    if (next === 'resolved' && activeWaFollowup) {
      setShowCompleteFollowup(true);
      return;
    }
    try {
      await patchChat(chatWid ?? '', { status: next });
    } catch (err) {
      // patchChat already reverted the change and showed the error toast; the
      // buttons calling this do not await it, so a re-throw here would only
      // become an unhandled rejection (seen on a phone run, 2026-10-05).
      console.error('[ChatDetail] status change failed:', err);
    }
  };

  const Back = backIcon(standardDirection(language));

  // Zero out unread_count whenever we open this chat — and again whenever a
  // new message lands while it stays open (the Realtime bump increments the
  // badge even though the user is looking right at the thread). newestMessageId
  // changes on every arrival, so this effect re-fires and re-clears.
  const newestMessageId = useAppStore((s) => {
    if (!chatWid) return null;
    const msgs = s.chatMessages[chatWid];
    return msgs && msgs.length > 0 ? msgs[msgs.length - 1]?.id ?? null : null;
  });
  const newestInboundId = useAppStore((s) => {
    const msgs = (chatWid && s.chatMessages[chatWid]) || [];
    for (let i = msgs.length - 1; i >= 0; i -= 1) if (msgs[i]?.flow === 'in') return msgs[i]!.id;
    return null;
  });
  // A per-number chat clears only its own numbers' unread. Joined into a key so
  // a fresh array per render does not re-fire the effect.
  const openLineDevices = openLine?.devices.join(',') ?? '';
  // BW-S7-5 (default, for the owner to confirm): opening a chat clears its unread only for the chat's owner (or when
  // it has none), or once this person replies in it; a manager looking at someone else's chat leaves it unread.
  const chatOwners = [data?.client_owner, data?.owner]
    .map((v) => (Array.isArray(v) ? v[0] : v))
    .filter((v): v is string => typeof v === 'string' && v.length > 0);
  const ownsChat = chatOwners.length === 0 || (!!currentUserId && chatOwners.includes(currentUserId));
  const newestPendingOut = useAppStore((s) => {
    if (!chatWid) return false;
    const msgs = s.chatMessages[chatWid];
    const last = msgs && msgs.length > 0 ? msgs[msgs.length - 1] : undefined;
    return !!last && last.flow === 'out' && !!last.pending;
  });
  const repliedHere = useRef(false);
  useEffect(() => { repliedHere.current = false; }, [chatWid]);
  if (newestPendingOut) repliedHere.current = true;
  useEffect(() => {
    if (chatWid && (ownsChat || repliedHere.current)) markChatAsRead(chatWid, openLineDevices ? openLineDevices.split(',') : undefined);
  }, [chatWid, newestMessageId, markChatAsRead, openLineDevices, ownsChat, newestPendingOut]);

  // C2: the conversation's title takes focus when it opens — unless the person is already somewhere else (a box),
  // so focus is never taken from typing (wave 2 lesson 1). The row that opened it counts as "nowhere else".
  const titleRef = useRef<HTMLHeadingElement>(null);
  const focused = useRef(false);
  useEffect(() => {
    if (focused.current || !record || !titleRef.current) return;
    focused.current = true;
    const active = document.activeElement;
    if (active && active !== document.body && !(active instanceof HTMLElement && active.closest('[data-chat-row]'))) return;
    titleRef.current.focus({ preventScroll: true });
  }, [record]);
  // Turning a tablet or folding the side menu changes the header's buttons and may hide the list: focus that was on
  // a part now gone moves to the title; focus anywhere else (the message box) stays.
  const shownNarrow = useRef(narrow);
  useLayoutEffect(() => {
    if (shownNarrow.current === narrow) return;
    shownNarrow.current = narrow;
    const active = document.activeElement;
    if (!active || active === document.body || active.getClientRects().length === 0) titleRef.current?.focus({ preventScroll: true });
  }, [narrow]);

  // The client status panel (owner, Chats round 4): beside the chat where the page has room, else a sheet opened from
  // the client's name. «الشكل السابق» shows the client actions as the conversation had them; the choice is remembered.
  const [panelView, setPanelViewState] = useState<ClientPanelView>(() => {
    try { return appLocalStorage.getItem('wassell_chat_client_panel') === 'previous' ? 'previous' : 'status'; } catch { return 'status'; }
  });
  const setPanelView = (next: ClientPanelView) => {
    setPanelViewState(next);
    try { appLocalStorage.setItem('wassell_chat_client_panel', next); } catch { /* non-fatal */ }
  };
  const [showClientSheet, setShowClientSheet] = useState(false);
  const users = useAppStore((s) => s.users);
  // When the customer last wrote (an official line's 24-hour window), from the messages this browser holds.
  const newestInboundAt = useAppStore((s) => {
    if (!chatWid) return null;
    const msgs = s.chatMessages[chatWid];
    if (!msgs) return null;
    // Only this line's messages: the window is per line (a message on another line does not open this one).
    const lineId = answerLine?.device_id ?? null;
    for (let i = msgs.length - 1; i >= 0; i -= 1) {
      const m = msgs[i];
      if (m?.flow === 'in' && (!lineId || !m.device_id || m.device_id === lineId)) return m.date;
    }
    return null;
  });

  if (!record) {
    if (!initialized) {
      return <div className="chats-detail chats-detail--state"><LoadingShapes variant="record" label={t.opening} /></div>;
    }
    return (
      <div className="chats-detail chats-detail--state" dir={standardDirection(language)}>
        <EmptyState
          icon={icons.whatsapp}
          message={t.notFound}
          action={narrow ? { label: t.backToChats, icon: <Back />, onClick: () => navigate(chatsBase) } : undefined}
        />
      </div>
    );
  }

  // Open a record as an IN-CHAT popup instead of navigating away. The linked
  // MOBILE-ONLY: opening a record stays in the chat as an overlay (client → the
  // full 360 cockpit; contact / advertiser → the generic record overlay). On
  // the LAPTOP we keep the original behaviour — the client opens in a new tab
  // and contact / advertiser navigate to their record page — so desktop is
  // unchanged from before.
  const openClientProfile = clientLinkId
    ? isMobile
      ? () => clientLayer.show()
      : () => window.open(`/model/clients/${clientLinkId}`, '_blank', 'noopener')
    : null;
  const openClientView = openClientProfile && !sidePanel ? () => setShowClientSheet(true) : openClientProfile;
  const openContactRecord =
    matchedContact && contactsModel
      ? isMobile
        ? () => setRecordPopup({ modelId: contactsModel.id, recordId: matchedContact.id, href: `/model/contacts/${matchedContact.id}` })
        : () => navigate(`/model/contacts/${matchedContact.id}`)
      : null;
  const openAdvertiserRecord =
    matchedAdvertiser && advertisersModel
      ? isMobile
        ? () => setRecordPopup({ modelId: advertisersModel.id, recordId: matchedAdvertiser.id, href: `/model/advertisers/${matchedAdvertiser.id}` })
        : () => navigate(`/model/advertisers/${matchedAdvertiser.id}`)
      : null;
  const openOfficerRecord =
    matchedOfficer && officersModel
      ? isMobile
        ? () => setRecordPopup({ modelId: officersModel.id, recordId: matchedOfficer.id, href: `/model/project_officers/${matchedOfficer.id}` })
        : () => navigate(`/model/project_officers/${matchedOfficer.id}`)
      : null;

  // Props shared by the CRM-actions cluster, rendered inline on desktop and
  // inside the mobile actions sheet — ONE source of truth, no duplicated markup.
  const crmActionProps = {
    isAr,
    phone,
    clientId: clientLinkId,
    matchedContact,
    matchedAdvertiser,
    matchedAdvertiserName,
    matchedOfficer,
    matchedOfficerName,
    onOpenProjectsBrowser: () => setShowProjectsBrowser(true),
    onOpenClient: openClientProfile,
    onOpenContact: openContactRecord,
    onOpenAdvertiser: openAdvertiserRecord,
    onOpenOfficer: openOfficerRecord,
    onLogInteraction: () => setShowLogInteraction(true),
    onBookAppointment: () => { setBookingTaskId(null); setShowBookAppointment(true); },
    onRecordVisit: () => setShowRecordVisit(true),
    onAgentReview: () => setShowAgentReview(true),
    onLeadIntake: operationsChat || clientUnread ? null : () => setShowLeadIntake(true),
    clientUnread,
    clientUnreadConfirmed: inboxClient.status === 'found',
    onContactIntake: () => setShowContactIntake(true),
    onOfficerIntake: () => setShowOfficerIntake(true),
    // A renter goes to Property Management «التأجير والعقود»; never from an internal operations conversation.
    // A chat with no number and no client has nobody for the leasing team to reach (review BW m3).
    onRouteToLeasing: canRouteToLeasing && !operationsChat && (phone || clientLinkId) ? () => setShowRouteToLeasing(true) : null,
    onMarketingConsent: canConsent && !operationsChat && chatWid ? () => setShowConsent(true) : null,
  };

  // The client status panel's facts (owner, Chats round 4): all read from what the conversation already holds.
  const clientOwnerId = linkedClientData ? firstId(linkedClientData.client_owner) : null;
  const ownerUser = clientOwnerId ? users.find((u) => u.id === clientOwnerId) : undefined;
  const ownerName = ownerUser ? ((isAr ? ownerUser.name_ar : ownerUser.name_en) || ownerUser.name_ar || ownerUser.name_en || null) : null;
  const mainProjectId = linkedClientData ? firstId(linkedClientData.main_project_id) : null;
  const panelOpenTasks = activeTask ? [activeTask, ...otherOpenTasks] : [];
  const panelDoneTasks = followupsModel && clientLinkId
    ? (records[followupsModel.id] ?? [])
      .filter((r) => {
        const d = r.data as Record<string, unknown>;
        return firstId(d.client_id) === clientLinkId && d.followup_status === 'completed';
      })
      .sort((a, b) => (b.updated_at ?? '').localeCompare(a.updated_at ?? ''))
    : [];
  const officialChat = chatLineKind === 'official';
  const windowLeftMs = officialChat && newestInboundAt ? Date.parse(newestInboundAt) + 24 * 3_600_000 - Date.now() : 0;
  // Unknown (no message from the customer loaded here) shows nothing rather than a guess (P13.S3.5).
  const windowHoursLeft = !officialChat || !newestInboundAt ? undefined : windowLeftMs > 0 ? Math.ceil(windowLeftMs / 3_600_000) : null;
  const answerLineName = answerLine ? ((isAr ? answerLine.friendly_name_ar : answerLine.friendly_name_en) || answerLine.phone || null) : null;
  const showsPanel = !operationsChat && !isLinkedPerson;
  const clientPanel = (phoneSheet: boolean) => (
    <ClientStatusPanel
      view={panelView}
      onViewChange={setPanelView}
      client={linkedClient}
      name={name}
      phone={phone}
      lineName={answerLineName}
      windowHoursLeft={windowHoursLeft}
      officialLine={officialChat}
      ownerName={ownerName}
      projectName={mainProjectId ? resolveProjectName(mainProjectId) : null}
      projectCount={preferredProjectIds.length}
      openTasks={panelOpenTasks}
      doneTasks={panelDoneTasks}
      lastMessage={lastMessageAt ? { at: lastMessageAt, fromClient: data?.last_message_flow === 'in' } : null}
      onOpenFile={openClientProfile ? () => { if (!phoneSheet) { openClientProfile(); return; } setShowClientSheet(false); afterOverlayClose(openClientProfile); } : null}
      onAddClient={crmActionProps.onLeadIntake}
      phoneSheet={phoneSheet}
      previous={(
        <>
          {prefChips.length > 0 && <PrefChips chips={prefChips} isAr={isAr} />}
          {linkedClient && <div className="chats-head__interest chats-head__interest--sheet"><MainProjectInterest client={linkedClient} canEdit={canEditClient} fixedToScreen /></div>}
          <CrmActions {...crmActionProps} onOpenClient={openClientProfile} layout="sheet" close={() => setShowClientSheet(false)} />
        </>
      )}
    />
  );

  // The header-collapse only takes effect on desktop (the mobile header is
  // already a slim bar with the CRM actions in a sheet), so a choice made on a
  // laptop can't blank the mobile header via the shared appLocalStorage flag.
  const collapsedHeader = headerCollapsed && !isMobile;
  const closed = status === 'resolved' || status === 'archived';
  const Title = narrow ? 'h1' : 'h2';
  // The name stays whole beside the computer header's buttons: where the pane has no room for it (a page of 920 px,
  // both panes), «إنهاء المحادثة» says «إنهاء» first, and shows its icon alone only if that is still too wide (a double
  // tick alone reads as "read" in a chat, UI-NC-1). The hidden section's «الإجراءات» keeps its words (FCL-UI-1, UI-NC-2):
  // past that, a long name ends in «…». The words come back when the pane widens (the shared useFitSteps, 14 Dec 2026).
  const headRef = useRef<HTMLElement>(null);
  const doneSteps = !narrow && canClose ? 2 : 0;
  const headStep = useFitSteps(headRef, doneSteps, (head) => textIsCut(headName(head)),
    [language, name, closed, status, chatLineKind ?? '', collapsedHeader].join('|'));
  const doneFit: DoneFit = headStep >= 2 ? 'icon' : headStep === 1 ? 'short' : 'full';
  // A name that still ends in «…» gives itself whole in its tooltip (14 Dec 2026); a whole name's tooltip does not repeat it.
  const nameCut = useTextCut(headRef, headName);
  const avatarLetter = (name.trim().charAt(0) || '#').toUpperCase();
  const statusOptions: ChatStatus[] = ['active', 'resolved', 'archived'];

  const detailView = (
    <div ref={setDetailEl} className={`chats-detail${shortWindow ? ' chats-detail--short' : ''}`} dir={standardDirection(language)} lang={language}>
      {/* FCL-UI-5: the header, the top section, the task bar and the thread scroll together when they do not all fit;
          the thread keeps at least 280 px and the message box below is always the pane's last row, never scrolled. */}
      <div className="chats-detail__body">
      {/* Header — compact messaging-style bar. On a phone the CRM stack and the status move OUT of the bar (into
          the actions sheet) so the thread owns the screen; a computer keeps the full inline header. */}
      <header ref={headRef} className="chats-head safe-top">
        {/* Back, where the list is not beside the conversation (a phone, a narrow page) */}
        {narrow && <IconButton label={`${t.back}: ${t.backToChats}`} icon={<Back />} onClick={() => navigate(chatsBase)} />}
        {openClientView ? (
          // P13.S2.1, say it once: the name beside it is the button that opens the client's file; the avatar opens it too for a pointer
          // or a finger, without being a second stop for the keyboard and screen readers.
          <span onClick={openClientView} className="chats-avatar chats-avatar--head chats-avatar--button" aria-hidden="true">
            {avatarLetter}
          </span>
        ) : (
          <span className="chats-avatar chats-avatar--head" aria-hidden="true">{avatarLetter}</span>
        )}
        <div className="chats-head__main">
          <div className="chats-head__title-row">
            <Title ref={titleRef} tabIndex={-1} className="chats-head__name" dir="auto" title={!openClientView && nameCut ? name : undefined}>
              {openClientView ? (
                <button type="button" onClick={openClientView} className="chats-head__name-button" title={nameCut ? `${name} — ${sidePanel ? t.viewClient : t.client}` : sidePanel ? t.viewClient : t.client}>{name}</button>
              ) : name}
            </Title>
            {/* The line's kind beside the name; a phone puts it on the next line with the status, so the name keeps its room. */}
            {chatLineKind && !narrow && (
              <StatusChip tone={LINE_KIND_TONE[chatLineKind]} className={`chats-head__line chats-head__line--${chatLineKind}`}>
                {lineKindLabel(chatLineKind, isAr)}
              </StatusChip>
            )}
            {/* With the line's kind there, the default «active» is left out on a computer too, so Arabic keeps one row (UI-S0-2). */}
            {!narrow && (status !== 'active' || !chatLineKind) && <StatusChip tone={statusTone(status)}>{statusLabel(status, isAr)}</StatusChip>}
          </div>
          {(phone || narrow) && (
            <p className="chats-head__meta">
              {/* Phone: the status and the number share one line (UI-M1). */}
              {/* With the line's kind on this line too, the default «active» status is left out so it stays one line. */}
              {narrow && (status !== 'active' || !chatLineKind) && <><StatusChip tone={statusTone(status)}>{statusLabel(status, isAr)}</StatusChip>{' '}</>}
              {narrow && chatLineKind && (
                <><StatusChip tone={LINE_KIND_TONE[chatLineKind]} className={`chats-head__line chats-head__line--${chatLineKind}`}>{lineKindLabel(chatLineKind, isAr)}</StatusChip>{' '}</>
              )}
              {phone && <bdi dir="ltr" className="chats-head__number">{formatPhone(phone)}</bdi>}
              {/* The chat's kind and last message time: a short window leaves them out for the thread (BW-W3A-1). */}
              {!collapsedHeader && !narrow && !shortWindow && (
                <>
                  <span aria-hidden="true"> · </span>{kindLabel(kind, isAr)}
                  {headerLastAt && <><span aria-hidden="true"> · </span>{t.last}<Num>{whenText(headerLastAt, language)}</Num></>}
                </>
              )}
            </p>
          )}
        </div>

        {/* Computer: collapse the client section, the status, Done / Reopen. */}
        {!narrow && (
          <div className="chats-head__tools">
            {/* Hidden, the section's button says what it brings back (the actions), not only a chevron. UI-3B-2: one
                button that stays in place, so focus stays on it; it says whether the section is open (aria-expanded),
                and shown it is its icon alone with its words as its name. */}
            <Button tone="quiet" icon={collapsedHeader ? <ChevronDown /> : <ChevronUp />} onClick={toggleHeaderCollapsed}
              compact={!collapsedHeader} aria-expanded={!collapsedHeader} aria-controls={collapsedHeader ? undefined : extraId}
              title={collapsedHeader ? t.showTop : t.hideTop} className="chats-head__toggle">
              {collapsedHeader ? t.showActions : t.hideTop}
            </Button>
            {canClose && <IconButton label={t.more} icon={<MoreVertical />} onClick={() => setSheet('status')} aria-haspopup="dialog" disabled={!chatWid} />}
            {canClose && <DoneButton chatWid={chatWid} closed={closed} isAr={isAr} onChange={requestStatusChange} fit={doneFit} />}
          </div>
        )}

        {/* Phone trailing cluster: call · actions sheet. */}
        {narrow && (
          <div className="chats-head__tools">
            {phone && <MaqsamCallButton phone={phone} isAr={isAr} compact className="chats-icon-link" />}
            <IconButton label={t.actions} icon={<LayoutGrid />} onClick={() => setSheet('actions')} aria-haspopup="dialog" />
          </div>
        )}
      </header>

      {isLinkedPerson && <div className="px-4 pt-2"><LinkedPersonNote people={linkedTo} /></div>}

      {/* CRM actions inline, the preference chips and the main project — COMPUTER ONLY and not when the header is
          collapsed (re-clicking the chevron brings them back). */}
      {!narrow && !collapsedHeader && (
        <div id={extraId} className="chats-head__extra">
          {/* FCL-UI-1: a short window keeps the actions on one line; the rest are under «المزيد». */}
          <CrmActions {...crmActionProps} layout="inline" compact={shortWindow} onMore={() => setShowMoreActions(true)} />
          {/* BW-W3A-1: the preference chips and the main project share one row (one line on a short window). */}
          {(prefChips.length > 0 || linkedClient) && (
            <div className="chats-head__profile">
              {prefChips.length > 0 && <PrefChips chips={prefChips} isAr={isAr} />}
              {linkedClient && <div className="chats-head__interest"><MainProjectInterest client={linkedClient} canEdit={canEditClient} fixedToScreen /></div>}
            </div>
          )}
        </div>
      )}
      {/* Phone: the preference picture in one row under the header, so a long list never pushes the thread down. */}
      {narrow && !composerFocused && prefChips.length > 0 && <PrefChips chips={prefChips} isAr={isAr} oneRow />}

      {/* The «توليد دراسة» study strip (StudyJobCard) was removed from the chat
          on 2026-09-30 (operator request). The component and the study
          pipeline stay in the repo; studies are produced from a Claude Code
          session (/client-study) instead. */}

      {/* The client's open follow-up, where the rep works; a chip points to the
          AI's suggested outcome. Stays visible when the header is collapsed:
          recording the outcome is the one CRM step every conversation needs. */}
      {clientLinkId && activeTask && !(narrow && composerFocused) && (
        <ChatTaskBar
          key={clientLinkId}
          compact={narrow || shortWindow || collapsedHeader}
          task={activeTask}
          live={outcomeSuggestion.live}
          onRecordOutcome={recordTaskOutcome}
          onShowSuggestion={() => recordTaskOutcome(outcomeSuggestion.live, false)}
          others={otherOpenTasks}
          onShowOthers={() => setShowOpenTasks(true)}
        />
      )}

      {/* Thread — full-bleed scroll area on mobile, framed card on desktop. */}
      <div className="chats-detail__thread">
        <MessageThread chatWid={chatWid ?? ''} line={threadLine} renderProjectActions={renderProjectActions} />
      </div>
      </div>

      {/* Composer — mounted ONLY once the conversation identity is resolved.
          Until then the rep sees why, instead of an enabled box whose sends
          would be rejected on the way out (see conversationIdentity.ts).
          Edge-to-edge and pinned at the bottom on mobile; inset on desktop. */}
      <div
        className="chats-detail__composer safe-bottom"
        onFocus={() => setComposerFocused(true)}
        onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setComposerFocused(false); }}
      >
        {detailNotice && (
          <p className={`chats-composer__notice chats-composer__notice--${detailNotice.tone} chats-detail__notice`} role="status">
            <span className="chats-composer__notice-text">{detailNotice.text}</span>
            <IconButton label={t.dismiss} icon={<X />} onClick={() => setDetailNotice(null)} />
          </p>
        )}
        {chatWid && (
          <StopLine
            key={chatWid}
            chatWid={chatWid}
            newest={`${newestMessageId ?? ''}:${lastMessageAt ?? ''}`}
            inbound={newestInboundId}
            onUndone={() => detailEl?.querySelector<HTMLElement>('.chats-composer__input')?.focus({ preventScroll: true })}
          />
        )}
        {nameLine && answerLine && (
          <ChatLineName line={answerLine} lines={switcher} others={lineRows.filter((row) => row.group !== answerLine.device_id)} onOpenLine={(next) => onOpenLine?.(next)} />
        )}
        {identity.status === 'ready' && chatLineKind === 'official' && (
          <OfficialChatBar chat={identity} lastMessageAt={lastMessageAt} />
        )}
        {identity.status === 'ready' && chatLineKind === 'wassel' && !isOperationsChat(data, waDevices) && (
          <WasselLineActions companyHasOfficialLine={companyHasOfficialLine} />
        )}
        {identity.status === 'ready' ? <Composer identity={identity} draft={draft} /> : !whatsappReadiness.sendingEnabled && chatWid && kind === 'user' ? <OfflineChatDraft key={chatWid} draft={draft} isAr={isAr} /> : (
          <div className="chats-composer chats-composer--waiting" role="status" aria-busy={identity.status === 'loading' || undefined}>
            {identity.status === 'loading' && <span className="standard-visually-hidden">{t.loadingIdentity}</span>}
            <span>{conversationIdentityMessage(identity, isAr)}</span>
          </div>
        )}
      </div>

      {/* The phone's actions sheet (CRM actions, the main project, the status) and the computer's status sheet. */}
      <Overlay
        open={sheet !== null}
        onClose={() => setSheet(null)}
        title={sheet === 'status' ? t.status : t.actions}
      >
        <div className="chats-form">
          {chatWid && canClose && (
            <div className="chats-form__group">
              <span className="chats-form__label">{t.status}</span>
              <ChoiceButtons
                label={t.status}
                options={statusOptions.map((value) => ({ value, label: statusLabel(value, isAr) }))}
                value={statusOptions.includes(status as ChatStatus) ? status : 'active'}
                onChange={(value) => {
                  setSheet(null);
                  // The completion pop-up (resolving with a WhatsApp task) opens once this one has closed.
                  if (value !== status) afterOverlayClose(() => { void requestStatusChange(value as ChatStatus); });
                }}
              />
            </div>
          )}
          {sheet === 'actions' && (
            <>
              {linkedClient && <div className="chats-head__interest chats-head__interest--sheet"><MainProjectInterest client={linkedClient} canEdit={canEditClient} fixedToScreen /></div>}
              <CrmActions {...crmActionProps} layout="sheet" close={() => setSheet(null)} />
            </>
          )}
        </div>
      </Overlay>

      <Overlay open={showMoreActions} onClose={() => setShowMoreActions(false)} title={t.moreActions}>
        <CrmActions {...crmActionProps} layout="sheet" omit={['projects', 'client']} close={() => setShowMoreActions(false)} />
      </Overlay>

      <Overlay
        open={showAgentReview && !!clientLinkId}
        onClose={() => setShowAgentReview(false)}
        title={t.agentReview}
        phonePresentation="full-screen"
      >
        {clientLinkId && <ClientAgentReview key={clientLinkId} clientId={clientLinkId} isAr={isAr} />}
      </Overlay>

      {/* Linked CLIENT → the full 360 cockpit over the chat (never a page nav), as its own history entry. */}
      {clientLayer.open && clientLinkId && (
        <FullScreenLayer label={t.clientPage} onClose={clientLayer.hide}>
          <ClientDetailPage clientId={clientLinkId} onClose={clientLayer.hide} />
        </FullScreenLayer>
      )}

      {/* Projects & Units browser — its own overlay, mounted here so the
          actions sheet closing can never unmount it mid-open. */}
      {showProjectsBrowser && (
        <Suspense fallback={<LoadingShapes variant="cards" label={t.opening} />}>
          <ProjectsUnitsBrowser clientId={clientLinkId} chatWid={chatWid} chatLine={threadLine} deviceId={identity.status === 'ready' ? identity.deviceId : openLine?.group ?? null} onClose={() => setShowProjectsBrowser(false)} />
        </Suspense>
      )}

      {/* Project-message "Details" button → the rich project page over the chat
          (embedded mode: recordId + onClose), NOT a route change — the
          conversation stays mounted underneath; back closes it (C1). */}
      {projectLayer.open && detailsProjectId && (
        <FullScreenLayer label={t.projectPage} onClose={projectLayer.hide}>
          <ProjectDetailPage
            recordId={detailsProjectId}
            modelName="all_projects"
            onClose={projectLayer.hide}
          />
        </FullScreenLayer>
      )}

      {/* Project-message "Units" button → the finder's units modal for that
          project (browse + send unit PDFs into this chat when a client is linked). */}
      {unitsProject && (
        <Suspense fallback={<LoadingShapes variant="cards" label={t.opening} />}>
          <ProjectUnitsModal
            item={{ source: 'all_projects', project_id: unitsProject.id, project_name: unitsProject.name } as unknown as FinderMatch}
            isAr={isAr}
            clientId={clientLinkId}
            chatPdf={chatPdf}
            onClose={() => setUnitsProject(null)}
          />
        </Suspense>
      )}

      {/* In-chat record popup — a matched CONTACT / ADVERTISER (no bespoke page)
          opened as an overlay, with an "Open full page" escape hatch. */}
      {recordPopup && (
        <Suspense fallback={<LoadingShapes variant="form" label={t.opening} />}>
          <RecordFormModal
            modelId={recordPopup.modelId}
            recordId={recordPopup.recordId}
            openInPageHref={recordPopup.href}
            onClose={() => setRecordPopup(null)}
          />
        </Suspense>
      )}

      {/* Assisted lead capture — approve a proposed client from this chat,
          then pick the first follow-up channel (call now vs WhatsApp). */}
      {showLeadIntake && !clientLinkId && (
        <LeadIntakeModal
          phone={phone ?? ''}
          suggestedName={name !== '—' ? name : ''}
          lastInboundAt={(data?.last_message_flow === 'in' ? lastMessageAt : null)}
          onClose={() => setShowLeadIntake(false)}
        />
      )}

      {/* Address-book capture — name + number only, no sales machinery. */}
      {showContactIntake && !clientLinkId && (
        <ContactIntakeModal
          phone={phone ?? ''}
          suggestedName={name !== '—' ? name : ''}
          onClose={() => setShowContactIntake(false)}
        />
      )}

      {chatWid && <MarketingConsent open={showConsent} chatWid={chatWid} onClose={() => setShowConsent(false)} />}
      {/* «تحويل لفريق التأجير»: a real name only, never the number the chat shows in its place (review UI-RTL-1). */}
      <RouteToLeasingOverlay
        open={showRouteToLeasing}
        from="chat"
        refId={recordId}
        name={linkedClientName ?? (name !== '—' && !/^[+\d][\d\s()-]*$/.test(name) ? name : '')}
        askName={!clientLinkId}
        onClose={() => setShowRouteToLeasing(false)}
      />
      {/* Project-officer capture — save this number as a developer/marketer
          officer we coordinate visits with. Coverage is linked later. */}
      {showOfficerIntake && !matchedOfficer && (
        <OfficerIntakeModal
          phone={phone ?? ''}
          suggestedName={name !== '—' ? name : ''}
          onClose={() => setShowOfficerIntake(false)}
        />
      )}

      {/* Log an interaction — record an off-task call/visit result; defaults
          to completing the client's current open task. */}
      {showLogInteraction && clientLinkId && (
        <LogInteractionModal
          clientId={clientLinkId}
          clientName={linkedClientName ?? name}
          chatRecordId={recordId}
          defaultDirection="whatsapp"
          proposedTaskId={activeTask?.id ?? null}
          onClose={() => setShowLogInteraction(false)}
          onRecorded={(text, tone) => setDetailNotice({ text, tone })}
        />
      )}

      {/* Book an appointment — the Workspace's Quick modal, sans source
          follow-up. Fires the appointment workflows via saveRecord. */}
      {showBookAppointment && (
        <QuickAppointmentModal
          clientId={clientLinkId}
          phone={phone}
          salesRep={currentUserId}
          followupId={appointmentFollowupId(bookingTaskId, activeWaFollowup?.id ?? null)}
          onClose={() => { setShowBookAppointment(false); setBookingTaskId(null); }}
          onSaved={() => { setShowBookAppointment(false); setBookingTaskId(null); }}
        />
      )}

      {/* Record a visit — the Workspace's Quick modal, sans source follow-up.
          Fires the Visit → After-Visit workflow via saveRecord. */}
      {showRecordVisit && (
        <QuickVisitModal
          clientId={clientLinkId}
          clientName={linkedClientName ?? name}
          phone={phone}
          salesRep={currentUserId}
          followupId={activeWaFollowup?.id ?? null}
          onClose={() => setShowRecordVisit(false)}
        />
      )}

      {/* Complete WhatsApp Follow-Up — records the outcome on the existing
          follow-up (workflow moves the client), then resolves the chat. */}
      {showCompleteFollowup && activeWaFollowup && followupsModel && (
        <CompleteWhatsAppFollowupModal
          followup={activeWaFollowup}
          followupModel={followupsModel}
          chatRecordId={recordId}
          clientId={clientLinkId}
          clientStage={(linkedClientData?.client_stage as string | undefined) ?? null}
          clientStatus={(linkedClientData?.client_status as string | undefined) ?? null}
          phone={phone}
          onResolveChat={() => patchChat(chatWid ?? '', { status: 'resolved' })}
          onOpenChat={() => setShowCompleteFollowup(false)}
          onClose={() => setShowCompleteFollowup(false)}
        />
      )}
      {/* Record the outcome from the task bar — same completion modal, but the
          chat stays open (the rep is still talking to the client). */}
      {/* BW-W3A-9: every open task of the client, the bar's first, then the most overdue; each records its own outcome. */}
      <Overlay open={showOpenTasks && !!activeTask} onClose={() => setShowOpenTasks(false)} title={t.openTasks}>
        {activeTask && (
          <ul className="chats-open-tasks">
            {[activeTask, ...otherOpenTasks].map((task) => (
              <OpenTaskRow
                key={task.id}
                task={task}
                current={task.id === activeTask.id}
                onRecord={() => {
                  setShowOpenTasks(false);
                  afterOverlayClose(() => setTaskOutcome({ suggestion: null, preselect: false, taskId: task.id === activeTask.id ? undefined : task.id }));
                }}
              />
            ))}
          </ul>
        )}
      </Overlay>
      {taskOutcome && outcomeTask && followupsModel && (
        <CompleteWhatsAppFollowupModal
          key={`${outcomeTask.id}:${taskOutcome.suggestion?.id ?? 'none'}:${taskOutcome.preselect}`}
          followup={outcomeTask}
          followupModel={followupsModel}
          chatRecordId={recordId}
          clientId={clientLinkId}
          clientStage={(linkedClientData?.client_stage as string | undefined) ?? null}
          clientStatus={(linkedClientData?.client_status as string | undefined) ?? null}
          phone={phone}
          suggestion={taskOutcome.suggestion}
          preselect={taskOutcome.preselect}
          resolveChatOnComplete={false}
          onBookAppointment={() => { setBookingTaskId(outcomeTask.id); setTaskOutcome(null); setShowBookAppointment(true); }}
          onResolveChat={() => undefined}
          onOpenChat={() => setTaskOutcome(null)}
          onClose={() => setTaskOutcome(null)}
        />
      )}

      {/* The client status panel as a sheet, where the page has no room for it beside the chat (a phone, a narrow page). */}
      <Overlay open={showClientSheet && showsPanel} onClose={() => setShowClientSheet(false)} title={t.client}>
        {clientPanel(true)}
      </Overlay>
    </div>
  );

  // One wrapper always, so the conversation is never mounted again when the panel comes or goes (the header's fit
  // measures keep watching the same element).
  return (
    <div className="chats-detail-row">
      {detailView}
      {sidePanel && showsPanel && <aside className="chats-detail-row__panel" aria-label={t.client}>{clientPanel(false)}</aside>}
    </div>
  );
}

// ─── Helpers ────────────────────────────────────────────────────────

/**
 * A short conversation pane on a computer: the top section starts hidden, the task bar is one row and the actions are
 * one line (BW-W3A-1, FCL-UI-5). Measured on the pane itself, so the app's top bar and a workspace's section bar count;
 * before the first measure, the window's height stands in. Either of two measures makes it short:
 * - the pane is under 760 px tall;
 * - the room the app leaves it, from its top to the window's bottom, is under 800 px. Since the flush P13 frame
 *   (9cad7ac6) a Sales conversation fills the window under a 105 px frame: on a 1366 × 900 laptop its pane is 794 px
 *   and its room 795, and with the top section shown its messages are at their 280 px floor, so it still starts hidden.
 *   The Chats page outside a workspace keeps its section shown there: on TEST its pane is 770 and its room 819
 *   (RV-QC-CHATS-1), so the limit sits under that.
 */
const SHORT_PANE = 760;
const SHORT_ROOM = 800;
function useShortPane(element: HTMLElement | null) {
  const computer = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(min-width: 768px)').matches;
  const [short, setShort] = useState(() => computer() && window.innerHeight <= 900);
  // Measured before the first paint, so the guess above never shows for a frame (UI-CSP-1).
  useLayoutEffect(() => {
    if (!element) return;
    const update = () => {
      const box = element.getBoundingClientRect();
      if (box.height > 0) setShort(computer() && (box.height < SHORT_PANE || window.innerHeight - (box.top + window.scrollY) < SHORT_ROOM));
    };
    update();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(element);
    window.addEventListener('resize', update);
    return () => { observer?.disconnect(); window.removeEventListener('resize', update); };
  }, [element]);
  return short;
}

/** One open task in the client's open tasks list: its type, due time, how late, and its own «تسجيل النتيجة». */
function OpenTaskRow({ task, current, onRecord }: { task: AppRecord; current: boolean; onRecord: () => void }) {
  const language = useStandardLanguage();
  const isAr = language === 'ar';
  const t = TEXT[language];
  const due = (task.data as Record<string, unknown>).scheduled_datetime;
  const dueMs = dueTime(task);
  const lateBy = Number.isFinite(dueMs) ? Date.now() - dueMs : 0;
  return (
    <li className="chats-open-tasks__row">
      <div className="chats-open-tasks__copy">
        <span className="chats-open-tasks__type">{taskTypeLabel(task, isAr)}</span>
        <span className="chats-open-tasks__meta">
          {typeof due === 'string' && Number.isFinite(dueMs) && <Num>{t.due}{whenText(due, language)}</Num>}
          {current && <StatusChip tone="quiet">{t.currentTask}</StatusChip>}
          {lateBy > 60_000 && <StatusChip tone="danger"><Num>{lateWords(lateBy, language)}</Num></StatusChip>}
        </span>
      </div>
      <Button tone="secondary" onClick={onRecord}>{t.record}</Button>
    </li>
  );
}

/** Chip tone per preference kind — sand for what the client wants, quiet for where and how (B1.3). */
const DETAIL_CHIP_TONES: Record<ClientPrefDetailChip['kind'], StatusTone> = {
  unit_type: 'sand',
  budget: 'sand',
  bedrooms: 'sand',
  area: 'sand',
  location: 'quiet',
  distance: 'quiet',
  amenities: 'quiet',
  objective: 'sand',
  setting: 'quiet',
  notes: 'quiet',
};

/** The linked client's preference picture as chips (one row on a phone, wrapping on a computer). */
function PrefChips({ chips, isAr, oneRow = false }: { chips: ClientPrefDetailChip[]; isAr: boolean; oneRow?: boolean }) {
  return (
    <ul className={`chats-prefs${oneRow ? ' chats-prefs--row' : ''}`} aria-label={isAr ? 'ما يبحث عنه العميل' : 'What the client looks for'}>
      {chips.map((chip) => (
        <li key={chip.key} title={chip.title ?? chip.text}>
          <StatusChip tone={DETAIL_CHIP_TONES[chip.kind]} className="chats-chip--clip">{chip.text}</StatusChip>
        </li>
      ))}
    </ul>
  );
}

/**
 * The CRM action cluster for a conversation — Projects/Units browser, the
 * linked-client / advertiser / contact links, Client options, Log interaction,
 * agent review, and (for an unlinked chat) Add-as-client / Add-contact.
 *
 * ONE definition, two placements: rendered inline under the header on desktop
 * (`layout="inline"`) and inside the phone's actions sheet (`layout="sheet"`,
 * full-width rows). `close` is passed only in the sheet, so tapping an
 * action dismisses the sheet before its modal/drawer/nav takes over.
 */
function CrmActions({
  isAr,
  phone,
  matchedContact,
  matchedAdvertiser,
  matchedAdvertiserName,
  matchedOfficer,
  matchedOfficerName,
  onOpenProjectsBrowser,
  onOpenClient,
  onOpenContact,
  onOpenAdvertiser,
  onOpenOfficer,
  onLogInteraction,
  onBookAppointment,
  onRecordVisit,
  onAgentReview,
  onLeadIntake,
  clientUnread = false,
  clientUnreadConfirmed = false,
  onContactIntake,
  onOfficerIntake,
  onRouteToLeasing,
  onMarketingConsent,
  layout,
  close,
  compact = false,
  onMore,
  omit = [],
}: {
  isAr: boolean;
  phone: string | null;
  matchedContact: AppRecord | null;
  matchedAdvertiser: AppRecord | null;
  matchedAdvertiserName: string | null;
  matchedOfficer: AppRecord | null;
  matchedOfficerName: string | null;
  onOpenProjectsBrowser: () => void;
  onOpenClient: (() => void) | null;
  onOpenContact: (() => void) | null;
  onOpenAdvertiser: (() => void) | null;
  onOpenOfficer: (() => void) | null;
  onLogInteraction: () => void;
  onBookAppointment: () => void;
  onRecordVisit: () => void;
  onAgentReview: () => void;
  /** Null on an internal operations conversation: it is never a lead. */
  onLeadIntake: (() => void) | null;
  /** The chat is linked to a client this person cannot open: no client, contact or officer intake for it. */
  clientUnread?: boolean;
  /** The server confirmed that linked client: only then does the note say so (nothing while it is asked). */
  clientUnreadConfirmed?: boolean;
  onContactIntake: () => void;
  onOfficerIntake: () => void;
  /** «تحويل لفريق التأجير»: null when the person may not, the company does not rent, or it is an operations chat. */
  onRouteToLeasing: (() => void) | null;
  /** «الموافقة على التسويق»: null without a WhatsApp consent key, or on an operations chat. */
  onMarketingConsent: (() => void) | null;
  layout: 'inline' | 'sheet';
  clientId?: string | null;
  close?: () => void;
  /** One line (a short computer window): the call as an icon, projects, the client and «المزيد» for the rest. */
  compact?: boolean;
  onMore?: () => void;
  /** Actions already on the line, left out of the «المزيد» sheet. */
  omit?: string[];
}) {
  const sheet = layout === 'sheet';
  // Every tap closes the sheet first (no-op on desktop), then runs the action.
  const run = (fn: () => void) => () => {
    if (!close) { fn(); return; }
    // The sheet closes first; the action's own pop-up opens after it, so focus lands inside it (BW-CH-4).
    close();
    afterOverlayClose(fn);
  };
  const action = (key: string, icon: JSX.Element, label: string, onClick: () => void, title?: string) => omit.includes(key) ? null : (
    <Button key={key} tone="secondary" icon={icon} onClick={run(onClick)} title={title} fullWidth={sheet}>
      <span className="chats-action__label">{label}</span>
    </Button>
  );

  if (compact && layout === 'inline' && onMore) {
    return (
      <div className="chats-actions chats-actions--inline chats-actions--line">
        <MaqsamCallButton phone={phone} isAr={isAr} compact className="standard-button standard-button--secondary chats-link-button chats-call--icon" />
        {action('projects', <LayoutGrid />, isAr ? 'المشاريع والوحدات' : 'Projects & units', onOpenProjectsBrowser,
          isAr ? 'تصفح المشاريع والوحدات دون مغادرة المحادثة' : 'Browse projects & units without leaving the conversation')}
        {onOpenClient && action('client', <User />, isAr ? 'ملف العميل' : 'Client profile', onOpenClient, isAr ? 'عرض ملف العميل' : 'View client profile')}
        <Button tone="secondary" icon={<MoreHorizontal />} onClick={onMore} aria-haspopup="dialog">{isAr ? 'المزيد' : 'More'}</Button>
      </div>
    );
  }

  return (
    <div className={`chats-actions chats-actions--${layout}`}>
      {/* The call is a real tel: link (the calling session's PhoneCallButton). Not in the phone sheet: the phone
          header has it already. */}
      {!sheet && <MaqsamCallButton phone={phone} isAr={isAr} className="standard-button standard-button--secondary chats-link-button" />}
      {/* Projects & Units — the browser overlay lives in ChatDetail (not here),
          so tapping this closes the sheet first, then opens it. */}
      {action('projects', <LayoutGrid />, isAr ? 'المشاريع والوحدات' : 'Projects & units', onOpenProjectsBrowser,
        isAr ? 'تصفح المشاريع والوحدات دون مغادرة المحادثة' : 'Browse projects & units without leaving the conversation')}
      {matchedContact && onOpenContact && action('contact', <Contact />, isAr ? 'جهة اتصال' : 'Contact', onOpenContact,
        isAr ? 'عرض بطاقة جهة الاتصال' : 'View contact record')}
      {matchedAdvertiser && onOpenAdvertiser && action('advertiser', <Megaphone />,
        `${isAr ? 'معلن: ' : 'Advertiser: '}${matchedAdvertiserName ?? (isAr ? 'عرض البطاقة' : 'open record')}`, onOpenAdvertiser,
        isAr ? 'عرض بطاقة المعلن' : 'View advertiser record')}
      {matchedOfficer && onOpenOfficer && action('officer', <UserCheck />,
        `${isAr ? 'مسؤول مشروع: ' : 'Project officer: '}${matchedOfficerName ?? (isAr ? 'عرض البطاقة' : 'open record')}`, onOpenOfficer,
        isAr ? 'عرض بطاقة مسؤول المشروع' : 'View project officer record')}
      {onOpenClient ? (
        <>
          {action('client', <User />, isAr ? 'ملف العميل' : 'Client profile', onOpenClient, isAr ? 'عرض ملف العميل' : 'View client profile')}
          {/* Log interaction / book appointment / record visit live in ONE
              «أدوات» pop-up (operator request 2026-09-27) to keep the header short; listed in place in the sheet. */}
          <ChatToolsMenu
            inline={sheet}
            onLogInteraction={run(onLogInteraction)}
            onBookAppointment={run(onBookAppointment)}
            onRecordVisit={run(onRecordVisit)}
            onRouteToLeasing={onRouteToLeasing ? run(onRouteToLeasing) : undefined}
            onMarketingConsent={onMarketingConsent ? run(onMarketingConsent) : undefined}
          />
          {action('agent', <Sparkles />, isAr ? 'مراجعة المساعد' : 'Agent review', onAgentReview)}
        </>
      ) : (
        <>
          {onLeadIntake && action('lead', <UserPlus />, isAr ? 'إضافة كعميل' : 'Add as a client', onLeadIntake,
            isAr ? 'إنشاء عميل من هذا الرقم وبدء المتابعة' : 'Create a client from this phone and start the follow-up')}
          {clientUnreadConfirmed && <StatusChip tone="quiet">{isAr ? 'مرتبط بعميل لا تملك صلاحية فتح ملفه' : 'Linked to a client whose profile you cannot open'}</StatusChip>}
          {!clientUnread && !matchedContact && action('add-contact', <Contact />, isAr ? 'إضافة جهة اتصال جديدة' : 'Add a new contact', onContactIntake,
            isAr ? 'حفظ الاسم والرقم فقط — بدون إنشاء عميل أو مهمة متابعة' : 'Save just the name and number — no client, no follow-up task')}
          {!clientUnread && !matchedOfficer && action('add-officer', <UserCheck />, isAr ? 'إضافة كمسؤول مشروع' : 'Add as project officer', onOfficerIntake,
            isAr ? 'حفظ الرقم كمسؤول مشروع (من مطوّر أو مسوّق) ننسّق معه الزيارات' : 'Save this number as a developer/marketer project officer we coordinate visits with')}
          {onRouteToLeasing && action('leasing', <KeyRound />, routeToLeasingLabel(isAr ? 'ar' : 'en'), onRouteToLeasing, routeToLeasingHint(isAr ? 'ar' : 'en'))}
          {onMarketingConsent && action('consent', <BadgeCheck />, consentLabel(isAr ? 'ar' : 'en'), onMarketingConsent, consentHint(isAr ? 'ar' : 'en'))}
        </>
      )}
    </div>
  );
}

/**
 * One-click close for a finished conversation. Sets status 'resolved'
 * (what the list's Open/Closed filter reads); on an already-closed chat
 * it flips to Reopen. Same optimistic patchChat path as the status
 * choices — the store reverts and says why on failure. A secondary button: the composer's send is the main one.
 */
/** How much of «إنهاء المحادثة» the header has room for beside the name: its words, «إنهاء», or its icon alone. */
type DoneFit = 'full' | 'short' | 'icon';

/** The header's name: its button when it opens the client, or the title itself. */
function headName(head: HTMLElement): Element | null {
  return head.querySelector('.chats-head__name-button') ?? head.querySelector('.chats-head__name');
}

function DoneButton({
  chatWid,
  closed,
  isAr,
  onChange,
  fit = 'full',
}: {
  chatWid: string | null;
  closed: boolean;
  isAr: boolean;
  onChange: (status: ChatStatus) => Promise<void>;
  fit?: DoneFit;
}) {
  // The full words stay the button's name for a screen reader when it shows «إنهاء» (M1, TEST quick check 14 Dec 2026)
  // or its icon alone; «إنهاء» begins the name, so a person who says what they see still reaches it.
  const words = closed ? (isAr ? 'إعادة فتح' : 'Reopen') : isAr ? 'إنهاء المحادثة' : 'Done';
  const shown = fit === 'short' && !closed && isAr ? 'إنهاء' : words;
  return (
    <Button
      tone="secondary"
      compact={fit === 'icon'}
      aria-label={shown === words ? undefined : words}
      icon={closed ? <RotateCcw /> : <CheckCheck />}
      disabled={!chatWid}
      onClick={async () => {
        if (!chatWid) return;
        try {
          await onChange(closed ? 'active' : 'resolved');
        } catch {
          // the store says why and reverts; nothing more to do here.
        }
      }}
      title={
        closed
          ? (isAr ? 'إعادة فتح المحادثة' : 'Reopen this conversation')
          : (isAr ? 'إنهاء المحادثة — تظهر ضمن «مغلقة»' : 'End this conversation — moves to “Closed”')
      }
    >
      {shown}
    </Button>
  );
}

function statusTone(status: string): StatusTone {
  return status === 'active' ? 'success' : 'quiet';
}

function statusLabel(status: string, isAr: boolean): string {
  const map: Record<string, { ar: string; en: string }> = {
    active: { ar: 'نشط', en: 'Active' },
    resolved: { ar: 'مغلقة', en: 'Closed' },
    archived: { ar: 'مؤرشف', en: 'Archived' },
  };
  const entry = map[status];
  if (!entry) return status;
  return isAr ? entry.ar : entry.en;
}

function kindLabel(kind: string, isAr: boolean): string {
  const map: Record<string, { ar: string; en: string }> = {
    user: { ar: 'محادثة فردية', en: 'Direct chat' },
    group: { ar: 'مجموعة', en: 'Group' },
    channel: { ar: 'قناة', en: 'Channel' },
  };
  const entry = map[kind];
  if (!entry) return kind;
  return isAr ? entry.ar : entry.en;
}

// Used by ChatsSplitPage for the no-selection placeholder pane.
export function ChatDetailEmptyPane({ isAr }: { isAr: boolean }) {
  return (
    <div className="chats-detail chats-detail--state" dir={isAr ? 'rtl' : 'ltr'}>
      <EmptyState
        icon={icons.whatsapp}
        message={isAr ? 'اختر محادثة من القائمة. الرسائل الواردة تظهر فوراً دون تحديث.' : 'Select a conversation. New messages arrive live without refresh.'}
      />
    </div>
  );
}
