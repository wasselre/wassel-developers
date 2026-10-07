import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { Building2, ExternalLink, Loader2, Sparkles } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useApplyViewScope, usePermission } from '@/hooks/usePermission';
import type { AppRecord } from '@/types';
import { draftToMatchRequirements } from '@/lib/matching/requirements';
import { fetchProjectFinder, type FinderResponse } from '@/lib/matching/projectFinder';
import { bookingProjectMatches } from '@/lib/matching/bookingProjects';
import { matchingUnits } from '@/lib/matching/unitScore';
import { resolveUnitView } from '@/lib/projects/unitView';
import { saveProjectToClient, saveUnitToClient } from '@/lib/matching/saveUnitOption';
import { optionSourceUrl } from '@/lib/matching/clientOptions';

// The development fixture supplies a synthetic transport; production uses the
// existing authenticated finder unchanged.
export const BookingFinderContext = createContext(fetchProjectFinder);
const EMPTY: AppRecord[] = [];
const link = (value: unknown) => String(Array.isArray(value) ? value[0] ?? '' : value ?? '');

export default function BookingProjectPreferences({ client, draft, followupId, readOnly }: {
  client: AppRecord; draft: Record<string, unknown>; followupId: string; readOnly: boolean;
}) {
  const { models, records, language } = useAppStore();
  const isAr = language === 'ar';
  const L = (ar: string, en: string) => isAr ? ar : en;
  const pm = models.find(m => m.name === 'all_projects');
  const um = models.find(m => m.name === 'units');
  const om = models.find(m => m.name === 'our_projects');
  const cm = models.find(m => m.name === 'clients') ?? null;
  const optionsModel = models.find(m => m.name === 'client_property_options');
  const projects = useApplyViewScope(pm, pm ? records[pm.id] ?? EMPTY : EMPTY);
  const units = useApplyViewScope(um, um ? records[um.id] ?? EMPTY : EMPTY);
  const portfolio = useApplyViewScope(om, om ? records[om.id] ?? EMPTY : EMPTY);
  const options = useApplyViewScope(optionsModel, optionsModel ? records[optionsModel.id] ?? EMPTY : EMPTY);
  const canSave = usePermission(optionsModel?.id ?? '', 'create');
  const saved = options.filter(option => option.data.client_id === client.id && !['eliminated', 'not_interested', 'closed'].includes(String(option.data.status))).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const initialUnit = saved.find(option => option.data.source_type === 'unit');
  const initialProject = saved.find(option => option.data.source_type === 'project');
  const [projectId, setProjectId] = useState(() => link(units.find(unit => unit.id === initialUnit?.data.source_id)?.data.project_id) || String(initialProject?.data.source_id ?? ''));
  const [unitId, setUnitId] = useState(() => String(initialUnit?.data.source_id ?? ''));
  const [response, setResponse] = useState<FinderResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const findProjects = useContext(BookingFinderContext);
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
  const hasCriteria = Object.keys(requirements).some(key => key !== 'constraints') || itemsKey !== '[]';
  useEffect(() => {
    setResponse(null);
    setError('');
    setLoading(hasCriteria);
    if (!hasCriteria || readOnly) { setLoading(false); return; }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      findProjects({ requirements, locationItems: JSON.parse(itemsKey), clientId: client.id, followupId, sources: ['our_projects', 'all_projects'], perGroup: 6, minScore: 70, locale: isAr ? 'ar' : 'en' }, controller.signal)
        .then(result => { if (!controller.signal.aborted) setResponse(result); })
        .catch(err => { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : String(err)); })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [requirements, itemsKey, hasCriteria, readOnly, client.id, followupId, isAr, findProjects, retry]);

  const views = useMemo(() => units.map(unit => resolveUnitView({ models, records }, unit, { isAr })), [units, models, records, isAr]);
  const project = projects.find(p => p.id === projectId);
  const unit = views.find(u => u.id === unitId && u.projectId === projectId);
  const projectUnits = views.filter(u => u.projectId === projectId && (u.status?.value === 'available' || u.id === unitId));
  const matching = matchingUnits(projectUnits, requirements);
  const matches = bookingProjectMatches(response, projects, portfolio);
  const suggestions = matches.map(item => ({ ...item, bestUnit: matchingUnits(views.filter(u => u.projectId === item.project.id), requirements)[0] }));
  // A project with an offerable matching unit takes priority over a rollup-only match.
  suggestions.sort((a, b) => Number(!!b.bestUnit) - Number(!!a.bestUnit) || b.match.score - a.match.score);
  const name = (p: AppRecord) => String(p.data.project_name ?? p.id);
  const pickProject = (id: string, selectedUnit = '') => { setProjectId(id); setUnitId(selectedUnit); setSaveMessage(''); };
  const save = async () => {
    if (!project || saving || readOnly || !canSave || (unit && unit.status?.value !== 'available')) return;
    setSaving(true); setSaveMessage('');
    try {
      const results = unit
        ? Object.values(await saveUnitToClient(client.id, unit.raw, 'follow_up')).filter(r => r !== null)
        : [await saveProjectToClient(client.id, project, 'follow_up')];
      const blocked = results.some(r => !r.ok || r.outcome === 'eliminated_exists');
      setSaveMessage(blocked
        ? L('لم تُحفظ كل الخيارات. راجع خيارات العميل؛ قد يكون أحدها مستبعداً أو تعارض الحفظ.', 'Not all choices were saved. Check client options for an eliminated choice or save conflict.')
        : results.some(r => r.outcome === 'queued')
          ? L('محفوظ محلياً — ينتظر المزامنة', 'Saved locally — awaiting sync')
          : L('حُفظ الاختيار في خيارات العميل', 'Selection saved to client options'));
    } catch (err) { setSaveMessage(L('تعذّر حفظ الاختيار: ', 'Could not save selection: ') + String(err)); }
    finally { setSaving(false); }
  };

  return <section className="card space-y-4 p-5" aria-label={L('تفضيلات المشاريع', 'Project preferences')}>
    <h2 className="flex items-center gap-2 text-sm font-bold text-chocolate"><Building2 size={16} className="text-copper"/>{L('تفضيلات المشاريع', 'Project preferences')}</h2>
    {!readOnly && <div className="rounded-xl border border-sand bg-cream/50 p-3" aria-live="polite">
      <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-chocolate"><Sparkles size={14}/>{L('أفضل الخيارات حسب تفضيلات العميل', 'Best options for the client’s preferences')}</p>
      {loading ? <p className="flex items-center gap-2 text-xs text-charcoal/60"><Loader2 size={13} className="animate-spin"/>{L('جارٍ تحديث الاقتراحات…', 'Updating suggestions…')}</p>
        : error ? <p className="text-xs text-charcoal/70">{L('تعذّر تحديث الاقتراحات. يمكنك الاختيار يدوياً.', 'Could not update suggestions. You can select manually.')} <button type="button" onClick={() => setRetry(n => n + 1)} className="font-semibold text-copper underline">{L('إعادة المحاولة', 'Retry')}</button></p>
          : !hasCriteria ? <p className="text-xs text-charcoal/60">{L('أدخل تفضيلات العميل لعرض الاقتراحات.', 'Fill in the client’s preferences to see suggestions.')}</p>
            : suggestions.length === 0 ? <p className="text-xs text-charcoal/60">{L('لم نجد مشروعاً مطابقاً في النتائج الحالية.', 'No matching project in the current results.')}</p>
              : <div className="grid gap-2 sm:grid-cols-3">{suggestions.slice(0, 3).map(({ project: p, match, bestUnit }) => <button type="button" key={p.id} disabled={saving} onClick={() => pickProject(p.id, bestUnit?.id)} className="rounded-lg border border-sand bg-white p-3 text-start transition hover:border-copper">
                <span className="block text-xs font-bold text-chocolate">{name(p)}</span>
                <span className="mt-1 block text-[11px] text-charcoal/65">{match.score}% · {bestUnit ? `${L('الوحدة المقترحة', 'Suggested unit')}: ${bestUnit.code ?? bestUnit.unitNumber ?? bestUnit.id}` : L('لا توجد وحدة متاحة تطابق الطلب بالكامل', 'No available unit fully matches the request')}</span>
                {bestUnit?.totalPrice != null && <span className="mt-1 block text-[11px] text-copper">{bestUnit.totalPrice.toLocaleString(isAr ? 'ar-SA' : 'en-US')} {L('ر.س', 'SAR')}</span>}
              </button>)}</div>}
    </div>}
    <fieldset disabled={readOnly || saving} className="grid min-w-0 gap-4 sm:grid-cols-2">
      <label className="min-w-0 text-xs font-semibold text-charcoal/60"><span className="mb-1.5 block">{L('المشروع', 'Project')}</span><select className="form-input" value={project ? projectId : ''} onChange={e => pickProject(e.target.value)}><option value="">{L('— اختر المشروع —', '— Select a project —')}</option>{projects.map(p => <option key={p.id} value={p.id}>{name(p)}</option>)}</select></label>
      <label className="min-w-0 text-xs font-semibold text-charcoal/60"><span className="mb-1.5 block">{L('الوحدة', 'Unit')}</span><select className="form-input" disabled={!project} value={unit?.id ?? ''} onChange={e => { setUnitId(e.target.value); setSaveMessage(''); }}><option value="">{L('— اختر الوحدة —', '— Select a unit —')}</option>{projectUnits.map(u => <option key={u.id} value={u.id}>{u.code ?? u.unitNumber ?? u.id}{matching.some(m => m.id === u.id) ? L(' · تطابق الطلب', ' · Matches request') : ''}{u.totalPrice != null ? ` · ${u.totalPrice.toLocaleString(isAr ? 'ar-SA' : 'en-US')} ${L('ر.س', 'SAR')}` : ''}</option>)}</select></label>
    </fieldset>
    <div className="flex flex-wrap items-center gap-3 text-xs font-semibold">
      {project && <a className="inline-flex items-center gap-1 text-copper hover:underline" href={optionSourceUrl('project', project.id)} target="_blank" rel="noopener noreferrer"><ExternalLink size={13}/>{L('فتح المشروع', 'Open project')}</a>}
      {unit && <a className="inline-flex items-center gap-1 text-copper hover:underline" href={optionSourceUrl('unit', unit.id)} target="_blank" rel="noopener noreferrer"><ExternalLink size={13}/>{L('فتح الوحدة', 'Open unit')}</a>}
      {!readOnly && <button type="button" disabled={!project || saving || !canSave || (!!unit && unit.status?.value !== 'available')} onClick={() => void save()} className="rounded-lg bg-copper px-4 py-2 text-white transition hover:bg-terracotta disabled:opacity-50">{saving ? L('جارٍ الحفظ…', 'Saving…') : L('حفظ الاختيار', 'Save selection')}</button>}
      <span aria-live="polite" className="text-charcoal/60">{saveMessage}</span>
    </div>
    {unit && unit.status?.value !== 'available' && <p className="text-xs text-charcoal/60">{L('الوحدة المختارة لم تعد متاحة. اختر وحدة أخرى.', 'The selected unit is no longer available. Choose another unit.')}</p>}
  </section>;
}
