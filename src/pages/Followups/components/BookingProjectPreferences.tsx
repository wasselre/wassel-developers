import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Building2, ExternalLink, Search, ListFilter, Save } from 'lucide-react';
import { Button } from '@/components/ui/standard/Button';
import { money } from '@/components/ui/standard/format';
import { LoadingShapes } from '@/components/ui/standard/States';
import { Num } from '@/components/ui/standard/Num';
import { FuCard, FuNotice } from '../standard';
import { useAppStore } from '@/stores/appStore';
import { useApplyViewScope, usePermission } from '@/hooks/usePermission';
import { useModelsPending } from '@/lib/bootReadiness';
import type { AppRecord } from '@/types';
import { draftToMatchRequirements } from '@/lib/matching/requirements';
import { bookingUnitFits, hasBookingCriteria, hasPlaceCriteria, hasUnitCriteria, recommendBookingProjects } from '@/lib/matching/bookingRecommendations';
import { savedBookingSelection } from '@/lib/matching/bookingProjects';
import { bookingLocationFit, type ZoneOverride } from '@/lib/matching/bookingGeography';
import { supabase } from '@/lib/supabase';
import { resolveUnitView } from '@/lib/projects/unitView';
import { saveProjectToClient, saveUnitToClient } from '@/lib/matching/saveUnitOption';
import type { SaveOptionResult } from '@/lib/matching/clientOptions';
import { soldSentence } from '@/lib/projects/soldUnits';
import { UnitName } from '@/components/projects/UnitName';
import { unitsSoldNow } from '@/lib/projects/soldCheck';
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

