import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { X } from 'lucide-react';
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
import { getFollowUpTypeConfig, getOutcome, getSalesProcessConfig } from '@/lib/salesProcess';
import { useClientWhatsApp } from '@/pages/Clients/lib/useClientWhatsApp';
import { isRetiredClient } from '@/lib/clients/retirement';
import { useClientListClock } from '@/pages/Clients/lib/useClientListClock';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { StatusChip } from '@/components/ui/standard/Chips';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { DataList, type DataColumn, type DataRow, type DataStatus } from '@/components/ui/standard/DataList';
import { ListControls, type ActiveFilter } from '@/components/ui/standard/ListControls';
import { PageTop } from '@/components/ui/standard/PageTop';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { EmptyState, ScreenState, type ScreenStatus } from '@/components/ui/standard/States';
import { stageFromClientStage, type StageStep } from '@/components/ui/standard/StageBar';
import { formatFull, lateWords } from '@/components/ui/standard/dates';
import { moneyShort, phone as formatPhone } from '@/components/ui/standard/format';
import { icons } from '@/components/ui/standard/icons';
import { standardDirection, useStandardLanguage, type StandardLanguage } from '@/components/ui/standard/language';
import { Num } from '@/components/ui/standard/Num';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useListState } from '@/components/ui/standard/useListState';
import { indexClientFollowups } from './lib/myWork';
import { buildRelatedCountsIndex, enrichClients, type SalesClient } from './lib/salesClients';
import {
  EMPTY_CONDITION,
  MAIN_FIELDS,
  PREFERENCE_FIELDS,
  buildSalesClientFacts,
  conditionIsActive,
  factsFor,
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
import ClientBoard from './components/ClientBoard';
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
  nextAction: { ar: 'الإجراء التالي', en: 'Next action' },
  projects: { ar: 'المشاريع', en: 'Projects' },
  units: { ar: 'الوحدات', en: 'Units' },
  tags: { ar: 'الوسوم', en: 'Tags' },
  unitType: { ar: 'نوع الوحدة المفضل', en: 'Preferred unit type' },
  readiness: { ar: 'جاهز أو على الخارطة', en: 'Ready or off-plan' },
  city: { ar: 'المدينة المفضلة', en: 'Preferred city' },
  district: { ar: 'الحي المفضل', en: 'Preferred district' },
};

const OP_LABELS: Record<FilterOp, { ar: string; en: string; short_ar: string; short_en: string }> = {
  any: { ar: 'أيٌّ من (أو)', en: 'Is any of (OR)', short_ar: 'أيٌّ من', short_en: 'any of' },
  all: { ar: 'جميع ما يلي (و)', en: 'Has all of (AND)', short_ar: 'جميع', short_en: 'all of' },
  none: { ar: 'ليس أيًّا من (ليس)', en: 'Is none of (NOT)', short_ar: 'ليس', short_en: 'none of' },
  empty: { ar: 'فارغ', en: 'Is empty', short_ar: 'فارغ', short_en: 'is empty' },
  not_empty: { ar: 'غير فارغ', en: 'Is not empty', short_ar: 'غير فارغ', short_en: 'is not empty' },
};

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
    views: { all: 'كل العملاء', today: 'عملائي اليوم', late: 'المتأخرون', week: 'مواعيد هذا الأسبوع' },
    viewEmpty: {
      all: 'لا يوجد عملاء مطابقون في هذا العرض.',
      today: 'لا يوجد عمل على عملائك اليوم.',
      late: 'لا يوجد عملاء متأخرون الآن.',
      week: 'لا توجد مواعيد لعملائك هذا الأسبوع.',
    },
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
    match: 'إظهار العملاء المطابقين لـ',
    matchAll: 'جميعها (و)',
    matchAny: 'أيٌّ منها (أو)',
    preferences: 'تفضيلات العميل',
    prefMatch: 'العلاقة بين التفضيلات:',
    how: 'طريقة المطابقة',
    noValues: 'لا توجد قيم مسجلة بعد.',
    findValue: 'ابحث في القيم…',
    choose: (label: string) => `اختر ${label}`,
    remove: (label: string) => `إزالة ${label}`,
    columns: { name: 'العميل', phone: 'الجوال', stage: 'المرحلة', next: 'الخطوة التالية', budget: 'الميزانية', latest: 'آخر إجراء', status: 'الحالة', owner: 'المستشار' },
    unnamed: 'عميل بدون اسم',
    noRep: 'بدون مسؤول',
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
    views: { all: 'All clients', today: 'My clients today', late: 'Late', week: 'Appointments this week' },
    viewEmpty: {
      all: 'No clients match this view.',
      today: 'None of your clients has work due today.',
      late: 'No clients are late right now.',
      week: 'None of your clients has an appointment this week.',
    },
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
    match: 'Show clients matching',
    matchAll: 'All (AND)',
    matchAny: 'Any (OR)',
    preferences: 'Client preferences',
    prefMatch: 'Match preferences:',
    how: 'How it matches',
    noValues: 'No values recorded yet.',
    findValue: 'Find a value…',
    choose: (label: string) => `Choose ${label.toLowerCase()}`,
    remove: (label: string) => `Remove ${label}`,
    columns: { name: 'Client', phone: 'Phone', stage: 'Stage', next: 'Next step', budget: 'Budget', latest: 'Latest', status: 'Status', owner: 'Sales rep' },
    unnamed: 'Unnamed client',
    noRep: 'No rep',
    lateFollowup: 'Late follow-up',
  },
} as const;

