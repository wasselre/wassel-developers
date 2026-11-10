import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Building2, ExternalLink, Search, ListFilter } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useApplyViewScope, usePermission } from '@/hooks/usePermission';
import { useModelsPending } from '@/lib/bootReadiness';
import type { AppRecord } from '@/types';
import { draftToMatchRequirements } from '@/lib/matching/requirements';
import { hasBookingCriteria, recommendBookingProjects } from '@/lib/matching/bookingRecommendations';
import { savedBookingSelection } from '@/lib/matching/bookingProjects';
import type { ZoneOverride } from '@/lib/matching/bookingGeography';
import { supabase } from '@/lib/supabase';
import { resolveUnitView } from '@/lib/projects/unitView';
import { saveProjectToClient, saveUnitToClient } from '@/lib/matching/saveUnitOption';
import type { SaveOptionResult } from '@/lib/matching/clientOptions';
import ProjectsUnitsBrowser from '@/pages/Chats/components/ProjectsUnitsBrowser';
import ProjectDetailPage from '@/pages/Projects/ProjectDetailPage';
import UnitDrawer from '@/pages/Projects/components/UnitDrawer';
import { resolveProjectView } from '@/lib/projects/projectView';
import Modal from '@/components/ui/Modal';
import { saveRefusalReason } from '@/lib/parties/errors';

const EMPTY: AppRecord[] = [];
/** They land a moment after the first paint (lazyModels.PAINT_DEFERRED_MODEL_NAMES). */
const OPTIONS_MODELS = ['client_property_options'];
// The offline preview supplies synthetic configuration, never synthetic matches.
export const BookingZoneOverridesContext = createContext<ZoneOverride[] | null | undefined>(undefined);
const link = (value: unknown) => String(Array.isArray(value) ? value[0] ?? '' : value ?? '');
export interface BookingProjectSelection { projectId: string | null; unitIds: string[] }

