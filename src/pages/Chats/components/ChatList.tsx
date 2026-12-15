import { useCollectionPagination } from '@/lib/records/useCollectionPagination';
import CollectionPager from '@/components/ui/CollectionPager';
import { whatsappReadiness } from '@/lib/whatsappReadiness';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { chatPath, useChatsBasePath } from '../chatsBasePath';
import { RefreshCw, Plus } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore, useCan } from '@/lib/access/useAccess';
import StartChatModal from './StartChatModal';
import { buildClientPrefChips, buildGeoNameMap, isClosedChat, type ClientPrefChip } from '../lib/prefChips';
import { deviceIdString, matchRecordByPhone, phoneFieldSlugs } from '@/lib/haberchat/normalize';
import { resolveChatDisplayName } from '../lib/chatDisplayName';
import { chatClientLink, clientLinkState, useChatClientStates } from '../lib/chatClients';
import { isRetiredModel } from '@/lib/featureFlags';
import { chatLineKindOf, chatLineRows, hasBothLineKinds, isOperationsChat, LINE_KIND_TONE, lineKindLabel, lineLabel, switcherLines, type ChatLineRow, type LineKind } from '../lib/chatLines';
import { useChatLineFilter } from '../lib/lineFilter';
import type { AppRecord } from '@/types';
import { IconButton } from '@/components/ui/standard/Button';
import { FilterChip, StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { SearchBox } from '@/components/ui/standard/SearchBox';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { EmptyState, LoadingShapes } from '@/components/ui/standard/States';
import { Tabs } from '@/components/ui/standard/Tabs';
import { Num } from '@/components/ui/standard/Num';
import { icons } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage } from '@/components/ui/standard/language';
import { listTime } from './chatFormat';
import { arabicCount, MESSAGES } from '@/lib/arabicCount';
import './chats.css';
import './chatList.css';

/**
 * Left-pane conversation list. Embedded inside ChatsSplitPage.
 * Rows are sorted by last_message_at desc. Selecting a row updates the
 * URL — the split page's right pane picks up the new recordId and swaps
 * the detail view.
 *
 * Tabs split the inbox by who's on the other end: All / Clients (linked to a
 * live clients record) / Advertisers (phone matches an `advertisers` record —
 * computed live, so a fresh REGA lookup links its chat instantly) / Other
 * (developers, offices, unknown numbers…). The Clients tab adds an Open /
 * Closed filter (a chat is closed by the Done button in the detail header,
 * or archived) and each client row carries preference chips
 * (unit type · area · location).
 *
 * Drawn with the design standard: the standard tabs (P6), filter chips (P11.3), a labelled search box (P7.7),
 * Latin digits and Riyadh days (B6.1, C4), and the empty and loading states (S1, S2). The list is every chat the
 * person can see (the store reads them all), so the search covers the whole inbox and no count is a lower bound.
 */

type ChatTab = 'all' | 'clients' | 'advertisers' | 'operations' | 'other';
type ClientFilter = 'open' | 'waiting' | 'closed';

// `/model/chats` and `/model/chats/:recordId` are separate route entries, so
// opening a chat REMOUNTS this component. Keep the last chosen tab/filter at
// module scope so the list doesn't snap back to "All / Open" on every click.
let lastTab: ChatTab = 'all';
let lastClientFilter: ClientFilter = 'open';
// And the search, so back from a conversation keeps what was typed (F5), and the row it was opened from (C2).
let lastSearch = '';
let lastOpenedRow: string | null = null;