type ViewKey = keyof (typeof TEXT)['ar']['views'];
const VIEW_KEYS: ViewKey[] = ['all', 'today', 'late', 'week'];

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

/** "any of A, B" / "is empty" — the chip's one-line summary of a condition. */
function summarize(c: FieldCondition, options: FilterOption[], isAr: boolean): string {
  const op = isAr ? OP_LABELS[c.op].short_ar : OP_LABELS[c.op].short_en;
  if (c.op === 'empty' || c.op === 'not_empty') return op;
  const names = c.values.map((v) => options.find((o) => o.value === v)?.label.replace(/ \(\d+\)$/, '') ?? v);
  const shown = names.length > 2 ? `${names.slice(0, 2).join('، ')} +${names.length - 2}` : names.join(isAr ? '، ' : ', ');
  return `${op} ${shown}`;
}

// --- Rows ------------------------------------------------------------------------------

interface ClientRow extends DataRow {
  sc: SalesClient;
  name: string;
  code: string | null;
  phone: string | null;
  stage: DataStatus | null;
  nextAt: string | null;
  nextText: string | null;
  budget: number | null;
  latest: string | null;
  status: string | null;
  owner: string;
  late?: string;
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

/** P12 as a chip: the step's name (or the stored stage when it says more), or the chip past the bar. */
function stageStatus(view: ClientView, language: StandardLanguage): DataStatus | null {
  if (!view.stage) return null;
  const stage = stageFromClientStage(view.stage, language);
  if (stage.kind === 'step') return { label: stage.caption ?? STEP_LABELS[language][stage.step], tone: 'sand' };
  // A stage the standard does not know keeps the workspace's own label in the UI language.
  if (stage.tone === 'quiet' && stage.label === view.stage.trim()) return { label: view.stageLabel ?? stage.label, tone: 'quiet' };
  return { label: stage.label, tone: stage.tone };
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
    status: v.statusLabel ?? v.status,
    owner: v.ownerName ?? t.noRep,
    // L1.3: the reason a late client is first, with how late in words (P11.2).
    late: sc.followup.late ? [nextType ?? t.lateFollowup, lateness].filter(Boolean).join(' · ') : undefined,
  };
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

function inView(sc: SalesClient, view: ViewKey, week: [number, number]): boolean {
  if (view === 'late') return sc.followup.late;
  if (view === 'today') return sc.followup.late || sc.followup.next?.bucket === 'today';
  if (view === 'week') {
    const at = sc.followup.next?.scheduledISO ? Date.parse(sc.followup.next.scheduledISO) : NaN;
    return !sc.followup.late && Number.isFinite(at) && at >= week[0] && at < week[1];
  }
  return true;
}

// --- The «المزيد من التصفية» sheet ------------------------------------------------------

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h3 className="text-base font-bold text-brand-shade">{children}</h3>;
}

