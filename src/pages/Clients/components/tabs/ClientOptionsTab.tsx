import { riyalFirst } from '@/components/ui/standard/format';
import { useCollectionPagination } from '@/lib/records/useCollectionPagination';
import Modal from '@/components/ui/Modal';
import { MARKET_LISTINGS_ARCHIVED } from '@/lib/featureFlags';
import { serviceOn } from '@/lib/services';
import TrackedInterestList from '@/components/interest/TrackedInterestList';
import { buildGeoNameMap } from '@/lib/geo/geoNameMap';
import { pickLocalized } from '@/lib/geo/localizedName';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Star, ExternalLink, XCircle, RotateCcw, MapPin, Pencil, Plus, Compass, Send,
  LayoutGrid, Search, SlidersHorizontal, CheckSquare, Square, Trash2, FileText, CalendarClock, Footprints, Tags,
} from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useModelsPending } from '@/lib/bootReadiness';
import type { AppRecord, ClientProjectInterestRow } from '@/types';
import {
  CLIENT_OPTION_STATUS_META, CLIENT_OPTION_SOURCE_META, CLIENT_OPTION_STATUS_ORDER,
  optionSourceUrl, setMainOption, updateOptionStatus, eliminateOption, reactivateOption,
  updateSalesNotes, deleteClientOption,
  type ClientOptionStatus, type ClientOptionSourceType, type ClientOptionData, type SimpleResult,
} from '@/lib/matching/clientOptions';
import { buildAssistantContext } from '@/lib/followups/assistantContext';
import { collectClientAreaItems } from '@/lib/geo/clientArea';
import ContactAdvertiserButton from '@/components/market/ContactAdvertiserButton';
import QualityBadge from '@/components/market/QualityBadge';
import DeliveryPill from '@/components/matching/DeliveryPill';
import { resolveDeliveryStatus } from '@/lib/matching/deliveryStatus';
import { optionName, optionSearchText } from '@/lib/matching/optionName';
import { UnitName } from '@/components/projects/UnitName';
import AddOptionModal from '../AddOptionModal';
import LogUnansweredRequestModal from '../LogUnansweredRequestModal';
import ClientOptionsMapView from '../ClientOptionsMapView';
import ProjectWhatsAppFlow from '@/pages/Followups/components/ProjectWhatsAppFlow';
import ListingWhatsAppFlow from '@/components/matching/ListingWhatsAppFlow';
import UnitsInventory from '@/pages/Projects/components/UnitsInventory';
import { chatPdfFromClient, downloadPdf } from '@/lib/projects/sendPdfToChat';
import SendUnitsPdfModal from '@/pages/Chats/components/SendUnitsPdfModal';
import { modelByName, resolveProjectView, type ProjectView } from '@/lib/projects/projectView';
import { resolveUnitView, type UnitView } from '@/lib/projects/unitView';
import { getEntityFieldText } from '@/lib/recordTranslation/store';
import { buildUnitSheetsPdf, unitSheetsPdfFilename, unitPdfFilename as unitPdfFilenameFor } from '@/lib/projects/unitsPdf';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { StatusChip, type StatusTone } from '@/components/ui/standard/Chips';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { ConfirmAction } from '@/components/ui/standard/ConfirmAction';
import { formatFull } from '@/components/ui/standard/dates';
import { FailureBanner } from '@/components/ui/standard/FailureBanner';
import { FormRow, TextField } from '@/components/ui/standard/Field';
import { ListControls, type ActiveFilter } from '@/components/ui/standard/ListControls';
import { Num } from '@/components/ui/standard/Num';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { LoadingShapes } from '@/components/ui/standard/States';
import { UserFacingError, userFacingMessage } from '@/components/ui/standard/UserFacingError';
import { LabelledChoice, ResultNote, saveResultFailure, typedNumber, useResultLine } from './tabParts';

/** One card's own result: where it is said and, for a refusal, how to try again. */
interface CardResult {
  tone: 'done' | 'failed';
  text: string;
  /** The card's place in the list when it was acted on, for a card that has since left the list. */
  index: number;
  name: string;
  retry?: () => Promise<void>;
  attempt?: number;
}

interface Props {
  client: AppRecord;
  isAr: boolean;
  canEdit: boolean;
  /** Opens the Project Finder scoped to this client ("find more options").
   *  Rendered as a button in the toolbar + empty state when provided. */
  onFindMore?: () => void;
  /** Opens an option's SOURCE record (project / unit / market listing) as an
   *  in-place overlay the host can back out of, instead of the default
   *  new-tab link. When absent, "View source" stays a `target="_blank"` link
   *  (correct for the full-page 360 on desktop; the in-chat popups pass this so
   *  the rep can return to where they were). */
  onOpenSource?: (sourceType: ClientOptionSourceType, sourceId: string) => void;
}

/** An option's status as a chip from the B1.6 pairs (the overview's mapping): accepted is green, closed is quiet. */
export const OPTION_TONE: Record<ClientOptionStatus, StatusTone> = {
  interested: 'success',
  reserved: 'success',
  presented: 'sand',
  main_focus: 'sand',
  suitable: 'sand',
  not_interested: 'quiet',
  eliminated: 'quiet',
  closed: 'quiet',
};

/** Read by this tab; they land a moment after the first paint. */
const OPTIONS_MODELS = ['client_property_options'];

const fmtNum = (n: number) => n.toLocaleString('en-US');

function fmtRange(v: unknown, unit: string): string | null {
  if (v == null) return null;
  if (typeof v === 'number' && Number.isFinite(v)) return `${fmtNum(v)} ${unit}`.trim();
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const min = typeof o.min === 'number' ? o.min : Number(o.min);
    const max = typeof o.max === 'number' ? o.max : Number(o.max);
    const hasMin = Number.isFinite(min);
    const hasMax = Number.isFinite(max);
    if (hasMin && hasMax) return min === max ? `${fmtNum(min)} ${unit}`.trim() : `${fmtNum(min)} – ${fmtNum(max)} ${unit}`.trim();
    if (hasMax) return `${fmtNum(max)} ${unit}`.trim();
    if (hasMin) return `${fmtNum(min)} ${unit}`.trim();
  }
  return null;
}

type OptionSortKey = 'best' | 'score' | 'price_asc' | 'price_desc' | 'area_desc' | 'newest';

const SORT_LABELS: Record<OptionSortKey, { ar: string; en: string }> = {
  best: { ar: 'الأفضل (الرئيسي ثم الحالة)', en: 'Best (main, then status)' },
  score: { ar: 'نسبة التطابق', en: 'Match score' },
  price_asc: { ar: 'السعر: من الأقل', en: 'Price: low to high' },
  price_desc: { ar: 'السعر: من الأعلى', en: 'Price: high to low' },
  area_desc: { ar: 'المساحة: الأكبر أولاً', en: 'Area: largest first' },
  newest: { ar: 'الأحدث إضافة', en: 'Newest added' },
};

/** Deep-refine filter fields — all optional; empty string = no bound. */
interface OptionRefine {
  priceMin: string;
  priceMax: string;
  areaMin: string;
  areaMax: string;
  bedsMin: string;
  district: 'all' | string;
  grade: 'all' | string;
}
const REFINE_EMPTY: OptionRefine = { priceMin: '', priceMax: '', areaMin: '', areaMax: '', bedsMin: '', district: 'all', grade: 'all' };

/** A sortable number off a facts range ({min,max} or plain number); null when absent. */
function factRangeNum(r: AppRecord, key: 'price_range' | 'area_range' | 'bedroom_range', pick: 'min' | 'max'): number | null {
  const f = (r.data.facts ?? {}) as Record<string, unknown>;
  const v = f[key];
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const primary = Number(o[pick]);
    if (Number.isFinite(primary) && primary > 0) return primary;
    const other = Number(o[pick === 'min' ? 'max' : 'min']);
    if (Number.isFinite(other) && other > 0) return other;
  }
  return null;
}

/** Ascending/descending compare with nulls always LAST regardless of direction. */
function cmpNullable(a: number | null, b: number | null, dir: 1 | -1): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return (a - b) * dir;
}

const UNIT_TYPE_AR: Record<string, string> = {
  apartment: 'شقة', apartments: 'شقة', flat: 'شقة', flats: 'شقة', penthouse: 'بنتهاوس',
  villa: 'فيلا', villas: 'فيلا', townhouse: 'تاون هاوس', townhouses: 'تاون هاوس',
  studio: 'استوديو', studios: 'استوديو', duplex: 'دوبلكس', duplexes: 'دوبلكس',
  floor: 'دور', floors: 'أدوار', land: 'أرض', lands: 'أرض', plot: 'أرض', plots: 'أرض',
};

/**
 * Client Options tab — the unified view of every property OPTION found for a
 * client (projects, units, market listings) in one place. Renders the saved
 * `client_property_options` records with their client-specific status, main-focus
 * flag, match score, snapshot facts, and notes, plus per-row actions (view
 * source, mark main, change status, eliminate, reactivate). Deterministic — no AI.
 *
 * Default view: active options first (eliminated hidden behind a toggle / sorted
 * last). Filter by status. A list/map toggle switches between the card list and
 * ClientOptionsMapView (same cards, opened from status-colored pins). The
 * preference INPUTS live on the Preferences tab and are never touched here —
 * this tab is the OUTPUT list, plus two ways to ADD to it: open the
 * client-scoped Project Finder, or manually pick a specific project / unit /
 * market listing (AddOptionModal, added_from='manual').
 */
