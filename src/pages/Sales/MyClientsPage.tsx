import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Calculator } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useCanAccessPage, usePermission } from '@/hooks/usePermission';
import { useAccessStore } from '@/lib/access/useAccess';
import {
  resolveClientView,
  fieldBySlug,
  type ClientView,
  type ClientViewCtx,
} from '@/pages/Clients/lib/clientView';
import type { FilterOption } from '@/pages/Clients/components/ClientsFilterBar';
import { nextActionTypeLabel } from '@/pages/Clients/lib/lifecycleDisplay';
import { whenText } from '@/pages/Clients/components/tabs/OverviewTab';
import { getFollowUpTypeConfig, getOutcome, getSalesProcessConfig, wantsToBuyShort, wantsToBuyReason } from '@/lib/salesProcess';
import { useClientWhatsApp } from '@/pages/Clients/lib/useClientWhatsApp';
import { isRetiredClient } from '@/lib/clients/retirement';
import { withReturnTo } from '@/lib/navigation/returnOrigin';
import { unitNames, unitSearchText } from '@/lib/projects/unitTitle';
import { useUnitTitle } from '@/lib/projects/useUnitTitle';
import { normalizePhone, telUrl } from '@/lib/phone';
import { useClientListClock } from '@/pages/Clients/lib/useClientListClock';
import { ActionsMenu } from '@/components/ui/standard/ActionsMenu';
import { Button } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { DataList, type DataColumn, type DataRow, type DataRowAction, type DataStatus } from '@/components/ui/standard/DataList';
import { ListControls, type ActiveFilter } from '@/components/ui/standard/ListControls';
import { PageTop } from '@/components/ui/standard/PageTop';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { EmptyState, ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { stageFromClientStage, type StageStep } from '@/components/ui/standard/StageBar';
import { formatFull, lateWords } from '@/components/ui/standard/dates';
import { latinDigits, moneyShort, phone as formatPhone } from '@/components/ui/standard/format';
import { icons } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage, type StandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { useNarrowPage, useNarrowScreen } from '@/components/ui/standard/responsive';
import { useListState } from '@/components/ui/standard/useListState';
import { followupChannel, indexClientFollowups } from './lib/myWork';
import { buildRelatedCountsIndex, enrichClients, type SalesClient } from './lib/salesClients';
import {
  EMPTY_CONDITION,
  MAIN_FIELDS,
  PREFERENCE_FIELDS,
  WANTS_TO_BUY,
  buildSalesClientFacts,
  conditionIsActive,
  factsFor,
  fieldValues,
  nextActionKey,
  opsFor,
  salesClientMatches,
  splitDistricts,
  type FieldCondition,
  type FieldKey,
  type FilterMatch,
  type FilterOp,
  type MainFieldKey,
  type PreferenceFieldKey,
  type SalesClientFilters,
} from './lib/salesClientFilters';
import { ConditionFilter, NOT_SET, NOT_SET_FIELDS, SHEET_TEXT, SheetNote, conditionWords } from './myClientsFilterSheet';
import ClientBoard from './components/ClientBoard';
import CorrectOutcomeWindow from '@/pages/Clients/components/outcome/CorrectOutcomeWindow';
import { canOfferCorrection } from '@/lib/appSales/outcomeCorrection';
import { buildBoard, type BoardGrouping } from './lib/clientBoard';

/** Read an assignee field's user id (scalar, array, or { user_id } shapes). */
function ownerIdOf(v: unknown): string | null {
  if (Array.isArray(v)) {
    for (const x of v) {
      const id = ownerIdOf(x);
      if (id) return id;
    }
    return null;
  }
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const id = o.user_id ?? o.id;
    return typeof id === 'string' && id ? id : null;
  }
  return typeof v === 'string' && v ? v : null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v : null;
}

function strings(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(str).filter((x): x is string => !!x);
  const s = str(v);
  return s ? [s] : [];
}

type Layout = 'list' | 'board';
const LAYOUT_KEY = 'sales_clients_layout';
const GROUPING_KEY = 'sales_clients_board_grouping';

const GROUPINGS: { key: BoardGrouping; ar: string; en: string; managerOnly?: boolean }[] = [
  { key: 'action', ar: 'ما يحتاج عمل', en: 'What needs doing' },
  { key: 'stage', ar: 'المرحلة', en: 'Stage' },
  { key: 'project', ar: 'المشروع', en: 'Project' },
  { key: 'rep', ar: 'مسؤول المبيعات', en: 'Sales rep', managerOnly: true },
  { key: 'source', ar: 'مصدر العميل', en: 'Lead source' },
  { key: 'budget', ar: 'الميزانية', en: 'Budget' },
  { key: 'age', ar: 'العملاء الجدد', en: 'New clients' },
];

/** A choice remembered per browser; storage can be missing or blocked. */
function readChoice<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = window.localStorage.getItem(key);
    return v && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}

function saveChoice(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* not remembered — the choice still applies for this visit */
  }
}

// --- Words ---------------------------------------------------------------------

const FIELD_LABELS: Record<FieldKey, { ar: string; en: string }> = {
  stage: { ar: 'المرحلة', en: 'Stage' },
  status: { ar: 'الحالة', en: 'Status' },
  lostReason: { ar: 'سبب الخسارة', en: 'Loss reason' },
  nextAction: { ar: 'الإجراء التالي', en: 'Next action' },
  projects: { ar: 'المشاريع', en: 'Projects' },
  units: { ar: 'الوحدات', en: 'Units' },
  tags: { ar: 'الوسوم', en: 'Tags' },
  unitType: { ar: 'نوع الوحدة المفضل', en: 'Preferred unit type' },
  readiness: { ar: 'جاهز أو على الخارطة', en: 'Ready or off-plan' },
  city: { ar: 'المدينة المفضلة', en: 'Preferred city' },
  district: { ar: 'الحي المفضل', en: 'Preferred district' },
};

/** Stored stages after the sales are over; such clients are drawn quieter, as the old card did. */
const CLOSED_STAGES = new Set(['مغلق ناجح', 'خاسر', 'غير مؤهل', 'closed']);

/** A client whose sale is over (won, lost, not qualified): drawn quieter, and left out by «بدون المغلقين». */
function isClosedClient(view: ClientView): boolean {
  return view.lifecycleHealth === 'closed' || CLOSED_STAGES.has((view.stage ?? '').trim());
}

/** K3 / BW-2: the sheet's fields in the order they are used day to day. */
const SHEET_FIELDS: MainFieldKey[] = ['projects', 'stage', 'nextAction', 'status', 'lostReason', 'units', 'tags'];
/** With this many projects or fewer, each project is a quick chip too. */
const PROJECT_CHIP_LIMIT = 5;
const PROJECT_CHIP = 'project:';

const STEP_LABELS: Record<StandardLanguage, Record<StageStep, string>> = {
  ar: { new: 'جديد', interested: 'مهتم', appointment: 'موعد', visit: 'زيارة', booking: 'حجز' },
  en: { new: 'New', interested: 'Interested', appointment: 'Appointment', visit: 'Visit', booking: 'Booking' },
};