/** One field: how it matches (P4.1 buttons), then its values as buttons (up to 7) or a search picker (P4.2). */
function ConditionFilter({ fieldKey, condition, options, onChange, language }: {
  fieldKey: FieldKey;
  condition: FieldCondition;
  options: FilterOption[];
  onChange: (next: FieldCondition) => void;
  language: StandardLanguage;
}) {
  const isAr = language === 'ar';
  const t = TEXT[language];
  const label = isAr ? FIELD_LABELS[fieldKey].ar : FIELD_LABELS[fieldKey].en;
  const needsValues = condition.op !== 'empty' && condition.op !== 'not_empty';
  const nameOf = (value: string) => options.find((o) => o.value === value)?.label.replace(/ \(\d+\)$/, '') ?? value;
  return (
    <section className="flex flex-col gap-3" aria-label={label}>
      <SectionTitle>{label}</SectionTitle>
      <ChoiceButtons
        label={`${label}: ${t.how}`}
        options={opsFor(fieldKey).map((op) => ({ value: op, label: isAr ? OP_LABELS[op].ar : OP_LABELS[op].en }))}
        value={condition.op}
        onChange={(op) => onChange({ op: op as FilterOp, values: op === 'empty' || op === 'not_empty' ? [] : condition.values })}
      />
      {needsValues && (options.length === 0 ? (
        <p className="text-sm text-brand-earth">{t.noValues}</p>
      ) : options.length <= 7 ? (
        <ChoiceButtons
          multiple
          label={label}
          options={options.map((o) => ({ value: o.value, label: o.label }))}
          value={condition.values}
          onChange={(values) => onChange({ ...condition, values })}
        />
      ) : (
        <>
          <SearchPicker
            label={t.choose(label)}
            options={options.filter((o) => !condition.values.includes(o.value)).map((o) => ({ value: o.value, label: o.label }))}
            value=""
            onChange={(value) => onChange({ ...condition, values: [...condition.values.filter((v) => v !== value), value] })}
            recentKey={`sales-clients-filter-${fieldKey}`}
            searchPlaceholder={t.findValue}
          />
          {condition.values.length > 0 && (
            <ul className="flex flex-wrap items-center gap-2" aria-label={label}>
              {condition.values.map((value) => (
                <li key={value} className="inline-flex items-center gap-1">
                  <StatusChip tone="sand">{nameOf(value)}</StatusChip>
                  <IconButton
                    label={t.remove(nameOf(value))}
                    icon={<X />}
                    onClick={() => onChange({ ...condition, values: condition.values.filter((v) => v !== value) })}
                  />
                </li>
              ))}
            </ul>
          )}
        </>
      ))}
    </section>
  );
}

function MatchChoice({ label, value, onChange, language }: { label: string; value: FilterMatch; onChange: (m: FilterMatch) => void; language: StandardLanguage }) {
  const t = TEXT[language];
  return (
    <ChoiceButtons
      label={label}
      options={[{ value: 'and', label: t.matchAll }, { value: 'or', label: t.matchAny }]}
      value={value}
      onChange={(m) => onChange(m === 'or' ? 'or' : 'and')}
    />
  );
}

// --- The page --------------------------------------------------------------------------

/**
 * My Clients — the sales rep's own book of business. Reps see clients they own;
 * holders of the manager overview (sw_overview) see everyone's and can narrow to
 * their own («عملائي») or one rep. Layout L1: the title with its count, saved
 * views, one search box and quick chips, then the list — cards on a phone, a
 * table on a computer — or, on a computer, the board of columns
 * (components/ClientBoard.tsx). The view, search and every filter stay in the
 * URL (useListState), so back to the list brings them back (F5).
 */
