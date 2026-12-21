import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft, ArrowRight, Building2, Check, ExternalLink, ListPlus, Loader2,
  Map as MapIcon, MapPin, MessageSquareText, Rows3, Search, SlidersHorizontal, Send, X, Images,
} from 'lucide-react';
import { useAppStore, type ChatLineFilter } from '@/stores/appStore';
import { useApplyViewScope } from '@/hooks/usePermission';
import { serviceOn } from '@/lib/services';
import { normalizeForSearch } from '@/lib/recordSearch';
import { getEntityFieldText, useRecordTranslationVersion } from '@/lib/recordTranslation/store';
import {
  modelByName, fieldByCandidates, resolveProjectView, formatPriceRange, formatRange,
  rollupByKind, asRange, type ProjectView, type NumericRange,
} from '@/lib/projects/projectView';
import ProjectCard, { type ProjectCardFacts, type ProjectCardSend } from '@/components/projects/ProjectCard';
import { Overlay } from '@/components/ui/standard/Overlay';
import { SelectField } from '@/components/ui/standard/SelectField';
import SendProjectPanel from '@/pages/Followups/components/SendProjectPanel';
import { followupPreviewApis } from '@/pages/Followups/lib/previewApis';
import { projectSendApi, type SendContext } from '@/lib/projectSend/client';
import type { LocationFit } from '@/lib/matching/bookingGeography';
import { isOpenForSale, linkedId } from '@/lib/inventory/commercial';
import { resolveUnitView } from '@/lib/projects/unitView';
import { useNarrowScreen } from '@/components/ui/standard/responsive';
import { useSignedImage } from '@/lib/projects/useSignedImage';
import { saveProjectToClient } from '@/lib/matching/saveUnitOption';
import { saveConflictText } from '@/lib/parties/errors';
import { useModelsPending } from '@/lib/bootReadiness';
import { recordTitle } from '@/lib/documents/links';
import { normalizePhone } from '@/lib/phone';
import { chatPdfFromClient, type ChatPdfContext } from '@/lib/projects/sendPdfToChat';
import { resolveProjectLocationLink, buildLocationMessage } from '@/lib/projects/projectLocationLink';
import SendLocationButton from '@/components/chat/SendLocationButton';
import Badge from '@/components/ui/Badge';
import DualRangeSlider from '@/components/ui/DualRangeSlider';
import PlacesMap, { type PlacePin } from '@/components/map/PlacesMap';
import { UnitPlaceContext, type UnitPlace } from '@/pages/Projects/components/unitPlace';
import UnitsInventory from '@/pages/Projects/components/UnitsInventory';
import type { UnitView } from '@/lib/projects/unitView';
import PaymentPlansTabPane from '@/pages/Records/components/PaymentPlansTabPane';
import ProjectWhatsAppFlow from '@/pages/Followups/components/ProjectWhatsAppFlow';
import './projectsWindow.css';
import { messageInLine } from '@/pages/Chats/lib/chatLines';
import ProjectFilePickerModal from '@/pages/Chats/components/ProjectFilePickerModal';
import { sendProjectImageMessages } from '@/lib/projectMessageImages';
import BulkProjectSendFlow, { type BulkRecipientInput } from '@/pages/Chats/components/BulkProjectSendFlow';
import { recordToPickedClient, resolveClientSlugs } from '@/pages/Chats/components/ClientPicker';
import type { AppModel, AppRecord } from '@/types';

/**
 * PROJECTS & UNITS BROWSER — the catalogue, inside the conversation.
 *
 * A centred WINDOW over a blurred page (Saad, 13 Dec 2026; it was a side sheet)
 * that a rep opens from the WhatsApp thread, a follow-up or a form to browse every `all_projects` record and drill into that
 * project's `units` inventory while the client is still talking. It is a plain
 * overlay sibling of the conversation, so NOTHING about the chat unmounts:
 * the thread keeps its scroll position, its Realtime subscription, and the
 * composer keeps whatever the rep had typed.
 *
 * The window covers the thread, so when it opens from a chat the client's last
 * message stays in one line at its top (`clientMessage`). On a phone it is full
 * screen with its own back/close.
 *
 * NOTHING here is a new catalogue: projects resolve through the SAME pure
 * `resolveProjectView` the Projects pages use (stored rollups, never
 * recomputed), and the unit table is the SAME `UnitsInventory` component from
 * the project detail page (filters, sort, unit drawer, compare). Actions reuse
 * the existing paths too — `ProjectWhatsAppFlow` for "send this project" and
 * `saveProjectToClient` (the unified Client Property Options engine, same as the
 * Project Finder + the unit save) for "save to the client's options".
 *
 * z-index: the window sits at z-50, over the app's side menu (z-50, earlier in
 * the page). What it launches still comes above it: the old dialogs are z-50 at
 * the end of the body, ProjectWhatsAppFlow is z-60, a standard Overlay 1000.
 */

interface Props {
  /**
   * The conversation's linked client, when there is one. Present → the rep can
   * send a project to this client or save it to their options. Absent (an
   * unlinked number) → the sheet is browse-only; nothing else changes.
   */
  clientId?: string | null;
  /**
   * The conversation's wid. Present → the units-table and single-unit PDFs can
   * be SENT to this chat's client (not just downloaded). Absent → download-only.
   */
  chatWid?: string | null;
  /**
   * The line (our number) the open chat is on. "Send to client" opens the
   * composer on this line instead of the company's default line.
   */
  deviceId?: string | null;
  /** Which of the chat's numbers is open, so the message shown is from this conversation. */
  chatLine?: ChatLineFilter | null;
  /** Close the sheet (the caller owns the open/closed flag). */
  onClose: () => void;
  /**
   * PICK MODE — the appointment / visit forms choose a project (and units) here
   * instead of sending one. The client/chat actions (send, save to options,
   * bulk send, send location) are switched off by running with no client and no
   * chat, the unit checkboxes become the unit choice, and a bottom bar confirms.
   */
  pick?: ProjectUnitsPick;
  /** Booking calls keep the summary small and own client-option unit actions. */
  compactProjectSummary?: boolean;
  onInspectUnit?: (unit: UnitView) => void;
  /** The unit the caller opened: it shows in this window's own place. */
  unitCard?: ReactNode;
  /** A follow-up: the project's units that suit the client, best first; null when the client gave nothing to match on. */
  suitableUnitIds?: (projectId: string) => string[] | null;
  /** A follow-up: where the project sits against the area the client asked for; null when they asked for none. */
  projectPlace?: (projectId: string) => LocationFit | null;
  /** A follow-up: «Send to client» on the card, from the salesperson's own line (the task keeps the record). */
  sendFrom?: { clientId: string; taskId: string; readOnly: boolean };
}

export interface ProjectUnitsPick {
  /** all_projects id to open on arrival — the form's current project, if any. */
  initialProjectId?: string | null;
  /** Units already chosen for that project. */
  initialUnitIds?: string[];
  /** A sold unit shows but can't be chosen: a follow-up and an appointment, never a visit or an owner's request. */
  soldLocked?: boolean;
  /** The form also stores units (both current callers do). */
  withUnits: boolean;
  onPick: (result: { projectId: string; unitIds: string[] }) => void;
}

const NO_RECORDS: AppRecord[] = [];