const TEXT = {
  ar: {
    title: 'عملائي',
    addClient: 'إضافة عميل',
    loading: 'جارٍ تحميل العملاء',
    failed: 'لم نتمكن من تحميل العملاء. لم يتغير شيء في بياناتك. اضغط «إعادة المحاولة».',
    emptyMine: 'لا يوجد عملاء مسندون إليك بعد. سيظهر هنا كل عميل يُسند إليك.',
    emptyAll: 'لا يوجد عملاء بعد. سيظهر هنا كل عميل يُضاف أو يصل.',
    emptyAdd: 'يمكنك إضافة أول عميل الآن.',
    views: { all: 'كل العملاء', recent: 'آخر التعاملات', today: 'عملائي اليوم', late: 'المتأخرون', week: 'مواعيد هذا الأسبوع' },
    /** BW-5: the same views when the manager looks at everyone's clients or another rep's. */
    viewsTeam: { today: 'اليوم' },
    viewEmpty: {
      all: 'لا يوجد عملاء مطابقون في هذا العرض.',
      recent: 'لا توجد نتائج مسجلة بعد. بعد تسجيل نتيجة متابعة، يظهر عميلها هنا أولاً.',
      today: 'لا يوجد عمل على عملائك اليوم.',
      late: 'لا يوجد عملاء متأخرون الآن.',
      week: 'لا توجد مواعيد لعملائك هذا الأسبوع.',
    },
    viewEmptyTeam: { today: 'لا يوجد عمل على العملاء اليوم.', week: 'لا توجد مواعيد للعملاء هذا الأسبوع.' },
    noAction: 'بدون إجراء',
    mine: 'عملائي',
    searchLabel: 'بحث بالاسم أو رقم الجوال',
    searchPlaceholder: 'ابحث باسم العميل أو رقم الجوال…',
    layout: 'طريقة العرض',
    list: 'قائمة',
    board: 'لوحة',
    groupBy: 'تجميع حسب',
    person: 'مسؤول المبيعات',
    personPick: 'اختر مسؤول المبيعات',
    anyone: 'الكل',
    preferences: 'تفضيلات العميل',
    actions: 'إجراءات',
    call: 'اتصال',
    more: 'المزيد',
    moreFor: (name: string) => `إجراءات أخرى لـ${name}`,
    callNumber: (phone: string) => `اتصال ${phone}`,
    whatsapp: 'واتساب',
    record: 'تسجيل النتيجة',
    financing: 'التمويل',
    correct: 'تصحيح النتيجة',
    columns: { name: 'العميل', stage: 'المرحلة', next: 'الخطوة التالية', budget: 'الميزانية', latest: 'آخر إجراء', latestResult: 'آخر نتيجة', status: 'الحالة', owner: 'المستشار' },
    unnamed: 'عميل بدون اسم',
    noRep: 'بدون مسؤول',
    wantsGroup: 'يريد الشراء ولم يناسبه العرض',
    lateFollowup: 'متابعة متأخرة',
  },
  en: {
    title: 'My Clients',
    addClient: 'Add client',
    loading: 'Loading clients',
    failed: 'We could not load the clients. None of your data changed. Press “Try again”.',
    emptyMine: 'No clients are assigned to you yet. Every client assigned to you will appear here.',
    emptyAll: 'There are no clients yet. Every client added or arriving will appear here.',
    emptyAdd: 'You can add the first client now.',
    views: { all: 'All clients', recent: 'Recent interactions', today: 'My clients today', late: 'Late', week: 'Appointments this week' },
    viewsTeam: { today: 'Today' },
    viewEmpty: {
      all: 'No clients match this view.',
      recent: 'No outcome is recorded yet. Once you record one, its client shows here first.',
      today: 'None of your clients has work due today.',
      late: 'No clients are late right now.',
      week: 'None of your clients has an appointment this week.',
    },
    viewEmptyTeam: { today: 'No client has work due today.', week: 'No client has an appointment this week.' },
    noAction: 'No next action',
    mine: 'Mine',
    searchLabel: 'Search by name or phone number',
    searchPlaceholder: 'Search by client name or phone number…',
    layout: 'Layout',
    list: 'List',
    board: 'Board',
    groupBy: 'Group by',
    person: 'Sales rep',
    personPick: 'Choose the sales rep',
    anyone: 'Everyone',
    preferences: 'Client preferences',
    actions: 'Actions',
    call: 'Call',
    more: 'More',
    moreFor: (name: string) => `More actions for ${name}`,
    callNumber: (phone: string) => `Call ${phone}`,
    whatsapp: 'WhatsApp',
    record: 'Record the result',
    financing: 'Financing',
    correct: 'Correct outcome',
    columns: { name: 'Client', stage: 'Stage', next: 'Next step', budget: 'Budget', latest: 'Latest', latestResult: 'Last outcome', status: 'Status', owner: 'Sales rep' },
    unnamed: 'Unnamed client',
    noRep: 'No rep',
    wantsGroup: 'Wants to buy, offer didn’t fit',
    lateFollowup: 'Late follow-up',
  },
} as const;

type ViewKey = keyof (typeof TEXT)['ar']['views'];
/** Late clients are urgent, so they stay beside «كل العملاء». A phone shows the first three, the rest under «المزيد». */
const VIEW_KEYS: ViewKey[] = ['all', 'late', 'recent', 'today', 'week'];

/**
 * Narrower than this (a tablet, or beside the side menu) the full table would cut off a row's actions. The row then has
 * four columns: the stage sits with the client, and the actions are one button and a menu.
 */
const ROOMY_WIDTH = 1000;

/** Narrower than this (a tablet beside the side menu) even those four columns are cut off: the rows are cards. */
const TABLE_WIDTH = 720;

// --- Filters in the URL (F5) ----------------------------------------------------------

/** Every filter from the «المزيد من التصفية» sheet, kept in the URL as `clients-x-<name>`. */
const EXTRA_NAMES = [...MAIN_FIELDS, ...PREFERENCE_FIELDS, 'match', 'prefMatch', 'person'];

/** "none:a,b" — the operator, then each value URI-encoded; '' when nothing is set. */
function encodeCondition(c: FieldCondition): string {
  if (c.op === 'any' && !c.values.length) return '';
  return `${c.op}:${c.values.map(encodeURIComponent).join(',')}`;
}

function decodeCondition(raw: string | undefined, key: FieldKey): FieldCondition {
  if (!raw) return EMPTY_CONDITION;
  const at = raw.indexOf(':');
  const op = (at < 0 ? raw : raw.slice(0, at)) as FilterOp;
  if (!opsFor(key).includes(op)) return EMPTY_CONDITION;
  if (op === 'empty' || op === 'not_empty' || at < 0) return { op, values: [] };
  const values = raw.slice(at + 1).split(',').filter(Boolean).flatMap((value) => {
    try {
      return [decodeURIComponent(value)];
    } catch {
      return [];
    }
  });
  return { op, values };
}

function filtersFrom(search: string, extras: Record<string, string>): SalesClientFilters {
  const match = (raw: string | undefined): FilterMatch => (raw === 'or' ? 'or' : 'and');
  return {
    search,
    match: match(extras.match),
    fields: Object.fromEntries(MAIN_FIELDS.map((key) => [key, decodeCondition(extras[key], key)])) as Record<MainFieldKey, FieldCondition>,
    preferences: {
      match: match(extras.prefMatch),
      fields: Object.fromEntries(PREFERENCE_FIELDS.map((key) => [key, decodeCondition(extras[key], key)])) as Record<PreferenceFieldKey, FieldCondition>,
    },
  };
}

/**
 * A name with the count after it. The name is isolated (FSI … PDI, as <bdi> does) so an Arabic name in the English
 * sheet keeps its count on the right: "مشروع تجريبي ب (6)", never "(6) مشروع تجريبي ب".
 */
function counted(name: string, n: number): string {
  return `\u2068${name}\u2069 (${n})`;
}

/** An option's name without the count the sheet shows after it. */
function optionName(options: FilterOption[], value: string): string | null {
  return options.find((o) => o.value === value)?.label.replace(/ \(\d+\)$/, '').replace(/[\u2068\u2069]/g, '') ?? null;
}

// --- Rows ------------------------------------------------------------------------------

interface ClientRow extends DataRow {
  sc: SalesClient;
  name: string;
  code: string | null;
  phone: string | null;
  stage: StageName | null;
  nextAt: string | null;
  nextText: string | null;
  budget: number | null;
  latest: string | null;
  /** The latest outcome's words, and the task it was recorded on. */
  latestResult: string | null;
  latestType: string | null;
  /** When the latest outcome was recorded. */
  latestAt: string | null;
  status: string | null;
  /** "Wants to buy · refused: price": a lost client who may buy something else. */
  wants: string | null;
  owner: string;
  late?: string;
  /** How late the next step is, in words; '' when it is not late. */
  lateBy: string;
  closed: boolean;
}

/** Label for a follow-up type, localized. */
function followupTypeLabel(typeKey: string | null, isAr: boolean): string | null {
  if (!typeKey) return null;
  const cfg = getFollowUpTypeConfig(typeKey);
  return cfg ? (isAr ? cfg.label_ar : cfg.label_en) : typeKey;
}

/** Label for a recorded outcome (call_result value). */
function outcomeLabel(result: string | null, isAr: boolean): string | null {
  if (!result) return null;
  const o = getOutcome(result);
  return o ? (isAr ? o.label_ar : o.label_en) : result;
}

/** A stage as the list shows it: its name, its tone, and (for a stored stage more specific than its step) the step. */
type StageName = DataStatus & { step?: string };

/**
 * P12 as a chip: the step's name (or the stored stage when it says more), or the chip past the bar. RV-SI-4: the one
 * source of a stage's name for the list and the board, so both layouts say the same words.
 */