export default function MyClientsPage() {
  const navigate = useNavigate();
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const users = useAppStore((s) => s.users);
  const appLanguage = useAppStore((s) => s.language);
  const currentUserId = useAppStore((s) => s.currentUserId);
  const initialized = useAppStore((s) => s.initialized);
  const isManager = useCanAccessPage('sw_overview');
  const language = useStandardLanguage();
  const isAr = language === 'ar';
  const t = TEXT[language];
  const narrow = useNarrowScreen();

  const { openWhatsApp } = useClientWhatsApp();

  const clientsModel = useMemo(() => models.find((m) => m.name === 'clients') ?? null, [models]);
  // The same check and destination as the Sales tools' «عميل جديد» (SalesToolsMenu).
  const canCreateClient = usePermission(clientsModel?.id ?? '', 'create');
  const canViewClients = usePermission(clientsModel?.id ?? '', 'view');
  const accessReady = useAccessStore((s) => s.status === 'ready');
  const ctx: ClientViewCtx = useMemo(() => ({ models, records, users, language: appLanguage }), [models, records, users, appLanguage]);

  const list = useListState('clients', { view: 'all', extras: EXTRA_NAMES });
  const extrasKey = EXTRA_NAMES.map((name) => list.extras[name] ?? '').join('\u0000');
  // Keyed by the extras' values, not the object useListState rebuilds on every change.
  const filters = useMemo(() => filtersFrom(list.search, list.extras), [list.search, extrasKey]);
  const view: ViewKey = (VIEW_KEYS as string[]).includes(list.view) ? (list.view as ViewKey) : 'all';
  const quickKeys = isManager ? ['no-action', 'mine'] : ['no-action'];
  const activeQuick = list.filters.filter((key) => quickKeys.includes(key));
  // Scope (D14): reps always see their own book; managers see everyone's
  // unless «عملائي» narrows it to theirs, or a rep is chosen.
  const mineOnly = !isManager || activeQuick.includes('mine');
  const person = isManager ? (list.extras.person ?? '') : '';
  const noAction = activeQuick.includes('no-action');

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
    const covered = new Set((followupsModel ? records[followupsModel.id] ?? [] : []).filter(t => ownerIdOf(t.data.sales_rep) === currentUserId && ['open','in_progress','scheduled'].includes(String(t.data.followup_status ?? 'open'))).map(t => ownerIdOf(t.data.client_id)));
    const isMine = (r: (typeof all)[number]) => ownerIdOf((r.data as Record<string, unknown>).client_owner) === currentUserId || covered.has(r.id);
    const mine = all.filter(isMine);
    // What the person sees with no filter on: reps their own book, managers everyone's.
    const base = isManager ? all : mine;
    const ownerIds = [...new Set(base.map((r) => ownerIdOf((r.data as Record<string, unknown>).client_owner)).filter((id): id is string => !!id))];
    let scoped = mineOnly ? mine : all;
    if (person) scoped = scoped.filter((r) => ownerIdOf((r.data as Record<string, unknown>).client_owner) === person);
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
      && salesClientMatches(sc, factsFor(facts, sc.view.id), filters));
    // Overdue first, then by soonest scheduled follow-up, then name.
    return matched.sort((a, b) => {
      if (a.followup.late !== b.followup.late) return a.followup.late ? -1 : 1;
      const an = a.followup.next?.scheduledISO ? Date.parse(a.followup.next.scheduledISO) : Infinity;
      const bn = b.followup.next?.scheduledISO ? Date.parse(b.followup.next.scheduledISO) : Infinity;
      if (an !== bn) return an - bn;
      return (a.view.name ?? '').localeCompare(b.view.name ?? '', isAr ? 'ar' : 'en');
    });
  }, [sales, facts, filters, isAr, view, week, noAction]);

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
    const stageOptions = [
      ...processStages.map((s) => ({ value: s.value as string, label: isAr ? s.label_ar : s.label_en })),
      ...toOpts('client_stage').filter((o) => !processValues.has(o.value)).map((o) => ({ ...o, optional: true })),
    ];
    return buildBoard(grouping, {
      rows: visible,
      stageOptions,
      sourceOptions: toOpts('client_sources'),
      ...boardFacts,
      now,
      isAr,
    });
  }, [layout, clientsModel, grouping, visible, boardFacts, now, isAr]);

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
      [...counts.entries()].map(([value, n]) => ({ value, label: `${name(value)} (${n})` })).sort(byLabel);
    const recordsOf = (modelName: string) => {
      const m = models.find((x) => x.name === modelName);
      return new Map((m ? records[m.id] ?? [] : []).map((r) => [r.id, r.data as Record<string, unknown>]));
    };

    // Project names: the project record, else the name saved on the client's option.
    const projectRecords = recordsOf('all_projects');
    const optionProjectNames = new Map<string, string>();
    sales.forEach((sc) => sc.view.preferredProjects.forEach((p) => p.name && optionProjectNames.set(p.id, p.name)));
    const projectName = (id: string) =>
      str(projectRecords.get(id)?.project_name) ?? optionProjectNames.get(id) ?? (isAr ? 'مشروع غير معروف' : 'Unknown project');

    const unitRecords = recordsOf('units');
    const unitProject = (id: string) => str(unitRecords.get(id)?.project_id);
    const unitName = (id: string) => {
      const u = unitRecords.get(id);
      const code = str(u?.unit_code) ?? (u?.unit_number != null ? String(u.unit_number) : null) ?? (isAr ? 'وحدة' : 'Unit');
      const project = unitProject(id);
      return project ? `${projectName(project)} · ${code}` : code;
    };

    // With projects chosen (any / all of), list only their units — plus any
    // unit already selected, so a selection never disappears from the list.
    const projectCond = filters.fields.projects;
    const unitScope = (projectCond.op === 'any' || projectCond.op === 'all') && projectCond.values.length ? new Set(projectCond.values) : null;
    const selectedUnits = new Set(filters.fields.units.values);
    const unitListed = (id: string) => !unitScope || selectedUnits.has(id) || unitScope.has(unitProject(id) ?? '');

    const projectCounts = new Map<string, number>();
    const unitCounts = new Map<string, number>();
    const tagCounts = new Map<string, number>();
    const nextKeys = new Set<string>();
    sales.forEach((sc) => {
      const f = factsFor(facts, sc.view.id);
      f.projectIds.forEach((id) => projectCounts.set(id, (projectCounts.get(id) ?? 0) + 1));
      f.unitIds.forEach((id) => {
        if (unitListed(id)) unitCounts.set(id, (unitCounts.get(id) ?? 0) + 1);
      });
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

    return {
      stage: toOpts('client_stage'),
      status: toOpts('client_status'),
      nextAction: nextActions,
      projects: withCounts(projectCounts, projectName),
      units: withCounts(unitCounts, unitName),
      // Schema tag options in their defined order, plus any stray stored value.
      tags: [
        ...toOpts('tags'),
        ...[...tagCounts.keys()].filter((t) => !fieldBySlug(clientsModel, 'tags')?.options?.some((o) => o.value === t)).map((t) => ({ value: t, label: t })),
      ].map((o) => ({ ...o, label: `${o.label} (${tagCounts.get(o.value) ?? 0})` })),
      unitType: toOpts('preferred_unit_type'),
      readiness: toOpts('preferred_readiness'),
      city: uniq(sales.map((sc) => sc.view.preferredCity)),
      district: uniq(sales.flatMap((sc) => splitDistricts(sc.view.preferredDistrict))),
    };
  }, [clientsModel, models, records, sales, facts, filters.fields.projects, filters.fields.units.values, isAr]);

  const userName = (id: string) => {
    const user = users.find((u) => u.id === id);
    return (user ? (isAr ? user.name_ar || user.name_en : user.name_en || user.name_ar) : null) || t.noRep;
  };
  const personOptions = owners.map((id) => ({ value: id, label: userName(id) }))
    .sort((a, b) => a.label.localeCompare(b.label, isAr ? 'ar' : 'en'));

  const setCondition = (key: FieldKey, next: FieldCondition) => list.setExtra(key, encodeCondition(next));
  const fieldLabel = (key: FieldKey) => (isAr ? FIELD_LABELS[key].ar : FIELD_LABELS[key].en);
  const activeMain = MAIN_FIELDS.filter((key) => conditionIsActive(filters.fields[key]));
  const activePrefs = PREFERENCE_FIELDS.filter((key) => conditionIsActive(filters.preferences.fields[key]));
  const extraFilters: ActiveFilter[] = [
    ...(person ? [{ key: 'person', label: `${t.person}: ${userName(person)}`, onRemove: () => list.setExtra('person', '') }] : []),
    ...[...activeMain, ...activePrefs].map((key) => {
      const condition = (MAIN_FIELDS as FieldKey[]).includes(key)
        ? filters.fields[key as MainFieldKey]
        : filters.preferences.fields[key as PreferenceFieldKey];
      return { key, label: `${fieldLabel(key)}: ${summarize(condition, options[key], isAr)}`, onRemove: () => list.setExtra(key, '') };
    }),
  ];

  const moreFilters = (
    <div className="flex flex-col gap-6" dir={standardDirection(language)}>
      {isManager && (
        <section className="flex flex-col gap-3" aria-label={t.person}>
          <SectionTitle>{t.person}</SectionTitle>
          {personOptions.length <= 6 ? (
            <ChoiceButtons
              label={t.personPick}
              options={[{ value: '', label: t.anyone }, ...personOptions]}
              value={person}
              onChange={(value) => list.setExtra('person', value)}
            />
          ) : (
            <SearchPicker
              label={t.personPick}
              options={personOptions}
              value={person}
              valueLabel={person ? userName(person) : undefined}
              onChange={(value) => list.setExtra('person', value)}
              recentKey="sales-clients-filter-person"
            />
          )}
        </section>
      )}
      {MAIN_FIELDS.map((key) => (
        <ConditionFilter key={key} fieldKey={key} condition={filters.fields[key]} options={options[key]} onChange={(next) => setCondition(key, next)} language={language} />
      ))}
      {activeMain.length + (activePrefs.length ? 1 : 0) > 1 && (
        <section className="flex flex-col gap-3" aria-label={t.match}>
          <SectionTitle>{t.match}</SectionTitle>
          <MatchChoice label={t.match} value={filters.match} onChange={(m) => list.setExtra('match', m === 'or' ? 'or' : '')} language={language} />
        </section>
      )}
      <section className="flex flex-col gap-4" aria-label={t.preferences}>
        <SectionTitle>{t.preferences}</SectionTitle>
        {activePrefs.length > 1 && (
          <MatchChoice label={t.prefMatch} value={filters.preferences.match} onChange={(m) => list.setExtra('prefMatch', m === 'or' ? 'or' : '')} language={language} />
        )}
        {PREFERENCE_FIELDS.map((key) => (
          <ConditionFilter key={key} fieldKey={key} condition={filters.preferences.fields[key]} options={options[key]} onChange={(next) => setCondition(key, next)} language={language} />
        ))}
      </section>
    </div>
  );

  const tableColumns: DataColumn<ClientRow>[] = [
    {
      key: 'name',
      label: t.columns.name,
      kind: 'text',
      primary: true,
      phone: 'title',
      // The client's code under the name, as the old card showed it; the open button is still named by the name.
      render: (row) => (
        <span className="flex flex-col">
          <span>{row.name}</span>
          {row.code && <Num className="text-sm font-medium text-brand-earth">{row.code}</Num>}
        </span>
      ),
    },
    {
      key: 'phone',
      label: t.columns.phone,
      kind: 'text',
      phone: 'fact',
      render: (row) => (row.phone ? <bdi dir="ltr" className="whitespace-nowrap">{formatPhone(row.phone)}</bdi> : <span>—</span>),
    },
    {
      key: 'stage',
      label: t.columns.stage,
      kind: 'status',
      phone: 'chip',
      // One line, so a longer stage name ("Visit appointment") never breaks out of its chip.
      render: (row) => (row.stage ? <span className="whitespace-nowrap"><StatusChip tone={row.stage.tone}>{row.stage.label}</StatusChip></span> : <span>—</span>),
    },
    {
      key: 'next',
      label: t.columns.next,
      kind: 'date',
      phone: 'fact',
      value: (row) => row.nextAt,
      render: (row) => {
        const when = safeFull(row.nextAt, now, language);
        if (!row.nextText && !when) return <span>—</span>;
        return (
          <span className="flex flex-col">
            {row.nextText && <span>{row.nextText}</span>}
            {when && <Num className="whitespace-nowrap">{when}</Num>}
          </span>
        );
      },
    },
    {
      key: 'budget',
      label: t.columns.budget,
      kind: 'money',
      phone: 'number',
      render: (row) => {
        const text = budgetText(row.sc.view, language);
        return text ? <Num className="whitespace-nowrap">{text}</Num> : <span>—</span>;
      },
    },
    { key: 'latest', label: t.columns.latest, kind: 'text', phone: showOwner ? false : 'fact' },
    { key: 'status', label: t.columns.status, kind: 'text', phone: false },
    ...(showOwner ? [{ key: 'owner', label: t.columns.owner, kind: 'text' as const, phone: 'fact' as const, render: (row: ClientRow) => <span className="whitespace-nowrap">{row.owner}</span> }] : []),
  ];

  const status: ScreenStatus = !initialized ? 'loading'
    : !clientsModel ? 'failed'
      : accessReady && !canViewClients ? 'no-access'
        : baseCount === 0 ? 'empty'
          : 'ready';
  const openNewClient = () => navigate('/model/clients/new');
  const addButton = canCreateClient && status === 'ready'
    ? <Button icon={<icons.plus />} fullWidth={narrow} onClick={openNewClient}>{t.addClient}</Button>
    : undefined;

  return (
    <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-4" dir={standardDirection(language)}>
      <PageTop title={t.title} count={status === 'ready' ? baseCount : undefined} action={addButton} phone={narrow} />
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
            views={VIEW_KEYS.map((key) => ({ key, label: t.views[key], count: viewCounts[key] }))}
            activeView={view}
            onViewChange={list.setView}
            search={list.search}
            onSearchChange={list.setSearch}
            searchLabel={t.searchLabel}
            searchPlaceholder={t.searchPlaceholder}
            quickFilters={[
              { key: 'no-action', label: t.noAction },
              ...(isManager ? [{ key: 'mine', label: t.mine }] : []),
            ]}
            activeFilters={activeQuick}
            onActiveFiltersChange={list.setFilters}
            extraFilters={extraFilters}
            moreFilters={moreFilters}
            resultCount={visible.length}
            onClearFilters={list.clear}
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
                returnTo="/sales-workspace/clients"
                onOpen={(id) => navigate(`/model/clients/${id}`)}
                onWhatsApp={openWhatsApp}
              />
            ) : !list.filtered && <EmptyState message={t.viewEmpty[view]} />
          ) : (
            <DataList
              rows={rows}
              columns={tableColumns}
              onOpen={(row) => navigate(`/model/clients/${row.id}`)}
              lateReason={(row) => row.late}
              total={rows.length}
              filtered={list.filtered}
              resetKey={`${list.resetKey}|${mineOnly}|${person}`}
              empty={{ text: t.viewEmpty[view] }}
            />
          )}
        </div>
      </ScreenState>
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