export default function ClientOptionsTab({ client, isAr, canEdit, onFindMore, onOpenSource }: Props) {
  const L = (ar: string, en: string) => (isAr ? ar : en);
  const navigate = useNavigate();
  // "Find more options": hosts like ClientOptionsModal embed the finder in
  // place via onFindMore; otherwise fall back to the full-page client finder.
  const findMore = onFindMore ?? (() => navigate(`/model/clients/${client.id}/projects`));
  const finderOn = serviceOn('/api/project-finder');
  const records = useAppStore((s) => s.records);
  const models = useAppStore((s) => s.models);
  const result = useResultLine();
  const language = isAr ? 'ar' : 'en';

  // Units popups on project option cards can SEND the units-table + single-unit
  // PDFs to this client (conversation derived from the client's phone), not just
  // download — the same capability the in-chat units browser has.
  const chatPdf = useMemo(() => chatPdfFromClient(client), [client]);

  const modelId = useMemo(() => models.find((m) => m.name === 'client_property_options')?.id ?? null, [models]);
  // Options land a moment after the first paint (lazyModels.PAINT_DEFERRED_MODEL_NAMES):
  // a spinner until then, never "no saved options".
  const optionsPending = useModelsPending(OPTIONS_MODELS);
  const options = useMemo(
    () => (modelId ? (records[modelId] ?? []).filter((r) => r.data.client_id === client.id) : []),
    [records, modelId, client.id],
  );

  // Aqar ad id per market-listing option: newer saves snapshot it in
  // facts.external_id; older options fall back to the listing record in the
  // (slim, background-loaded) market_listings store slice.
  const marketModelId = useMemo(() => models.find((m) => m.name === 'market_listings')?.id ?? null, [models]);
  const externalIdBySourceId = useMemo(() => {
    const map = new Map<string, string>();
    if (!marketModelId) return map;
    const need = new Set<string>();
    for (const r of options) {
      const d = r.data as Record<string, unknown>;
      if (d.source_type !== 'market_listing') continue;
      const facts = (d.facts ?? {}) as Record<string, unknown>;
      if (typeof facts.external_id === 'string' && facts.external_id) continue;
      if (typeof d.source_id === 'string' && d.source_id) need.add(d.source_id);
    }
    if (need.size === 0) return map;
    for (const r of records[marketModelId] ?? []) {
      if (!need.has(r.id)) continue;
      const e = (r.data as Record<string, unknown>).external_id;
      if (typeof e === 'string' && e) map.set(r.id, e);
    }
    return map;
  }, [options, records, marketModelId]);

  // Listing quality (grade + score) per market-listing option: newer saves
  // snapshot it in facts.quality_grade (finder plumbing added 2026-07-02);
  // options saved before then have no grade in their snapshot, so we fall back
  // to the live listing record in the (slim) market_listings store — the DB
  // trigger keeps quality_grade/quality_score on every row and both keys ride
  // the slim store. Same fallback shape as the ad-id map above.
  const qualityBySourceId = useMemo(() => {
    const map = new Map<string, { grade: string; score: number | null }>();
    if (!marketModelId) return map;
    const need = new Set<string>();
    for (const r of options) {
      const d = r.data as Record<string, unknown>;
      if (d.source_type !== 'market_listing') continue;
      const facts = (d.facts ?? {}) as Record<string, unknown>;
      if (typeof facts.quality_grade === 'string' && facts.quality_grade) continue;
      if (typeof d.source_id === 'string' && d.source_id) need.add(d.source_id);
    }
    if (need.size === 0) return map;
    for (const r of records[marketModelId] ?? []) {
      if (!need.has(r.id)) continue;
      const data = r.data as Record<string, unknown>;
      const g = data.quality_grade;
      if (typeof g === 'string' && g) {
        const s = data.quality_score;
        map.set(r.id, { grade: g, score: typeof s === 'number' && Number.isFinite(s) ? s : null });
      }
    }
    return map;
  }, [options, records, marketModelId]);

  // The client's interest in each project (0–100, v_client_project_interest —
  // the same score the AI uses for "high interest"): links + appointment or
  // visit + what their messages say. Reloads when an appointment / visit
  // changes in the store.
  const loadClientProjectInterest = useAppStore((s) => s.loadClientProjectInterest);
  const apptModelId = useMemo(() => models.find((m) => m.name === 'appointments')?.id ?? null, [models]);
  const visitsModelId = useMemo(() => models.find((m) => m.name === 'visits')?.id ?? null, [models]);
  const ourProjectsModelId = useMemo(() => models.find((m) => m.name === 'our_projects')?.id ?? null, [models]);
  const apptRecords = apptModelId ? records[apptModelId] : undefined;
  const visitRecords = visitsModelId ? records[visitsModelId] : undefined;
  const [interestByProject, setInterestByProject] = useState<Map<string, ClientProjectInterestRow>>(new Map());
  useEffect(() => {
    let alive = true;
    loadClientProjectInterest(client.id)
      .then((rows) => { if (alive) setInterestByProject(new Map(rows.map((r) => [r.project_id, r]))); })
      .catch((e: unknown) => {
        // The chip is extra information; the cards still render without it.
        console.error('[ClientOptionsTab] interest score read failed:', e instanceof Error ? e.message : e);
      });
    return () => { alive = false; };
  }, [client.id, loadClientProjectInterest, apptRecords, visitRecords]);

  // Appointments and visits for this client, keyed by the all_projects id the
  // option points at. Both point at OUR projects → mapped via its `project`.
  const eventsByProject = useMemo(() => {
    const map = new Map<string, Array<{ id: string; kind: 'appointment' | 'visit'; at: string; status: string }>>();
    const push = (pid: string, e: { id: string; kind: 'appointment' | 'visit'; at: string; status: string }) => {
      if (!pid) return;
      const list = map.get(pid) ?? [];
      list.push(e);
      map.set(pid, list);
    };
    const ourToMaster = new Map<string, string>();
    for (const p of (ourProjectsModelId ? records[ourProjectsModelId] : undefined) ?? []) {
      if (typeof p.data.project === 'string') ourToMaster.set(p.id, p.data.project);
    }
    for (const a of apptRecords ?? []) {
      if (a.data.client_id !== client.id) continue;
      const pid = String(a.data.project_id ?? '');
      push(ourToMaster.get(pid) ?? '', { id: a.id, kind: 'appointment', at: String(a.data.appointment_date ?? ''), status: String(a.data.appointment_status ?? '') });
    }
    for (const v of visitRecords ?? []) {
      if (v.data.client_id !== client.id) continue;
      push(ourToMaster.get(String(v.data.project_id ?? '')) ?? '', { id: v.id, kind: 'visit', at: String(v.data.scheduled_datetime ?? ''), status: String(v.data.visit_result ?? '') });
    }
    for (const list of map.values()) list.sort((x, y) => y.at.localeCompare(x.at));
    return map;
  }, [apptRecords, visitRecords, records, ourProjectsModelId, client.id]);

  // Bilingual option label for a dropdown value on the appointments / visits model.
  const optionLabel = (modelId: string | null, field: string, value: string): string => {
    if (!value) return '';
    const m = models.find((x) => x.id === modelId);
    for (const sec of m?.schema.sections ?? []) {
      const f = sec.fields.find((x) => x.name === field);
      const o = f?.options?.find((x) => x.value === value);
      if (o) return isAr ? o.label_ar : o.label_en;
    }
    return value;
  };
  const fmtWhen = (iso: string): string => {
    if (!iso) return L('بدون موعد', 'No time');
    // A naive "YYYY-MM-DDTHH:MM" is already Riyadh wall time (how appointments are stored): read it as Riyadh; a
    // real instant (Z / offset) is converted. Both are then written in the B6.3 form, in Riyadh time.
    const isInstant = /(Z|[+-]\d{2}:?\d{2})$/.test(iso);
    const at = new Date(isInstant ? iso : `${iso.slice(0, 16)}:00+03:00`);
    if (Number.isNaN(at.getTime())) return iso;
    return formatFull(at, new Date(), language);
  };

  const [statusFilter, setStatusFilter] = useState<ClientOptionStatus | 'all'>('all');
  const [showEliminated, setShowEliminated] = useState(false);
  const [view, setView] = useState<'list' | 'map'>('list');
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | ClientOptionSourceType>('all');
  const [sortKey, setSortKey] = useState<OptionSortKey>('best');
  // Deep refine (price / area / rooms / district / quality): in «المزيد من التصفية».
  const [refine, setRefine] = useState<OptionRefine>(REFINE_EMPTY);
  // Multi-select for bulk actions. Selection survives filter changes; the
  // select-all toggle operates on the currently VISIBLE set.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
  // When true, the eliminate-with-notes modal applies to the whole selection.
  const [bulkEliminate, setBulkEliminate] = useState(false);
  // HARD-DELETE confirm: one option (record) or the whole selection ('bulk').
  // Delete REMOVES the option row so the property can be found + added again —
  // unlike eliminate, which keeps the tombstone that blocks re-adding.
  const [deleteTarget, setDeleteTarget] = useState<AppRecord | 'bulk' | null>(null);

  // Client preference chips — resolved by the SAME helper the finder's chips
  // use (buildAssistantContext, saved record only — no draft here), plus a
  // bedrooms chip its shared PREF_FIELDS list doesn't cover.
  const clientsModel = useMemo(() => models.find((m) => m.name === 'clients') ?? null, [models]);
  // ISSUE #8 — localized geography (was a single Arabic string per id).
  const geoNames = useMemo(() => buildGeoNameMap(models, records), [models, records]);
  const prefChips = useMemo(() => {
    const ctx = buildAssistantContext({
      clientsModel,
      prefDraft: {},
      savedClientData: (client.data as Record<string, unknown>) ?? null,
      followupDraft: {},
      geoNames,
      isAr,
    });
    const chips = [...ctx.used];
    const pb = (client.data as Record<string, unknown>).preferred_bedrooms;
    let bedVal: string | null = null;
    if (typeof pb === 'number' && pb > 0) bedVal = String(pb);
    else if (pb && typeof pb === 'object' && !Array.isArray(pb)) {
      const o = pb as Record<string, unknown>;
      const mn = Number(o.min);
      const mx = Number(o.max);
      const hasMn = Number.isFinite(mn) && mn > 0;
      const hasMx = Number.isFinite(mx) && mx > 0;
      if (hasMn && hasMx) bedVal = mn === mx ? String(mn) : `${mn} – ${mx}`;
      else if (hasMn) bedVal = `${mn}+`;
      else if (hasMx) bedVal = isAr ? `حتى ${mx}` : `up to ${mx}`;
    }
    if (bedVal) chips.push({ slug: 'preferred_bedrooms', label_ar: 'الغرف', label_en: 'Bedrooms', value: bedVal });
    return chips;
  }, [clientsModel, client, geoNames, isAr]);

  // The client's selected area (from the saved record — no search draft here),
  // as location items the finder's compiler turns into geometry, so the map can
  // shade the area the client wants under the option pins. Districts resolve their
  // display name from the same localized geo map the chips use.
  const areaItems = useMemo(
    () => collectClientAreaItems({
      draft: null,
      savedClientData: (client.data as Record<string, unknown>) ?? null,
      resolveDistrictName: (id) => {
        const n = geoNames[id];
        return n ? pickLocalized(n, isAr) : null;
      },
    }),
    [client, geoNames, isAr],
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editNotesId, setEditNotesId] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState('');
  const [eliminateTarget, setEliminateTarget] = useState<AppRecord | null>(null);
  const [eliminateNotes, setEliminateNotes] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [unansweredOpen, setUnansweredOpen] = useState(false);
  // "Send to client" from an option card — the WhatsApp flow for this option.
  const [sendTarget, setSendTarget] = useState<{ sourceType: 'project' | 'market_listing'; sourceId: string; sourceName: string } | null>(null);
  // "Units" from a PROJECT option card — the project's inventory in a popup
  // (same UnitsInventory the finder + project page use). Holds the resolved
  // all_projects id + a display name.
  const [unitsFor, setUnitsFor] = useState<{ projectId: string; name: string } | null>(null);
  // "Send PDF" for UNIT options — one card, or every selected unit option.
  // Holds the unit record ids; the PDF has each unit's full sheet in order.
  const [unitPdfIds, setUnitPdfIds] = useState<string[] | null>(null);
  const [unitPdfDownloading, setUnitPdfDownloading] = useState(false);

  // The all_projects id a project option's units live under. Our-portfolio
  // options store the our_projects record id (their finder source_id), so we
  // follow its master `project` link; all_projects options use the id directly.
  // Mirrors ProjectUnitsModal's resolution so both surfaces agree.
  const resolveUnitsProjectId = (sourceId: string): string => {
    const our = models.find((m) => m.name === 'our_projects');
    const rec = our ? (records[our.id] ?? []).find((r) => r.id === sourceId) : null;
    const master = (rec?.data as Record<string, unknown> | undefined)?.project;
    const id = Array.isArray(master) ? master[0] : master;
    return typeof id === 'string' && id ? id : sourceId;
  };

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: options.length };
    for (const r of options) {
      const s = r.data.status as string;
      c[s] = (c[s] ?? 0) + 1;
    }
    return c;
  }, [options]);

  // The grade an option displays: facts snapshot first, live listing fallback.
  const gradeOf = (r: AppRecord): string | null => {
    const f = (r.data.facts ?? {}) as Record<string, unknown>;
    if (typeof f.quality_grade === 'string' && f.quality_grade) return f.quality_grade;
    return qualityBySourceId.get(String(r.data.source_id ?? ''))?.grade ?? null;
  };

  // Districts present across this client's options — feeds the refine dropdown.
  const optionDistricts = useMemo(() => {
    const s = new Set<string>();
    for (const r of options) {
      const d = (r.data.facts as Record<string, unknown> | null)?.district;
      if (typeof d === 'string' && d.trim()) s.add(d.trim());
    }
    return [...s].sort((a, b) => a.localeCompare(b, 'ar'));
  }, [options]);

  const visible = useMemo(() => {
    const order = (s: ClientOptionStatus) => {
      const i = CLIENT_OPTION_STATUS_ORDER.indexOf(s);
      return i < 0 ? 99 : i;
    };
    const score = (r: AppRecord) => (typeof r.data.match_score === 'number' ? r.data.match_score : -1);
    const q = search.trim().toLowerCase();
    // Lesson 5: Arabic-Indic digits, «٫» and thousands separators are read as numbers.
    const num = (v: string): number | null => typedNumber(v);
    const pMin = num(refine.priceMin), pMax = num(refine.priceMax);
    const aMin = num(refine.areaMin), aMax = num(refine.areaMax);
    const bMin = num(refine.bedsMin);
    // Range-overlap check vs a facts range; a bound EXCLUDES options missing
    // that fact (filtering means "show me ones that qualify").
    const passesRange = (r: AppRecord, key: 'price_range' | 'area_range', lo: number | null, hi: number | null): boolean => {
      if (lo === null && hi === null) return true;
      const rMin = factRangeNum(r, key, 'min');
      const rMax = factRangeNum(r, key, 'max');
      if (rMin === null && rMax === null) return false;
      if (lo !== null && (rMax ?? rMin)! < lo) return false;
      if (hi !== null && (rMin ?? rMax)! > hi) return false;
      return true;
    };
    const filtered = options.filter((r) => {
      const s = r.data.status as ClientOptionStatus;
      if (statusFilter !== 'all') { if (s !== statusFilter) return false; }
      else if (s === 'eliminated' && !showEliminated) return false;
      if (sourceFilter !== 'all' && r.data.source_type !== sourceFilter) return false;
      if (q) {
        const f = (r.data.facts ?? {}) as Record<string, unknown>;
        const hay = [optionSearchText({ models, records }, r, isAr), f.district, f.city, f.external_id]
          .filter((x): x is string => typeof x === 'string')
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (!passesRange(r, 'price_range', pMin, pMax)) return false;
      if (!passesRange(r, 'area_range', aMin, aMax)) return false;
      if (bMin !== null) {
        const bh = factRangeNum(r, 'bedroom_range', 'max');
        if (bh === null || bh < bMin) return false;
      }
      if (refine.district !== 'all') {
        const d = (r.data.facts as Record<string, unknown> | null)?.district;
        if (d !== refine.district) return false;
      }
      if (refine.grade !== 'all' && gradeOf(r) !== refine.grade) return false;
      return true;
    });
    if (sortKey === 'best') {
      return filtered.sort((a, b) => {
        const am = a.data.is_main === true ? 0 : 1;
        const bm = b.data.is_main === true ? 0 : 1;
        if (am !== bm) return am - bm;
        const ao = order(a.data.status as ClientOptionStatus);
        const bo = order(b.data.status as ClientOptionStatus);
        if (ao !== bo) return ao - bo;
        return score(b) - score(a);
      });
    }
    return filtered.sort((a, b) => {
      let c = 0;
      if (sortKey === 'score') c = score(b) - score(a);
      else if (sortKey === 'price_asc') c = cmpNullable(factRangeNum(a, 'price_range', 'min'), factRangeNum(b, 'price_range', 'min'), 1);
      else if (sortKey === 'price_desc') c = cmpNullable(factRangeNum(a, 'price_range', 'max'), factRangeNum(b, 'price_range', 'max'), -1);
      else if (sortKey === 'area_desc') c = cmpNullable(factRangeNum(a, 'area_range', 'max'), factRangeNum(b, 'area_range', 'max'), -1);
      else if (sortKey === 'newest') c = String(b.created_at ?? '').localeCompare(String(a.created_at ?? ''));
      if (c !== 0) return c;
      return score(b) - score(a);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options, statusFilter, showEliminated, search, sourceFilter, sortKey, refine, qualityBySourceId]);

  const sourceCounts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of options) {
      const t = String(r.data.source_type ?? '');
      c[t] = (c[t] ?? 0) + 1;
    }
    return c;
  }, [options]);

  const eliminatedCount = counts['eliminated'] ?? 0;

  /**
   * Each card's own result (UI-2, BW-CT-1): said inside the card that was acted on — W3 on success, a FailureBanner
   * with «إعادة المحاولة» on a refusal (W4, lesson 3) — and, when the card has left the list (eliminated while hidden,
   * removed), where the card was. Nothing scrolls; only bulk results sit at the bulk bar.
   */
  const [cardResults, setCardResults] = useState<Record<string, CardResult>>({});
  const setCardResult = (id: string, next: CardResult | null) => setCardResults((prev) => {
    const copy = { ...prev };
    if (next) copy[id] = next; else delete copy[id];
    return copy;
  });
  const cardIndex = (id: string) => Math.max(0, resultPage.items.findIndex((r) => r.id === id));
  const doneText = (res: SimpleResult, okMsg: string) => (res.status === 'queued' ? `${okMsg} ${L('سيُرسل عند عودة الاتصال.', 'It will be sent when the connection is back.')}` : okMsg);

  /** W3 on success; on a refusal, what failed and the store's own reason, with a retry that runs the same write. */
  async function withBusy(r: AppRecord, fn: () => Promise<SimpleResult>, okMsg: string, errMsg: string) {
    const index = cardIndex(r.id);
    const name = nameOf(r);
    setBusyId(r.id);
    const res = await fn();
    setBusyId(null);
    if (res.ok) {
      setCardResult(r.id, { tone: 'done', text: doneText(res, okMsg), index, name });
      return res;
    }
    const retry = async () => {
      const again = await fn();
      if (!again.ok) throw new UserFacingError(`${errMsg} ${saveResultFailure(again, isAr)}`);
      setCardResult(r.id, { tone: 'done', text: doneText(again, okMsg), index, name });
    };
    setCardResults((prev) => ({ ...prev, [r.id]: { tone: 'failed', text: `${errMsg} ${saveResultFailure(res, isAr)}`, index, name, retry, attempt: (prev[r.id]?.attempt ?? 0) + 1 } }));
    return res;
  }

  const nameOf = (r: AppRecord) => optionName({ models, records }, r, isAr) || L('الخيار', 'the option');
  const statusWord = (status: ClientOptionStatus) => (isAr ? CLIENT_OPTION_STATUS_META[status].ar : CLIENT_OPTION_STATUS_META[status].en);

  function onToggleMain(r: AppRecord) {
    if (!canEdit) return;
    const isMain = r.data.is_main === true;
    void withBusy(
      r,
      () => (isMain ? updateOptionStatus(r.id, 'suitable') : setMainOption(client.id, r.id)),
      isMain ? L(`ألغينا التركيز الرئيسي عن «${nameOf(r)}».`, `We cleared the main focus from «${nameOf(r)}».`) : L(`جعلنا «${nameOf(r)}» الخيار الرئيسي.`, `We made «${nameOf(r)}» the main option.`),
      L('لم يُحدَّث الخيار الرئيسي.', 'The main option was not updated.'),
    );
  }

  function onChangeStatus(r: AppRecord, status: ClientOptionStatus) {
    if (status === r.data.status) return;
    if (status === 'eliminated') { setEliminateNotes(String(r.data.elimination_notes ?? '')); setEliminateTarget(r); return; }
    void withBusy(r, () => updateOptionStatus(r.id, status),
      L(`غيّرنا حالة «${nameOf(r)}» إلى ${statusWord(status)}.`, `We set «${nameOf(r)}» to ${statusWord(status)}.`),
      L('لم تتغير الحالة.', 'The status did not change.'));
  }

  /** The reason sheet stays open with the reason when the save is refused (W4); it closes only on success. */
  async function confirmEliminate() {
    if (bulkEliminate) {
      // ONE shared reason applied to every selected option.
      const notes = eliminateNotes.trim();
      setBulkEliminate(false);
      setEliminateNotes('');
      await applyBulk([...selectedIds], (id) => eliminateOption(id, notes),
        L('استبعدنا الخيارات المحددة.', 'We eliminated the selected options.'));
      return;
    }
    if (!eliminateTarget) return;
    const res = await withBusy(eliminateTarget, () => eliminateOption(eliminateTarget.id, eliminateNotes.trim()),
      L(`استبعدنا «${nameOf(eliminateTarget)}».`, `We eliminated «${nameOf(eliminateTarget)}».`), L('لم يُستبعد الخيار.', 'The option was not eliminated.'));
    if (!res.ok) {
      // The sheet is still open and says it; the card does not say it twice.
      setCardResult(eliminateTarget.id, null);
      throw new UserFacingError(`${L('لم يُستبعد الخيار.', 'The option was not eliminated.')} ${saveResultFailure(res, isAr)}`);
    }
    setEliminateTarget(null);
    setEliminateNotes('');
  }

  function onReactivate(r: AppRecord) {
    void withBusy(r, () => reactivateOption(r.id), L(`أعدنا تفعيل «${nameOf(r)}».`, `We reactivated «${nameOf(r)}».`), L('لم يُعد تفعيل الخيار.', 'The option was not reactivated.'));
  }

  async function saveNotes(r: AppRecord) {
    const res = await withBusy(r, () => updateSalesNotes(r.id, notesDraft.trim()), L(`حفظنا ملاحظة «${nameOf(r)}».`, `We saved the note on «${nameOf(r)}».`), L('لم تُحفظ الملاحظة.', 'The note was not saved.'));
    // A refused note stays open with what was typed (W4).
    if (res.ok) setEditNotesId(null);
  }

  // ── Units PDF (unit options) ─────────────────────────────────────────────
  // unit record id → the option's display name in both languages (for the dialog title and the message).
  const optionByUnitId = useMemo(() => {
    const m = new Map<string, { ar: string; en: string }>();
    for (const r of options) {
      if (r.data.source_type === 'unit' && typeof r.data.source_id === 'string') {
        const name = (ar: boolean) => optionName({ models, records }, r, ar) ?? (ar ? 'وحدة' : 'Unit');
        m.set(r.data.source_id, { ar: name(true), en: name(false) });
      }
    }
    return m;
  }, [options, models, records]);
  // Unit record ids of the currently selected UNIT options (bulk send).
  const selectedUnitIds = useMemo(
    () => options
      .filter((r) => selectedIds.has(r.id) && r.data.source_type === 'unit' && typeof r.data.source_id === 'string' && r.data.source_id)
      .map((r) => String(r.data.source_id)),
    [options, selectedIds],
  );

  /**
   * Resolve unit ids → { project, unit } views in the requested PDF language,
   * read from the store at BUILD time so a language switch in the send dialog
   * re-resolves translated labels. A unit that is not loaded, or has no parent
   * project, cannot produce a sheet (the header needs the project) — the build
   * fails loudly naming how many were skipped rather than sending a short PDF.
   */
  const unitSheetItems = (unitIds: string[], wantAr: boolean): Array<{ project: ProjectView; unit: UnitView }> => {
    const st = useAppStore.getState();
    const store = { models: st.models, records: st.records };
    const um = modelByName(st.models, 'units');
    const pm = modelByName(st.models, 'all_projects');
    const unitRecs = new Map((um ? st.records[um.id] ?? [] : []).map((r) => [r.id, r]));
    const projRecs = new Map((pm ? st.records[pm.id] ?? [] : []).map((r) => [r.id, r]));
    const items: Array<{ project: ProjectView; unit: UnitView }> = [];
    let missing = 0;
    for (const id of unitIds) {
      const rec = unitRecs.get(id);
      const unit = rec ? resolveUnitView(store, rec, { isAr: wantAr, translate: getEntityFieldText }) : null;
      const projRec = unit?.projectId ? projRecs.get(unit.projectId) : undefined;
      if (!unit || !projRec) { missing++; continue; }
      items.push({ project: resolveProjectView(store, projRec, { isAr: wantAr, translate: getEntityFieldText }), unit });
    }
    if (missing > 0) {
      throw new UserFacingError(wantAr
        ? `تعذّر تجهيز ${missing} وحدة (غير محمّلة أو بلا مشروع)، ولم يُنشأ الملف.`
        : `${missing} unit(s) could not be loaded or have no project, so the PDF was not created.`);
    }
    return items;
  };

  const unitPdfFilename = (ids: string[]): string => {
    if (ids.length === 1) {
      try {
        const [it] = unitSheetItems(ids, isAr);
        if (it) return unitPdfFilenameFor(it.project, it.unit);
      } catch (e) {
        console.error('[ClientOptionsTab] unit PDF filename fell back to generic', e);
      }
    }
    return unitSheetsPdfFilename(ids.length);
  };

  /** Open the send dialog (client has a phone) or download straight away. */
  const openUnitPdf = async (ids: string[], card?: AppRecord) => {
    if (ids.length === 0) return;
    if (chatPdf) { setUnitPdfIds(ids); return; }
    if (unitPdfDownloading) return;
    setUnitPdfDownloading(true);
    try {
      const blob = await buildUnitSheetsPdf({ items: unitSheetItems(ids, isAr), isAr });
      downloadPdf(blob, unitPdfFilename(ids));
    } catch (err) {
      console.error('[ClientOptionsTab] unit PDF failed', err);
      const text = userFacingMessage(err, L('لم يُنشأ ملف PDF للوحدات. أعد المحاولة.', 'The units PDF was not created. Try again.'));
      if (card) {
        const retry = async () => {
          const blob = await buildUnitSheetsPdf({ items: unitSheetItems(ids, isAr), isAr });
          downloadPdf(blob, unitPdfFilename(ids));
          setCardResult(card.id, null);
        };
        setCardResults((prev) => ({ ...prev, [card.id]: { tone: 'failed', text, index: cardIndex(card.id), name: nameOf(card), retry, attempt: (prev[card.id]?.attempt ?? 0) + 1 } }));
      } else result.say(text, 'failed');
    } finally {
      setUnitPdfDownloading(false);
    }
  };

  /** The units as tracked-link targets (project + label). A unit that is not
   *  loaded or has no project is left out of the LINK choice — it would still
   *  go in the PDF, which throws loudly for it. Null when none resolve. */
  const trackedUnitsFor = (ids: string[]): Array<{ projectId: string; unitId: string; labelFor: (ar: boolean) => string }> | null => {
    const st = useAppStore.getState();
    const um = modelByName(st.models, 'units');
    const unitRecs = new Map((um ? st.records[um.id] ?? [] : []).map((r) => [r.id, r]));
    const out: Array<{ projectId: string; unitId: string; labelFor: (ar: boolean) => string }> = [];
    for (const id of ids) {
      const rec = unitRecs.get(id);
      const pid = rec ? (rec.data as Record<string, unknown>).project_id : null;
      if (typeof pid !== 'string' || !pid) return null;
      out.push({ projectId: pid, unitId: id, labelFor: (ar) => optionByUnitId.get(id)?.[ar ? 'ar' : 'en'] ?? (ar ? 'وحدة' : 'Unit') });
    }
    return out.length > 0 ? out : null;
  };

  const unitNamesFor = (ids: string[], ar = isAr): string => {
    const names = ids.map((id) => optionByUnitId.get(id)?.[ar ? 'ar' : 'en']).filter(Boolean) as string[];
    const comma = ar ? '، ' : ', ';
    return names.length <= 3 ? names.join(comma) : `${names.slice(0, 3).join(comma)}…`;
  };

  // ── Multi-select + bulk actions ──────────────────────────────────────────
  const resultPage = useCollectionPagination(visible, JSON.stringify([client.id, search, statusFilter, sourceFilter, sortKey, refine, showEliminated, view, isAr]));
  const allVisibleSelected = visible.length > 0 && visible.every((r) => selectedIds.has(r.id));
  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const toggleSelectAll = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) visible.forEach((r) => next.delete(r.id));
      else visible.forEach((r) => next.add(r.id));
      return next;
    });
  };

  /** Run one write per selected id sequentially (deterministic tallying, no
   *  write storms), with live progress; toast a summary; clear the selection. */
  async function applyBulk(ids: string[], fn: (id: string) => Promise<SimpleResult>, okMsg: string) {
    if (ids.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    let ok = 0, fail = 0;
    let lastFailure: SimpleResult | null = null;
    const okIds = new Set<string>();
    for (const id of ids) {
      setBulkProgress({ done: ok + fail, total: ids.length });
      const res = await fn(id);
      if (res.ok) { ok += 1; okIds.add(id); } else { fail += 1; lastFailure = res; }
    }
    setBulkBusy(false);
    setBulkProgress(null);
    if (fail > 0) {
      result.say(`${L(`نجح ${ok} ولم يُحفظ ${fail}.`, `${ok} saved, ${fail} not saved.`)} ${lastFailure ? saveResultFailure(lastFailure, isAr) : ''}`.trim(), 'failed');
      // Keep the ones that failed selected so the person can try them again.
      setSelectedIds(new Set(ids.filter((id) => optionById(id) && !okIds.has(id))));
      return;
    }
    result.say(okMsg);
    setSelectedIds(new Set());
  }

  const optionById = (id: string) => options.find((r) => r.id === id);
  function bulkSetStatus(status: ClientOptionStatus) {
    // main_focus is single-by-invariant and eliminated needs a reason — both
    // are excluded from the bulk dropdown; guard anyway.
    if (status === 'main_focus' || status === 'eliminated') return;
    applyBulk([...selectedIds], (id) => updateOptionStatus(id, status),
      L('غيّرنا حالة الخيارات المحددة.', 'We changed the status of the selected options.'));
  }
  /**
   * Confirmed hard-delete: one option, or every selected one. It cannot be undone (the row is removed), so it asks first
   * (P3.2). A refusal keeps the question open with the reason (ConfirmAction shows a thrown UserFacingError).
   */
  async function confirmDelete() {
    if (deleteTarget === 'bulk') {
      const ids = [...selectedIds];
      let ok = 0;
      let reason: SimpleResult | null = null;
      const left = new Set<string>();
      for (const id of ids) {
        const res = deleteClientOption(id);
        if (res.ok) ok += 1; else { reason = res; left.add(id); }
      }
      if (ok === 0) throw new UserFacingError(`${L('لم يُحذف أي خيار.', 'No option was deleted.')} ${reason ? saveResultFailure(reason, isAr) : ''}`.trim());
      setSelectedIds(left);
      setDeleteTarget(null);
      result.say(ok === ids.length
        ? L(`حذفنا ${ok} من خيارات العميل.`, `We removed ${ok} options from the client’s list.`)
        : L(`حذفنا ${ok} من ${ids.length}. بقيت المحددة التي لم تُحذف.`, `We removed ${ok} of ${ids.length}. The ones not removed are still selected.`), ok === ids.length ? 'done' : 'failed');
      return;
    }
    if (!deleteTarget) return;
    const res = deleteClientOption(deleteTarget.id);
    if (!res.ok) throw new UserFacingError(`${L('لم يُحذف الخيار.', 'The option was not deleted.')} ${saveResultFailure(res, isAr)}`);
    const name = nameOf(deleteTarget);
    setSelectedIds((prev) => { const n = new Set(prev); n.delete(deleteTarget.id); return n; });
    setCardResult(deleteTarget.id, { tone: 'done', text: L(`حذفنا «${name}» من خيارات العميل.`, `We removed «${name}» from the client’s list.`), index: cardIndex(deleteTarget.id), name });
    setDeleteTarget(null);
  }

  function bulkReactivate() {
    const ids = [...selectedIds].filter((id) => optionById(id)?.data.status === 'eliminated');
    if (ids.length === 0) { result.say(L('لا خيارات مستبعدة ضمن التحديد.', 'No eliminated options in the selection.')); return; }
    applyBulk(ids, (id) => reactivateOption(id), L('أعدنا تفعيل الخيارات المستبعدة المحددة.', 'We reactivated the selected eliminated options.'));
  }
  const noteBox = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  // The note box takes focus when its editor opens (optional review item); only then, never on later renders.
  useEffect(() => { if (editNotesId) noteBox.current?.focus(); }, [editNotesId]);
  const [bulkStatusOpen, setBulkStatusOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [bulkStatus, setBulkStatus] = useState<ClientOptionStatus>('presented');
  const [eliminateFailure, setEliminateFailure] = useState<{ text: string; attempt: number } | null>(null);
  const statusLabel = (s: ClientOptionStatus) => (isAr ? CLIENT_OPTION_STATUS_META[s].ar : CLIENT_OPTION_STATUS_META[s].en);
  const sourceLabel = (t: ClientOptionSourceType) => (isAr ? CLIENT_OPTION_SOURCE_META[t].ar : CLIENT_OPTION_SOURCE_META[t].en);
  const closeEliminate = () => { setEliminateTarget(null); setBulkEliminate(false); setEliminateFailure(null); };
  const runEliminate = async () => {
    try {
      await confirmEliminate();
      setEliminateFailure(null);
    } catch (error) {
      setEliminateFailure((current) => ({ text: userFacingMessage(error, L('لم يُستبعد الخيار.', 'The option was not eliminated.')), attempt: (current?.attempt ?? 0) + 1 }));
    }
  };

  const renderCardResult = (id: string) => {
    const line = cardResults[id];
    if (!line) return null;
    if (line.tone === 'failed') {
      return (
        <FailureBanner
          message={line.text}
          attempt={line.attempt ?? 1}
          onRetry={line.retry}
          onClose={() => setCardResult(id, null)}
        />
      );
    }
    return (
      <p className="client-tab__result client-tab__result--done" role="status" data-card-result={id}>
        <span>{line.text}</span>
        <button type="button" className="client-tab__result-close" onClick={() => setCardResult(id, null)}>{L('إخفاء', 'Hide')}</button>
      </p>
    );
  };
  /** The list with each card that has left it (eliminated while hidden, removed) replaced by its result, in place. */
  const listWithGone = () => {
    const shown = resultPage.items.map((r) => ({ key: r.id, node: renderOptionCard(r) }));
    const present = new Set(resultPage.items.map((r) => r.id));
    Object.entries(cardResults)
      .filter(([id]) => !present.has(id))
      .sort((a, b) => a[1].index - b[1].index)
      .forEach(([id, line]) => {
        shown.splice(Math.min(line.index, shown.length), 0, {
          key: `gone-${id}`,
          node: <div key={`gone-${id}`} className="client-tab__option client-tab__option--out" data-option-gone={id}>{renderCardResult(id)}</div>,
        });
      });
    return shown.map((entry) => entry.node);
  };

  // ONE option-card renderer shared by the list view and the map view's
  // clicked-pin panel, so the action wiring is identical in both.
  const renderOptionCard = (r: AppRecord) => {
    const d = r.data as unknown as ClientOptionData;
    const f = (d.facts ?? {}) as Record<string, unknown>;
    const isMain = d.is_main === true;
    const isEliminated = d.status === 'eliminated';
    const busy = busyId === r.id;
    const selected = selectedIds.has(r.id);
    const cur = L('ر.س', 'SAR');
    const city = typeof f.city === 'string' ? f.city : '';
    const district = typeof f.district === 'string' ? f.district : '';
    const unitTypes = Array.isArray(f.unit_types)
      ? (f.unit_types as unknown[]).filter((x): x is string => typeof x === 'string').map((t) => (isAr ? UNIT_TYPE_AR[t.trim().toLowerCase()] ?? t : t)).join('، ')
      : '';
    const priceText = fmtRange(f.price_range, cur), price = priceText && riyalFirst(priceText);
    const area = fmtRange(f.area_range, L('م²', 'm²'));
    const beds = fmtRange(f.bedroom_range, '');
    const baths = fmtRange(f.bathroom_range, '');
    const avail = typeof f.available_units === 'number' ? f.available_units : null;
    // Delivery readiness (جاهز / على الخارطة + handover) from the snapshot facts;
    // hidden only for a market listing with no construction stage (→ unknown).
    const isMarketListing = d.source_type === 'market_listing';
    const showDelivery = !(resolveDeliveryStatus(f).kind === 'unknown' && isMarketListing);
    const status = (CLIENT_OPTION_STATUS_META[d.status as ClientOptionStatus] ? d.status : 'suitable') as ClientOptionStatus;
    const srcMeta = CLIENT_OPTION_SOURCE_META[d.source_type as ClientOptionSourceType];
    const adId =
      d.source_type === 'market_listing'
        ? (typeof f.external_id === 'string' && f.external_id
            ? f.external_id
            : externalIdBySourceId.get(String(d.source_id ?? '')) ?? null)
        : null;
    const interest = d.source_type === 'project' ? interestByProject.get(String(d.source_id ?? '')) : undefined;
    // A "no" does not erase what the client did before: the score is kept and the option's status carries the "no".
    const interestParts = interest ? [
      `${L('الروابط', 'Links')} ${interest.link_score}`,
      interest.visits > 0 ? L('زار المشروع', 'Visited') : interest.appointments > 0 ? L('حجز موعد', 'Appointment booked') : null,
      interest.no_shows > 0 ? L(`لم يحضر ${interest.no_shows}`, `No-show ${interest.no_shows}`) : null,
      interest.message_level === 'wants' ? L('قال إنه يناسبه', 'Said it suits them')
        : interest.message_level === 'asked' ? L('سأل عنه', 'Asked about it')
          : interest.message_level === 'rejected' ? L('قال إنه لا يناسبه', 'Said it does not suit them') : null,
    ].filter(Boolean).join(' · ') : '';
    const events = d.source_type === 'project' ? eventsByProject.get(String(d.source_id ?? '')) ?? [] : [];
    const name = optionName({ models, records }, r, isAr) || L('بدون اسم', 'Untitled');
    const live = qualityBySourceId.get(String(d.source_id ?? ''));
    const grade = (typeof f.quality_grade === 'string' && f.quality_grade) ? f.quality_grade : live?.grade;
    const qualityScore = (typeof f.quality_score === 'number' && Number.isFinite(f.quality_score)) ? f.quality_score : live?.score;
    const spec = (label: string, value: string | null) => (
      <div><dt>{label}</dt><dd className={value ? undefined : 'client-tab__empty-value'}>{value ? <Num>{value}</Num> : L('غير متوفر', 'n/a')}</dd></div>
    );

    return (
      <article
        key={r.id}
        className={`client-tab__option${isMain ? ' client-tab__option--main' : ''}${selected ? ' client-tab__option--selected' : ''}${isEliminated ? ' client-tab__option--out' : ''}`}
        data-option={r.id}
        aria-labelledby={`option-${r.id}-name`}
      >
        <div className="client-tab__option-head">
          {canEdit && (
            <IconButton
              label={L(`تحديد «${name}» للإجراءات الجماعية`, `Select «${name}» for bulk actions`)}
              icon={selected ? <CheckSquare /> : <Square />}
              aria-pressed={selected}
              onClick={() => toggleSelect(r.id)}
            />
          )}
          <div className="client-tab__option-name">
            <h3 id={`option-${r.id}-name`} className="client-tab__option-title">{d.source_type === 'unit' ? <UnitName text={name} /> : name}</h3>
            <p className="client-tab__meta client-tab__inline-icon">
              <MapPin aria-hidden="true" />
              {[district, city].filter(Boolean).join('، ') || L('الموقع غير محدد', 'Location not set')}
            </p>
          </div>
          <IconButton
            label={isMain ? L(`«${name}» هو الخيار الرئيسي. إلغاء التركيز`, `«${name}» is the main option. Clear the main focus`) : L(`جعل «${name}» الخيار الرئيسي`, `Make «${name}» the main option`)}
            icon={<Star />}
            aria-pressed={isMain}
            disabled={!canEdit || busy}
            className={isMain ? 'client-tab__star--on' : undefined}
            onClick={() => onToggleMain(r)}
          />
        </div>

        <div className="client-tab__chips">
          <StatusChip tone={OPTION_TONE[status]}>{statusLabel(status)}</StatusChip>
          {srcMeta && <StatusChip tone="quiet">{isAr ? srcMeta.ar : srcMeta.en}</StatusChip>}
          {adId && <StatusChip tone="quiet"><span title={L('رقم الإعلان', 'Ad ID')}>{L('إعلان', 'Ad')} <bdi dir="ltr">{adId}</bdi></span></StatusChip>}
          {typeof d.match_score === 'number' && <StatusChip tone="quiet">{L('التطابق', 'Match')} <Num>{`${d.match_score}%`}</Num></StatusChip>}
          {interest && <StatusChip tone={interest.score >= 40 ? 'sand' : 'quiet'}>{L('الاهتمام', 'Interest')} <Num>{`${interest.score}/100`}</Num></StatusChip>}
          {(d as { added_from?: string }).added_from === 'ai' && (
            <StatusChip tone="sand"><span title={L('أضافه المساعد الذكي لأنه أرسل المشروع للعميل', 'Added by the AI assistant because it sent this project')}>{L('أضافه المساعد', 'Added by AI')}</span></StatusChip>
          )}
          {/* Listing quality — snapshotted into facts at save time; older options fall back to the live listing. */}
          {d.source_type === 'market_listing' && <span data-foreign-part className="client-tab__foreign"><QualityBadge grade={grade} score={qualityScore} isAr={isAr} /></span>}
          {showDelivery && <span data-foreign-part className="client-tab__foreign"><DeliveryPill facts={f} isMarketListing={isMarketListing} isAr={isAr} /></span>}
        </div>
        {interest && interestParts && (
          <p className="client-tab__meta">{interestParts}{interest.message_quote ? ` · «${interest.message_quote}»` : ''}</p>
        )}

        <dl className="client-tab__specs">
          {spec(L('السعر', 'Price'), price)}
          {spec(L('وحدات متاحة', 'Available'), avail != null ? String(avail) : null)}
          {spec(L('النوع', 'Type'), unitTypes || null)}
          {spec(L('المساحة', 'Area'), area)}
          {spec(L('الغرف', 'Bedrooms'), beds)}
          {spec(L('دورات المياه', 'Bathrooms'), baths)}
        </dl>

        {/* Appointments and visits registered for this project. */}
        {events.length > 0 && (
          <ul className="client-tab__list" aria-label={L('المواعيد والزيارات', 'Appointments and visits')}>
            {events.map((e) => (
              <li key={e.id} className="client-tab__meta client-tab__inline-icon">
                {e.kind === 'appointment' ? <CalendarClock aria-hidden="true" /> : <Footprints aria-hidden="true" />}
                <strong>{e.kind === 'appointment' ? L('موعد زيارة', 'Appointment') : L('زيارة', 'Visit')}</strong>
                <span>{fmtWhen(e.at)}</span>
                {e.status && <StatusChip tone="quiet">{e.kind === 'appointment' ? optionLabel(apptModelId, 'appointment_status', e.status) : optionLabel(visitsModelId, 'visit_result', e.status)}</StatusChip>}
              </li>
            ))}
          </ul>
        )}

        {/* Sales notes (edited in place). */}
        {editNotesId === r.id ? (
          <div className="client-tab__form">
            <TextField label={L('ملاحظات المبيعات', 'Sales notes')} textarea rows={2} value={notesDraft} onChange={setNotesDraft} inputRef={noteBox} />
            <div className="client-tab__actions">
              <Button tone="secondary" busy={busy} onClick={() => void saveNotes(r)}>{L('حفظ الملاحظة', 'Save note')}</Button>
              <Button tone="quiet" onClick={() => setEditNotesId(null)}>{L('إلغاء', 'Cancel')}</Button>
            </div>
          </div>
        ) : d.sales_notes ? (
          <p className="client-tab__note"><strong>{L('ملاحظات: ', 'Notes: ')}</strong>{d.sales_notes}</p>
        ) : null}

        {isEliminated && d.elimination_notes && (
          <p className="client-tab__note"><strong>{L('سبب الاستبعاد: ', 'Eliminated: ')}</strong>{d.elimination_notes}</p>
        )}

        <div className="client-tab__actions">
          {d.source_type === 'market_listing' && MARKET_LISTINGS_ARCHIVED ? (
            // Archived market listing (2026-09-14): the source page is gone,
            // so there is nothing to open — the saved facts above are the record.
            null
          ) : onOpenSource ? (
            // In-place overlay (in-chat popups): the host can return here.
            <Button tone="secondary" icon={<ExternalLink />} onClick={() => onOpenSource(d.source_type as ClientOptionSourceType, d.source_id)}>
              {L('عرض المصدر', 'View source')}
            </Button>
          ) : (
            <a
              href={optionSourceUrl(d.source_type as ClientOptionSourceType, d.source_id)}
              target="_blank"
              rel="noopener noreferrer"
              className="standard-button standard-button--secondary client-tab__button-link"
              data-tone="secondary"
            >
              <span className="standard-button__icon" aria-hidden="true"><ExternalLink /></span>
              <span className="standard-button__label">{L('عرض المصدر', 'View source')}</span>
            </a>
          )}
          {/* The project's unit inventory in a pop-up (projects only). */}
          {d.source_type === 'project' && (
            <Button tone="secondary" icon={<LayoutGrid />} onClick={() => setUnitsFor({ projectId: resolveUnitsProjectId(d.source_id), name: d.source_name || '' })}>
              {L('الوحدات', 'Units')}
            </Button>
          )}
          {/* Send THIS option to the client over WhatsApp (projects + live market listings). */}
          {(d.source_type === 'project' || (d.source_type === 'market_listing' && !MARKET_LISTINGS_ARCHIVED)) && (
            <Button
              tone="secondary"
              icon={<Send />}
              onClick={() => setSendTarget({ sourceType: d.source_type as 'project' | 'market_listing', sourceId: d.source_id, sourceName: d.source_name || '' })}
            >
              {L('إرسال للعميل', 'Send to client')}
            </Button>
          )}
          {/* Unit options: the unit's sheet as a link on WhatsApp, or a PDF download when the client has no phone. */}
          {d.source_type === 'unit' && d.source_id && (
            <Button tone="secondary" icon={<FileText />} busy={unitPdfDownloading} onClick={() => void openUnitPdf([String(d.source_id)], r)}>
              {chatPdf ? L('إرسال رابط الوحدة', 'Send unit link') : L('تنزيل PDF الوحدة', 'Download unit PDF')}
            </Button>
          )}
          {/* Market-listing options: contact the advertiser. */}
          {d.source_type === 'market_listing' && !MARKET_LISTINGS_ARCHIVED && (
            <span data-foreign-part className="client-tab__foreign"><ContactAdvertiserButton listingId={d.source_id} isAr={isAr} /></span>
          )}
        </div>

        {canEdit && (
          <div className="client-tab__actions client-tab__divider">
            <div className="client-tab__status-picker">
              <SearchPicker
                label={L('حالة الخيار', 'Option status')}
                options={CLIENT_OPTION_STATUS_ORDER.map((s) => ({ value: s, label: statusLabel(s) }))}
                value={status}
                disabled={busy}
                onChange={(value) => onChangeStatus(r, value as ClientOptionStatus)}
                noRecent
              />
            </div>
            {!isEliminated && (
              <Button tone="quiet" icon={<Pencil />} onClick={() => { setNotesDraft(String(d.sales_notes ?? '')); setEditNotesId(r.id); }}>
                {L('ملاحظة', 'Note')}
              </Button>
            )}
            {isEliminated ? (
              <Button tone="quiet" icon={<RotateCcw />} busy={busy} onClick={() => onReactivate(r)}>{L('إعادة تفعيل', 'Reactivate')}</Button>
            ) : (
              <Button tone="quiet" icon={<XCircle />} disabled={busy} onClick={() => { setEliminateNotes(String(d.elimination_notes ?? '')); setEliminateTarget(r); }}>
                {L('استبعاد', 'Eliminate')}
              </Button>
            )}
            {/* Remove from THIS client's list so the property can be found and added again; never the property itself. */}
            <Button tone="quiet" icon={<Trash2 />} disabled={busy} onClick={() => setDeleteTarget(r)}>
              {L('حذف من القائمة', 'Remove from list')}
            </Button>
          </div>
        )}
        {renderCardResult(r.id)}
      </article>
    );
  };

  if (!modelId) {
    return <p className="client-tab__note">{L('خيارات العميل غير متاحة في هذه الشركة. يفعّلها مسؤول النظام.', 'Client options are not set up for this company. An administrator turns them on.')}</p>;
  }
  if (optionsPending) {
    return <LoadingShapes variant="cards" rows={2} label={L('جارٍ تحميل خيارات العميل…', 'Loading client options…')} />;
  }

  const statusChoices = [
    { value: 'all', label: L('كل الحالات', 'All statuses'), description: L(`${counts['all'] ?? 0} خيار`, `${counts['all'] ?? 0} options`) },
    ...CLIENT_OPTION_STATUS_ORDER.map((s) => ({ value: s, label: statusLabel(s), description: L(`${counts[s] ?? 0} خيار`, `${counts[s] ?? 0} options`) })),
  ];
  const sortChoices = (Object.keys(SORT_LABELS) as OptionSortKey[]).map((k) => ({ value: k, label: isAr ? SORT_LABELS[k].ar : SORT_LABELS[k].en }));
  const sourceChoices = [
    { value: 'all', label: `${L('كل المصادر', 'All sources')} (${options.length})` },
    ...(Object.keys(CLIENT_OPTION_SOURCE_META) as ClientOptionSourceType[]).map((t) => ({ value: t, label: `${sourceLabel(t)} (${sourceCounts[t] ?? 0})` })),
  ];
  // B6.1: the chips repeat what was typed in Latin digits with grouping, whatever digits were typed (UI-6).
  const latin = (raw: string) => { const n = typedNumber(raw); return n == null ? raw : n.toLocaleString('en-US'); };
  const range = (from: string, to: string, unit: string) => [from && L(`من ${latin(from)}`, `from ${latin(from)}`), to && L(`إلى ${latin(to)}`, `to ${latin(to)}`)].filter(Boolean).join(' ') + (unit ? ` ${unit}` : '');
  const extraFilters: ActiveFilter[] = [
    ...(statusFilter !== 'all' ? [{ key: 'status', label: `${L('الحالة', 'Status')}: ${statusLabel(statusFilter)}`, onRemove: () => setStatusFilter('all') }] : []),
    ...(sourceFilter !== 'all' ? [{ key: 'source', label: sourceLabel(sourceFilter), onRemove: () => setSourceFilter('all') }] : []),
    ...(refine.priceMin || refine.priceMax ? [{ key: 'price', label: `${L('السعر', 'Price')} ${riyalFirst(range(refine.priceMin, refine.priceMax, L('ر.س', 'SAR')))}`, onRemove: () => setRefine((x) => ({ ...x, priceMin: '', priceMax: '' })) }] : []),
    ...(refine.areaMin || refine.areaMax ? [{ key: 'area', label: `${L('المساحة', 'Area')} ${range(refine.areaMin, refine.areaMax, L('م²', 'm²'))}`, onRemove: () => setRefine((x) => ({ ...x, areaMin: '', areaMax: '' })) }] : []),
    ...(refine.bedsMin ? [{ key: 'beds', label: L(`الغرف ${latin(refine.bedsMin)}+`, `Bedrooms ${latin(refine.bedsMin)}+`), onRemove: () => setRefine((x) => ({ ...x, bedsMin: '' })) }] : []),
    ...(refine.district !== 'all' ? [{ key: 'district', label: refine.district, onRemove: () => setRefine((x) => ({ ...x, district: 'all' })) }] : []),
    ...(refine.grade !== 'all' ? [{ key: 'grade', label: `${L('الجودة', 'Quality')} ${refine.grade}`, onRemove: () => setRefine((x) => ({ ...x, grade: 'all' })) }] : []),
  ];
  const clearAll = () => { setSearch(''); setStatusFilter('all'); setSourceFilter('all'); setRefine(REFINE_EMPTY); setShowEliminated(false); };
  const sortLabel = isAr ? SORT_LABELS[sortKey].ar : SORT_LABELS[sortKey].en;
  const moreLabel = L('الحالة والترتيب والتصفية', 'Status, sort and filters');
  const moreFiltersBody = (

                <div className="client-tab__form">
                  <SearchPicker label={L('الحالة', 'Status')} options={statusChoices} value={statusFilter} onChange={(value) => setStatusFilter(value as ClientOptionStatus | 'all')} noRecent />
                  <LabelledChoice label={L('نوع المصدر', 'Source type')} options={sourceChoices} value={sourceFilter} onChange={(value) => setSourceFilter(value as 'all' | ClientOptionSourceType)} />
                  <LabelledChoice label={L('ترتيب الخيارات', 'Sort options')} options={sortChoices} value={sortKey} onChange={(value) => setSortKey(value as OptionSortKey)} />
                  <FormRow keepTogether>
                    <TextField label={L('السعر من (ر.س)', 'Price from (SAR)')} inputMode="decimal" value={refine.priceMin} onChange={(value) => setRefine((x) => ({ ...x, priceMin: value }))} />
                    <TextField label={L('السعر إلى (ر.س)', 'Price to (SAR)')} inputMode="decimal" value={refine.priceMax} onChange={(value) => setRefine((x) => ({ ...x, priceMax: value }))} />
                  </FormRow>
                  <FormRow keepTogether>
                    <TextField label={L('المساحة من (م²)', 'Area from (m²)')} inputMode="decimal" value={refine.areaMin} onChange={(value) => setRefine((x) => ({ ...x, areaMin: value }))} />
                    <TextField label={L('المساحة إلى (م²)', 'Area to (m²)')} inputMode="decimal" value={refine.areaMax} onChange={(value) => setRefine((x) => ({ ...x, areaMax: value }))} />
                  </FormRow>
                  <TextField label={L('الغرف (على الأقل)', 'Bedrooms (at least)')} inputMode="numeric" value={refine.bedsMin} onChange={(value) => setRefine((x) => ({ ...x, bedsMin: value }))} />
                  {optionDistricts.length > 0 && (
                    <SearchPicker
                      label={L('الحي', 'District')}
                      options={[{ value: 'all', label: L('كل الأحياء', 'All districts') }, ...optionDistricts.map((d) => ({ value: d, label: d }))]}
                      value={refine.district}
                      onChange={(value) => setRefine((x) => ({ ...x, district: value }))}
                      recentKey="client-options.district"
                    />
                  )}
                  <LabelledChoice
                    label={L('الجودة', 'Quality')}
                    options={[{ value: 'all', label: L('الكل', 'All') }, ...['A', 'B', 'C', 'D'].map((g) => ({ value: g, label: g }))]}
                    value={refine.grade}
                    onChange={(value) => setRefine((x) => ({ ...x, grade: value }))}
                  />
                </div>
  );

  return (
    <div className="client-tab" data-client-tab="options">
      {/* What this client did with the tracked links we sent (hidden until there is at least one tracked message). */}
      <div data-foreign-part className="client-tab__foreign"><TrackedInterestList mode="client" id={client.id} isAr={isAr} compact /></div>

      <section className="client-tab__card" aria-labelledby="client-options-title">
        <div className="client-tab__card-head">
          <h2 id="client-options-title" className="client-tab__card-title">{L('خيارات العميل', 'Client Options')} (<Num>{options.length}</Num>)</h2>
          <div className="client-tab__card-actions">
            {finderOn && <Button tone="secondary" icon={<Compass />} onClick={findMore}>{L('البحث عن خيارات أكثر', 'Find more options')}</Button>}
            {canEdit && <Button tone="secondary" icon={<Plus />} onClick={() => setAddOpen(true)}>{L('إضافة خيار', 'Add option')}</Button>}
            {/* The honest third option: we looked, and we have nothing that fits. */}
            {canEdit && <Button tone="quiet" icon={<Search />} onClick={() => setUnansweredOpen(true)}>{L('لم نجد ما يناسبه', 'Nothing fits')}</Button>}
          </div>
        </div>

        {/* Client preference chips — the INPUTS the options were found against. */}
        <div className="client-tab__chips" aria-label={L('تفضيلات العميل', 'Client preferences')} role="group">
          <span className="client-tab__meta client-tab__inline-icon"><Tags aria-hidden="true" />{L('تفضيلات العميل', 'Client preferences')}</span>
          {prefChips.length === 0 && <span className="client-tab__meta">{L('لا توجد تفضيلات محددة', 'None set')}</span>}
          {prefChips.map((p) => (
            <StatusChip key={`${p.slug}:${isAr ? p.label_ar : p.label_en}`} tone="sand">{isAr ? p.label_ar : p.label_en}: <Num>{p.value}</Num></StatusChip>
          ))}
          {canEdit && onFindMore && (
            <Button tone="quiet" icon={<Pencil />} onClick={onFindMore}>{L('تعديل التفضيلات', 'Edit preferences')}</Button>
          )}
        </div>

        {options.length > 0 && (
          <>
            <ChoiceButtons
              label={L('طريقة العرض', 'View')}
              options={[{ value: 'list', label: L('قائمة', 'List') }, { value: 'map', label: L('خريطة', 'Map') }]}
              value={view}
              onChange={(value) => setView(value as 'list' | 'map')}
            />
            {/* UI-5: the way into status, sort and filters is first, on its own line, never cut off in the chip row. */}
            <div className="client-tab__actions">
              <Button tone="secondary" icon={<SlidersHorizontal />} aria-haspopup="dialog" onClick={() => setMoreOpen(true)}>{moreLabel}</Button>
            </div>
            <Overlay
              open={moreOpen}
              onClose={() => setMoreOpen(false)}
              title={moreLabel}
              primary={{ label: L(`عرض النتائج (${visible.length})`, `Show results (${visible.length})`), onClick: () => setMoreOpen(false) }}
            >
              {moreFiltersBody}
            </Overlay>
            <ListControls
              views={[]}
              activeView=""
              onViewChange={() => undefined}
              search={search}
              onSearchChange={setSearch}
              searchLabel={L('بحث في الخيارات', 'Search the options')}
              searchPlaceholder={L('الاسم أو الحي أو رقم الإعلان', 'Name, district or ad id')}
              quickFilters={statusFilter === 'all' && eliminatedCount > 0 ? [{ key: 'eliminated', label: L(`عرض المستبعدة (${eliminatedCount})`, `Show eliminated (${eliminatedCount})`) }] : []}
              activeFilters={showEliminated && statusFilter === 'all' ? ['eliminated'] : []}
              onActiveFiltersChange={(keys) => setShowEliminated(keys.includes('eliminated'))}
              extraFilters={extraFilters}
              resultCount={visible.length}
              onClearFilters={clearAll}
            />
            <div className="client-tab__actions">
              <p className="client-tab__meta">{L(`الترتيب: ${sortLabel}`, `Sorted by: ${sortLabel}`)}</p>
              {canEdit && (
                <Button tone="quiet" icon={allVisibleSelected ? <CheckSquare /> : <Square />} disabled={visible.length === 0} onClick={toggleSelectAll}>
                  {allVisibleSelected ? L('إلغاء التحديد', 'Clear selection') : L(`تحديد الكل (${visible.length})`, `Select all (${visible.length})`)}
                </Button>
              )}
            </div>
          </>
        )}

        <ResultNote line={result.line} onClose={result.clear} closeLabel={L('إخفاء', 'Hide')} />

        {/* P10.4: the selection shows its count and its actions. */}
        {canEdit && selectedIds.size > 0 && (
          <div className="client-tab__bulk" role="group" aria-label={L('إجراءات المحدد', 'Actions for the selection')}>
            <p className="client-tab__bulk-count" aria-live="polite">
              {L(`${selectedIds.size} خيار محدد`, `${selectedIds.size} selected`)}
              {bulkProgress && <> · <Num>{`${bulkProgress.done}/${bulkProgress.total}`}</Num></>}
            </p>
            {selectedUnitIds.length > 0 && (
              <Button tone="secondary" icon={<FileText />} busy={unitPdfDownloading} disabled={bulkBusy} onClick={() => void openUnitPdf(selectedUnitIds)}>
                {chatPdf
                  ? L(`إرسال روابط الوحدات (${selectedUnitIds.length})`, `Send unit links (${selectedUnitIds.length})`)
                  : L(`تنزيل الوحدات PDF (${selectedUnitIds.length})`, `Download units PDF (${selectedUnitIds.length})`)}
              </Button>
            )}
            <Button tone="secondary" busy={bulkBusy} onClick={() => setBulkStatusOpen(true)}>{L('تغيير الحالة', 'Change status')}</Button>
            <Button tone="quiet" icon={<XCircle />} disabled={bulkBusy} onClick={() => { setEliminateNotes(''); setBulkEliminate(true); }}>{L('استبعاد المحدد', 'Eliminate selected')}</Button>
            <Button tone="quiet" icon={<RotateCcw />} disabled={bulkBusy} onClick={bulkReactivate}>{L('إعادة تفعيل المستبعد', 'Reactivate eliminated')}</Button>
            <Button tone="quiet" icon={<Trash2 />} disabled={bulkBusy} onClick={() => setDeleteTarget('bulk')}>{L('حذف من القائمة', 'Remove from list')}</Button>
            <Button tone="quiet" disabled={bulkBusy} onClick={() => setSelectedIds(new Set())}>{L('مسح التحديد', 'Clear')}</Button>
          </div>
        )}

        {/* Empty: what will appear and the ways to add (W6). No main button: the page around it has its own (P1.2). */}
        {options.length === 0 && (
          <div className="client-tab__empty">
            <p className="client-tab__text">{L('لا توجد خيارات محفوظة لهذا العميل بعد. ابحث عن المشاريع المطابقة أو أضف خياراً تعرفه مباشرة.', 'No saved options yet. Find matching projects or add a specific option you already know.')}</p>
            <div className="client-tab__actions">
              {finderOn && <Button tone="secondary" icon={<Compass />} onClick={findMore}>{L('الباحث عن المشاريع', 'Find projects')}</Button>}
              {canEdit && <Button tone="secondary" icon={<Plus />} onClick={() => setAddOpen(true)}>{L('إضافة خيار يدوياً', 'Add option manually')}</Button>}
              {canEdit && <Button tone="quiet" icon={<Search />} onClick={() => setUnansweredOpen(true)}>{L('لم نجد ما يناسبه', 'Nothing fits')}</Button>}
            </div>
          </div>
        )}
      </section>

      {/* Map view — status pins; a pin opens the same option card (full actions) over the map. */}
      {view === 'map' && visible.length > 0 && (
        <div data-foreign-part className="client-tab__foreign"><ClientOptionsMapView options={resultPage.items} isAr={isAr} renderCard={renderOptionCard} areaItems={areaItems} /></div>
      )}

      {/* Option cards (list view) */}
      {/* P10.5 pager on the standard (UI-1): none for one page. */}
      {resultPage.pageCount > 1 && (
        <nav className="client-tab__pager" aria-label={L('صفحات الخيارات', 'Option pages')}>
          <p className="client-tab__meta">{L(`عرض ${resultPage.start}–${resultPage.end} من ${resultPage.total}`, `Showing ${resultPage.start}–${resultPage.end} of ${resultPage.total}`)}</p>
          <div className="client-tab__actions">
            <Button tone="secondary" disabled={resultPage.page <= 1} disabledReason={resultPage.page <= 1 ? L('هذه أول صفحة.', 'This is the first page.') : undefined} onClick={() => resultPage.onPageChange(resultPage.page - 1)}>{L('السابقة', 'Previous')}</Button>
            <span className="client-tab__meta">{L(`صفحة ${resultPage.page} من ${resultPage.pageCount}`, `Page ${resultPage.page} of ${resultPage.pageCount}`)}</span>
            <Button tone="secondary" disabled={resultPage.page >= resultPage.pageCount} disabledReason={resultPage.page >= resultPage.pageCount ? L('هذه آخر صفحة.', 'This is the last page.') : undefined} onClick={() => resultPage.onPageChange(resultPage.page + 1)}>{L('التالية', 'Next')}</Button>
          </div>
          <LabelledChoice
            label={L('عدد الخيارات في الصفحة', 'Options per page')}
            options={['25', '50', '100'].map((n) => ({ value: n, label: n }))}
            value={String(resultPage.pageSize)}
            onChange={(value) => resultPage.onPageSizeChange(Number(value))}
          />
        </nav>
      )}
      {view === 'list' && (resultPage.items.length > 0 || Object.keys(cardResults).length > 0) && <div className="client-tab__list">{listWithGone()}</div>}

      {/* Manual add-option picker */}
      {addOpen && <AddOptionModal clientId={client.id} isAr={isAr} onClose={() => setAddOpen(false)} />}
      {unansweredOpen && <LogUnansweredRequestModal clientId={client.id} isAr={isAr} onClose={() => setUnansweredOpen(false)} />}

      {/* Project units inventory — the same UnitsInventory the finder and project page use. Full screen on a phone. */}
      {/* Project units inventory — the same UnitsInventory the finder and project page use. It stays in the legacy
          Modal (BW-CT-2): its own compare and units-PDF dialogs are legacy modals at the same layer, which a standard
          Overlay would cover. */}
      {unitsFor && (
        <Modal open onClose={() => setUnitsFor(null)} title={L(`وحدات المشروع: ${unitsFor.name}`, `Project units: ${unitsFor.name}`)} maxWidth="max-w-6xl">
          <div data-foreign-part className="client-tab__foreign" data-units-popup><UnitsInventory projectId={unitsFor.projectId} projectName={unitsFor.name} isAr={isAr} chatPdf={chatPdf} clientId={client.id} /></div>
        </Modal>
      )}

      {/* "Send to client" WhatsApp flow — stored message → chat composer; missing message → creation flow first. */}
      {sendTarget && (
        sendTarget.sourceType === 'market_listing' ? (
          <ListingWhatsAppFlow isAr={isAr} listingId={sendTarget.sourceId} listingName={sendTarget.sourceName} clientRec={client} onClose={() => setSendTarget(null)} />
        ) : (
          <ProjectWhatsAppFlow isAr={isAr} projectId={sendTarget.sourceId} projectName={sendTarget.sourceName} clientRec={client} onClose={() => setSendTarget(null)} />
        )
      )}

      {/* Units PDF send dialog (unit options). Mounted only while open so its cached per-language blob resets per open. */}
      {unitPdfIds && chatPdf && (
        <SendUnitsPdfModal
          open
          onClose={() => setUnitPdfIds(null)}
          chatWid={chatPdf.chatWid}
          clientName={chatPdf.clientName}
          clientPhone={chatPdf.clientPhone}
          titleFor={(a) => (unitPdfIds.length === 1
            ? unitNamesFor(unitPdfIds, a)
            : (a ? `${unitPdfIds.length} وحدات` : `${unitPdfIds.length} units`))}
          subtitleFor={(a) => (unitPdfIds.length === 1 ? '' : unitNamesFor(unitPdfIds, a))}
          filenameFor={() => unitPdfFilename(unitPdfIds)}
          captionFor={(a) => (unitPdfIds.length === 1
            ? (a ? `تفاصيل ${unitNamesFor(unitPdfIds, true)}` : `Unit details: ${unitNamesFor(unitPdfIds, false)}`)
            : (a ? `تفاصيل ${unitPdfIds.length} وحدات` : `Details of ${unitPdfIds.length} units`))}
          buildFor={(a) => buildUnitSheetsPdf({ items: unitSheetItems(unitPdfIds, a), isAr: a })}
          trackedUnits={trackedUnitsFor(unitPdfIds)}
        />
      )}

      {/* Bulk status: up to seven statuses, so they are buttons (P4.1); main focus and eliminated are excluded. */}
      <Overlay
        open={bulkStatusOpen}
        onClose={() => setBulkStatusOpen(false)}
        title={L(`تغيير حالة ${selectedIds.size} خيار`, `Change the status of ${selectedIds.size} options`)}
        primary={{ label: L(`تغيير إلى ${statusLabel(bulkStatus)}`, `Change to ${statusLabel(bulkStatus)}`), onClick: () => { setBulkStatusOpen(false); bulkSetStatus(bulkStatus); } }}
        secondary={{ label: L('إلغاء', 'Cancel'), onClick: () => setBulkStatusOpen(false) }}
      >
        <LabelledChoice
          label={L('الحالة الجديدة', 'New status')}
          options={CLIENT_OPTION_STATUS_ORDER.filter((s) => s !== 'main_focus' && s !== 'eliminated').map((s) => ({ value: s, label: statusLabel(s) }))}
          value={bulkStatus}
          onChange={(value) => setBulkStatus(value as ClientOptionStatus)}
        />
      </Overlay>

      {/* Removing cannot be undone: the row is gone (P3.2). It says what is lost and how it differs from eliminating. */}
      <ConfirmAction
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        title={deleteTarget === 'bulk'
          ? L(`حذف ${selectedIds.size} خيار من قائمة العميل`, `Remove ${selectedIds.size} options from the client’s list`)
          : L(`حذف «${deleteTarget ? nameOf(deleteTarget) : ''}» من قائمة العميل`, `Remove «${deleteTarget ? nameOf(deleteTarget) : ''}» from the client’s list`)}
        consequence={L(
          'يُحذف من قائمة خيارات هذا العميل فقط، ولا يمكن التراجع، وتُفقد حالته وملاحظاته. العقار نفسه (المشروع أو الوحدة أو إعلان السوق) لا يُحذف، ويمكن إيجاده وإضافته مرة أخرى. للاحتفاظ به مع سببه ومنع إعادة إضافته من البحث استخدم «استبعاد».',
          'It is removed from THIS client’s options only and cannot be undone; its status and notes are lost. The property itself (project, unit or market listing) is not deleted and can be found and added again. To keep it with its reason and stop search adding it again, use “Eliminate”.',
        )}
        actionLabel={deleteTarget === 'bulk' ? L('حذف المحدد من القائمة', 'Remove the selected') : L('حذف من القائمة', 'Remove from list')}
        onConfirm={confirmDelete}
      />

      {/* Eliminate with a reason — one option or the whole selection (one shared reason). */}
      <Overlay
        open={!!eliminateTarget || bulkEliminate}
        onClose={closeEliminate}
        title={bulkEliminate ? L(`استبعاد ${selectedIds.size} خيار`, `Eliminate ${selectedIds.size} options`) : L(`استبعاد «${eliminateTarget ? nameOf(eliminateTarget) : ''}»`, `Eliminate «${eliminateTarget ? nameOf(eliminateTarget) : ''}»`)}
        primary={{ label: bulkEliminate ? L('استبعاد المحدد', 'Eliminate selected') : L('استبعاد الخيار', 'Eliminate option'), onClick: runEliminate, busy: busyId != null || bulkBusy }}
        secondary={{ label: L('إلغاء', 'Cancel'), onClick: closeEliminate }}
        closeBlocked={busyId != null || bulkBusy}
      >
        <div className="client-tab__form">
          {eliminateFailure && <FailureBanner message={eliminateFailure.text} attempt={eliminateFailure.attempt} onClose={() => setEliminateFailure(null)} />}
          <p className="client-tab__text">
            {bulkEliminate
              ? L('يُطبَّق نفس السبب على كل الخيارات المحددة. يبقى الخيار في القائمة مع سببه، ويمكن إعادة تفعيله.', 'The same reason is applied to every selected option. It stays in the list with its reason and can be reactivated.')
              : L('يبقى الخيار في القائمة مع سببه، ولا يضيفه البحث مرة أخرى. يمكن إعادة تفعيله.', 'The option stays in the list with its reason, and search will not add it again. It can be reactivated.')}
          </p>
          <TextField label={L('سبب الاستبعاد', 'Elimination reason')} textarea rows={3} value={eliminateNotes} onChange={setEliminateNotes} hint={L('مثال: خارج الميزانية', 'e.g. over budget')} />
        </div>
      </Overlay>
    </div>
  );
}