const TEXT = {
  ar: {
    title: 'المحادثات',
    newChat: 'محادثة جديدة',
    refresh: 'تحديث',
    refreshing: 'جارٍ التحديث',
    lines: 'رقم الواتساب',
    allLines: 'كل الأرقام',
    search: 'بحث في المحادثات',
    searchShort: 'بحث',
    tabs: 'نوع المحادثات',
    all: 'الكل',
    clients: 'العملاء',
    advertisers: 'المعلنون',
    operations: 'العمليات',
    other: 'أخرى',
    filter: 'حالة محادثات العملاء',
    open: 'مفتوحة',
    waiting: 'بانتظار الرد',
    closed: 'مغلقة',
    noMatches: 'لا توجد نتائج',
    noMatchesHint: 'لا توجد محادثة تطابق البحث أو هذا التبويب.',
    clearSearch: 'مسح البحث',
    none: 'لا توجد محادثات بعد. تظهر هنا رسائل العملاء فور وصولها.',
    loading: 'جارٍ تحميل المحادثات',
    contact: 'جهة اتصال',
    clientDeleted: 'العميل محذوف',
    officer: 'مسؤول مشروع',
    advertiser: 'معلن · ',
    resolved: 'مغلقة',
    archived: 'مؤرشف',
    // The adjective agrees too: «رسالتان غير مقروءتين» (UI-S7-7).
    unread: (n: number) => (n === 2 ? 'رسالتان غير مقروءتين' : `${arabicCount(n, MESSAGES)} غير مقروءة`),
    found: (n: number) => (n === 0 ? 'لا توجد محادثات تطابق البحث' : n === 1 ? 'محادثة واحدة تطابق البحث' : `${n} محادثات تطابق البحث`),
  },
  en: {
    title: 'Chats',
    newChat: 'New chat',
    refresh: 'Refresh',
    refreshing: 'Refreshing',
    lines: 'WhatsApp number',
    allLines: 'All numbers',
    search: 'Search chats',
    searchShort: 'Search',
    tabs: 'Kind of chat',
    all: 'All',
    clients: 'Clients',
    advertisers: 'Advertisers',
    operations: 'Operations',
    other: 'Other',
    filter: 'Client chat status',
    open: 'Open',
    waiting: 'Waiting for reply',
    closed: 'Closed',
    noMatches: 'No matches',
    noMatchesHint: 'No chat matches the search or this tab.',
    clearSearch: 'Clear search',
    none: 'No conversations yet. Client messages appear here as soon as they arrive.',
    loading: 'Loading chats',
    contact: 'Contact',
    clientDeleted: 'Client deleted',
    officer: 'Project officer',
    advertiser: 'Advertiser · ',
    resolved: 'Closed',
    archived: 'Archived',
    unread: (n: number) => `${n} unread messages`,
    found: (n: number) => (n === 0 ? 'No chats match' : n === 1 ? '1 chat matches' : `${n} chats match`),
  },
} as const;

