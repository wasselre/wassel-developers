import { useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Calculator, X } from 'lucide-react';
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
import { withReturnTo } from '@/lib/navigation/returnOrigin';
import { normalizePhone, telUrl } from '@/lib/phone';
import { useClientListClock } from '@/pages/Clients/lib/useClientListClock';
import { Button, IconButton } from '@/components/ui/standard/Button';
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
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useListState } from '@/components/ui/standard/useListState';
import { followupChannel, indexClientFollowups } from './lib/myWork';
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

/** K3: how a field matches, in plain words (no bracketed logic words). «يشمل أياً» is the default. */
const OP_LABELS: Record<FilterOp, { ar: string; en: string }> = {
  any: { ar: 'يشمل أياً', en: 'Includes any' },
  all: { ar: 'يشمل الكل', en: 'Includes all' },
  none: { ar: 'لا يشمل', en: 'Excludes' },
  empty: { ar: 'بدون قيمة', en: 'Has no value' },
  not_empty: { ar: 'له قيمة', en: 'Has a value' },
};

/** Stored stages after the sales are over; such clients are drawn quieter, as the old card did. */
const CLOSED_STAGES = new Set(['مغلق ناجح', 'خاسر', 'غير مؤهل', 'closed']);

/** K3 / BW-2: the sheet's fields in the order they are used day to day. */
const SHEET_FIELDS: MainFieldKey[] = ['projects', 'stage', 'nextAction', 'status', 'units', 'tags'];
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
    views: { all: 'كل العملاء', today: 'عملائي اليوم', late: 'المتأخرون', week: 'مواعيد هذا الأسبوع' },
    /** BW-5: the same views when the manager looks at everyone's clients or another rep's. */
    viewsTeam: { today: 'اليوم' },
    viewEmpty: {
      all: 'لا يوجد عملاء مطابقون في هذا العرض.',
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
    match: 'إظهار العملاء المطابقين لـ',
    matchAll: 'كل الشروط',
    matchAny: 'أي شرط',
    preferences: 'تفضيلات العميل',
    prefMatch: 'العلاقة بين التفضيلات:',
    how: 'طريقة المطابقة',
    actions: 'إجراءات',
    call: 'اتصال',
    callNumber: (phone: string) => `اتصال ${phone}`,
    whatsapp: 'واتساب',
    record: 'تسجيل النتيجة',
    financing: 'التمويل',
    noValues: 'لا توجد قيم مسجلة بعد.',
    findValue: 'ابحث في القيم…',
    choose: (label: string) => `اختر ${label}`,
    remove: (label: string) => `إزالة ${label}`,
    columns: { name: 'العميل', stage: 'المرحلة', next: 'الخطوة التالية', budget: 'الميزانية', latest: 'آخر إجراء', status: 'الحالة', owner: 'المستشار' },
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
    viewsTeam: { today: 'Today' },
    viewEmpty: {
      all: 'No clients match this view.',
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
    match: 'Show clients matching',
    matchAll: 'All conditions',
    matchAny: 'Any condition',
    preferences: 'Client preferences',
    prefMatch: 'Match preferences:',
    how: 'How it matches',
    actions: 'Actions',
    call: 'Call',
    callNumber: (phone: string) => `Call ${phone}`,
    whatsapp: 'WhatsApp',
    record: 'Record the result',
    financing: 'Financing',
    noValues: 'No values recorded yet.',
    findValue: 'Find a value…',
    choose: (label: string) => `Choose ${label.toLowerCase()}`,
    remove: (label: string) => `Remove ${label}`,
    columns: { name: 'Client', stage: 'Stage', next: 'Next step', budget: 'Budget', latest: 'Latest', status: 'Status', owner: 'Sales rep' },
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

/** "A, B" / "Excludes A" / "Has no value" — the chip's one-line summary of a condition (names, never ids: BW-4). */
function summarize(c: FieldCondition, nameOf: (value: string) => string, isAr: boolean): string {
  const op = isAr ? OP_LABELS[c.op].ar : OP_LABELS[c.op].en;
  if (c.op === 'empty' || c.op === 'not_empty') return op;
  const names = c.values.map(nameOf);
  const shown = names.length > 2 ? `${names.slice(0, 2).join(isAr ? '، ' : ', ')} +${names.length - 2}` : names.join(isAr ? '، ' : ', ');
  // «يشمل أياً» is the default: the chip then names the values alone.
  return c.op === 'any' ? shown : `${op} ${shown}`;
}

/** An option's name without the count the sheet shows after it. */
function optionName(options: FilterOption[], value: string): string | null {
  return options.find((o) => o.value === value)?.label.replace(/ \(\d+\)$/, '') ?? null;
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
  status: string | null;
  owner: string;
  late?: string;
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
    closed: v.lifecycleHealth === 'closed' || CLOSED_STAGES.has((v.stage ?? '').trim()),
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

/**
 * One field (K3 / BW-2): its values first, as buttons (up to 7) or a search picker (P4.2), matching «يشمل أياً» by
 * default; how it matches sits behind one small «طريقة المطابقة» control. A field with no values is not drawn.
 */
function ConditionFilter({ fieldKey, condition, options, nameOf, onChange, language }: {
  fieldKey: FieldKey;
  condition: FieldCondition;
  options: FilterOption[];
  nameOf: (value: string) => string;
  onChange: (next: FieldCondition) => void;
  language: StandardLanguage;
}) {
  const isAr = language === 'ar';
  const t = TEXT[language];
  const label = isAr ? FIELD_LABELS[fieldKey].ar : FIELD_LABELS[fieldKey].en;
  const needsValues = condition.op !== 'empty' && condition.op !== 'not_empty';
  const [howOpen, setHowOpen] = useState(condition.op !== 'any');
  const howId = `sales-clients-how-${fieldKey}`;
  if (options.length === 0 && !conditionIsActive(condition)) return null;
  const opLabel = (op: FilterOp) => (isAr ? OP_LABELS[op].ar : OP_LABELS[op].en);
  return (
    <section className="flex flex-col gap-3" aria-label={label}>
      <SectionTitle>{label}</SectionTitle>
      {needsValues && (options.length <= 7 ? (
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
      <div className="flex flex-col items-start gap-2">
        <Button tone="quiet" aria-expanded={howOpen} aria-controls={howOpen ? howId : undefined} onClick={() => setHowOpen((open) => !open)}>
          {`${t.how}: ${opLabel(condition.op)}`}
        </Button>
        {howOpen && (
          <div id={howId}>
            <ChoiceButtons
              label={`${label}: ${t.how}`}
              options={opsFor(fieldKey).map((op) => ({ value: op, label: opLabel(op) }))}
              value={condition.op}
              onChange={(op) => onChange({ op: op as FilterOp, values: op === 'empty' || op === 'not_empty' ? [] : condition.values })}
            />
          </div>
        )}
      </div>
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

  const { openWhatsApp } = useClientWhatsApp();

  const clientsModel = useMemo(() => models.find((m) => m.name === 'clients') ?? null, [models]);
  // The same check and destination as the Sales tools' «عميل جديد» (SalesToolsMenu).
  const canCreateClient = usePermission(clientsModel?.id ?? '', 'create');
  const accessReady = useAccessStore((s) => s.status === 'ready');
  const ctx: ClientViewCtx = useMemo(() => ({ models, records, users, language: appLanguage }), [models, records, users, appLanguage]);

  const list = useListState('clients', { view: 'all', extras: EXTRA_NAMES, pageSize: 50 });
  const extrasKey = EXTRA_NAMES.map((name) => list.extras[name] ?? '').join('\u0000');
  // Keyed by the extras' values, not the object useListState rebuilds on every change.
  const filters = useMemo(() => filtersFrom(list.search, list.extras), [list.search, extrasKey]);
  const view: ViewKey = (VIEW_KEYS as string[]).includes(list.view) ? (list.view as ViewKey) : 'all';
  const quickKeys = isManager ? ['no-action', 'mine'] : ['no-action'];
  const activeQuick = list.filters.filter((key) => quickKeys.includes(key));
  // Scope (D14): reps always see their own book; managers see everyone's
  // unless «عملائي» narrows it to theirs, or a rep is chosen (never both: BW-3).
  const mineOnly = !isManager || activeQuick.includes('mine');
  const person = isManager && !activeQuick.includes('mine') ? (list.extras.person ?? '') : '';
  const noAction = activeQuick.includes('no-action');
  const teamScope = isManager && !activeQuick.includes('mine');
  // BW-7: back from a client's follow-up returns to this list as it is, filters included.
  const returnTo = `${location.pathname}${list.query}`;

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
      const u = unitRecords.get(id);
      const code = str(u?.unit_code) ?? (u?.unit_number != null ? String(u.unit_number) : null) ?? (isAr ? 'وحدة' : 'Unit');
      const project = unitProject(id);
      return project ? `${projectName(project)} · ${code}` : code;
    };
    const companyProjects = [...projectRecords.keys()]
      .map((id) => ({ id, name: projectName(id) }))
      .sort((a, b) => a.name.localeCompare(b.name, isAr ? 'ar' : 'en'));
    return { projectName, unitName, unitProject, companyProjects };
  }, [models, records, sales, isAr]);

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

    // With projects chosen (any / all of), list only their units — plus any
    // unit already selected, so a selection never disappears from the list.
    const projectCond = filters.fields.projects;
    const unitScope = (projectCond.op === 'any' || projectCond.op === 'all') && projectCond.values.length ? new Set(projectCond.values) : null;
    const selectedUnits = new Set(filters.fields.units.values);
    const unitListed = (id: string) => !unitScope || selectedUnits.has(id) || unitScope.has(names.unitProject(id) ?? '');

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
      projects: withCounts(projectCounts, names.projectName),
      units: withCounts(unitCounts, names.unitName),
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
  }, [clientsModel, sales, facts, filters.fields.projects, filters.fields.units.values, isAr, names]);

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

  const setCondition = (key: FieldKey, next: FieldCondition) => list.setExtra(key, encodeCondition(next));
  // BW-3: a chosen rep and «عملائي» never apply together; choosing one clears the other.
  const setPerson = (value: string) => {
    list.setExtra('person', value);
    if (value && list.filters.includes('mine')) list.setFilters(list.filters.filter((key) => key !== 'mine'));
  };

  // K3: with few projects, each one is also a quick chip, kept in the same «المشاريع» condition as the sheet.
  const projectChips = names.companyProjects.length > 0 && names.companyProjects.length <= PROJECT_CHIP_LIMIT;
  const projectCondition = filters.fields.projects;
  const chipProjects = projectChips && projectCondition.op === 'any' ? projectCondition.values : [];
  const quickFilters = [
    { key: 'no-action', label: t.noAction },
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
      return { key, label: `${fieldLabel(key)}: ${summarize(condition, valueName(key), isAr)}`, onRemove: () => list.setExtra(key, '') };
    }),
  ];

  const conditionFilter = (key: FieldKey, condition: FieldCondition) => (
    <ConditionFilter key={key} fieldKey={key} condition={condition} options={options[key]} nameOf={valueName(key)} onChange={(next) => setCondition(key, next)} language={language} />
  );
  const visiblePrefs = PREFERENCE_FIELDS.filter((key) => options[key].length > 0 || conditionIsActive(filters.preferences.fields[key]));
  const personSection = isManager && personOptions.length > 0 && (
    <section key="person" className="flex flex-col gap-3" aria-label={t.person}>
      <SectionTitle>{t.person}</SectionTitle>
      {personOptions.length <= 6 ? (
        <ChoiceButtons
          label={t.personPick}
          options={[{ value: '', label: t.anyone }, ...personOptions]}
          value={person}
          onChange={setPerson}
        />
      ) : (
        <SearchPicker
          label={t.personPick}
          options={personOptions}
          value={person}
          valueLabel={person ? userName(person) : undefined}
          onChange={setPerson}
          recentKey="sales-clients-filter-person"
        />
      )}
    </section>
  );

  // K3 order: projects, stage, next action, the sales rep (managers), then the rest.
  const moreFilters = (
    <div className="flex flex-col gap-6" dir={standardDirection(language)}>
      {SHEET_FIELDS.slice(0, 3).map((key) => conditionFilter(key, filters.fields[key]))}
      {personSection}
      {SHEET_FIELDS.slice(3).map((key) => conditionFilter(key, filters.fields[key]))}
      {activeMain.length + (activePrefs.length ? 1 : 0) > 1 && (
        <section className="flex flex-col gap-3" aria-label={t.match}>
          <SectionTitle>{t.match}</SectionTitle>
          <MatchChoice label={t.match} value={filters.match} onChange={(m) => list.setExtra('match', m === 'or' ? 'or' : '')} language={language} />
        </section>
      )}
      {visiblePrefs.length > 0 && (
        <section className="flex flex-col gap-4" aria-label={t.preferences}>
          <SectionTitle>{t.preferences}</SectionTitle>
          {activePrefs.length > 1 && (
            <MatchChoice label={t.prefMatch} value={filters.preferences.match} onChange={(m) => list.setExtra('prefMatch', m === 'or' ? 'or' : '')} language={language} />
          )}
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
      text: narrow ? <bdi dir="ltr">{target.shown}</bdi> : t.call,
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
    const first = channel === 'whatsapp' ? [whatsapp, record, call] : [call, record, whatsapp];
    return [...first, financing].filter((action): action is DataRowAction => action !== null);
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
          <span>{row.name}</span>
          {row.code && <Num className="text-sm font-medium text-brand-earth">{row.code}</Num>}
          {!narrow && row.phone && <bdi dir="ltr" className="whitespace-nowrap text-sm font-medium">{callTarget(row.phone)?.shown ?? formatPhone(row.phone)}</bdi>}
          {/* UI-SI-05: a manager's computer table names the rep here rather than in its own column, so the actions fit. */}
          {!narrow && showOwner && <span className="text-sm font-medium text-brand-earth">{t.columns.owner}: {row.owner}</span>}
        </span>
      ),
    },
    {
      key: 'stage',
      label: t.columns.stage,
      kind: 'status',
      phone: 'chip',
      // One line, so a longer stage name ("Visit appointment") never breaks out of its chip. UI-SI-05: on a computer the
      // status sits under it, so the row's actions fit beside the side menu at 1366.
      // On a computer a stored stage more specific than its step shows the step as the chip and its own name under it,
      // as the stage bar does (P12), so the longest English name never widens the table past the side menu.
      render: (row) => (
        <span className="flex flex-col items-start gap-1">
          {row.stage ? <span className="whitespace-nowrap"><StatusChip tone={row.stage.tone}>{!narrow && row.stage.step ? row.stage.step : row.stage.label}</StatusChip></span> : <span>—</span>}
          {!narrow && row.stage?.step && <span className="text-sm font-bold text-brand-shade">{row.stage.label}</span>}
          {/* UI-FS-02: labelled, so the status is never read as a second stage. */}
          {!narrow && row.status && <span className="text-sm font-medium text-brand-earth" data-stage-status="">{t.columns.status}: {row.status}</span>}
        </span>
      ),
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
        // K4 / UI-1, UI-7: the time is kept whole; the line may wrap at the middle dot.
        const at = when?.indexOf(' · ') ?? -1;
        return (
          <span className="flex flex-col">
            {row.nextText && <span>{row.nextText}</span>}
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
    {
      key: 'budget',
      label: t.columns.budget,
      kind: 'money',
      phone: 'number',
      render: (row) => {
        const text = budgetText(row.sc.view, language);
        return text ? <Num>{text}</Num> : <span>—</span>;
      },
    },
    // UI-7: the latest action is a card fact on a phone; the computer table leaves it out so the row fits 1300 px.
    ...(narrow ? [{ key: 'latest', label: t.columns.latest, kind: 'text' as const, phone: showOwner ? false as const : 'fact' as const }] : []),
    ...(narrow ? [{ key: 'status', label: t.columns.status, kind: 'text' as const, phone: false as const }] : []),
    ...(showOwner && narrow ? [{ key: 'owner', label: t.columns.owner, kind: 'text' as const, phone: 'fact' as const, render: (row: ClientRow) => <span>{row.owner}</span> }] : []),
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
    <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-4" dir={standardDirection(language)}>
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
            onViewChange={list.setView}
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
              columns={tableColumns}
              onOpen={(row) => navigate(`/model/clients/${row.id}`)}
              lateReason={(row) => row.late}
              quietRow={(row) => row.closed}
              rowActions={rowActions}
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