export function stageName(stored: string | null | undefined, language: StandardLanguage, workspaceLabel?: string | null): StageName | null {
  const value = (stored ?? '').trim();
  if (!value) return null;
  const stage = stageFromClientStage(value, language);
  if (stage.kind === 'step') return { label: stage.caption ?? STEP_LABELS[language][stage.step], tone: 'sand', step: stage.caption ? STEP_LABELS[language][stage.step] : undefined };
  // A stage the standard does not know keeps the workspace's own label in the UI language.
  if (stage.tone === 'quiet' && stage.label === value) return { label: workspaceLabel ?? stage.label, tone: 'quiet' };
  return { label: stage.label, tone: stage.tone };
}

function stageStatus(view: ClientView, language: StandardLanguage): StageName | null {
  return stageName(view.stage, language, view.stageLabel);
}

function budgetOf(view: ClientView): number | null {
  const value = view.budget?.max ?? view.budget?.min ?? null;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function safeFull(iso: string | null, now: number, language: StandardLanguage): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (!Number.isFinite(at.getTime())) return null;
  return formatFull(at, new Date(now), language);
}

function toRow(sc: SalesClient, now: number, language: StandardLanguage): ClientRow {
  const isAr = language === 'ar';
  const t = TEXT[language];
  const v = sc.view;
  const nextType = followupTypeLabel(sc.followup.next?.typeKey ?? null, isAr) ?? nextActionTypeLabel(v.nextActionType, isAr);
  const nextAt = sc.followup.next?.scheduledISO ?? v.nextActionDueAt ?? null;
  const latestType = followupTypeLabel(sc.followup.latest?.typeKey ?? null, isAr);
  const latestResult = outcomeLabel(sc.followup.latest?.result ?? null, isAr);
  const scheduled = sc.followup.next?.scheduledISO ? Date.parse(sc.followup.next.scheduledISO) : NaN;
  const wantsReason = wantsToBuyReason(v);
  const lateness = Number.isFinite(scheduled) ? lateWords(now - scheduled, language) : '';
  return {
    id: v.id,
    sc,
    name: v.name ?? t.unnamed,
    code: sc.code,
    phone: v.phone,
    stage: stageStatus(v, language),
    nextAt,
    nextText: nextType,
    budget: budgetOf(v),
    latest: latestType ? (latestResult ? `${latestType} — ${latestResult}` : latestType) : null,
    latestResult,
    latestType,
    latestAt: sc.followup.latest?.at ?? null,
    status: v.statusLabel ?? v.status,
    wants: wantsReason && wantsToBuyShort(wantsReason, language),
    owner: v.ownerName ?? t.noRep,
    // L1.3: the reason a late client is first, with how late in words (P11.2).
    late: sc.followup.late ? [nextType ?? t.lateFollowup, lateness].filter(Boolean).join(' · ') : undefined,
    lateBy: sc.followup.late ? lateness || t.lateFollowup : '',
    closed: isClosedClient(v),
  };
}

/**
 * RV-3: the call link and the number a card shows come from one normalised value — telUrl, as the rest of the app
 * dials — so '0501234567' and '966501234567' both dial +966501234567. Arabic-Indic digits are read as Latin first.
 * No working number, no call action.
 */
function callTarget(raw: string | null): { href: string; shown: string } | null {
  if (!raw) return null;
  const normalised = normalizePhone(latinDigits(raw));
  const href = telUrl(normalised);
  return normalised && href ? { href, shown: formatPhone(normalised) } : null;
}

function budgetText(view: ClientView, language: StandardLanguage): string | null {
  const { min, max } = view.budget ?? { min: null, max: null };
  const ok = (value: number | null): value is number => typeof value === 'number' && Number.isFinite(value);
  if (ok(min) && ok(max) && min !== max) return `${moneyShort(min, language)} – ${moneyShort(max, language)}`;
  if (ok(max)) return moneyShort(max, language);
  if (ok(min)) return moneyShort(min, language);
  return null;
}

/** Start of today and of next Sunday: the week runs Sunday to Saturday (B6.5). */
function weekWindow(now: number): [number, number] {
  const today = new Date(now);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + (7 - start.getDay()));
  return [start.getTime(), end.getTime()];
}

/** When the client's latest outcome was recorded, or null without one that has a readable time. */
function latestOutcomeAt(sc: SalesClient): number | null {
  const at = sc.followup.latest?.at ? Date.parse(sc.followup.latest.at) : NaN;
  return Number.isFinite(at) ? at : null;
}

function inView(sc: SalesClient, view: ViewKey, week: [number, number]): boolean {
  if (view === 'recent') return latestOutcomeAt(sc) !== null;
  if (view === 'late') return sc.followup.late;
  if (view === 'today') return sc.followup.late || sc.followup.next?.bucket === 'today';
  if (view === 'week') {
    const at = sc.followup.next?.scheduledISO ? Date.parse(sc.followup.next.scheduledISO) : NaN;
    return !sc.followup.late && Number.isFinite(at) && at >= week[0] && at < week[1];
  }
  return true;
}

// --- The «المزيد من التصفية» sheet ------------------------------------------------------

function SectionTitle({ children, id }: { children: React.ReactNode; id?: string }) {
  return <h3 id={id} className="text-base font-bold text-brand-shade">{children}</h3>;
}

// --- The page --------------------------------------------------------------------------

/**
 * My Clients — the sales rep's own book of business. Reps see clients they own
 * or have an open follow-up on; holders of the manager overview (sw_overview)
 * see everyone's and can narrow to their own («عملائي») or one rep's book. Layout
 * L1: the title with its count, saved views, one search box and quick chips, then
 * the list — cards on a phone, a table on a computer, each row with its next step,
 * WhatsApp and financing — or, on a computer, the board of columns
 * (components/ClientBoard.tsx, moved onto the standard with the manager's board).
 * The view, search, every filter, the loaded count and the sort stay in the URL
 * (useListState), so back to the list brings them back (F5).
 */