export default function ChatList({ selectedRecordId }: { selectedRecordId: string | null }) {
  const navigate = useNavigate();
  const chatsBase = useChatsBasePath();
  const language = useStandardLanguage();
  const phone = useNarrowScreen();
  const isAr = language === 'ar';
  const t = TEXT[language];
  const initialized = useAppStore((s) => s.initialized);
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const waDevices = useAppStore((s) => s.waDevices);
  const loadChatsFromHaberchat = useAppStore((s) => s.loadChatsFromHaberchat);

  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearchState] = useState(lastSearch);
  const setSearch = (value: string) => { lastSearch = value; setSearchState(value); };
  const [showStartModal, setShowStartModal] = useState(false);
  // Number switcher (All / Sales / Operations / …). Kept in a shared store so
  // the open conversation replies from the same number.
  const selectedLine = useChatLineFilter((s) => s.line);
  const setSelectedLine = useChatLineFilter((s) => s.setLine);
  // UI-CH-1: while the search is in use (focused or holding text) it takes the title's room in the header row.
  const [searchFocused, setSearchFocused] = useState(false);
  const searching = searchFocused || search.length > 0;
  const [tab, setTabState] = useState<ChatTab>(lastTab);
  const [clientFilter, setClientFilterState] = useState<ClientFilter>(lastClientFilter);
  const setTab = (next: ChatTab) => { lastTab = next; setTabState(next); };
  const setClientFilter = (f: ClientFilter) => { lastClientFilter = f; setClientFilterState(f); };

  const chatsModel = useMemo(() => models.find((m) => m.name === 'chats'), [models]);
  const clientsModel = useMemo(() => models.find((m) => m.name === 'clients') ?? null, [models]);
  // Archived (D47): no model → no advertiser matching, so those chats land in «أخرى».
  const advertisersModel = useMemo(
    () => (isRetiredModel('advertisers') ? null : models.find((m) => m.name === 'advertisers') ?? null),
    [models],
  );
  const contactsModel = useMemo(() => models.find((m) => m.name === 'contacts') ?? null, [models]);
  const officersModel = useMemo(() => models.find((m) => m.name === 'project_officers') ?? null, [models]);
  const chatRecords = useMemo(() => (chatsModel ? (records[chatsModel.id] ?? []) : []), [chatsModel, records]);
  const clientRecords = useMemo(() => (clientsModel ? (records[clientsModel.id] ?? []) : []), [clientsModel, records]);
  const advertiserRecords = useMemo(() => (advertisersModel ? (records[advertisersModel.id] ?? []) : []), [advertisersModel, records]);
  const contactRecords = useMemo(() => (contactsModel ? (records[contactsModel.id] ?? []) : []), [contactsModel, records]);
  const officerRecords = useMemo(() => (officersModel ? (records[officersModel.id] ?? []) : []), [officersModel, records]);

  // One chat PER NUMBER: a contact who talked to two of our numbers is two
  // rows, each with its own preview, unread and thread (chatLineRows). Only
  // when more than one number is active; with one number the list is as before.
  const lines = useMemo(() => switcherLines(waDevices), [waDevices]);
  const splitByLine = lines.length > 1;
  // A number hidden or removed since it was picked falls back to "all numbers".
  const activeLine = selectedLine && lines.some((d) => d.device_id === selectedLine) ? selectedLine : null;
  const [searchParams] = useSearchParams();
  const urlLine = searchParams.get('line');
  const rowsOf = useCallback(
    (r: AppRecord): (ChatLineRow | null)[] => {
      if (!splitByLine) return [null];
      const all = chatLineRows(r.data as Record<string, unknown>, lines);
      return activeLine ? all.filter((x) => x.group === activeLine) : all;
    },
    [splitByLine, lines, activeLine],
  );
  const countRows = useCallback((recs: AppRecord[]) => recs.reduce((n, r) => n + rowsOf(r).length, 0), [rowsOf]);
  const lineCounts = useMemo(() => {
    const counts = new Map<string, number>();
    if (!splitByLine) return counts;
    for (const r of chatRecords) {
      for (const row of chatLineRows(r.data as Record<string, unknown>, lines)) {
        counts.set(row.group, (counts.get(row.group) ?? 0) + 1);
      }
    }
    return counts;
  }, [chatRecords, lines, splitByLine]);
  const totalRows = splitByLine ? [...lineCounts.values()].reduce((a, b) => a + b, 0) : chatRecords.length;
  const lineChats = useMemo(
    () => (activeLine ? chatRecords.filter((r) => rowsOf(r).length > 0) : chatRecords),
    [chatRecords, activeLine, rowsOf],
  );
  const lineLabels = useMemo(() => new Map(lines.map((d) => [d.device_id, lineLabel(d, isAr)])), [lines, isAr]);

  const [refreshTick, setRefreshTick] = useState(0);
  const refresh = useCallback(async () => {
    if (!whatsappReadiness.inboundEnabled) return;
    setRefreshing(true);
    setRefreshTick((n) => n + 1);
    try {
      await loadChatsFromHaberchat();
    } finally {
      setRefreshing(false);
    }
  }, [loadChatsFromHaberchat]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleRefresh = () => {
    if (refreshing || !whatsappReadiness.inboundEnabled) return;
    void refresh();
  };

  const clientsById = useMemo(() => {
    const map = new Map<string, AppRecord>();
    for (const c of clientRecords) map.set(c.id, c);
    return map;
  }, [clientRecords]);

  // chat id → matched client, computed live by phone — the SAME digits match
  // used for advertisers/contacts below. This is the fallback for the common
  // case where `client_link` was never persisted (or got reverted by a record
  // refetch): an existing client with this number links on render instead of
  // showing as a brand-new contact. A stored `client_link` still wins when it
  // points at a live client (an admin may have linked to someone other than the
  // phone owner and we respect that).
  const clientByChatId = useMemo(() => {
    const map = new Map<string, AppRecord>();
    const slugs = phoneFieldSlugs(clientsModel);
    if (clientRecords.length === 0 || slugs.length === 0) return map;
    for (const chat of chatRecords) {
      if (isOperationsChat(chat.data as Record<string, unknown>, waDevices)) continue;
      const phone = (chat.data as Record<string, unknown>).phone as string | null | undefined;
      const match = matchRecordByPhone(phone, clientRecords, slugs);
      if (match) map.set(chat.id, match);
    }
    return map;
  }, [chatRecords, clientRecords, clientsModel, waDevices]);

  /** The linked LIVE client for a chat: stored link (if live) else live phone
   *  match. A dangling client_link (deleted client) falls through to the match. */
  const clientOf = useCallback((chat: AppRecord): AppRecord | null => {
    // Internal operations conversations are never leads (see isOperationsChat).
    if (isOperationsChat(chat.data as Record<string, unknown>, waDevices)) return null;
    const link = chatClientLink(chat.data as Record<string, unknown>);
    if (link) {
      const stored = clientsById.get(link);
      if (stored) return stored;
    }
    return clientByChatId.get(chat.id) ?? null;
  }, [clientsById, clientByChatId, waDevices]);

  // chat id → matched record of another kind, computed live by phone (same
  // digits-suffix match as the client linker). Nothing is stored on the chat,
  // so a freshly-created advertiser (REGA lookup), contact or officer links
  // instantly and a deleted one unlinks on its own. A contact or an officer
  // does NOT move the chat out of "Other"; its chip says what kind of number it is.
  const matchByChat = useCallback((model: typeof clientsModel, list: AppRecord[]) => {
    const map = new Map<string, AppRecord>();
    const slugs = phoneFieldSlugs(model);
    if (list.length === 0 || slugs.length === 0) return map;
    for (const chat of chatRecords) {
      const phone = (chat.data as Record<string, unknown>).phone as string | null | undefined;
      const match = matchRecordByPhone(phone, list, slugs);
      if (match) map.set(chat.id, match);
    }
    return map;
  }, [chatRecords]);
  const advertiserByChatId = useMemo(() => matchByChat(advertisersModel, advertiserRecords), [matchByChat, advertisersModel, advertiserRecords]);
  const contactByChatId = useMemo(() => matchByChat(contactsModel, contactRecords), [matchByChat, contactsModel, contactRecords]);
  const officerByChatId = useMemo(() => matchByChat(officersModel, officerRecords), [matchByChat, officersModel, officerRecords]);
  const advertiserOf = useCallback((chat: AppRecord) => advertiserByChatId.get(chat.id) ?? null, [advertiserByChatId]);
  const contactOf = useCallback((chat: AppRecord) => contactByChatId.get(chat.id) ?? null, [contactByChatId]);
  const officerOf = useCallback((chat: AppRecord) => officerByChatId.get(chat.id) ?? null, [officerByChatId]);

  // id → display name for districts + cities (location-chip resolution).
  const geoNames = useMemo(() => buildGeoNameMap(models, records), [models, records]);

  // Search first (spans the linked client's name too), then sort — tab counts
  // are computed on this set so the numbers always match what's listed.
  const searched = useMemo(() => {
    const q = search.trim().toLowerCase();
    const nameOf = (r: AppRecord | null, key: string) => (r ? String((r.data as Record<string, unknown>)[key] ?? '') : '');
    const filtered = q
      ? lineChats.filter((r) => {
          const d = r.data as Record<string, unknown>;
          return [
            (d.name as string | null) ?? '',
            (d.phone as string | null) ?? '',
            (d.last_message_preview as string | null) ?? '',
            nameOf(clientOf(r), 'client_name'),
            nameOf(advertiserOf(r), 'name'),
            nameOf(contactOf(r), 'name'),
            nameOf(officerOf(r), 'name'),
          ].some((value) => value.toLowerCase().includes(q));
        })
      : lineChats;
    return [...filtered].sort((a, b) => {
      const aAt = ((a.data as Record<string, unknown>).last_message_at as string | null) ?? '';
      const bAt = ((b.data as Record<string, unknown>).last_message_at as string | null) ?? '';
      if (aAt === bAt) return a.id.localeCompare(b.id);
      if (!aAt) return 1;
      if (!bAt) return -1;
      return bAt.localeCompare(aAt);
    });
  }, [lineChats, search, clientOf, advertiserOf, contactOf, officerOf]);

  // A linked client that is not in the browser (chatClients.ts): only someone who reads every client loads them all, so
  // for them a missing record is a deleted client; anyone else asks the server about those links. Until access and that
  // answer are in, the list shows it is loading rather than counts that would move.
  const accessStatus = useAccessStore((s) => s.status);
  const accessReady = accessStatus === 'ready' || accessStatus === 'error';
  const readsEveryClient = useCan('sales', 'clients.view') === 'all';
  // `freshness`: the newest change to one of those chats (a reply, a send) or a refresh asks again, so «بانتظار الرد»
  // follows the follow-up as it does for people who load follow-ups (review BW-2).
  const [missingClientLinks, missingFreshness] = useMemo(() => {
    const out: string[] = [];
    let newest = '';
    for (const chat of chatRecords) {
      const data = chat.data as Record<string, unknown>;
      const link = chatClientLink(data);
      if (link && !clientsById.has(link) && !clientByChatId.has(chat.id) && !isOperationsChat(data, waDevices)) {
        out.push(link);
        const at = String(data.last_message_at ?? '') > (chat.updated_at ?? '') ? String(data.last_message_at ?? '') : (chat.updated_at ?? '');
        if (at > newest) newest = at;
      }
    }
    return [out, newest] as const;
  }, [chatRecords, clientsById, clientByChatId, waDevices]);
  const linkedClients = useChatClientStates(missingClientLinks, accessReady, readsEveryClient, `${missingFreshness}#${refreshTick}`);
  const linkStateOf = useCallback((chat: AppRecord) => {
    const data = chat.data as Record<string, unknown>;
    if (isOperationsChat(data, waDevices)) return 'none';
    return clientLinkState(chatClientLink(data), clientOf(chat) !== null, linkedClients);
  }, [clientOf, linkedClients, waDevices]);
  const isClientChat = useCallback((chat: AppRecord) => linkStateOf(chat) === 'client', [linkStateOf]);
  const classifying = !accessReady || linkedClients === null;
  const clientChats = useMemo(() => searched.filter(isClientChat), [searched, isClientChat]);

  // Clients whose WhatsApp follow-up is parked WAITING on the customer
  // (message_sent_waiting_response). Derived, never stored on the chat: the
  // chat files under «بانتظار الرد» while the ball is with the customer and
  // pops back to Open the moment the inbound reconciler flips the task.
  // (2026-07-21 — sales-process improvement plan, Workstream C.)
  const waitingClientIds = useMemo(() => {
    const followupsModel = models.find((m) => m.name === 'followups');
    const followups = followupsModel ? (records[followupsModel.id] ?? []) : [];
    const out = new Set<string>();
    for (const r of followups) {
      const d = r.data as Record<string, unknown>;
      const status = typeof d.followup_status === 'string' && d.followup_status ? d.followup_status : 'open';
      if (['completed', 'cancelled', 'skipped'].includes(status)) continue;
      if (d.whatsapp_state !== 'message_sent_waiting_response') continue;
      const clientId = Array.isArray(d.client_id) ? d.client_id[0] : d.client_id;
      if (typeof clientId === 'string' && clientId) out.add(clientId);
    }
    return out;
  }, [models, records]);

  /** Open-but-parked: the linked client's task is waiting on the customer. */
  const isWaitingChat = useCallback((chat: AppRecord): boolean => {
    if (isClosedChat(chat.data as Record<string, unknown>)) return false;
    const client = clientOf(chat);
    if (client !== null) return waitingClientIds.has(client.id);
    const link = chatClientLink(chat.data as Record<string, unknown>);
    return link !== null && linkedClients?.get(link)?.waiting === true;
  }, [clientOf, waitingClientIds, linkedClients]);
  const advertiserChats = useMemo(() => searched.filter((r) => advertiserOf(r) !== null), [searched, advertiserOf]);
  // Internal operations-line conversations get their own tab.
  const hasOperationsLine = useMemo(() => waDevices.some((d) => d.is_active && d.is_operations), [waDevices]);
  const operationsChats = useMemo(
    () => searched.filter((r) => isOperationsChat(r.data as Record<string, unknown>, waDevices)),
    [searched, waDevices],
  );
  // A chat can be both a client and an advertiser, so tab counts overlap
  // by design — "Other" is strictly none of client, advertiser or operations.
  const otherChats = useMemo(
    () => searched.filter((r) => !isClientChat(r) && advertiserOf(r) === null
      && !isOperationsChat(r.data as Record<string, unknown>, waDevices)),
    [searched, isClientChat, advertiserOf, waDevices],
  );

  const visible = useMemo(() => {
    if (tab === 'advertisers' && advertisersModel) return advertiserChats;
    if (tab === 'other') return otherChats;
    if (tab === 'operations') return operationsChats;
    if (tab !== 'clients') return searched;
    if (clientFilter === 'closed') return clientChats.filter((r) => isClosedChat(r.data as Record<string, unknown>));
    if (clientFilter === 'waiting') return clientChats.filter((r) => isWaitingChat(r));
    // Open = needs us: not closed and not parked with the customer.
    return clientChats.filter((r) => !isClosedChat(r.data as Record<string, unknown>) && !isWaitingChat(r));
  }, [searched, clientChats, advertiserChats, otherChats, operationsChats, tab, clientFilter, isWaitingChat, advertisersModel]);

  // The rows actually shown: each conversation once per number, newest first.
  const visibleRows = useMemo(() => {
    const out: { record: AppRecord; line: ChatLineRow | null }[] = [];
    for (const record of visible) for (const line of rowsOf(record)) out.push({ record, line });
    if (!splitByLine) return out;
    const at = (x: { record: AppRecord; line: ChatLineRow | null }) =>
      x.line?.last_message_at ?? ((x.record.data as Record<string, unknown>).last_message_at as string | null) ?? '';
    return out.sort((a, b) => at(b).localeCompare(at(a)) || a.record.id.localeCompare(b.record.id));
  }, [visible, rowsOf, splitByLine]);

  const resultPage = useCollectionPagination(visibleRows, JSON.stringify([search, tab, clientFilter, activeLine, splitByLine, isAr]));

  const deviceLabels = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of waDevices) {
      map.set(d.device_id, (isAr ? d.friendly_name_ar : d.friendly_name_en) ?? d.phone);
    }
    return map;
  }, [waDevices, isAr]);
  const showDeviceBadges = waDevices.filter((d) => d.is_active).length > 1;
  // Rows say which kind of line they are on when the company has both kinds (owner, 2026-11-15); the open chat always does.
  const showLineKinds = hasBothLineKinds(waDevices);

  const closedCount = useMemo(
    () => countRows(clientChats.filter((r) => isClosedChat(r.data as Record<string, unknown>))),
    [clientChats, countRows],
  );
  const waitingCount = useMemo(
    () => countRows(clientChats.filter((r) => isWaitingChat(r))),
    [clientChats, isWaitingChat, countRows],
  );
  const clientFilters: { id: ClientFilter; label: string; count: number }[] = [
    { id: 'open', label: t.open, count: countRows(clientChats) - closedCount - waitingCount },
    { id: 'waiting', label: t.waiting, count: waitingCount },
    { id: 'closed', label: t.closed, count: closedCount },
  ];

  // C2: back from a conversation puts focus on the row it was opened from — only when nothing else has it, so a
  // person who already tapped into the search box keeps their typing (wave 2 lesson 1). The list remounts on every
  // route change, so the row is remembered at module scope.
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selectedRecordId || !lastOpenedRow) return;
    const key = lastOpenedRow;
    const frame = requestAnimationFrame(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      const row = listRef.current?.querySelector<HTMLElement>(`[data-chat-row="${CSS.escape(key)}"]`);
      if (!row) return;
      lastOpenedRow = null;
      row.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [selectedRecordId, visibleRows.length]);

  // «الكل» lists every chat whatever its client: it shows its rows at once, and only the tabs that sort chats by client
  // wait for the answer (review UI-2). Its counts and its row chips (a deleted client) still appear only once known.
  const sortedTab = tab !== 'all';
  const loading = !initialized || (chatRecords.length === 0 && refreshing) || (classifying && sortedTab);

  const rows = (
    <div ref={listRef} className="chats-list__rows">
      {(!classifying || !sortedTab) && visibleRows.length > 50 && <div className="chats-list__pager"><CollectionPager pagination={resultPage} isAr={isAr} /></div>}
      {loading ? (
        <LoadingShapes variant="list" label={t.loading} rows={6} />
      ) : visibleRows.length === 0 ? (
        search || tab !== 'all' ? (
          <EmptyState
            icon={icons.search}
            message={`${t.noMatches}. ${t.noMatchesHint}`}
            action={search ? { label: t.clearSearch, onClick: () => setSearch('') } : undefined}
          />
        ) : (
          <EmptyState icon={icons.whatsapp} message={t.none} action={{ label: t.newChat, icon: <Plus />, onClick: () => setShowStartModal(true) }} />
        )
      ) : (
        <ul className="chats-list__items">
          {resultPage.items.map(({ record, line }) => {
            const client = clientOf(record);
            const advertiser = advertiserOf(record);
            const officer = officerOf(record);
            const contact = contactOf(record);
            const rowKey = line ? `${record.id}:${line.group}` : record.id;
            // An address without ?line= names it a moment later (ChatAtLine); until then no row of several is marked.
            const selected = record.id === selectedRecordId
              && (!line || (urlLine ? line.group === urlLine : rowsOf(record).length === 1));
            return (
              <li key={rowKey}>
                <ChatRow
                  rowKey={rowKey}
                  record={record}
                  line={line}
                  selected={selected}
                  advertiserName={advertiser ? ((advertiser.data as Record<string, unknown>).name as string | null) ?? null : null}
                  officerName={officer ? ((officer.data as Record<string, unknown>).name as string | null) ?? null : null}
                  displayName={resolveChatDisplayName(record.data as Record<string, unknown>, contact, client, officer)}
                  isContact={contact !== null}
                  clientDeleted={linkStateOf(record) === 'deleted'}
                  prefChips={client ? buildClientPrefChips(client.data as Record<string, unknown>, clientsModel, geoNames, isAr) : []}
                  lineKind={showLineKinds
                    ? chatLineKindOf(line ? line.group : deviceIdString((record.data as Record<string, unknown>).device_id), waDevices, true)
                    : null}
                  deviceLabel={
                    !showDeviceBadges
                      ? null
                      : line
                        ? lineLabels.get(line.group) ?? null
                        : deviceLabels.get((record.data as Record<string, unknown>).device_id as string) ?? null
                  }
                  onClick={() => {
                    lastOpenedRow = rowKey;
                    navigate(chatPath(chatsBase, record.id, line?.group));
                  }}
                />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );

  const tabs: { key: ChatTab; label: string; count: number }[] = [
    { key: 'all', label: t.all, count: countRows(searched) },
    { key: 'clients', label: t.clients, count: countRows(clientChats) },
    ...(advertisersModel ? [{ key: 'advertisers' as const, label: t.advertisers, count: countRows(advertiserChats) }] : []),
    ...(hasOperationsLine ? [{ key: 'operations' as const, label: t.operations, count: countRows(operationsChats) }] : []),
    { key: 'other', label: t.other, count: countRows(otherChats) },
  ];

  return (
    <>
      {showStartModal && <StartChatModal onClose={() => setShowStartModal(false)} />}
      <section className="chats-list" aria-labelledby="chats-list-title" dir={standardDirection(language)}>
        {/* Header — compact on mobile (safe-top clears the notch when installed to the Home Screen). */}
        <div className={"chats-list__head chats-head-row safe-top"}>
          {/* While searching, the title stays for screen readers and gives its room to the search. */}
          <h1 id="chats-list-title" className={`chats-list__title chats-head-title${searching ? ' standard-visually-hidden' : ''}`}>
            {t.title}
            {/* UI-CH-1: on a computer «الكل» already says how many (P13.S2.2), so the search keeps that room. */}
            {phone && lineChats.length > 0 && <>{' '}<Num className="chats-list__count">{countRows(lineChats)}</Num></>}
          </h1>
          {/* P13.S1/S2: the search sits in the list's one header row, so the kinds of chat are the only row above the
              chats; its label stays for screen readers and as the placeholder. */}
          <div className="chats-list__search-room" onFocus={() => setSearchFocused(true)} onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setSearchFocused(false);
          }}>
            <SearchBox label={t.search} placeholder={t.searchShort} value={search} onChange={setSearch} />
          </div>
          <IconButton label={t.newChat} icon={<Plus />} onClick={() => setShowStartModal(true)} />
          <IconButton
            label={refreshing ? t.refreshing : t.refresh}
            icon={<RefreshCw className={refreshing ? 'animate-spin' : ''} />}
            onClick={handleRefresh}
            disabled={refreshing || !whatsappReadiness.inboundEnabled}
            aria-busy={refreshing || undefined}
          />
        </div>

        {/* Number switcher — all numbers, or one (Sales / Operations / Client requests…). Only with more than one
            active number. */}
        {lines.length > 1 && (
          <div className="chats-list__lines chats-line-chips" role="group" aria-label={t.lines}>
            {[
              { id: null as string | null, label: t.allLines, count: totalRows },
              ...lines.map((d) => ({ id: d.device_id as string | null, label: lineLabel(d, isAr), count: lineCounts.get(d.device_id) ?? 0 })),
            ].map((opt) => (
              <FilterChip key={opt.id ?? 'all'} pressed={activeLine === opt.id} onChange={() => setSelectedLine(opt.id)}>
                {opt.label} <Num>{opt.count}</Num>
              </FilterChip>
            ))}
          </div>
        )}

        {/* UI-C2: while searching, how many chats match in this tab (the whole inbox is loaded, so it is exact). The
            line is always there for screen readers and shows only while a search is typed. */}
        {/* UI-CH-3: on a computer the kinds' counts say it, so the line is only for screen readers there. */}
        <p className={`chats-list__found${search.trim() && phone ? '' : ' standard-visually-hidden'}`} role="status">
          {search.trim() && (!classifying || !sortedTab) ? <Num>{t.found(visibleRows.length)}</Num> : null}
        </p>

        {/* The kinds of chat and their chats are one box: the list's content (P13, E1), as a record's tabs are. */}
        <div className="chats-list__tabs" data-space-content>
          <Tabs
            label={t.tabs}
            selectedKey={tab}
            onChange={(key) => setTab(key as ChatTab)}
            items={tabs.map((item) => ({
              key: item.key,
              label: item.label,
              // No figure until the chats are sorted: a count that moves once access loads reads as a change.
              count: classifying ? undefined : item.count,
              countPending: classifying,
              content: item.key === tab ? (
                <>
                  {/* Open / Waiting / Closed (Clients tab only) */}
                  {tab === 'clients' && (
                    <div className="chats-list__filters" role="group" aria-label={t.filter}>
                      {clientFilters.map((f) => (
                        <FilterChip key={f.id} pressed={clientFilter === f.id} onChange={() => setClientFilter(f.id)}>
                          {f.label} {classifying ? <span className="chats-list__count-pending" aria-hidden="true" /> : <Num>{f.count}</Num>}
                        </FilterChip>
                      ))}
                    </div>
                  )}
                  {rows}
                </>
              ) : null,
            }))}
          />
        </div>
      </section>
    </>
  );
}

// ─── Row ───────────────────────────────────────────────────────────

const CHIP_TONES: Record<ClientPrefChip['kind'], StatusTone> = {
  unit_type: 'sand',
  area: 'sand',
  location: 'quiet',
};

function ChatRow({
  rowKey,
  record,
  line,
  selected,
  lineKind: rowLineKind,
  deviceLabel,
  advertiserName,
  officerName,
  displayName,
  isContact,
  clientDeleted,
  prefChips,
  onClick,
}: {
  rowKey: string;
  record: AppRecord;
  /** This row's number when the list shows one chat per number. */
  line: ChatLineRow | null;
  selected: boolean;
  /** Official (Meta) or Wassel line; null while the lines are not loaded. */
  lineKind: LineKind | null;
  deviceLabel: string | null;
  advertiserName: string | null;
  officerName: string | null;
  displayName: string;
  isContact: boolean;
  /** The chat's client was deleted: it sits under «أخرى» and says so. */
  clientDeleted: boolean;
  prefChips: ClientPrefChip[];
  onClick: () => void;
}) {
  const language = useStandardLanguage();
  const t = TEXT[language];
  const data = record.data as Record<string, unknown>;
  // A saved contact's name is the label — the push name is only the fallback.
  const name = displayName;
  const phone = (data.phone as string | null) ?? null;
  // A per-number chat shows that number's last message and unread only.
  const preview = line ? line.last_message_preview : ((data.last_message_preview as string | null) ?? null);
  const lastAt = line ? line.last_message_at : ((data.last_message_at as string | null) ?? null);
  const unread = line ? line.unread_count : (typeof data.unread_count === 'number' ? data.unread_count : 0);
  const status = (data.status as string | null) ?? 'active';
  const avatarLetter = (name.trim().charAt(0) || '#').toUpperCase();
  const chips = rowLineKind !== null || status === 'resolved' || status === 'archived' || deviceLabel || advertiserName || officerName || isContact || clientDeleted || prefChips.length > 0;

  return (
    <button
      type="button"
      onClick={onClick}
      data-chat-row={rowKey}
      aria-current={selected ? 'true' : undefined}
      className={`chats-row${unread > 0 ? ' chats-row--unread' : ''}`}
    >
      <span className={`chats-avatar${unread > 0 ? ' chats-avatar--unread' : ''}`} aria-hidden="true">{avatarLetter}</span>
      <span className="chats-row__main">
        <span className="chats-row__top">
          <span className="chats-row__name" dir="auto">{name}</span>
          <span className="chats-row__time"><Num>{lastAt ? listTime(lastAt, language) : ''}</Num></span>
        </span>
        <span className="chats-row__bottom">
          <span className="chats-row__preview" dir="auto">{preview ?? (phone && phone !== name ? phone : '')}</span>
          {unread > 0 && (
            <span className="chats-row__unread">
              <span className="standard-visually-hidden">{t.unread(unread)}</span>
              <bdi dir="ltr">{unread > 99 ? '99+' : unread}</bdi>
            </span>
          )}
        </span>
        {chips && (
          <span className="chats-row__chips">
            {/* The contact's or officer's name is the row title now — these only say what kind of number it is. */}
            {clientDeleted && <StatusChip tone="quiet">{t.clientDeleted}</StatusChip>}
            {rowLineKind && <StatusChip tone={LINE_KIND_TONE[rowLineKind]} className={`chats-row__line chats-row__line--${rowLineKind}`}>{lineKindLabel(rowLineKind, language === 'ar')}</StatusChip>}
            {isContact && <StatusChip tone="quiet">{t.contact}</StatusChip>}
            {officerName && <StatusChip tone="sand">{t.officer}</StatusChip>}
            {advertiserName && <StatusChip tone="sand" className="chats-chip--clip">{t.advertiser}{advertiserName}</StatusChip>}
            {status === 'resolved' && <StatusChip tone="quiet">{t.resolved}</StatusChip>}
            {status === 'archived' && <StatusChip tone="quiet">{t.archived}</StatusChip>}
            {prefChips.map((chip) => (
              <StatusChip key={chip.key} tone={CHIP_TONES[chip.kind]} className="chats-chip--clip">{chip.text}</StatusChip>
            ))}
            {deviceLabel && <StatusChip tone="quiet" className="chats-chip--clip">{deviceLabel}</StatusChip>}
          </span>
        )}
      </span>
    </button>
  );
}