/** How many rows render before "show more" — keeps a 1,000-project list cheap on a phone. */
const PAGE = 60;
/** They land a moment after the first paint (lazyModels.PAINT_DEFERRED_MODEL_NAMES). */
const CLIENT_OPTIONS_MODELS = ['client_property_options'];

export default function ProjectsUnitsBrowser({ clientId: clientIdProp, chatWid: chatWidProp, deviceId, chatLine, onClose, pick, compactProjectSummary = false, onInspectUnit, unitCard, suitableUnitIds, projectPlace, sendFrom }: Props) {
  // Pick mode runs with no client and no chat, which hides every send/save action.
  const clientId = pick ? null : clientIdProp;
  const chatWid = pick ? null : chatWidProp;
  // The window covers the thread: the client's last message stays in sight, so the question is not lost.
  const chatMessages = useAppStore((s) => (chatWid ? s.chatMessages[chatWid] : undefined));
  const lastFromClient = useMemo(() => [...(chatMessages ?? [])].reverse().find((m) => m.flow === 'in' && m.kind !== 'reaction' && (!chatLine || messageInLine(m.device_id, chatLine))), [chatMessages, chatLine]);
  const isAr = useAppStore((s) => s.language === 'ar');
  const models = useAppStore((s) => s.models);
  const records = useAppStore((s) => s.records);
  const addToast = useAppStore((s) => s.addToast);
  const L = (ar: string, en: string) => (isAr ? ar : en);

  const projectsModel = useMemo(() => modelByName(models, 'all_projects'), [models]);
  const rawProjects = useMemo(
    () => (projectsModel ? records[projectsModel.id] ?? [] : []),
    [projectsModel, records],
  );
  // Respect the rep's view scope — the browser must never widen what they can see.
  const scopedProjects = useApplyViewScope(projectsModel ?? null, rawProjects);

  // `resolveProjectView` reads the projects themselves plus the cities /
  // districts / developers lookups. Depend on THOSE array identities rather
  // than the whole `records` map: this sheet lives on the chats page, where
  // `records` gets a new identity on every inbound WhatsApp message, and
  // re-resolving ~1,000 projects on each one would visibly jank the list.
  const lookupIds = useMemo(
    () => ({
      cities: modelByName(models, 'cities')?.id ?? '',
      districts: modelByName(models, 'districts')?.id ?? '',
      developers: modelByName(models, 'developers')?.id ?? '',
    }),
    [models],
  );
  const cityRecords = records[lookupIds.cities];
  const districtRecords = records[lookupIds.districts];
  const developerRecords = records[lookupIds.developers];

  const translationVersion = useRecordTranslationVersion();
  const views: ProjectView[] = useMemo(
    () => scopedProjects.map((r) => resolveProjectView({ models, records }, r, { isAr, translate: getEntityFieldText })),
    // translationVersion: re-resolve names/geo once translations hydrate.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scopedProjects, models, isAr, translationVersion, cityRecords, districtRecords, developerRecords],
  );

  // The chat's client, resolved here so the caller only passes an id.
  const clientsModel = useMemo(() => modelByName(models, 'clients') ?? null, [models]);
  const clientRec = useMemo<AppRecord | null>(() => {
    if (!clientId || !clientsModel) return null;
    return (records[clientsModel.id] ?? []).find((r) => r.id === clientId) ?? null;
  }, [clientId, clientsModel, records]);

  // Chat send-context for the units/unit PDFs. Prefer the REAL conversation wid
  // when the sheet was opened from a chat; otherwise (opened from the Client
  // Options popup's "Browse" with no chatWid) derive the conversation from the
  // client's phone so the rep can still SEND, not just download.
  const chatPdf = useMemo<ChatPdfContext | null>(() => {
    if (chatWid) {
      return {
        chatWid,
        clientName: clientRec && clientsModel ? recordTitle(clientsModel, clientRec, isAr) : null,
        clientPhone: clientRec
          ? normalizePhone(String((clientRec.data as Record<string, unknown>).phone_number ?? '')) || null
          : null,
      };
    }
    return chatPdfFromClient(clientRec);
  }, [chatWid, clientRec, clientsModel, isAr]);

  // Recipient for a bulk send: the open conversation when we have its wid, else
  // the linked client (a new conversation is established on the first send).
  // Null → no client context, so bulk send is not offered (browse-only).
  const bulkRecipient = useMemo<BulkRecipientInput | null>(() => {
    const label = clientRec && clientsModel ? recordTitle(clientsModel, clientRec, isAr) : undefined;
    if (chatWid) return { kind: 'chat', chatWid, label };
    if (clientRec && clientsModel) {
      return { kind: 'client', client: recordToPickedClient(clientRec, resolveClientSlugs(clientsModel), isAr) };
    }
    return null;
  }, [chatWid, clientRec, clientsModel, isAr]);
  const toggleBulk = (id: string) =>
    setBulkSel((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });

  // ── filters ───────────────────────────────────────────────────────────────
  // This browser is OUR-projects only — in a chat the rep is always picking
  // something of ours to send the client (no all/targeted scopes).
  const [viewMode, setViewMode] = useState<'list' | 'map'>('list');
  const [search, setSearch] = useState('');
  const [city, setCity] = useState('');
  const [district, setDistrict] = useState('');
  const [unitType, setUnitType] = useState('');
  const [priceMin, setPriceMin] = useState('');
  const [priceMax, setPriceMax] = useState('');
  const [availableOnly, setAvailableOnly] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [limit, setLimit] = useState(PAGE);

  const cities = useMemo(
    () => [...new Set(views.map((v) => v.city).filter((x): x is string => !!x))].sort(),
    [views],
  );
  const districts = useMemo(
    () => [...new Set(views.filter((v) => !city || v.city === city).map((v) => v.district).filter((x): x is string => !!x))].sort(),
    [views, city],
  );
  const unitTypeField = useMemo(() => fieldByCandidates(projectsModel, ['unit_types', 'unit_type']), [projectsModel]);

  // Price bounds for the range slider — spanning every visible project's range.
  const priceBounds = useMemo(() => {
    const all: number[] = [];
    for (const v of views) {
      const r = priceRangeFor(v, projectsModel);
      if (r?.min != null && Number.isFinite(r.min)) all.push(r.min);
      if (r?.max != null && Number.isFinite(r.max)) all.push(r.max);
    }
    return all.length ? { min: Math.min(...all), max: Math.max(...all) } : null;
  }, [views, projectsModel]);

  const filtered = useMemo(() => {
    // Arabic-folded search (أإآ→ا, ة→ه, ى→ي, unified digits) — the SAME folding
    // the rest of the app searches with, so «النرجس» matches «النرجس».
    const q = normalizeForSearch(search.trim());
    const pMin = priceMin ? Number(priceMin) : null;
    const pMax = priceMax ? Number(priceMax) : null;
    const out = views.filter((v) => {
      // Every All Projects project is the company's own (a developer, unlike
      // Wassel's broker split into all/our projects): the whole catalogue shows.
      if (city && v.city !== city) return false;
      if (district && v.district !== district) return false;
      if (unitType && !v.unitTypes.some((u) => u.value === unitType)) return false;
      if (availableOnly && (v.availableUnits ?? 0) <= 0) return false;
      const range = priceRangeFor(v, projectsModel);
      if (pMin !== null && (range?.max ?? Infinity) < pMin) return false;
      if (pMax !== null && (range?.min ?? 0) > pMax) return false;
      if (q) {
        const hay = normalizeForSearch(
          `${v.name ?? ''} ${v.developer ?? ''} ${v.city ?? ''} ${v.district ?? ''} ${v.projectId ?? ''}`,
        );
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    // Sellable stock first, then alphabetical — a rep scanning for something to
    // offer wants projects that still have units at the top.
    return out.sort((a, b) => {
      const d = (b.availableUnits ?? 0) - (a.availableUnits ?? 0);
      if (d !== 0) return d;
      return (a.name ?? '').localeCompare(b.name ?? '', isAr ? 'ar' : 'en');
    });
  }, [views, city, district, unitType, availableOnly, priceMin, priceMax, search, projectsModel, isAr]);

  // Reset paging whenever the result set changes shape.
  useEffect(() => { setLimit(PAGE); }, [search, city, district, unitType, availableOnly, priceMin, priceMax]);

  // ── drill-down ────────────────────────────────────────────────────────────
  // Hold the project ID (not the resolved view) so a live record update — a
  // rollup recomputed after a unit changes — keeps the open panel current.
  const [openId, setOpenId] = useState<string | null>(pick?.initialProjectId ?? null);
  // Pick mode: the units ticked in the OPEN project. Switching project starts
  // over (units belong to one project), except when returning to the form's own.
  const [pickedUnitIds, setPickedUnitIds] = useState<string[]>(pick?.initialUnitIds ?? []);
  const unitsSeedFor = (id: string) => (pick && id === pick.initialProjectId ? pick.initialUnitIds ?? [] : []);
  useEffect(() => {
    if (openId) setPickedUnitIds(unitsSeedFor(openId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId]);
  const openView = useMemo(() => (openId ? views.find((v) => v.id === openId) ?? null : null), [views, openId]);
  // Facts the project's record does not keep (bedrooms, bathrooms) and its area, from its own units open for sale; with
  // none open the card says so, never the facts of units already sold or held.
  const unitsModel = useMemo(() => modelByName(models, 'units'), [models]);
  const scopedUnits = useApplyViewScope(unitsModel ?? null, unitsModel ? records[unitsModel.id] ?? NO_RECORDS : NO_RECORDS);
  const unitsByProject = useMemo(() => {
    const map = new Map<string, AppRecord[]>();
    for (const unit of scopedUnits) { const id = linkedId(unit.data.project_id); if (id) { const list = map.get(id); if (list) list.push(unit); else map.set(id, [unit]); } }
    return map;
  }, [scopedUnits]);
  const factsOf = (v: ProjectView): ProjectCardFacts => {
    const all = unitsByProject.get(v.id) ?? [], from = all.filter(isOpenForSale);
    const range = (field: string): NumericRange | null => {
      const values = from.map((unit) => unit.data[field]).filter((x) => x !== null && x !== undefined && x !== '').map(Number).filter((x) => Number.isFinite(x) && x > 0);
      return values.length ? { min: Math.min(...values), max: Math.max(...values) } : null;
    };
    const types = v.unitTypes.length ? [] : [...new Set([...new Map(from.map((unit) => [String(unit.data.unit_type ?? ''), unit])).values()].map((unit) => resolveUnitView({ models, records }, unit, { isAr, translate: getEntityFieldText }).type).map((type) => type && (isAr ? type.label_ar : type.label_en)).filter((type): type is string => !!type))];
    return { types, price: priceRangeFor(v, projectsModel), area: range('unit_area') ?? v.areaRange, bedrooms: range('bedrooms'), bathrooms: range('bathrooms'), empty: all.length > 0 && !from.length };
  };
  const matchingOf = (id: string): UnitView[] | null => {
    const ids = suitableUnitIds?.(id);
    if (!ids) return null;
    const rows = new Map((unitsByProject.get(id) ?? []).map((unit) => [unit.id, unit]));
    return ids.flatMap((unitId) => { const unit = rows.get(unitId); return unit ? [resolveUnitView({ models, records }, unit, { isAr, translate: getEntityFieldText })] : []; });
  };

  // «Send to client» in a follow-up: the salesperson's line and the projects' saved messages, read once per window.
  const sendClient = sendFrom?.clientId ?? null;
  const [sendCtx, setSendCtx] = useState<SendContext | 'failed' | null>(null);
  const [sendProject, setSendProject] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => {
    if (!sendClient) return;
    let live = true;
    setSendCtx(null);
    (followupPreviewApis.send ?? projectSendApi).context(sendClient).then((ctx) => { if (live) setSendCtx(ctx); }).catch(() => { if (live) setSendCtx('failed'); });
    return () => { live = false; };
  }, [sendClient]);
  const sendOf = (v: ProjectView): ProjectCardSend => {
    // Sending opens over the window, so a full-view map steps back first.
    const go = (then: () => void) => ({ onSend: () => { if (document.fullscreenElement) void document.exitFullscreen(); then(); } });
    if (!sendFrom) return clientRec ? go(() => setSendTarget({ id: v.id, name: v.name ?? '' })) : { onSend: null, reason: L('لا يوجد عميل مرتبط.', 'No client is linked.') };
    if (sendFrom.readOnly) return { onSend: null, reason: L('هذه المهمة للعرض فقط.', 'This task is read-only.') };
    if (!sendCtx) return { onSend: null, reason: L('جارٍ فحص رقم واتساب…', 'Checking your WhatsApp line…') };
    if (sendCtx === 'failed') return { onSend: null, reason: L('تعذّر فحص رقم واتساب. أغلق النافذة وافتحها مرة أخرى.', 'Your WhatsApp line could not be checked. Close this window and open it again.') };
    if (!sendCtx.line?.ready) return { onSend: null, reason: sendCtx.line ? L('رقم واتساب الخاص بك لم يُربط بعد.', 'Your WhatsApp line is not linked yet.') : L('لا يوجد خط واتساب باسمك.', 'No WhatsApp line is yours yet.') };
    const message = sendCtx.projects.find((p) => p.project_id === v.id);
    if (!message || !(message.body_ar || message.body_en)) return { onSend: null, reason: L('لا توجد رسالة محفوظة لهذا المشروع.', 'This project has no saved message.') };
    return go(() => setSendProject({ id: v.id, name: v.name ?? '' }));
  };
  const [mapFocus, setMapFocus] = useState<{ id: string; nonce: number } | null>(null);
  const card = (v: ProjectView, variant: 'list' | 'map') => (
    <ProjectCard key={v.id} v={v} isAr={isAr} variant={variant} facts={factsOf(v)} units={matchingOf(v.id)} unitTotal={unitsByProject.get(v.id)?.length ?? 0} place={projectPlace?.(v.id) ?? null}
      onOpen={() => setOpenId(v.id)}
      onShowOnMap={variant === 'list' && pinAt(v) ? () => { setViewMode('map'); setMapFocus((prev) => ({ id: v.id, nonce: (prev?.nonce ?? 0) + 1 })); } : undefined}
      send={pick && !sendFrom ? undefined : sendOf(v)} />
  );
  const [sendTarget, setSendTarget] = useState<{ id: string; name: string } | null>(null);
  // Bulk send: multi-select several projects and send them to this client in
  // order (text → PDF → pictures per project, one project at a time).
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkSel, setBulkSel] = useState<Set<string>>(new Set());
  const [bulkFlow, setBulkFlow] = useState(false);
  const [addState, setAddState] = useState<'idle' | 'saving' | 'added'>('idle');
  // The client's options land a moment after the first paint: until then the
  // add button shows as busy (it cannot tell "already saved" from "new").
  const optionsPending = useModelsPending(CLIENT_OPTIONS_MODELS);
  // On opening a project, reflect whether it's ALREADY a (non-eliminated) option
  // for this client, so a saved project shows "In options" instead of "Add".
  // Keyed on openId only (not records) so an unrelated inbound message can't
  // clobber the 'saving' state mid-write; addToOptions owns the post-click state.
  useEffect(() => {
    if (!clientId || !openId) { setAddState('idle'); return; }
    const m = modelByName(models, 'client_property_options');
    const rec = m
      ? (records[m.id] ?? []).find(
          (r) => r.data.client_id === clientId && r.data.source_type === 'project' && r.data.source_id === openId,
        )
      : undefined;
    const st = rec ? String(rec.data.status) : null;
    setAddState(st && st !== 'eliminated' ? 'added' : 'idle');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId, optionsPending]);

  // Esc: back to the list from a project, else close the sheet. Ignored while a
  // stacked flow owns the screen (the send flow has its own dismissal).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || sendTarget) return;
      if (openId) setOpenId(null);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openId, sendTarget, onClose]);

  // The window's own focus: into it on opening, round inside it with Tab, and back to the button that opened it. What
  // opens from it (the send window, a unit's details) is drawn outside this element and keeps its own.
  const surfaceRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const [unitPlace, setUnitPlace] = useState<HTMLElement | null>(null);
  // «Choose this unit» on the card ticks it in the list underneath, which keeps the choice.
  const [tick, setTick] = useState<{ id: string; chosen: boolean; nonce: number } | null>(null);
  const choosing = !!pick?.withUnits, soldLocked = !!pick?.soldLocked;
  const unitPlaceValue = useMemo<UnitPlace | null>(() => unitPlace && { element: unitPlace, close: onClose,
    choice: choosing ? { ids: pickedUnitIds, soldLocked, set: (id, chosen) => setTick((last) => ({ id, chosen, nonce: (last?.nonce ?? 0) + 1 })) } : null }, [unitPlace, onClose, choosing, soldLocked, pickedUnitIds]);
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    openerRef.current ??= document.activeElement instanceof HTMLElement ? document.activeElement : null;
    surface.focus({ preventScroll: true });
    const onTab = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || e.defaultPrevented) return;
      const stops = [...surface.querySelectorAll<HTMLElement>('a[href], button, summary, input, select, textarea, [tabindex]')].filter((el) => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden');
      const first = stops[0], last = stops[stops.length - 1], active = document.activeElement;
      if (!first || !last) return;
      if (e.shiftKey && (active === first || active === surface)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    };
    surface.addEventListener('keydown', onTab);
    return () => {
      surface.removeEventListener('keydown', onTab);
      const opener = openerRef.current;
      // Only when the window is really gone, not when React runs the effect again.
      window.setTimeout(() => { if (!surfaceRef.current && opener?.isConnected) opener.focus({ preventScroll: true }); }, 0);
    };
  }, []);

  const addToOptions = async (v: ProjectView) => {
    if (!clientId) return;
    setAddState('saving');
    // Unified path: writes to the client's Client Property Options (same engine
    // as the Project Finder + the unit save), so it shows in the Client Options
    // tab — replacing the old preferred_projects lookup write.
    const res = await saveProjectToClient(clientId, v.raw);
    if (res.outcome === 'created') {
      setAddState('added');
      addToast(L('أُضيف المشروع إلى خيارات العميل', 'Added to the client’s options'), 'success');
    } else if (res.outcome === 'updated') {
      setAddState('added');
      addToast(L('المشروع موجود مسبقاً ضمن خيارات العميل', 'Already in the client’s options'), 'info');
    } else if (res.outcome === 'queued') {
      setAddState('added');
      addToast(L('تعذر الحفظ الآن — سيُعاد الإرسال تلقائياً', 'Saved offline — it will sync automatically'), 'info');
    } else if (res.outcome === 'eliminated_exists') {
      setAddState('idle');
      addToast(L('هذا المشروع مستبعد سابقاً لهذا العميل — أعِد تفعيله من قائمة الخيارات.', 'This project was eliminated for this client — reactivate it from the options list.'), 'error');
    } else {
      // conflict / error — this toast tells the rep what THEIR action did, per the
      // fail-loudly rule: only a version conflict is another user's edit, a refusal says why.
      setAddState('idle');
      addToast(
        res.conflict
          ? saveConflictText(res.conflict, isAr)
          : L('تعذر إضافة المشروع لخيارات العميل', 'Could not add the project to the client’s options'),
        'error',
      );
    }
  };

  const choose = () => { if (pick && openView) pick.onPick({ projectId: openView.id, unitIds: pick.withUnits ? pickedUnitIds : [] }); };
  // On a phone the list's selection bar takes the bottom of the screen: the choose button goes into it.
  const narrow = useNarrowScreen();
  const chooseInBar = narrow && !!pick?.withUnits && pickedUnitIds.length > 0;
  const BackIcon = isAr ? ArrowRight : ArrowLeft;
  const clientMessage = lastFromClient?.body?.trim() || lastFromClient?.media_caption?.trim();

  // Search, list or map, and the filters: in the title's own row on a computer, so the map keeps the height.
  const toolbar = projectsModel && !openView && (
    <div className="order-last w-full space-y-2 md:order-none md:w-auto md:min-w-0 md:flex-1 md:grid md:grid-cols-[minmax(0,1fr)_auto] md:items-center md:gap-3 md:space-y-0">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search size={15} className="absolute top-1/2 inset-s-2.5 -translate-y-1/2 text-charcoal/40" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
                    placeholder={L('ابحث عن مشروع', 'Search projects')}
            aria-label={L('ابحث باسم المشروع أو المطور أو الحي', 'Search by project, developer or district')}
            className="form-input w-full ps-8 text-sm"
          />
        </div>
        <button
          type="button"
          onClick={() => setShowFilters((f) => !f)}
          aria-expanded={showFilters}
          className={`projects-window__round shrink-0 border p-2.5 transition-colors ${
            showFilters ? 'border-copper/40 bg-copper/10 text-copper' : 'border-sand text-charcoal/60 hover:bg-cream'
          }`}
          title={L('عوامل التصفية', 'Filters')}
        >
          <SlidersHorizontal size={16} />
        </button>
      </div>

      <div className="flex items-center gap-1">
        {/* List / Map view toggle — the catalogue is always our projects. */}
        <div className="projects-window__switch inline-flex overflow-hidden rounded-full border border-sand">
          {(['list', 'map'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => { setViewMode(m); if (m === 'map') { setBulkMode(false); setBulkSel(new Set()); } }}
              aria-pressed={viewMode === m}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium transition-colors ${
                viewMode === m ? 'bg-copper text-white' : 'bg-white text-charcoal/60 hover:bg-cream'
              }`}
            >
              {m === 'list' ? <Rows3 size={13} /> : <MapIcon size={13} />}
              {m === 'list' ? L('قائمة', 'List') : L('خريطة', 'Map')}
            </button>
          ))}
        </div>
        <span className="ms-auto text-[11px] text-charcoal/50 md:ms-2">
          {L(`${filtered.length} مشروع`, `${filtered.length} projects`)}
        </span>
        {bulkRecipient && viewMode === 'list' && serviceOn('/api/whatsapp/send-media-batch') && (
          <button
            type="button"
            onClick={() => { setBulkMode((m) => !m); setBulkSel(new Set()); }}
            className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
              bulkMode ? 'bg-copper text-white' : 'bg-cream text-charcoal/70 hover:bg-sand/40'
            }`}
            title={L('تحديد عدة مشاريع للإرسال', 'Select several projects to send')}
          >
            <ListPlus size={13} className="inline -mt-0.5 me-1" />
            {bulkMode ? L('إلغاء التحديد', 'Cancel') : L('إرسال متعدد', 'Bulk send')}
          </button>
        )}
      </div>

      {showFilters && (
        <div className="grid grid-cols-1 items-start gap-2 pt-1 md:col-span-2 md:grid-cols-3">
          {/* Never the browser's own list (Saad, 21 Dec 2026): up to 7 choices as chips, more open the search picker.
              Side by side on a computer, one under the other on a phone. */}
          <div className="min-w-0">
            <SelectField label={L('المدينة', 'City')} value={city} onChange={(next) => { setCity(next); setDistrict(''); }}
              options={[{ value: '', label: L('كل المدن', 'All cities') }, ...cities.map((c) => ({ value: c, label: c }))]} />
          </div>
          <div className="min-w-0">
            <SelectField label={L('الحي', 'District')} value={district} onChange={setDistrict}
              options={[{ value: '', label: L('كل الأحياء', 'All districts') }, ...districts.map((d) => ({ value: d, label: d }))]} />
          </div>
          <div className="min-w-0">
            <SelectField label={L('نوع الوحدة', 'Unit type')} value={unitType} onChange={setUnitType}
              options={[{ value: '', label: L('كل أنواع الوحدات', 'All unit types') },
                ...(unitTypeField?.options ?? []).map((o) => ({ value: o.value, label: isAr ? o.label_ar : o.label_en }))]} />
          </div>
          {priceBounds && priceBounds.max > priceBounds.min ? (
            <div className="px-1 pt-1 md:col-span-3">
              <DualRangeSlider
                className="riyal-label w-full"
                isAr={isAr}
                label={L('السعر (ر.س)', 'Price (SAR)')}
                min={priceBounds.min}
                max={priceBounds.max}
                step={5000}
                low={priceMin ? Number(priceMin) : priceBounds.min}
                high={priceMax ? Number(priceMax) : priceBounds.max}
                format={(n) => Math.round(n).toLocaleString('en-US')}
                onChange={(lo, hi) => {
                  setPriceMin(lo <= priceBounds.min ? '' : String(Math.round(lo)));
                  setPriceMax(hi >= priceBounds.max ? '' : String(Math.round(hi)));
                }}
              />
            </div>
          ) : null}
          <label className="flex items-center gap-2 px-1 text-sm text-charcoal/70 md:col-span-3">
            <input
              type="checkbox"
              checked={availableOnly}
              onChange={(e) => setAvailableOnly(e.target.checked)}
              className="rounded-sm border-sand text-copper focus:ring-copper/30"
            />
            {L('التي بها وحدات متاحة فقط', 'Only projects with available units')}
          </label>
        </div>
      )}
    </div>
  );

  return (
    <div
      className="projects-window fixed inset-0 z-50 flex"
      data-covered={sendProject || sendTarget || bulkFlow ? '' : undefined}
      dir={isAr ? 'rtl' : 'ltr'}
      role="dialog"
      aria-modal="true"
      aria-label={L('تصفح المشاريع والوحدات', 'Browse projects and units')}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label={L('إغلاق', 'Close')}
        className="projects-window__backdrop"
      />

      {/* Full-screen on a phone, the centred window from md up. */}
      <div ref={surfaceRef} tabIndex={-1} className="projects-window__surface">
        <UnitPlaceContext.Provider value={unitPlaceValue}>
        {/* Header */}
        <div className="flex shrink-0 flex-wrap items-center gap-2.5 bg-white px-3 py-2.5 md:gap-4">
          {openView ? (
            <button
              type="button"
              onClick={() => setOpenId(null)}
              className="shrink-0 rounded-full p-2 text-charcoal/60 transition-colors hover:bg-cream hover:text-copper"
              aria-label={L('رجوع للقائمة', 'Back to the list')}
            >
              <BackIcon size={18} />
            </button>
          ) : (
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-copper/10">
              <Building2 size={18} className="text-copper" />
            </div>
          )}
          <div className={`min-w-0 flex-1${openView ? '' : ' md:flex-none'}`}>
            <h2 className="truncate text-base font-bold text-chocolate">
              {openView
                ? (openView.name ?? L('مشروع', 'Project'))
                : pick ? L('اختيار المشروع والوحدات', 'Choose project & units') : L('المشاريع والوحدات', 'Projects & units')}
            </h2>
            <p className="truncate text-[11px] text-charcoal/60">
              {openView
                ? [openView.district, openView.city].filter(Boolean).join(isAr ? '، ' : ', ') || L('موقع غير محدد', 'No location')
                : pick
                  ? L('اختر المشروع ثم الوحدات', 'Pick the project, then its units')
                  : L('تصفّح بدون مغادرة المحادثة', 'Browse without leaving the conversation')}
            </p>
          </div>
          {toolbar}
          {openView && compactProjectSummary && (
            // A new tab on purpose: the task behind the window stays where it is.
            <a href={`/model/all_projects/${openView.id}`} target="_blank" rel="noopener noreferrer"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-sand px-4 py-2 text-xs font-medium text-charcoal/70 transition-colors hover:bg-cream projects-window__round">
              <ExternalLink size={13} aria-hidden="true" />{L('الملف الكامل', 'Full record')}
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-full p-2 text-charcoal/50 transition-colors hover:bg-cream hover:text-charcoal"
            aria-label={L('إغلاق', 'Close')}
          >
            <X size={18} />
          </button>
        </div>
        {clientMessage && (
          <p className="projects-window__message" title={clientMessage}>
            <MessageSquareText aria-hidden="true" />
            <span className="projects-window__message-label">{L('آخر رسالة من العميل:', 'Last message from the client:')}</span>
            <span className="projects-window__message-text" dir="auto">{clientMessage}</span>
          </p>
        )}

        {/* Body */}
        {!projectsModel ? (
          <div className="p-6 text-sm text-charcoal/55">{L('نموذج المشاريع غير محمّل.', 'The projects model is not loaded.')}</div>
        ) : openView ? (
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            <ProjectDetail
              v={openView}
              isAr={isAr}
              model={projectsModel}
              canAct={!!clientRec}
              addState={optionsPending ? 'saving' : addState}
              chatPdf={chatPdf}
              clientId={clientRec ? clientId ?? null : null}
              onSend={() => setSendTarget({ id: openView.id, name: openView.name ?? '' })}
              onAdd={() => void addToOptions(openView)}
              pickUnits={pick?.withUnits ? { initial: unitsSeedFor(openView.id), tick, soldLocked: !!pick.soldLocked, onChange: setPickedUnitIds, choose: narrow ? choose : undefined } : null}
              compact={compactProjectSummary}
              summary={compactProjectSummary ? <ProjectCard v={openView} isAr={isAr} variant="open" facts={factsOf(openView)} place={projectPlace?.(openView.id) ?? null} send={sendFrom ? sendOf(openView) : undefined} /> : null}
              onInspectUnit={onInspectUnit}
              suitableIds={suitableUnitIds ? suitableUnitIds(openView.id) : undefined}
            />
          </div>
        ) : (
          <>
            {/* Results — list or map (same filtered our-projects set). */}
            {viewMode === 'map' ? (
              <div className="min-h-0 flex-1 bg-white p-3 pt-0 md:px-4 md:pb-4">
                <ProjectsMapPanel
                  views={filtered}
                  isAr={isAr}
                  focus={mapFocus}
                  renderCard={(v) => card(v, 'map')}
                />
              </div>
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto p-3">
                {filtered.length === 0 ? (
                  <div className="rounded-2xl border border-sand/40 bg-white p-8 text-center text-sm text-charcoal/50">
                    {L('لا توجد مشاريع مطابقة.', 'No matching projects.')}
                  </div>
                ) : (
                  <>
                    <div className={bulkMode ? 'space-y-2' : 'grid items-stretch gap-3 md:grid-cols-2 lg:grid-cols-3'}>
                      {filtered.slice(0, limit).map((v) => !bulkMode ? card(v, 'list') : (
                        <ProjectRow
                          key={v.id}
                          v={v}
                          isAr={isAr}
                          model={projectsModel}
                          onOpen={() => setOpenId(v.id)}
                          selectable={bulkMode}
                          selected={bulkSel.has(v.id)}
                          onToggleSelect={() => toggleBulk(v.id)}
                        />
                      ))}
                    </div>
                    {filtered.length > limit && (
                      <button
                        type="button"
                        onClick={() => setLimit((n) => n + PAGE)}
                        className="mt-3 w-full rounded-xl border border-sand bg-white py-2 text-sm font-medium text-copper transition-colors hover:bg-cream"
                      >
                        {L(`عرض المزيد (${filtered.length - limit} متبقية)`, `Show more (${filtered.length - limit} left)`)}
                      </button>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Bulk action bar — send the selected projects to this client in order. */}
            {bulkMode && viewMode === 'list' && (
              <div className="flex shrink-0 items-center justify-between gap-2 border-t border-sand/40 bg-white px-3 py-2.5">
                <span className="text-xs text-charcoal/60">
                  {L(`${bulkSel.size} محدد`, `${bulkSel.size} selected`)}
                </span>
                <button
                  type="button"
                  disabled={bulkSel.size === 0}
                  onClick={() => setBulkFlow(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-copper px-3 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-terracotta disabled:opacity-40"
                >
                  <Send size={14} />
                  {L(`إرسال ${bulkSel.size} مشروع`, `Send ${bulkSel.size} project${bulkSel.size === 1 ? '' : 's'}`)}
                </button>
              </div>
            )}
          </>
        )}
        {/* Pick mode: confirm the open project (+ its ticked units) back to the form. */}
        {pick && openView && !chooseInBar && (
          <div className="flex shrink-0 flex-col items-stretch gap-2 border-t border-sand/40 bg-white px-3 py-2.5 md:flex-row md:items-center md:px-6">
            <span className="min-w-0 flex-1 text-xs text-charcoal/60">
              {pick.withUnits
                ? pickedUnitIds.length > 0
                  ? L(`${pickedUnitIds.length} وحدة محددة`, `${pickedUnitIds.length} unit${pickedUnitIds.length === 1 ? '' : 's'} selected`)
                  : L('حدّد الوحدات من الجدول، أو اختر المشروع وحده', 'Tick units in the table, or choose the project alone')
                : openView.name}
            </span>
            <button
              type="button"
              onClick={choose}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full bg-copper px-5 py-2.5 text-sm font-bold text-white transition-colors hover:bg-terracotta"
            >
              <Check size={15} />
              {pick.withUnits && pickedUnitIds.length > 0
                ? L(`اختيار المشروع + ${pickedUnitIds.length} وحدة`, `Choose project + ${pickedUnitIds.length} unit${pickedUnitIds.length === 1 ? '' : 's'}`)
                : L('اختيار هذا المشروع', 'Choose this project')}
            </button>
          </div>
        )}
        {unitCard}
        </UnitPlaceContext.Provider>
        <div ref={setUnitPlace} className="projects-window__unit" />
      </div>

      {/* "WhatsApp this project" — the SAME flow the Project Finder and the
          client-options cards use: reuse the stored chat_templates message or
          generate + approve one, then open the composer for this client. */}
      {sendTarget && clientRec && (
        <ProjectWhatsAppFlow
          isAr={isAr}
          projectId={sendTarget.id}
          projectName={sendTarget.name}
          clientRec={clientRec}
          deviceId={pick ? null : deviceId}
          onClose={() => setSendTarget(null)}
        />
      )}

      {/* «Send to client» from a card in a follow-up: that project, from the salesperson's own line. */}
      <Overlay open={!!sendProject} onClose={() => setSendProject(null)} title={sendProject?.name || L('إرسال المشروع', 'Send the project')} phonePresentation="sheet">
        {sendProject && sendFrom && <SendProjectPanel key={sendProject.id} taskId={sendFrom.taskId} clientId={sendFrom.clientId} isAr={isAr} projectId={sendProject.id} oneProject />}
      </Overlay>

      {/* Bulk send — several selected projects to this client, in order. */}
      {bulkFlow && bulkRecipient && (
        <BulkProjectSendFlow
          isAr={isAr}
          projectIds={filtered.filter((v) => bulkSel.has(v.id)).map((v) => v.id)}
          recipient={bulkRecipient}
          onClose={() => { setBulkFlow(false); setBulkMode(false); setBulkSel(new Set()); }}
        />
      )}
    </div>
  );
}

/**
 * Drop-in header chip that owns the sheet's open state — the whole feature in
 * ONE tag, so mounting it in the conversation header is a single line:
 *
 *     <ProjectsUnitsBrowserButton clientId={clientLinkId} />
 *
 * Styled like the header's other chips (client options / log interaction). Safe
 * on an unlinked chat: `clientId` is optional and the sheet just drops the
 * send / add-to-options actions.
 */
export function ProjectsUnitsBrowserButton({ clientId }: { clientId?: string | null }) {
  const isAr = useAppStore((s) => s.language === 'ar');
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 rounded-full border border-copper/30 bg-copper/5 px-2 py-0.5 font-medium text-copper transition-colors hover:bg-copper/10"
        title={
          isAr
            ? 'تصفح المشاريع والوحدات دون مغادرة المحادثة'
            : 'Browse projects and units without leaving the conversation'
        }
      >
        <Building2 size={12} />
        {isAr ? 'المشاريع والوحدات' : 'Projects & units'}
      </button>
      {open && <ProjectsUnitsBrowser clientId={clientId} onClose={() => setOpen(false)} />}
    </>
  );
}

// ─── helpers ──────────────────────────────────────────────────────────

/**
 * Price to show for a project. Prefers the AVAILABLE-units range (the family a
 * customer can actually buy — see CLAUDE.md "Persisted project rollups"), and
 * falls back to the all-units range only so an internal browser still says
 * something about a fully sold/reserved project. Both are STORED rollups; this
 * never recomputes them.
 */
function priceRangeFor(v: ProjectView, model: AppModel | undefined): NumericRange | null {
  const available = asRange(rollupByKind(model, (v.raw.data ?? {}) as Record<string, unknown>, 'available_price_range'));
  return available ?? v.priceRange;
}

function isAvailablePrice(v: ProjectView, model: AppModel | undefined): boolean {
  return asRange(rollupByKind(model, (v.raw.data ?? {}) as Record<string, unknown>, 'available_price_range')) !== null;
}

/** A finite, non-zero coordinate — 0/0 and blanks mean "no location". */
function asCoord(v: unknown): number | null {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) && n !== 0 ? n : null;
}

/** The record id of the project's city, for the district names on the map. */
const cityIdOf = (v: ProjectView) => { const city = (v.raw.data?.location as Record<string, unknown> | undefined)?.city; return typeof city === 'string' && /^[0-9a-f-]{36}$/i.test(city) ? city : null; };
function pinAt(v: ProjectView): { lat: number; lng: number } | null {
  const data = (v.raw.data ?? {}) as Record<string, unknown>;
  const lat = asCoord(data.latitude), lng = asCoord(data.longitude);
  return lat === null || lng === null ? null : { lat, lng };
}

/** The map: every project with coordinates is a named pin, and the mouse over it opens its card straight above it. */
function ProjectsMapPanel({ views, isAr, focus, renderCard }: {
  views: ProjectView[];
  isAr: boolean;
  focus: { id: string; nonce: number } | null;
  renderCard: (v: ProjectView) => ReactNode;
}) {
  const pins = useMemo<PlacePin[]>(() => views.flatMap((v) => {
    const at = pinAt(v);
    return at ? [{ id: v.id, ...at, name: v.name ?? (isAr ? 'مشروع بلا اسم' : 'Unnamed project') }] : [];
  }), [views, isAr]);
  const cityIds = useMemo(() => [...new Set(views.flatMap((v) => (pinAt(v) ? cityIdOf(v) ?? [] : [])))], [views]);
  const byId = useMemo(() => new Map(views.map((v) => [v.id, v] as const)), [views]);
  return <PlacesMap pins={pins} isAr={isAr} focus={focus} cityIds={cityIds} missing={views.length - pins.length}
    renderCard={(id) => { const v = byId.get(id); return v ? renderCard(v) : null; }} />;
}

/** One compact project row — sized for a 600px sheet and a phone. */
function ProjectRow({
  v, isAr, model, onOpen, selectable = false, selected = false, onToggleSelect,
}: {
  v: ProjectView;
  isAr: boolean;
  model: AppModel | undefined;
  onOpen: () => void;
  /** In bulk mode the row toggles selection instead of opening. */
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: () => void;
}) {
  const L = (ar: string, en: string) => (isAr ? ar : en);
  const img = useSignedImage(v.imageRef);
  const price = formatPriceRange(priceRangeFor(v, model), isAr);
  const place = [v.district, v.city].filter(Boolean).join(isAr ? '، ' : ', ');

  return (
    <button
      type="button"
      onClick={selectable ? onToggleSelect : onOpen}
      aria-pressed={selectable ? selected : undefined}
      className={`flex w-full items-stretch gap-3 overflow-hidden rounded-xl border bg-white p-2 text-start transition-colors ${
        selectable && selected
          ? 'border-copper ring-1 ring-copper/40 bg-copper/5'
          : 'border-sand/50 hover:border-copper/40 hover:bg-cream/50'
      }`}
    >
      {selectable && (
        <span
          className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
            selected ? 'border-copper bg-copper text-white' : 'border-sand bg-white text-transparent'
          }`}
        >
          <Check size={13} />
        </span>
      )}
      <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-linear-to-br from-copper/20 to-terracotta/20">
        {img ? (
          <img src={img} alt="" className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <Building2 size={20} className="text-copper/40" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-sm font-bold text-charcoal">{v.name ?? `#${v.id.slice(0, 8)}`}</span>
          {v.status && <Badge label={isAr ? v.status.label_ar : v.status.label_en} color={v.status.color ?? undefined} />}
        </div>
        <div className="mt-0.5 flex items-center gap-1 text-[11px] text-charcoal/55">
          <MapPin size={11} className="shrink-0" />
          <span className="truncate">{place || L('موقع غير محدد', 'No location')}</span>
        </div>
        {v.developer && <div className="truncate text-[11px] text-charcoal/40">{v.developer}</div>}
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px]">
          <span className="font-semibold text-charcoal">{price ?? L('السعر غير متوفر', 'Price N/A')}</span>
          <span className={(v.availableUnits ?? 0) > 0 ? 'text-emerald-700' : 'text-charcoal/40'}>
            {L(`متاح: ${v.availableUnits ?? 0}`, `Available: ${v.availableUnits ?? 0}`)}
          </span>
        </div>
      </div>
    </button>
  );
}

/** The opened project: facts, rep actions, then the real units inventory. */
function ProjectDetail({
  v, isAr, model, canAct, addState, chatPdf, clientId, onSend, onAdd, pickUnits = null, compact = false, summary = null, onInspectUnit, suitableIds,
}: {
  v: ProjectView;
  isAr: boolean;
  model: AppModel | undefined;
  canAct: boolean;
  addState: 'idle' | 'saving' | 'added';
  chatPdf: ChatPdfContext | null;
  clientId: string | null;
  onSend: () => void;
  onAdd: () => void;
  /** Pick mode: the unit checkboxes are the unit choice. */
  pickUnits?: { initial: string[]; tick: { id: string; chosen: boolean; nonce: number } | null; soldLocked: boolean; onChange: (ids: string[]) => void; choose?: () => void } | null;
  compact?: boolean;
  /** A follow-up: the project's card, above its units. */
  summary?: ReactNode;
  onInspectUnit?: (unit: UnitView) => void;
  suitableIds?: string[] | null;
}) {
  const L = (ar: string, en: string) => (isAr ? ar : en);
  const img = useSignedImage(v.imageRef);
  const price = formatPriceRange(priceRangeFor(v, model), isAr);
  const availablePrice = isAvailablePrice(v, model);
  const area = formatRange(v.areaRange, L('م²', 'm²'));

  // «إرسال الموقع» — the project's map link into this conversation (shared
  // two-tap component; see SendLocationButton). Only when there is a chat.
  const locationLink = useMemo(
    () => resolveProjectLocationLink((v.raw.data ?? {}) as Record<string, unknown>),
    [v.raw.data],
  );

  // Does this project have a payment-plan menu? (The stored rollup of its
  // units' plan cards — same gate as the project page's Payment Plans tab.)
  // «حقيبة المبيعات» (the Sales kit, docs/library.md) — browse the project's photos / videos / PDFs and send the
  // chosen ones into this conversation as media (no message text). Only when
  // there is a conversation to send into.
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [librarySending, setLibrarySending] = useState(false);
  const sendFromLibrary = async (refs: string[]) => {
    if (!chatPdf || refs.length === 0 || librarySending) return;
    setLibrarySending(true);
    try {
      // sendProjectImageMessages owns its job entry + failure toast; close the
      // library only when something actually went out.
      const { sent } = await sendProjectImageMessages(chatPdf.chatWid, refs);
      if (sent > 0) setLibraryOpen(false);
    } finally {
      setLibrarySending(false);
    }
  };

  const hasPaymentPlans = useMemo(() => {
    const menu = (v.raw.data as Record<string, unknown> | undefined)?.payment_plan_schedule;
    return Array.isArray(menu) && menu.length > 0;
  }, [v.raw.data]);

  const paymentPlans = hasPaymentPlans && (
    <div>
      <PaymentPlansTabPane projectId={v.id} chatPdf={chatPdf} />
    </div>
  );

  return (
    <div className="space-y-3">
      {summary}
      {!compact && <div className="overflow-hidden rounded-2xl border border-sand/50 bg-white">
        {img && <img src={img} alt="" className="h-36 w-full object-cover" loading="lazy" />}
        <div className="space-y-2 p-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {v.status && <Badge label={isAr ? v.status.label_ar : v.status.label_en} color={v.status.color ?? undefined} />}
            {v.construction && (
              <Badge label={isAr ? v.construction.label_ar : v.construction.label_en} color={v.construction.color ?? '#B8734F'} />
            )}
            {v.unitTypes.slice(0, 4).map((u) => (
              <span key={u.value} className="rounded-sm border border-sand/50 bg-cream px-1.5 py-0.5 text-[11px] text-charcoal/60">
                {isAr ? u.label_ar : u.label_en}
              </span>
            ))}
          </div>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
            <Fact label={L('السعر', 'Price')} value={price} isAr={isAr}
              hint={price && !availablePrice ? L('لكل الوحدات (لا يوجد متاح)', 'All units (nothing available)') : null} />
            <Fact label={L('المساحة', 'Area')} value={area} isAr={isAr} />
            <Fact label={L('المطور', 'Developer')} value={v.developer} isAr={isAr} />
            <Fact
              label={L('الوحدات', 'Units')}
              value={
                v.unitCount === null
                  ? null
                  : L(
                      `${v.unitCount} (متاح ${v.availableUnits ?? 0} · محجوز ${v.reservedUnits ?? 0} · مباع ${v.soldUnits ?? 0})`,
                      `${v.unitCount} (${v.availableUnits ?? 0} available · ${v.reservedUnits ?? 0} reserved · ${v.soldUnits ?? 0} sold)`,
                    )
              }
              isAr={isAr}
            />
          </dl>

          <div className="flex flex-wrap items-center gap-2 border-t border-sand/40 pt-2">
            {canAct && (
              <>
                <button
                  type="button"
                  onClick={onSend}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-copper px-3 py-1.5 text-xs font-bold text-white transition-colors hover:bg-terracotta"
                >
                  <Send size={13} />
                  {L('إرسال للعميل', 'Send to client')}
                </button>
                <button
                  type="button"
                  onClick={onAdd}
                  disabled={addState !== 'idle'}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-copper/30 bg-copper/5 px-3 py-1.5 text-xs font-medium text-copper transition-colors hover:bg-copper/10 disabled:opacity-60"
                >
                  {addState === 'saving' ? <Loader2 size={13} className="animate-spin" /> : addState === 'added' ? <Check size={13} /> : <ListPlus size={13} />}
                  {addState === 'added' ? L('ضمن الخيارات', 'In options') : L('إضافة لخيارات العميل', 'Add to options')}
                </button>
              </>
            )}
            {chatPdf && serviceOn('/api/whatsapp/send-media-batch') && (
              <button
                type="button"
                onClick={() => setLibraryOpen(true)}
                title={L('تصفح صور وفيديوهات وملفات المشروع وأرسل ما تختاره للعميل', 'Browse the project’s photos, videos and files and send what you pick to the client')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-copper/30 bg-copper/5 px-3 py-1.5 text-xs font-medium text-copper transition-colors hover:bg-copper/10"
              >
                <Images size={13} />
                {L('حقيبة المبيعات', 'Sales kit')}
              </button>
            )}
            {chatPdf && (
              <SendLocationButton
                chatWid={chatPdf.chatWid}
                clientName={chatPdf.clientName}
                link={locationLink}
                message={locationLink ? buildLocationMessage(v.name, locationLink, isAr) : ''}
                isAr={isAr}
                size="xs"
                subjectKey={v.id}
              />
            )}
            {/* NEW TAB on purpose — the conversation must stay exactly where it is. */}
            <a
              href={`/model/all_projects/${v.id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-sand px-3 py-1.5 text-xs font-medium text-charcoal/70 transition-colors hover:bg-cream"
            >
              <ExternalLink size={13} />
              {L('الملف الكامل', 'Full record')}
            </a>
          </div>
        </div>
      </div>}

      {libraryOpen && chatPdf && (
        <ProjectFilePickerModal
          allProjectId={v.id}
          projectName={v.name ?? ''}
          isAr={isAr}
          preselect="none"
          includeVideoLinks
          title={L('حقيبة المبيعات', 'Sales kit')}
          confirmLabel={L('إرسال للعميل', 'Send to client')}
          busy={librarySending}
          onConfirm={(refs) => void sendFromLibrary(refs)}
          onClose={() => { if (!librarySending) setLibraryOpen(false); }}
        />
      )}

      {/* Payment plans — same component as the project page's tab, so the rep
          can send the project's plans (as a PDF or as a text message) without
          leaving the conversation. Shown only when the project actually has a
          plan menu, which is the Postgres rollup of its units' plan cards — the
          same gate ProjectDetailPage uses. In a follow-up they come after the
          units: first whether the project suits the client, then the payment. */}
      {!compact && paymentPlans}

      {/* The project's real inventory — same component as the project page:
          filters, sort, unit drawer, and compare. Its table scrolls
          horizontally inside the sheet on narrow viewports. */}
      <div>
        <h3 className="mb-2 text-sm font-bold text-chocolate">{L('الوحدات', 'Units')}</h3>
        {pickUnits && (
          <p className="mb-2 text-xs text-charcoal/60">{L('حدّد الوحدات بمربع الاختيار بجانب كل وحدة.', 'Tick the box next to each unit you want.')}</p>
        )}
        <UnitsInventory
          key={v.id}
          onOpenUnit={onInspectUnit}
          projectId={v.id}
          projectName={v.name ?? ''}
          isAr={isAr}
          project={v}
          chatPdf={chatPdf}
          clientId={clientId}
          initialSelectedIds={pickUnits?.initial}
          tick={pickUnits?.tick}
          soldLocked={pickUnits?.soldLocked}
          onSelectionChange={pickUnits?.onChange}
          suitableIds={suitableIds}
          windowed
          selectionChoose={pickUnits?.choose ? { label: L('اختيار', 'Choose'), onClick: pickUnits.choose } : undefined}
        />
      </div>
      {compact && paymentPlans}
    </div>
  );
}

function Fact({ label, value, isAr, hint }: { label: string; value: string | null; isAr: boolean; hint?: string | null }) {
  return (
    <div className="min-w-0">
      <dt className="text-charcoal/45">{label}</dt>
      <dd className="truncate font-medium text-charcoal" title={value ?? undefined}>
        {value ?? (isAr ? 'غير متوفر' : 'N/A')}
        {hint && <span className="ms-1 font-normal text-[10px] text-charcoal/40">{hint}</span>}
      </dd>
    </div>
  );
}