export default function BookingProjectPreferences({ client, draft, readOnly, dismissOverlays = false, showSuggestions = true, onSelectionChange }: {
  client: AppRecord; draft: Record<string, unknown>; followupId: string; readOnly: boolean; dismissOverlays?: boolean;
  /** The best-options box shows only while the client's preferences are open. */
  showSuggestions?: boolean;
  onSelectionChange?: (selection: BookingProjectSelection) => void;
}) {
  const { models, records, language, currentUserId } = useAppStore();
  const isAr = language === 'ar';
  const L = (ar: string, en: string) => isAr ? ar : en;
  const pm = models.find(m => m.name === 'all_projects');
  const um = models.find(m => m.name === 'units');
  const cm = models.find(m => m.name === 'clients') ?? null;
  const optionsModel = models.find(m => m.name === 'client_property_options');
  const projects = useApplyViewScope(pm, pm ? records[pm.id] ?? EMPTY : EMPTY);
  const units = useApplyViewScope(um, um ? records[um.id] ?? EMPTY : EMPTY);
  const cityModel = models.find(m => m.name === 'cities');
  const districtModel = models.find(m => m.name === 'districts');
  const cities = useApplyViewScope(cityModel, cityModel ? records[cityModel.id] ?? EMPTY : EMPTY);
  const districts = useApplyViewScope(districtModel, districtModel ? records[districtModel.id] ?? EMPTY : EMPTY);
  const options = useApplyViewScope(optionsModel, optionsModel ? records[optionsModel.id] ?? EMPTY : EMPTY);
  const canSave = usePermission(optionsModel?.id ?? '', 'create');
  // The client's saved choices seed the selection; they land a moment after
  // the first paint, so the section waits for them instead of starting empty.
  const optionsPending = useModelsPending(OPTIONS_MODELS);
  const saved = useMemo(() => options.filter(option => option.data.client_id === client.id && !['eliminated', 'not_interested', 'closed'].includes(String(option.data.status))).sort((a, b) => b.updated_at.localeCompare(a.updated_at)), [options, client.id]);
  const initialUnit = saved.find(option => option.data.source_type === 'unit');
  const initialProject = saved.find(option => option.data.source_type === 'project');
  const [projectId, setProjectId] = useState(() => link(units.find(unit => unit.id === initialUnit?.data.source_id)?.data.project_id) || String(initialProject?.data.source_id ?? ''));
  const [unitIds, setUnitIds] = useState<string[]>(() => {
    const master = link(units.find(unit => unit.id === initialUnit?.data.source_id)?.data.project_id) || String(initialProject?.data.source_id ?? '');
    return saved.filter(option => option.data.source_type === 'unit' && units.some(unit => unit.id === option.data.source_id && link(unit.data.project_id) === master)).map(option => String(option.data.source_id));
  });
  const manuallySelected = useRef(false);
  useEffect(() => {
    const restored = savedBookingSelection(saved, units, projects, manuallySelected.current);
    if (!restored) return;
    setProjectId(current => current === restored.projectId ? current : restored.projectId);
    setUnitIds(current => JSON.stringify([...current].sort()) === JSON.stringify(restored.unitIds) ? current : restored.unitIds);
  }, [saved, units, projects]);
  const [browserSeed, setBrowserSeed] = useState<{ projectId: string | null; unitIds: string[] } | null>(null);
  const [showProject, setShowProject] = useState(false);
  const [openUnitId, setOpenUnitId] = useState<string | null>(null);
  const [unitSaveMessage, setUnitSaveMessage] = useState('');
  useEffect(() => { setUnitSaveMessage(''); }, [openUnitId]);
  useEffect(() => {
    if (dismissOverlays) { setBrowserSeed(null); setOpenUnitId(null); setShowProject(false); }
  }, [dismissOverlays]);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [zoneData, setZoneData] = useState<{ zone: string; userId: string | null; rows: ZoneOverride[] } | null>(null);
  const providedOverrides = useContext(BookingZoneOverridesContext);
  // Qualification owns a fully seeded draft. Passing no fallback means clearing
  // a field refreshes suggestions immediately, before autosave finishes.
  const requirementsKey = JSON.stringify(draftToMatchRequirements({ clientsModel: cm, prefDraft: draft, savedClientData: null,
    resolveLookupName: (id, target) => {
      const model = models.find(m => m.name === target);
      const row = model ? (records[model.id] ?? []).find(r => r.id === id) : null;
      return row ? String(row.data.display_name ?? row.data.name_ar ?? row.data.name_en ?? '') || null : null;
    },
  }));
  const requirements = useMemo(() => JSON.parse(requirementsKey), [requirementsKey]);
  const itemsKey = JSON.stringify(draft.location_items ?? []);
  const locationKey = JSON.stringify(draft.location ?? {});
  const locationItems = useMemo(() => JSON.parse(itemsKey), [itemsKey]);
  const location = useMemo(() => JSON.parse(locationKey), [locationKey]);
  const hasCriteria = hasBookingCriteria(requirements, location, locationItems);
  useEffect(() => {
    if (providedOverrides !== undefined || !requirements.zone || readOnly || !supabase) return;
    const controller = new AbortController();
    setZoneData(null);
    // Read only independently configured zone membership with the current
    // caller's RLS. No inherited privileged geography RPC or API activation.
    void (async () => {
      try {
        const { data, error } = await supabase!.from('geo_zone_overrides')
          .select('city_id,zone,district_id').eq('zone', requirements.zone).abortSignal(controller.signal);
        if (!controller.signal.aborted) setZoneData(error ? null : { zone: requirements.zone, userId: currentUserId, rows: (data ?? []) as ZoneOverride[] });
      } catch { /* unknown zones stay visibly unverified; basic matching works */ }
    })();
    return () => controller.abort();
  }, [requirements.zone, readOnly, currentUserId, providedOverrides]);
  const overrides = providedOverrides !== undefined ? providedOverrides : zoneData?.zone === requirements.zone && zoneData?.userId === currentUserId ? zoneData.rows : null;

  const views = useMemo(() => units.map(unit => resolveUnitView({ models, records }, unit, { isAr })), [units, models, records, isAr]);
  const project = projects.find(p => p.id === projectId);
  const selectedUnits = views.filter(u => unitIds.includes(u.id) && u.projectId === projectId);
  const selectedUnitIdsKey = JSON.stringify(selectedUnits.map(unit => unit.id));
  useEffect(() => {
    onSelectionChange?.({ projectId: project?.id ?? null, unitIds: JSON.parse(selectedUnitIdsKey) as string[] });
  }, [project?.id, selectedUnitIdsKey, onSelectionChange]);
  const unavailable = selectedUnits.length !== unitIds.length || selectedUnits.some(unit => unit.status?.value !== 'available');
  const openUnit = views.find(unit => unit.id === openUnitId) ?? null;
  const openUnitProject = projects.find(p => p.id === openUnit?.projectId);
  const openUnitProjectView = openUnitProject ? resolveProjectView({ models, records }, openUnitProject, { isAr }) : null;
  const openUnitOption = options.filter(option => option.data.client_id === client.id && option.data.source_type === 'unit' && option.data.source_id === openUnitId).sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
  const suggestions = useMemo(() => recommendBookingProjects({ projects, units: views, requirements, location, locationItems,
    geography: { cities, districts, overrides } }), [projects, views, requirements, location, locationItems, cities, districts, overrides]);
  const name = (p: AppRecord) => String(p.data.project_name ?? p.id);
  const pickProject = (id: string, selectedUnitIds: string[]) => { manuallySelected.current = true; setProjectId(id); setUnitIds(selectedUnitIds); setSaveMessage(''); };
  const save = async () => {
    if (!project || saving || readOnly || !canSave || unavailable) return;
    setSaving(true); setSaveMessage('');
    try {
      const results: SaveOptionResult[] = [];
      // Each unit save also upserts its parent project. Serialize units so the
      // shared project option never receives concurrent versioned writes.
      for (const unit of selectedUnits) {
        const pair = await saveUnitToClient(client.id, unit.raw, 'follow_up');
        results.push(pair.unit);
        if (pair.project) results.push(pair.project);
      }
      if (!selectedUnits.length) results.push(await saveProjectToClient(client.id, project, 'follow_up'));
      const blocked = results.some(r => !r.ok || r.outcome === 'eliminated_exists');
      // A save that did not go through says why; only a version conflict is another user's edit.
      const conflict = results.find(r => r.conflict)?.conflict;
      setSaveMessage(blocked
        ? conflict
          ? L(`لم تُحفظ كل الخيارات: ${saveRefusalReason(conflict, true)}`, `Not all choices were saved: ${saveRefusalReason(conflict, false)}`)
          : L('لم تُحفظ كل الخيارات. راجع خيارات العميل؛ قد يكون أحدها مستبعداً.', 'Not all choices were saved. Check client options for an eliminated choice.')
        : results.some(r => r.outcome === 'queued')
          ? L('محفوظ محلياً — ينتظر المزامنة', 'Saved locally — awaiting sync')
          : L('حُفظ الاختيار في خيارات العميل', 'Selection saved to client options'));
    } catch (err) { setSaveMessage(L('تعذّر حفظ الاختيار: ', 'Could not save selection: ') + String(err)); }
    finally { setSaving(false); }
  };
  const saveInspectedUnit = async () => {
    if (!openUnit || openUnit.status?.value !== 'available' || readOnly || !canSave || saving) return;
    setSaving(true); setUnitSaveMessage('');
    try {
      const pair = await saveUnitToClient(client.id, openUnit.raw, 'follow_up');
      const results = [pair.unit, ...(pair.project ? [pair.project] : [])];
      const conflict = results.find(result => result.conflict)?.conflict;
      setUnitSaveMessage(results.some(result => !result.ok || result.outcome === 'eliminated_exists')
        ? conflict
          ? L(`لم تُحفظ الوحدة ومشروعها بالكامل: ${saveRefusalReason(conflict, true)}`, `The unit and project were not both saved: ${saveRefusalReason(conflict, false)}`)
          : L('لم تُحفظ الوحدة ومشروعها بالكامل. راجع خيارات العميل؛ قد يوجد خيار مستبعد.', 'The unit and project were not both saved. Check client options for an eliminated choice.')
        : results.some(result => result.outcome === 'queued')
          ? L('محفوظ محلياً — ينتظر المزامنة', 'Saved locally — awaiting sync')
          : L('أُضيفت الوحدة ومشروعها إلى خيارات العميل', 'Unit and project added to client options'));
    } catch (error) { setUnitSaveMessage(L('تعذّر حفظ الوحدة: ', 'Could not save unit: ') + String(error)); }
    finally { setSaving(false); }
  };

  if (optionsPending) {
    return <section className="card space-y-4 p-5" aria-label={L('تفضيلات المشاريع', 'Project preferences')}>
      <h2 className="flex items-center gap-2 text-sm font-bold text-chocolate"><Building2 size={16} className="text-copper"/>{L('تفضيلات المشاريع', 'Project preferences')}</h2>
      <p className="text-xs text-charcoal/60" role="status">{L('جارٍ تحميل خيارات العميل…', 'Loading the client’s options…')}</p>
    </section>;
  }

  return <section className="card space-y-4 p-5" aria-label={L('تفضيلات المشاريع', 'Project preferences')}>
    <h2 className="flex items-center gap-2 text-sm font-bold text-chocolate"><Building2 size={16} className="text-copper"/>{L('تفضيلات المشاريع', 'Project preferences')}</h2>
    {!readOnly && showSuggestions && <div className="rounded-xl border border-sand bg-cream/50 p-3" aria-live="polite">
      <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-chocolate"><ListFilter size={14}/>{L('أفضل الخيارات حسب تفضيلات العميل', 'Best options for the client’s preferences')}</p>
      {!hasCriteria ? <p className="text-xs text-charcoal/60">{L('أدخل تفضيلات العميل لعرض الاقتراحات.', 'Fill in the client’s preferences to see suggestions.')}</p>
        : suggestions.length === 0 ? <p className="text-xs text-charcoal/60">{L('لا توجد وحدة متاحة تطابق هذه التفضيلات. عدّل التفضيلات أو تصفح المخزون.', 'No available unit meets these preferences. Adjust the preferences or browse inventory.')}</p>
          : <div className="grid gap-2 sm:grid-cols-3">{suggestions.slice(0, 3).map(({ project: p, bestUnit, matchingUnitCount, locationFit, amenitiesToConfirm }) => <button type="button" key={p.id} disabled={saving} onClick={() => setBrowserSeed({ projectId: p.id, unitIds: [bestUnit.id] })} className="rounded-lg border border-sand bg-white p-3 text-start transition hover:border-copper">
            <span className="block text-xs font-bold text-chocolate">{name(p)}</span>
            <span className="mt-1 block text-[11px] text-charcoal/65">{L('الوحدة المقترحة', 'Suggested unit')}: {bestUnit.code ?? bestUnit.unitNumber ?? bestUnit.id}</span>
            <span className="mt-1 block text-[11px] text-charcoal/65">{bestUnit.bedrooms ?? '—'} {L('غرف', 'bedrooms')} · {bestUnit.area ?? '—'} {L('م²', 'm²')} · {matchingUnitCount} {L('وحدة مناسبة', 'suitable units')}</span>
            {bestUnit.totalPrice != null && <span className="mt-1 block text-[11px] text-copper">{bestUnit.totalPrice.toLocaleString(isAr ? 'ar-SA' : 'en-US')} {L('ر.س', 'SAR')}</span>}
            {locationFit === 'unverified' && <span className="mt-1 block text-[11px] text-charcoal/65">{L('الموقع يحتاج تأكيداً قبل عرضه على العميل', 'Confirm location before offering to the client')}</span>}
            {amenitiesToConfirm.length > 0 && <span className="mt-1 block text-[11px] text-charcoal/65">{L('مميزات تحتاج تأكيداً: ', 'Amenities to confirm: ')}{amenitiesToConfirm.join(isAr ? '، ' : ', ')}</span>}
            <span className="mt-2 block text-[11px] font-semibold text-copper">{L('تصفح المشروع والوحدات', 'Browse project & units')}</span>
          </button>)}</div>}
    </div>}
    <button type="button" disabled={saving} onClick={() => setBrowserSeed({ projectId: null, unitIds: [] })} className="inline-flex items-center gap-2 rounded-xl border border-copper/30 bg-copper/5 px-4 py-3 text-sm font-semibold text-copper transition hover:bg-copper/10 disabled:opacity-50"><Search size={16}/>{L('تصفح المشاريع والوحدات', 'Browse projects & units')}</button>
    {project ? <div className="rounded-xl border border-sand bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><p className="text-[11px] text-charcoal/50">{L('المشروع المختار', 'Selected project')}</p><p className="text-sm font-bold text-chocolate">{name(project)}</p></div>
        {!readOnly && <button type="button" disabled={saving} onClick={() => setBrowserSeed({ projectId, unitIds })} className="text-xs font-semibold text-copper hover:underline">{L('تعديل الاختيار', 'Edit selection')}</button>}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">{selectedUnits.map(unit => <button type="button" key={unit.id} onClick={() => setOpenUnitId(unit.id)} className="rounded-lg border border-sand bg-cream/50 px-3 py-2 text-start text-xs transition hover:border-copper"><span className="block font-bold text-chocolate">{unit.code ?? unit.unitNumber ?? unit.id}</span><span className="mt-1 block text-charcoal/60">{unit.bedrooms ?? '—'} {L('غرف', 'bedrooms')} · {unit.area ?? '—'} {L('م²', 'm²')}</span><span className="mt-1 block text-copper">{L('التفاصيل والمخطط', 'Details & plan')}</span></button>)}</div>
      {!selectedUnits.length && <p className="mt-2 text-xs text-charcoal/50">{L('لم تُحدد وحدة بعد. تصفح وحدات المشروع لاختيار الوحدة المناسبة.', 'No unit selected yet. Browse project units to choose a suitable unit.')}</p>}
    </div> : <p className="text-xs text-charcoal/60">{L('ابحث وصفِّ المشاريع، ثم افتح المشروع لعرض وحداته وتفاصيلها ومخططاتها.', 'Search and filter projects, then open a project to view its units, details and plans.')}</p>}
    <div className="flex flex-wrap items-center gap-3 text-xs font-semibold">
      {project && <button type="button" className="inline-flex items-center gap-1 text-copper hover:underline" onClick={() => setShowProject(true)}><ExternalLink size={13}/>{L('تفاصيل المشروع', 'Project details')}</button>}
      {!readOnly && <button type="button" disabled={!project || saving || !canSave || unavailable} onClick={() => void save()} className="rounded-lg bg-copper px-4 py-2 text-white transition hover:bg-terracotta disabled:opacity-50">{saving ? L('جارٍ الحفظ…', 'Saving…') : L('حفظ الاختيار', 'Save selection')}</button>}
      <span aria-live="polite" className="text-charcoal/60">{saveMessage}</span>
    </div>
    {unavailable && <p className="text-xs text-charcoal/60">{L('إحدى الوحدات المختارة لم تعد متاحة. راجع الاختيار.', 'A selected unit is no longer available. Review the selection.')}</p>}
    {browserSeed && <ProjectsUnitsBrowser compactProjectSummary onInspectUnit={unit => setOpenUnitId(unit.id)} onClose={() => setBrowserSeed(null)} pick={readOnly ? undefined : {
      initialProjectId: browserSeed.projectId, initialUnitIds: browserSeed.unitIds, withUnits: true,
      onPick: ({ projectId: id, unitIds: ids }) => { if (!readOnly) pickProject(id, ids); setBrowserSeed(null); },
    }}/>}
    {showProject && project && <Modal open onClose={() => setShowProject(false)} title={L('تفاصيل المشروع', 'Project details')} maxWidth="max-w-6xl"><ProjectDetailPage recordId={project.id} modelName="all_projects" onClose={() => setShowProject(false)}/></Modal>}
    {openUnit && <UnitDrawer taskView unit={openUnit} isAr={isAr} project={openUnitProjectView} projectName={openUnitProjectView?.name ?? undefined}
      onSaveToClient={!readOnly && canSave && openUnit.status?.value === 'available' ? () => void saveInspectedUnit() : undefined}
      saveOptionState={saving ? 'saving' : openUnitOption?.data.status === 'eliminated' ? 'eliminated' : openUnitOption ? 'saved' : 'idle'}
      saveOptionMessage={unitSaveMessage || (!readOnly && openUnit.status?.value !== 'available' ? L('الوحدة غير متاحة؛ لا يمكن إضافتها إلى خيارات العميل.', 'Unit is unavailable; it cannot be added to client options.') : undefined)}
      onClose={() => setOpenUnitId(null)}/>}
  </section>;
}