export default function MyClientsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const users = useAppStore((s) => s.users);
  const appLanguage = useAppStore((s) => s.language);
  const currentUserId = useAppStore((s) => s.currentUserId);
  const initialized = useAppStore((s) => s.initialized);
  const isManager = useCanAccessPage('sw_overview');
  // RV-2 / DC-1: the page renders behind two guards — its own route (my_clients) and the Sales workspace's Clients
  // tab (sw_clients) — so either key opens it. Both hooks always run (rules of hooks); this grants nothing new.
  const canOpenRoute = useCanAccessPage('my_clients');
  const canOpenTab = useCanAccessPage('sw_clients');
  const canOpenPage = canOpenRoute || canOpenTab;
  // The same check as ClientQuickActions: the calculator reads salary and debt data.
  const canFinance = useCanAccessPage('financing_calculator');
  const language = useStandardLanguage();
  const isAr = language === 'ar';
  const t = TEXT[language];
  const narrow = useNarrowScreen();
  const [pageRef, squeezed] = useNarrowPage(ROOMY_WIDTH, TABLE_WIDTH);
  const tight = squeezed === 1 && !narrow;
  const slim = squeezed === 2 && !narrow;
  /** Cards, as on a phone: a phone, or a page with no room for the table. */
  const cards = narrow || slim;

  const { openWhatsApp } = useClientWhatsApp();

  const clientsModel = useMemo(() => models.find((m) => m.name === 'clients') ?? null, [models]);
  // The same check and destination as the Sales tools' «عميل جديد» (SalesToolsMenu).
  const canCreateClient = usePermission(clientsModel?.id ?? '', 'create');
  const accessReady = useAccessStore((s) => s.status === 'ready');
  const followupsModelId = useMemo(() => models.find((m) => m.name === 'followups')?.id, [models]);
  const [correcting, setCorrecting] = useState<string | null>(null);
  const ctx: ClientViewCtx = useMemo(() => ({ models, records, users, language: appLanguage }), [models, records, users, appLanguage]);

  const list = useListState('clients', { view: 'all', extras: EXTRA_NAMES, pageSize: 50 });
  const extrasKey = EXTRA_NAMES.map((name) => list.extras[name] ?? '').join('\u0000');
  // Keyed by the extras' values, not the object useListState rebuilds on every change.
  const filters = useMemo(() => filtersFrom(list.search, list.extras), [list.search, extrasKey]);
  const view: ViewKey = (VIEW_KEYS as string[]).includes(list.view) ? (list.view as ViewKey) : 'all';
  const quickKeys = isManager ? ['no-action', 'open', 'mine'] : ['no-action', 'open'];
  const activeQuick = list.filters.filter((key) => quickKeys.includes(key));
  // Scope (D14): reps always see their own book; managers see everyone's
  // unless «عملائي» narrows it to theirs, or a rep is chosen (never both: BW-3).
  const mineOnly = !isManager || activeQuick.includes('mine');
  const person = isManager && !activeQuick.includes('mine') ? (list.extras.person ?? '') : '';
  const noAction = activeQuick.includes('no-action');
  // FF-BW-1: «بدون المغلقين» leaves out clients whose sale is over, the one job the old "excludes" stage filter did.
  const hideClosed = activeQuick.includes('open');
  const teamScope = isManager && !activeQuick.includes('mine');
  // BW-7: back from a client's follow-up returns to this list as it is, filters included.
  const returnTo = `${location.pathname}${list.query}`;
  // On a phone the filters are one line that swipes: the chosen view is brought into sight.
  useEffect(() => {
    if (!narrow) return;
    pageRef.current?.querySelector?.('.standard-list-controls__view[aria-pressed="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [narrow, view, pageRef]);

  const now = useClientListClock();

  // List or board, and how the board groups — remembered per browser. Phones always get the list (L3.2).
  const [layoutChoice, setLayoutState] = useState<Layout>(() => readChoice<Layout>(LAYOUT_KEY, ['list', 'board'], 'list'));
  const [groupingChoice, setGroupingState] = useState<BoardGrouping>(() =>
    readChoice<BoardGrouping>(GROUPING_KEY, GROUPINGS.map((g) => g.key), 'action'));
  const setLayout = (l: Layout) => { setLayoutState(l); saveChoice(LAYOUT_KEY, l); };
  const setGrouping = (g: BoardGrouping) => { setGroupingState(g); saveChoice(GROUPING_KEY, g); };
  const layout: Layout = narrow ? 'list' : layoutChoice;
  const groupings = GROUPINGS.filter((g) => !g.managerOnly || isManager);
  const grouping: BoardGrouping = groupings.some((g) => g.key === groupingChoice) ? groupingChoice : 'action';

  // Scope the raw client records. Retired clients are excluded everywhere here
  // (list, counts, header) — they reappear only if they message us again.
  const { scopedRecords, baseCount, owners } = useMemo(() => {
    if (!clientsModel) return { scopedRecords: [], baseCount: 0, owners: [] as string[] };
    const all = (records[clientsModel.id] ?? []).filter((r) => !isRetiredClient(r));
    const followupsModel = models.find(m => m.name === 'followups');
    const openFollowups = (followupsModel ? records[followupsModel.id] ?? [] : []).filter(t => ['open','in_progress','scheduled'].includes(String(t.data.followup_status ?? 'open')));
    // A person's book: the clients they own, plus any they have an open follow-up on.
    const bookOf = (userId: string | null) => {
      const covered = new Set(openFollowups.filter(t => ownerIdOf(t.data.sales_rep) === userId).map(t => ownerIdOf(t.data.client_id)));
      return (r: (typeof all)[number]) => ownerIdOf((r.data as Record<string, unknown>).client_owner) === userId || covered.has(r.id);
    };
    const mine = all.filter(bookOf(currentUserId));
    // What the person sees with no filter on: reps their own book, managers everyone's.
    const base = isManager ? all : mine;
    const ownerIds = [...new Set(base.map((r) => ownerIdOf((r.data as Record<string, unknown>).client_owner)).filter((id): id is string => !!id))];
    let scoped = mineOnly ? mine : all;
    // BW-3: the chosen rep's book follows the same rule as a rep's own list.
    if (person) scoped = scoped.filter(bookOf(person));
    return { scopedRecords: scoped, baseCount: base.length, owners: ownerIds };
  }, [clientsModel, models, records, isManager, currentUserId, mineOnly, person]);

  // Resolve + enrich into SalesClients (views + related counts + follow-up summary).
  const sales: SalesClient[] = useMemo(() => {
    if (!clientsModel) return [];
    const views: ClientView[] = scopedRecords.map((r) => resolveClientView(r, ctx));
    const codeById = new Map(scopedRecords.map((r) => [r.id, str((r.data as Record<string, unknown>).client_id)]));
    const relatedIndex = buildRelatedCountsIndex(models, records, clientsModel.id);
    const followupsModel = models.find((m) => m.name === 'followups');
    const followups = followupsModel ? records[followupsModel.id] ?? [] : [];
    const followupIndex = indexClientFollowups(followups, now);
    return enrichClients(views, relatedIndex, followupIndex, codeById);
  }, [clientsModel, scopedRecords, ctx, models, records, now]);

  // Projects / units / ready-or-off-plan per client (Client Options,
  // reservations, offers) — the facts the filters read beyond the view.
  const facts = useMemo(() => buildSalesClientFacts(models, records, scopedRecords), [models, records, scopedRecords]);

  const week = useMemo(() => weekWindow(now), [now]);
  const viewCounts = useMemo(() => Object.fromEntries(VIEW_KEYS.map((key) => [key, sales.filter((sc) => inView(sc, key, week)).length])) as Record<ViewKey, number>, [sales, week]);

  // Apply the saved view, the name/phone search, the quick chips and the field filters.
  const visible = useMemo(() => {
    const matched = sales.filter((sc) => inView(sc, view, week)
      && (!noAction || nextActionKey(sc) === null)
      && (!hideClosed || !isClosedClient(sc.view))
      && salesClientMatches(sc, factsFor(facts, sc.view.id), filters));
    const byName = (a: SalesClient, b: SalesClient) => (a.view.name ?? '').localeCompare(b.view.name ?? '', isAr ? 'ar' : 'en');
    // «آخر التعاملات»: the outcome recorded last comes first, late or not.
    if (view === 'recent') return matched.sort((a, b) => (latestOutcomeAt(b) ?? 0) - (latestOutcomeAt(a) ?? 0) || byName(a, b));
    // Overdue first, then by soonest scheduled follow-up, then name.
    return matched.sort((a, b) => {
      if (a.followup.late !== b.followup.late) return a.followup.late ? -1 : 1;
      const an = a.followup.next?.scheduledISO ? Date.parse(a.followup.next.scheduledISO) : Infinity;
      const bn = b.followup.next?.scheduledISO ? Date.parse(b.followup.next.scheduledISO) : Infinity;
      if (an !== bn) return an - bn;
      return byName(a, b);
    });
  }, [sales, facts, filters, isAr, view, week, noAction, hideClosed]);

  const rows = useMemo(() => visible.map((sc) => toRow(sc, now, language)), [visible, now, language]);
  const showOwner = isManager && !mineOnly;

  // What the board reads beyond the client view: projects (main project
  // first, then the client's other project options), sources, created date.
  const boardFacts = useMemo(() => {
    const byId = new Map(scopedRecords.map((r) => [r.id, r]));
    const projectsModel = models.find((m) => m.name === 'all_projects');
    const projectNames = new Map(
      (projectsModel ? records[projectsModel.id] ?? [] : []).map((r) => [r.id, str((r.data as Record<string, unknown>).project_name)]),
    );
    const projects = new Map<string, { key: string; label: string }[]>();
    for (const sc of sales) {
      const out: { key: string; label: string }[] = [];
      const add = (pid: string | null, name: string | null) => {
        if (!pid || out.some((p) => p.key === pid)) return;
        out.push({ key: pid, label: projectNames.get(pid) ?? name ?? (isAr ? 'مشروع' : 'Project') });
      };
      add(ownerIdOf((byId.get(sc.view.id)?.data as Record<string, unknown> | undefined)?.main_project_id), null);
      sc.view.preferredProjects.forEach((p) => add(p.id, p.name));
      projects.set(sc.view.id, out);
    }
    return {
      projectsOf: (id: string) => projects.get(id) ?? [],
      createdAt: (id: string) => byId.get(id)?.created_at ?? null,
      sourcesOf: (id: string) => strings((byId.get(id)?.data as Record<string, unknown> | undefined)?.client_sources),
    };
  }, [scopedRecords, models, records, sales, isAr]);

  // Board columns — the same filtered, sorted clients as the list, all of them
  // (each column shows more on demand).
  const columns = useMemo(() => {
    if (layout !== 'board' || !clientsModel) return [];
    const toOpts = (slug: string) =>
      (fieldBySlug(clientsModel, slug)?.options ?? []).map((o) => ({ value: o.value, label: (isAr ? o.label_ar : o.label_en) || o.value }));
    // Stage columns follow the sales process (lifecycle order and labels);
    // any other schema option is a leftover, shown only while someone is in it.
    const processStages = getSalesProcessConfig().stages;
    const processValues = new Set<string>(processStages.map((s) => s.value));
    // RV-SI-4: a stage's name comes from stageName(), as in the list, for the columns and for the card's fact alike.
    const named = (value: string, fallback: string) => stageName(value, language, fallback)?.label ?? fallback;
    const stageOptions = [
      ...processStages.map((s) => ({ value: s.value as string, label: named(s.value, isAr ? s.label_ar : s.label_en) })),
      ...toOpts('client_stage').filter((o) => !processValues.has(o.value)).map((o) => ({ ...o, label: named(o.value, o.label), optional: true })),
    ];
    const rows = visible.map((sc) => (sc.view.stage
      ? { ...sc, view: { ...sc.view, stageLabel: named(sc.view.stage, sc.view.stageLabel ?? sc.view.stage) } }
      : sc));
    return buildBoard(grouping, {
      rows,
      stageOptions,
      sourceOptions: toOpts('client_sources'),
      ...boardFacts,
      now,
      isAr,
    });
  }, [layout, clientsModel, grouping, visible, boardFacts, now, isAr, language]);

  // Project and unit names straight from their records (BW-4): a chip never shows an id, even when the scope
  // no longer holds a client with that project.
  const unitTitleOf = useUnitTitle(isAr);
  const names = useMemo(() => {
    const recordsOf = (modelName: string) => {
      const m = models.find((x) => x.name === modelName);
      return new Map((m ? records[m.id] ?? [] : []).map((r) => [r.id, r.data as Record<string, unknown>]));
    };
    // Project names: the project record, else the name saved on a client's option.
    const projectRecords = recordsOf('all_projects');
    const optionProjectNames = new Map<string, string>();
    sales.forEach((sc) => sc.view.preferredProjects.forEach((p) => p.name && optionProjectNames.set(p.id, p.name)));
    const projectName = (id: string) =>
      str(projectRecords.get(id)?.project_name) ?? optionProjectNames.get(id) ?? (isAr ? 'مشروع غير معروف' : 'Unknown project');
    const unitRecords = recordsOf('units');
    const unitProject = (id: string) => str(unitRecords.get(id)?.project_id);
    const unitName = (id: string) => {
      const title = unitTitleOf(id) ?? (isAr ? 'وحدة' : 'Unit');
      const project = unitProject(id);
      return project ? `${projectName(project)} — ${title}` : title;
    };
    const companyProjects = [...projectRecords.keys()]
      .map((id) => ({ id, name: projectName(id) }))
      .sort((a, b) => a.name.localeCompare(b.name, isAr ? 'ar' : 'en'));
    const unitNumbers = (id: string) => unitSearchText(unitNames(unitRecords.get(id)));
    return { projectName, unitName, unitNumbers, unitProject, companyProjects };
  }, [models, records, sales, isAr, unitTitleOf]);

  // Filter value sources. Stage / status / preference values come from the
  // live schema; projects, units, places and next actions from the scoped set.
  const options: Record<FieldKey, FilterOption[]> = useMemo(() => {
    const locale = isAr ? 'ar' : 'en';
    const byLabel = (a: FilterOption, b: FilterOption) => a.label.localeCompare(b.label, locale);
    const toOpts = (slug: string): FilterOption[] => {
      const f = fieldBySlug(clientsModel, slug);
      return (f?.options ?? []).map((o) => ({ value: o.value, label: (isAr ? o.label_ar : o.label_en) || o.value }));
    };
    const uniq = (vals: (string | null)[]): FilterOption[] =>
      [...new Set(vals.filter((v): v is string => !!v))].map((v) => ({ value: v, label: v })).sort(byLabel);
    const withCounts = (counts: Map<string, number>, name: (id: string) => string): FilterOption[] =>
      [...counts.entries()].map(([value, n]) => ({ value, label: counted(name(value), n) })).sort(byLabel);

    // With projects chosen (any / all of), list only their units — plus any
    // unit already selected, so a selection never disappears from the list.
    const projectCond = filters.fields.projects;
    const unitScope = (projectCond.op === 'any' || projectCond.op === 'all') && projectCond.values.length ? new Set(projectCond.values) : null;
    const selectedUnits = new Set(filters.fields.units.values);
    const unitListed = (id: string) => !unitScope || selectedUnits.has(id) || unitScope.has(names.unitProject(id) ?? '');

    const projectCounts = new Map<string, number>();
    const unitCounts = new Map<string, number>();
    const tagCounts = new Map<string, number>();
    const lostCounts = new Map<string, number>();
    const nextKeys = new Set<string>();
    sales.forEach((sc) => {
      const f = factsFor(facts, sc.view.id);
      f.projectIds.forEach((id) => projectCounts.set(id, (projectCounts.get(id) ?? 0) + 1));
      f.unitIds.forEach((id) => {
        if (unitListed(id)) unitCounts.set(id, (unitCounts.get(id) ?? 0) + 1);
      });
      fieldValues(sc, f, 'lostReason').forEach((reason) => lostCounts.set(reason, (lostCounts.get(reason) ?? 0) + 1));
      f.tags.forEach((t) => tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1));
      const key = nextActionKey(sc);
      if (key) nextKeys.add(key);
    });

    // Every configured follow-up type, plus any other key present in the data.
    const followupTypes = getSalesProcessConfig().followup_types;
    const known = new Set(followupTypes.map((t) => t.type as string));
    const nextActions: FilterOption[] = [
      ...followupTypes.map((t) => ({ value: t.type as string, label: isAr ? t.label_ar : t.label_en })),
      ...[...nextKeys].filter((k) => !known.has(k)).map((k) => ({ value: k, label: nextActionTypeLabel(k, isAr) ?? k })),
    ];

    // The reasons and their names belong to the follow-up, where they are recorded; the client carries only the value.
    const reasonNames = new Map((fieldBySlug(models.find((m) => m.name === 'followups') ?? null, 'lost_reason')?.options ?? [])
      .map((o) => [o.value, (isAr ? o.label_ar : o.label_en) || o.value]));
    const chosenReasons = filters.fields.lostReason.values;
    const lostReasons = [WANTS_TO_BUY, ...reasonNames.keys(), ...[...lostCounts.keys()].filter((key) => key !== WANTS_TO_BUY && !reasonNames.has(key))]
      .filter((key) => lostCounts.has(key) || chosenReasons.includes(key))
      .map((key) => ({ value: key, label: counted(key === WANTS_TO_BUY ? TEXT[language].wantsGroup : reasonNames.get(key) ?? key, lostCounts.get(key) ?? 0) }));

    const fields: Record<FieldKey, FilterOption[]> = {
      stage: toOpts('client_stage'),
      status: toOpts('client_status'),
      // The group first, then only the reasons some client has (or that are chosen); a company's own reason under its name.
      lostReason: lostReasons,
      nextAction: nextActions,
      projects: withCounts(projectCounts, names.projectName),
      units: withCounts(unitCounts, names.unitName).map((o) => ({ ...o, keywords: names.unitNumbers(o.value) })),
      // Schema tag options in their defined order, plus any stray stored value.
      tags: [
        ...toOpts('tags'),
        ...[...tagCounts.keys()].filter((t) => !fieldBySlug(clientsModel, 'tags')?.options?.some((o) => o.value === t)).map((t) => ({ value: t, label: t })),
      ].map((o) => ({ ...o, label: counted(o.label, tagCounts.get(o.value) ?? 0) })),
      unitType: toOpts('preferred_unit_type'),
      readiness: toOpts('preferred_readiness'),
      city: uniq(sales.map((sc) => sc.view.preferredCity)),
      district: uniq(sales.flatMap((sc) => splitDistricts(sc.view.preferredDistrict))),
    };
    // «غير محدد» is one more value where it is offered, last, with how many clients have none — only beside real
    // values and only while some client has none (or it is already chosen).
    for (const key of NOT_SET_FIELDS) {
      if (!fields[key].length) continue;
      const condition = (MAIN_FIELDS as FieldKey[]).includes(key) ? filters.fields[key as MainFieldKey] : filters.preferences.fields[key as PreferenceFieldKey];
      const none = sales.filter((sc) => fieldValues(sc, factsFor(facts, sc.view.id), key).length === 0).length;
      if (none > 0 || condition.op === 'empty') {
        fields[key] = [...fields[key], { value: NOT_SET, label: counted(SHEET_TEXT[language].notSet, none) }];
      }
    }
    return fields;
  }, [models, clientsModel, sales, facts, filters.fields, filters.preferences.fields, isAr, names, language]);

  const valueName = (key: FieldKey) => (value: string) => {
    if (key === 'projects') return names.projectName(value);
    if (key === 'units') return names.unitName(value);
    return optionName(options[key], value) ?? value;
  };

  const userName = (id: string) => {
    const user = users.find((u) => u.id === id);
    return (user ? (isAr ? user.name_ar || user.name_en : user.name_en || user.name_ar) : null) || t.noRep;
  };
  const personOptions = owners.map((id) => ({ value: id, label: userName(id) }))
    .sort((a, b) => a.label.localeCompare(b.label, isAr ? 'ar' : 'en'));

  /**
   * FF-BW-2: a field changed in the sheet (or by a project chip). An older link's "any one condition is enough" that
   * combined nothing yet must not quietly turn this pick into "either": when the change makes it combine two or more,
   * it goes back to "all". An "any one" that already combined two or more keeps working.
   */
  const setCondition = (key: FieldKey, next: FieldCondition) => {
    list.setExtra(key, encodeCondition(next));
    const isPref = (PREFERENCE_FIELDS as FieldKey[]).includes(key);
    const prefFields = { ...filters.preferences.fields, ...(isPref ? { [key]: next } : {}) };
    const mainFields = { ...filters.fields, ...(isPref ? {} : { [key]: next }) };
    const prefsBefore = PREFERENCE_FIELDS.filter((k) => conditionIsActive(filters.preferences.fields[k])).length;
    const prefsAfter = PREFERENCE_FIELDS.filter((k) => conditionIsActive(prefFields[k])).length;
    const combined = (fields: Record<MainFieldKey, FieldCondition>, prefs: number) =>
      MAIN_FIELDS.filter((k) => conditionIsActive(fields[k])).length + (prefs ? 1 : 0);
    if (filters.match === 'or' && combined(filters.fields, prefsBefore) <= 1 && combined(mainFields, prefsAfter) >= 2) list.setExtra('match', '');
    if (filters.preferences.match === 'or' && prefsBefore <= 1 && prefsAfter >= 2) list.setExtra('prefMatch', '');
    // FF-BW-3: picking a closed stage («خاسر», «مغلق ناجح», …) asks for closed clients, so «بدون المغلقين» turns off
    // rather than leave an empty list (as a chosen rep and «عملائي», BW-3).
    // A loss reason asks for lost clients the same way.
    const asksForClosed = key === 'lostReason' ? next.values.length > 0 : key === 'stage' && next.values.some((value) => CLOSED_STAGES.has(value.trim()));
    if (next.op === 'any' && asksForClosed && list.filters.includes('open')) {
      list.setFilters(list.filters.filter((filter) => filter !== 'open'));
    }
  };
  // BW-3: a chosen rep and «عملائي» never apply together; choosing one clears the other.
  const setPerson = (value: string) => {
    list.setExtra('person', value);
    if (value && list.filters.includes('mine')) list.setFilters(list.filters.filter((key) => key !== 'mine'));
  };

  // K3: with few projects, each one is also a quick chip, kept in the same «المشاريع» condition as the sheet.
  // On a tight page the projects are chosen in «المزيد من التصفية» only, so the filters take two lines, not five.
  const projectChips = !tight && !slim && names.companyProjects.length > 0 && names.companyProjects.length <= PROJECT_CHIP_LIMIT;
  const projectCondition = filters.fields.projects;
  const chipProjects = projectChips && projectCondition.op === 'any' ? projectCondition.values : [];
  const quickFilters = [
    { key: 'no-action', label: t.noAction },
    { key: 'open', label: SHEET_TEXT[language].hideClosed },
    ...(isManager ? [{ key: 'mine', label: t.mine }] : []),
    ...(projectChips ? names.companyProjects.map((p) => ({ key: `${PROJECT_CHIP}${p.id}`, label: p.name })) : []),
  ];
  const activeChips = [...activeQuick, ...chipProjects.map((id) => `${PROJECT_CHIP}${id}`)];
  const onChipsChange = (keys: string[]) => {
    const plain = keys.filter((key) => !key.startsWith(PROJECT_CHIP));
    const projectIds = keys.filter((key) => key.startsWith(PROJECT_CHIP)).map((key) => key.slice(PROJECT_CHIP.length));
    if (plain.includes('mine') && !activeQuick.includes('mine')) list.setExtra('person', '');
    list.setFilters(plain);
    if (projectChips && projectIds.join(',') !== chipProjects.join(',')) {
      setCondition('projects', projectIds.length ? { op: 'any', values: projectIds } : EMPTY_CONDITION);
    }
  };

  const fieldLabel = (key: FieldKey) => (isAr ? FIELD_LABELS[key].ar : FIELD_LABELS[key].en);
  const activeMain = MAIN_FIELDS.filter((key) => conditionIsActive(filters.fields[key]));
  const activePrefs = PREFERENCE_FIELDS.filter((key) => conditionIsActive(filters.preferences.fields[key]));
  const extraFilters: ActiveFilter[] = [
    ...(person ? [{ key: 'person', label: `${t.person}: ${userName(person)}`, onRemove: () => list.setExtra('person', '') }] : []),
    // Projects chosen through their quick chips already show as removable chips.
    ...[...activeMain, ...activePrefs].filter((key) => !(key === 'projects' && chipProjects.length > 0)).map((key) => {
      const condition = (MAIN_FIELDS as FieldKey[]).includes(key)
        ? filters.fields[key as MainFieldKey]
        : filters.preferences.fields[key as PreferenceFieldKey];
      return { key, label: `${fieldLabel(key)}: ${conditionWords(condition, valueName(key), language)}`, onRemove: () => list.setExtra(key, '') };
    }),
  ];
  // The sheet has no AND / OR control: every field must match. A saved view or link that says "any one is enough"
  // still applies, and says so plainly here and in the sheet, with a ✕ that goes back to "all" — only while it
  // combines two or more conditions, the only time it changes the list (FF-BW-2).
  const matchNotes: ActiveFilter[] = [
    ...(filters.match === 'or' && activeMain.length + (activePrefs.length ? 1 : 0) > 1
      ? [{ key: 'match', label: SHEET_TEXT[language].anyCondition, onRemove: () => list.setExtra('match', '') }] : []),
    ...(filters.preferences.match === 'or' && activePrefs.length > 1
      ? [{ key: 'prefMatch', label: SHEET_TEXT[language].anyPreference, onRemove: () => list.setExtra('prefMatch', '') }] : []),
  ];
  extraFilters.push(...matchNotes);

  const conditionFilter = (key: FieldKey, condition: FieldCondition) => (
    <ConditionFilter key={key} fieldKey={key} label={fieldLabel(key)} condition={condition} options={options[key]} nameOf={valueName(key)} onChange={(next) => setCondition(key, next)} language={language} />
  );
  const visiblePrefs = PREFERENCE_FIELDS.filter((key) => options[key].length > 0 || conditionIsActive(filters.preferences.fields[key]));
  const personHeading = 'sales-clients-filter-person-title';
  const personSection = isManager && personOptions.length > 0 && (
    <section key="person" className="flex flex-col gap-3" aria-label={t.person}>
      <SectionTitle id={personHeading}>{t.person}</SectionTitle>
      {personOptions.length <= 6 ? (
        <ChoiceButtons
          label={t.personPick}
          options={[{ value: '', label: t.anyone }, ...personOptions]}
          value={person}
          onChange={setPerson}
        />
      ) : (
        // Named by the heading above it, the box reads only «الكل» until a rep is chosen (FF-UI-1).
        <SearchPicker
          label={t.person}
          labelledBy={personHeading}
          placeholder={SHEET_TEXT[language].any}
          options={personOptions}
          value={person}
          valueLabel={person ? userName(person) : undefined}
          onChange={setPerson}
          recentKey="sales-clients-filter-person"
        />
      )}
    </section>
  );

  // K3 order: projects, stage, next action, the sales rep (managers), then the rest. Above them «مسح الكل» while
  // anything is on, and any "any one is enough" a saved view brought.
  // FF-UI-3: the sheet's «مسح الكل» clears what the sheet holds — its fields, the rep and the matching notes — and
  // keeps the search, the view and the quick chips. The list's own «مسح الكل» still clears everything.
  const sheetOn = extraFilters.length + chipProjects.length > 0;
  const clearSheet = () => EXTRA_NAMES.forEach((name) => list.setExtra(name, ''));
  const moreFilters = (
    <div className="flex flex-col gap-6" dir={standardDirection(language)}>
      {sheetOn && (
        <div className="flex flex-wrap items-center justify-between gap-2" data-sheet-top="">
          <div className="flex flex-col items-start gap-2">
            {matchNotes.map((note) => <SheetNote key={note.key} text={note.label} onRemove={note.onRemove} language={language} />)}
          </div>
          <Button tone="quiet" onClick={clearSheet}>{SHEET_TEXT[language].clearAll}</Button>
        </div>
      )}
      {SHEET_FIELDS.slice(0, 3).map((key) => conditionFilter(key, filters.fields[key]))}
      {personSection}
      {SHEET_FIELDS.slice(3).map((key) => conditionFilter(key, filters.fields[key]))}
      {visiblePrefs.length > 0 && (
        <section className="flex flex-col gap-4" aria-label={t.preferences}>
          <SectionTitle>{t.preferences}</SectionTitle>
          {visiblePrefs.map((key) => conditionFilter(key, filters.preferences.fields[key]))}
        </section>
      )}
    </div>
  );

  // K1: what the old card's quick actions did — the next follow-up (a call or WhatsApp, as its type says, and
  // recording its result), WhatsApp and financing — with the same destinations.
  const rowActions = (row: ClientRow): DataRowAction[] => {
    const v = row.sc.view;
    const nextType = row.sc.followup.next?.typeKey ?? v.nextActionType ?? null;
    const hasNext = Boolean(row.sc.followup.next || v.nextFollowupId);
    const channel = hasNext ? followupChannel(nextType) : null;
    const target = callTarget(row.phone);
    const call: DataRowAction | null = target ? {
      key: 'call',
      label: t.callNumber(target.shown),
      // A phone card shows the number itself as the link (the table has its own phone column).
      text: cards ? <bdi dir="ltr">{target.shown}</bdi> : t.call,
      icon: <icons.phone />,
      href: target.href,
      next: channel === 'call',
    } : null;
    const whatsapp: DataRowAction | null = row.phone ? {
      key: 'whatsapp',
      label: t.whatsapp,
      icon: <icons.whatsapp />,
      opensDialog: true,
      onClick: () => openWhatsApp(v.id, v.phone),
      next: channel === 'whatsapp',
    } : null;
    const record: DataRowAction | null = v.nextFollowupId ? {
      key: 'record',
      label: t.record,
      icon: <icons.tasks />,
      onClick: () => navigate(withReturnTo(`/model/followups/${v.nextFollowupId}`, returnTo)),
    } : null;
    const financing: DataRowAction | null = canFinance ? {
      key: 'financing',
      label: t.financing,
      icon: <Calculator aria-hidden="true" />,
      onClick: () => navigate(`/financing?client=${v.id}`),
    } : null;
    // «آخر التعاملات» shows the last outcome, so that is where a wrong one is put right.
    const latest = view === 'recent' ? row.sc.followup.latest : null;
    const latestRecord = latest && followupsModelId ? (records[followupsModelId] ?? []).find((r) => r.id === latest.id) : undefined;
    const correct: DataRowAction | null = latestRecord && canOfferCorrection(latestRecord.data) ? {
      key: 'correct',
      label: t.correct,
      icon: <icons.retry />,
      opensDialog: true,
      onClick: () => setCorrecting(latestRecord.id),
    } : null;
    const first = channel === 'whatsapp' ? [whatsapp, record, call] : [call, record, whatsapp];
    return [...first, correct, financing].filter((action): action is DataRowAction => action !== null);
  };

  const recent = view === 'recent';
  // «آخر التعاملات»: the outcome recorded last and its time, beside the client.
  const outcomeColumn: DataColumn<ClientRow> = {
    key: 'latestResult',
    label: t.columns.latestResult,
    kind: 'date',
    phone: 'fact',
    value: (row) => row.latestAt,
    render: (row) => (
      <span className="flex flex-col" data-latest-outcome="">
        {/* What happened first; which task it was and when, small under it. */}
        <span className="font-bold">{row.latestResult ?? row.latestType ?? '—'}</span>
        <span className="text-sm font-medium text-brand-earth">
          {row.latestResult && row.latestType && <>{row.latestType} · </>}
          <span className={tight ? undefined : 'whitespace-nowrap'}><Num>{whenText(row.latestAt, language, now) ?? ''}</Num></span>
        </span>
      </span>
    ),
  };
  const tableColumns: DataColumn<ClientRow>[] = [
    {
      key: 'name',
      label: t.columns.name,
      kind: 'text',
      primary: true,
      phone: 'title',
      // The client's code under the name, as the old card showed it; the open button is still named by the name.
      // UI-7: on a computer the phone sits under them too, so the row fits without its own column. On a phone card
      // the number is the call link under the card instead.
      render: (row) => (
        <span className="flex flex-col">
          {tight && row.stage
            ? <span className="flex flex-wrap items-center gap-1"><span>{row.name}</span><span className="whitespace-nowrap"><StatusChip tone={row.stage.tone}>{row.stage.label}</StatusChip></span></span>
            : <span>{row.name}</span>}
          {/* «آخر التعاملات» keeps its rows short: the code and the number share a line. */}
          {(recent || tight) && !cards ? (row.code || row.phone) && (
            <span className="text-sm font-medium text-brand-earth">
              {row.code && <Num className="whitespace-nowrap">{row.code}</Num>}{row.code && row.phone && ' · '}
              {row.phone && <bdi dir="ltr" className="whitespace-nowrap text-brand-shade">{callTarget(row.phone)?.shown ?? formatPhone(row.phone)}</bdi>}
            </span>
          ) : row.code && <Num className="self-start text-sm font-medium text-brand-earth">{row.code}</Num>}
          {!recent && !tight && !cards && row.phone && <bdi dir="ltr" className="whitespace-nowrap text-sm font-medium">{callTarget(row.phone)?.shown ?? formatPhone(row.phone)}</bdi>}
          {/* UI-SI-05: a manager's computer table names the rep here rather than in its own column, so the actions fit. */}
          {!cards && showOwner && <span className="text-sm font-medium text-brand-earth">{t.columns.owner}: {row.owner}</span>}
          {(tight || cards) && row.wants && <span className="text-sm font-bold text-brand-shade" data-wants-to-buy="">{row.wants}</span>}
          {tight && !row.wants && row.status && <span className="text-sm font-medium text-brand-earth" data-stage-status="">{t.columns.status}: {row.status}</span>}
        </span>
      ),
    },
    ...(recent ? [outcomeColumn] : []),
    ...(tight ? [] : [{
      key: 'stage',
      label: t.columns.stage,
      kind: 'status' as const,
      phone: 'chip' as const,
      // One line, so a longer stage name ("Visit appointment") never breaks out of its chip. UI-SI-05: on a computer the
      // status sits under it, so the row's actions fit beside the side menu at 1366.
      // On a computer a stored stage more specific than its step shows the step as the chip and its own name under it,
      // as the stage bar does (P12), so the longest English name never widens the table past the side menu.
      render: (row: ClientRow) => (
        <span className="flex flex-col items-start gap-1">
          {row.stage ? <span className="whitespace-nowrap"><StatusChip tone={row.stage.tone}>{!cards && row.stage.step ? row.stage.step : row.stage.label}</StatusChip></span> : <span>—</span>}
          {/* A lost client who still wants to buy: the reason says more than the status, so it takes the status's line. */}
          {!cards && row.wants && <span className="text-sm font-bold text-brand-shade" data-wants-to-buy="">{row.wants}</span>}
          {!cards && !recent && row.stage?.step && <span className="text-sm font-bold text-brand-shade">{row.stage.label}</span>}
          {/* UI-FS-02: labelled, so the status is never read as a second stage. */}
          {!cards && !row.wants && row.status && <span className="text-sm font-medium text-brand-earth" data-stage-status="">{recent && row.stage?.step && <><span className="font-bold text-brand-shade">{row.stage.label}</span> · </>}{t.columns.status}: {row.status}</span>}
          {!cards && recent && !row.status && row.stage?.step && <span className="text-sm font-bold text-brand-shade">{row.stage.label}</span>}
        </span>
      ),
    }]),
    {
      key: 'next',
      label: t.columns.next,
      kind: 'date',
      phone: 'fact',
      value: (row) => row.nextAt,
      render: (row) => {
        const when = safeFull(row.nextAt, now, language);
        if (!row.nextText && !when) return <span>—</span>;
        // K4 / UI-1, UI-7: the time is kept whole; the line may wrap at the middle dot.
        const at = when?.indexOf(' · ') ?? -1;
        return (
          <span className={`flex flex-col${tight ? ' text-sm' : ''}`}>
            {row.nextText && <span>{row.nextText}</span>}
            {/* This view is in the order of the outcomes, so a late next step says so here, not by coming first. */}
            {recent && row.lateBy && <span><StatusChip tone="danger">{row.lateBy}</StatusChip></span>}
            {when && (at > 0 ? (
              <Num>
                <span>{when.slice(0, at + 2)}</span>{' '}
                <span className="whitespace-nowrap">{when.slice(at + 3)}</span>
              </Num>
            ) : <Num className="whitespace-nowrap">{when}</Num>)}
          </span>
        );
      },
    },
    // «آخر التعاملات» on a computer: the outcome stands in the budget's place, so the row keeps its width and the
    // actions stay in sight; the budget is in every other view, on the phone card and on the client's page.
    ...(recent && !cards ? [] : [{
      key: 'budget',
      label: t.columns.budget,
      kind: 'money' as const,
      phone: 'number' as const,
      render: (row: ClientRow) => {
        const text = budgetText(row.sc.view, language);
        return text ? <span className={tight ? 'text-sm' : undefined} style={tight ? { whiteSpace: 'normal' } : undefined}>{tight ? text.split(' – ').map((part, index) => <span key={part}>{index > 0 && ' – '}<Num>{part}</Num></span>) : <Num>{text}</Num>}</span> : <span>—</span>;
      },
    }]),
    // UI-7: the latest action is a card fact on a phone; the computer table leaves it out so the row fits 1300 px.
    ...(cards && !recent ? [{ key: 'latest', label: t.columns.latest, kind: 'text' as const, phone: showOwner ? false as const : 'fact' as const }] : []),
    ...(cards ? [{ key: 'status', label: t.columns.status, kind: 'text' as const, phone: false as const }] : []),
    // A tight page: the next step (or the call) as a button and the rest in one menu, so none is cut off (owner rule 11).
    // The menu is its icon alone, named for the client: a worded one leaves no room beside «WhatsApp» at 820.
    ...(tight ? [{
      key: 'rowActions',
      label: t.actions,
      kind: 'text' as const,
      render: (row: ClientRow) => {
        const actions = rowActions(row);
        const main = actions.find((action) => action.next) ?? actions[0];
        const run = (action: DataRowAction) => { if (action.href) window.location.href = action.href; else action.onClick?.(); };
        return (
          <span className="flex min-w-max items-center gap-1 whitespace-nowrap [&>*]:shrink-0" data-tight-actions="">
            {main && <Button tone="secondary" icon={main.icon} aria-label={main.label} aria-haspopup={main.opensDialog ? 'dialog' : undefined} onClick={() => run(main)}>{main.text ?? main.label}</Button>}
            {actions.length > 1 && (
              <ActionsMenu compact label={t.more} ariaLabel={t.moreFor(row.name)}
                items={actions.filter((action) => action !== main).map((action) => ({ key: action.key, label: action.label, onClick: () => run(action) }))} />
            )}
          </span>
        );
      },
    }] : []),
    ...(showOwner && cards ? [{ key: 'owner', label: t.columns.owner, kind: 'text' as const, phone: 'fact' as const, render: (row: ClientRow) => <span>{row.owner}</span> }] : []),
  ];

  const status: ScreenStatus = !initialized ? 'loading'
    : !clientsModel ? 'failed'
      : accessReady && !canOpenPage ? 'no-access'
        : baseCount === 0 ? 'empty'
          : 'ready';
  const openNewClient = () => navigate('/model/clients/new');
  const addButton = canCreateClient && status === 'ready'
    ? <Button icon={<icons.plus />} fullWidth={narrow} onClick={openNewClient}>{t.addClient}</Button>
    : undefined;
  // BW-5: looking at everyone's (or one rep's) clients, the views and their empty lines say so.
  const viewLabel = (key: ViewKey) => (teamScope && key === 'today' ? t.viewsTeam.today : t.views[key]);
  const viewEmpty = teamScope && (view === 'today' || view === 'week') ? t.viewEmptyTeam[view] : t.viewEmpty[view];

  return (
    <div ref={pageRef} className="mx-auto flex w-full max-w-[1500px] flex-col gap-4" dir={standardDirection(language)}>
      {/* BW-5: the count follows the scope — everyone's, the manager's own, or the chosen rep's. */}
      <PageTop title={t.title} count={status === 'ready' ? sales.length : undefined} action={addButton} phone={narrow} />
      <ScreenState
        status={status}
        loading={{ variant: 'list', label: t.loading }}
        empty={{
          message: [isManager ? t.emptyAll : t.emptyMine, canCreateClient ? t.emptyAdd : ''].filter(Boolean).join(' '),
          action: canCreateClient ? { label: t.addClient, icon: <icons.plus />, onClick: openNewClient } : undefined,
        }}
        failed={{ message: t.failed, onRetry: () => { window.location.reload(); } }}
      >
        <div className="flex flex-col gap-4">
          <ListControls
            views={VIEW_KEYS.map((key) => ({ key, label: viewLabel(key), count: viewCounts[key] }))}
            activeView={view}
            onViewChange={(key) => {
              // A column's sort kept from another view would hide the newest-first order.
              if (key === 'recent') list.setSort(undefined);
              list.setView(key);
            }}
            search={list.search}
            onSearchChange={list.setSearch}
            searchLabel={t.searchLabel}
            searchPlaceholder={t.searchPlaceholder}
            quickFilters={quickFilters}
            activeFilters={activeChips}
            onActiveFiltersChange={onChipsChange}
            extraFilters={extraFilters}
            moreFilters={moreFilters}
            resultCount={visible.length}
            onClearFilters={list.clear}
            fitViews={tight || slim}
            stacked={slim}
            totalShownElsewhere={tight || slim}
          />
          {!narrow && (
            <div className="flex flex-wrap items-center gap-4">
              <ChoiceButtons
                label={t.layout}
                options={[{ value: 'list', label: t.list }, { value: 'board', label: t.board }]}
                value={layout}
                onChange={(value) => setLayout(value === 'board' ? 'board' : 'list')}
              />
              {layout === 'board' && (
                <ChoiceButtons
                  label={t.groupBy}
                  options={groupings.map((g) => ({ value: g.key, label: isAr ? g.ar : g.en }))}
                  value={grouping}
                  onChange={(value) => setGrouping(value as BoardGrouping)}
                />
              )}
            </div>
          )}
          {layout === 'board' ? (
            visible.length > 0 ? (
              <ClientBoard
                columns={columns}
                projectName={(id) => boardFacts.projectsOf(id)[0]?.label ?? null}
                isAr={isAr}
                now={now}
                showOwner={showOwner}
                showStage={grouping !== 'stage'}
                returnTo={returnTo}
                onOpen={(id) => navigate(`/model/clients/${id}`)}
                onWhatsApp={openWhatsApp}
              />
            ) : !list.filtered && <EmptyState message={viewEmpty} />
          ) : (
            <DataList
              rows={rows}
              cards={slim}
              columns={tableColumns}
              onOpen={(row) => navigate(`/model/clients/${row.id}`)}
              lateReason={recent ? undefined : (row) => row.late}
              quietRow={(row) => row.closed}
              rowActions={tight ? undefined : rowActions}
              rowActionsLabel={t.actions}
              total={rows.length}
              filtered={list.filtered}
              resetKey={`${list.resetKey}|${mineOnly}|${person}`}
              limit={list.limit}
              onLimitChange={list.setLimit}
              sort={list.sort}
              onSortChange={list.setSort}
              empty={{ text: viewEmpty }}
            />
          )}
        </div>
      </ScreenState>
      {correcting && <CorrectOutcomeWindow followupId={correcting} onClose={() => setCorrecting(null)} />}
      {narrow && addButton && (
        <>
          {/* Keeps the end of the list clear of the bottom main button (L1.2, P1.7). */}
          <div aria-hidden="true" className="h-[72px]" />
          <div className="standard-frame__bottom">
            <div className="standard-frame__phone-action">{addButton}</div>
          </div>
        </>
      )}
    </div>
  );
}