export default function BookingProjectPreferences({ client, draft, followupId, readOnly, dismissOverlays = false, showSuggestions = true, onSelectionChange }: {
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
  const [saveFailed, setSaveFailed] = useState(false);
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
  const soldChosen = selectedUnits.filter((unit) => unit.status?.value === 'sold').map((unit) => unit.title);
  const unavailable = selectedUnits.length !== unitIds.length || selectedUnits.some(unit => unit.status?.value !== 'available');
  const openUnit = views.find(unit => unit.id === openUnitId) ?? null;
  const openUnitProject = projects.find(p => p.id === openUnit?.projectId);
  const openUnitProjectView = openUnitProject ? resolveProjectView({ models, records }, openUnitProject, { isAr }) : null;
  const openUnitOption = options.filter(option => option.data.client_id === client.id && option.data.source_type === 'unit' && option.data.source_id === openUnitId).sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
  const suggestions = useMemo(() => recommendBookingProjects({ projects, units: views, requirements, location, locationItems,
    geography: { cities, districts, overrides } }), [projects, views, requirements, location, locationItems, cities, districts, overrides]);
  // The same test as the suggestions above, for the project that is open in the browser.
  const suitableUnitIds = useMemo(() => (id: string): string[] | null => {
    const opened = projects.find(p => p.id === id);
    return !hasUnitCriteria(requirements) ? null : opened ? bookingUnitFits(opened, views.filter(u => u.projectId === id), requirements).map(fit => fit.unit.id) : [];
  }, [projects, views, requirements]);
  const projectPlace = useMemo(() => (id: string) => {
    const opened = projects.find(p => p.id === id);
    return opened && hasPlaceCriteria(requirements, location, locationItems) ? bookingLocationFit(opened, requirements, location, locationItems, { cities, districts, overrides }) : null;
  }, [projects, requirements, location, locationItems, cities, districts, overrides]);
  const name = (p: AppRecord) => String(p.data.project_name ?? p.id);
  const pickProject = (id: string, selectedUnitIds: string[]) => { manuallySelected.current = true; setProjectId(id); setUnitIds(selectedUnitIds); setSaveMessage(''); };
  const save = async () => {
    if (!project || saving || readOnly || !canSave || unavailable) return;
    setSaving(true); setSaveMessage(''); setSaveFailed(false);
    try {
      const sold = await unitsSoldNow(selectedUnits.map((unit) => unit.id));
      if (sold.length) {
        // They leave the choice and nothing is saved: the person reads which, then presses again.
        manuallySelected.current = true;
        setUnitIds((current) => current.filter((id) => !sold.some((unit) => unit.id === id)));
        setSaveFailed(true);
        setSaveMessage(soldSentence(sold.map((unit) => unit.label), isAr, true));
        return;
      }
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
      setSaveFailed(blocked);
      setSaveMessage(blocked
        ? conflict
          ? L(`لم تُحفظ كل الخيارات: ${saveRefusalReason(conflict, true)}`, `Not all choices were saved: ${saveRefusalReason(conflict, false)}`)
          : L('لم تُحفظ كل الخيارات. راجع خيارات العميل؛ قد يكون أحدها مستبعداً.', 'Not all choices were saved. Check client options for an eliminated choice.')
        : results.some(r => r.outcome === 'queued')
          ? L('محفوظ محلياً — ينتظر المزامنة', 'Saved locally — awaiting sync')
          : L('حُفظ الاختيار في خيارات العميل', 'Selection saved to client options'));
    } catch (err) { setSaveFailed(true); setSaveMessage(L('تعذّر حفظ الاختيار: ', 'Could not save selection: ') + String(err)); }
    finally { setSaving(false); }
  };
  const saveInspectedUnit = async () => {
    if (!openUnit || openUnit.status?.value !== 'available' || readOnly || !canSave || saving) return;
    setSaving(true); setUnitSaveMessage('');
    try {
      if ((await unitsSoldNow([openUnit.id])).length) return; // the card now says it is sold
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

  const title = L('تفضيلات المشاريع', 'Project preferences');
  if (optionsPending) {
    return <FuCard title={title} icon={<Building2 />} label={title}>
      <LoadingShapes variant="cards" rows={1} label={L('جارٍ تحميل خيارات العميل…', 'Loading the client’s options…')} />
    </FuCard>;
  }
  const lang = isAr ? 'ar' : 'en';
  const saveReason = readOnly ? undefined
    : !project ? L('اختر مشروعاً أولاً من «تصفح المشاريع والوحدات».', 'Choose a project first with «Browse projects & units».')
      : !canSave ? L('تحتاج صلاحية إضافة خيارات العميل.', 'You need permission to add client options.')
        : soldChosen.length ? soldSentence(soldChosen, isAr, false)
        : unavailable ? L('إحدى الوحدات المختارة لم تعد متاحة. راجع الاختيار.', 'A selected unit is no longer available. Review the selection.')
          : undefined;

  const unitCard = openUnit && <UnitDrawer taskView unit={openUnit} isAr={isAr} project={openUnitProjectView} projectName={openUnitProjectView?.name ?? undefined}
      onSaveToClient={!readOnly && canSave && openUnit.status?.value === 'available' ? () => void saveInspectedUnit() : undefined}
      saveOptionState={saving ? 'saving' : openUnitOption?.data.status === 'eliminated' ? 'eliminated' : openUnitOption ? 'saved' : 'idle'}
      saveOptionMessage={unitSaveMessage || (!readOnly && openUnit.status?.value !== 'available' ? L('الوحدة غير متاحة؛ لا يمكن إضافتها إلى خيارات العميل.', 'Unit is unavailable; it cannot be added to client options.') : undefined)}
      onClose={() => setOpenUnitId(null)}/>;
  return <FuCard title={title} icon={<Building2 />} label={title} className="fu-booking">
    {!readOnly && showSuggestions && <div className="fu-quote fu-stack" aria-live="polite">
      <h3 className="fu-row"><span className="fu-icon" aria-hidden="true"><ListFilter /></span>{L('أفضل الخيارات حسب تفضيلات العميل', 'Best options for the client’s preferences')}</h3>
      {!hasCriteria ? <p className="fu-text">{L('أدخل تفضيلات العميل لعرض الاقتراحات.', 'Fill in the client’s preferences to see suggestions.')}</p>
        : suggestions.length === 0 ? <p className="fu-text">{L('لا توجد وحدة متاحة تطابق هذه التفضيلات. عدّل التفضيلات أو تصفح المخزون.', 'No available unit meets these preferences. Adjust the preferences or browse inventory.')}</p>
          : <div className="fu-suggestion__grid">{suggestions.slice(0, 3).map(({ project: p, bestUnit, matchingUnitCount, locationFit, amenitiesToConfirm }) => <button type="button" key={p.id} disabled={saving} onClick={() => setBrowserSeed({ projectId: p.id, unitIds: [bestUnit.id] })} className="fu-suggestion">
            <strong>{name(p)}</strong>
            <span>{L('الوحدة المقترحة', 'Suggested unit')}: <UnitName text={bestUnit.title} /></span>
            <span><Num>{bestUnit.bedrooms ?? '—'}</Num> {L('غرف', 'bedrooms')} · <Num>{bestUnit.area ?? '—'}</Num> {L('م²', 'm²')} · <Num>{matchingUnitCount}</Num> {L('وحدة مناسبة', 'suitable units')}</span>
            {bestUnit.totalPrice != null && <span className="fu-strong"><Num>{money(bestUnit.totalPrice, lang)}</Num></span>}
            {locationFit === 'unverified' && <span>{L('الموقع يحتاج تأكيداً قبل عرضه على العميل', 'Confirm location before offering to the client')}</span>}
            {amenitiesToConfirm.length > 0 && <span>{L('مميزات تحتاج تأكيداً: ', 'Amenities to confirm: ')}{amenitiesToConfirm.join(isAr ? '، ' : ', ')}</span>}
            <span className="fu-strong">{L('تصفح المشروع والوحدات', 'Browse project & units')}</span>
          </button>)}</div>}
    </div>}
    <div><Button tone="secondary" icon={<Search aria-hidden="true" />} disabled={saving} onClick={() => setBrowserSeed({ projectId: null, unitIds: [] })}>{L('تصفح المشاريع والوحدات', 'Browse projects & units')}</Button></div>
    {project ? <div className="fu-quote fu-stack">
      <div className="fu-row fu-row--between">
        <div><p className="fu-meta">{L('المشروع المختار', 'Selected project')}</p><p className="fu-text fu-strong">{name(project)}</p></div>
        {!readOnly && <Button tone="quiet" disabled={saving} onClick={() => setBrowserSeed({ projectId, unitIds })}>{L('تعديل الاختيار', 'Edit selection')}</Button>}
      </div>
      {selectedUnits.length > 0 && <div className="fu-suggestion__grid">{selectedUnits.map(unit => <button type="button" key={unit.id} onClick={() => setOpenUnitId(unit.id)} className="fu-suggestion">
        <strong><UnitName text={unit.title} /></strong>
        {unit.developerLine && <span><UnitName text={unit.developerLine} /></span>}
        <span><Num>{unit.bedrooms ?? '—'}</Num> {L('غرف', 'bedrooms')} · <Num>{unit.area ?? '—'}</Num> {L('م²', 'm²')}</span>
        <span className="fu-strong">{L('التفاصيل والمخطط', 'Details & plan')}</span>
      </button>)}</div>}
      {!selectedUnits.length && <p className="fu-hint">{L('لم تُحدد وحدة بعد. تصفح وحدات المشروع لاختيار الوحدة المناسبة.', 'No unit selected yet. Browse project units to choose a suitable unit.')}</p>}
    </div> : <p className="fu-text">{L('ابحث وصفِّ المشاريع، ثم افتح المشروع لعرض وحداته وتفاصيلها ومخططاتها.', 'Search and filter projects, then open a project to view its units, details and plans.')}</p>}
    <div className="fu-row">
      {project && <Button tone="quiet" icon={<ExternalLink aria-hidden="true" />} onClick={() => setShowProject(true)}>{L('تفاصيل المشروع', 'Project details')}</Button>}
      {!readOnly && <Button tone="secondary" icon={<Save aria-hidden="true" />} busy={saving} disabledReason={saveReason} onClick={() => void save()}>{L('حفظ الاختيار', 'Save selection')}</Button>}
    </div>
    {readOnly && unavailable && <p className="fu-hint">{L('إحدى الوحدات المختارة لم تعد متاحة. راجع الاختيار.', 'A selected unit is no longer available. Review the selection.')}</p>}
    {saveMessage && <FuNotice tone={saveFailed ? 'danger' : 'plain'} role={saveFailed ? 'alert' : 'status'}>{saveMessage}</FuNotice>}
    {browserSeed && <ProjectsUnitsBrowser compactProjectSummary unitCard={unitCard} suitableUnitIds={suitableUnitIds} projectPlace={projectPlace} sendFrom={{ clientId: client.id, taskId: followupId, readOnly }} onInspectUnit={unit => setOpenUnitId(unit.id)} onClose={() => setBrowserSeed(null)} pick={readOnly ? undefined : {
      initialProjectId: browserSeed.projectId, initialUnitIds: browserSeed.unitIds, withUnits: true, soldLocked: true,
      onPick: ({ projectId: id, unitIds: ids }) => { if (!readOnly) pickProject(id, ids); setBrowserSeed(null); },
    }}/>}
    {/* The project page needs more room than the 440 px standard Overlay (PARITY D2, an orchestrator decision). */}
    {showProject && project && <Modal open onClose={() => setShowProject(false)} title={L('تفاصيل المشروع', 'Project details')} maxWidth="max-w-6xl"><ProjectDetailPage recordId={project.id} modelName="all_projects" onClose={() => setShowProject(false)}/></Modal>}
    {!browserSeed && unitCard}
  </FuCard>;
}
