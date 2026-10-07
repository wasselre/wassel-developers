import React from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, Link, Route, Routes, useParams } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { SEED_MODELS } from '@/data/seedModels';
import { installSalesPreviewRpc } from '@/lib/alkhoyoolSales/client';
import { clientSummaryCache } from '@/lib/clientSummary/client';
import FollowUpWorkspacePage from '@/pages/Followups/FollowUpWorkspacePage';
import { BookingFinderContext } from '@/pages/Followups/components/BookingProjectPreferences';
import type { fetchProjectFinder, FinderMatch, FinderResponse } from '@/lib/matching/projectFinder';
import type { AppModel, AppRecord, Profile, User } from '@/types';
import '@/index.css';
import '@/lib/i18n';

if (!import.meta.env.DEV) throw new Error('Booking call preview is development-only.');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const previewModels: AppModel[] = structuredClone(SEED_MODELS);
// Alkhoyool's live appointment lookup uses Our Projects; exercise that mapping.
previewModels.find(m => m.name === 'appointments')!.schema.sections.flatMap(s => s.fields).find(f => f.name === 'project_id')!.lookup_model_id = previewModels.find(m => m.name === 'our_projects')!.id;
const unitSection = previewModels.find(m => m.name === 'units')!.schema.sections[0]!;
unitSection.fields.push({ id: id(710), name: 'floor', label_ar: 'الطابق', label_en: 'Floor', type: 'dropdown', required: false, order: 20, section_id: unitSection.id, width: 'half', show_in_table: true, options: [{ id: id(711), value: 'first', label_ar: 'الأول', label_en: 'First' }, { id: id(712), value: 'second', label_ar: 'الثاني', label_en: 'Second' }] });
const projectSection = previewModels.find(m => m.name === 'all_projects')!.schema.sections[0]!;
projectSection.fields.push({ ...unitSection.fields.find(f => f.name === 'unit_type')!, id: id(713), name: 'unit_types', section_id: projectSection.id });
projectSection.fields.push({ id: id(714), name: 'available_price_range', label_ar: 'سعر المتاح', label_en: 'Available price', type: 'range', required: false, order: 21, section_id: projectSection.id, width: 'half', show_in_table: false, rollup_kind: 'available_price_range' });
for (const [name, n] of [['cities', 720], ['districts', 721]] as const) previewModels.push({ ...SEED_MODELS[0]!, id: id(n), name, schema: { sections: [], section_selector_field_id: null } });
const stamp = new Date().toISOString();
const cacheBriefing = (revision: string) => {
  for (const n of [301, 302, 303]) {
    clientSummaryCache.set(`${id(201)}:${revision}:${id(n)}:ar`, '**نموذج توضيحي**\nالعميل يبحث عن شقة من ٣ إلى ٤ غرف بميزانية من مليون إلى مليون ونصف. الهدف من المكالمة تحديد موعد زيارة مناسب.');
    clientSummaryCache.set(`${id(201)}:${revision}:${id(n)}:en`, '**Synthetic briefing**\nThe client wants a three to four bedroom apartment with a budget of SAR 1–1.5 million. Ask about a suitable time to visit the project.');
  }
};
const model = (name: string) => previewModels.find(m => m.name === name)!;
const records: Record<string, AppRecord[]> = Object.fromEntries(previewModels.map(m => [m.id, []]));
const row = (name: string, n: number, data: Record<string, unknown>) => {
  const record = { id: id(n), model_id: model(name).id, data, version: 1, created_at: stamp, updated_at: stamp } as AppRecord;
  records[record.model_id]!.push(record);
  return record;
};
row('clients', 201, { client_name: 'عبدالله · نموذج', phone_number: '+966500000000', client_owner: id(1), client_stage: 'الاتصال لحجز موعد', client_status: 'مهتم', preferred_unit_type: ['شقة'], preferred_bedrooms: { min: 3, max: 4 }, budget: { min: 1000000, max: 1500000 }, purchase_objective: 'سكن' });
row('followups', 301, { client_id: id(201), client_phone: '+966500000000', sales_rep: id(1), followup_type: ['appointment_booking_call'], followup_status: 'open', scheduled_datetime: stamp, followup_number: 1 });
row('followups', 302, { client_id: id(201), client_phone: '+966500000000', sales_rep: id(1), followup_type: ['same_day_appointment_confirmation'], followup_status: 'open', scheduled_datetime: stamp, followup_number: 1 });
row('followups', 303, { client_id: id(201), client_phone: '+966500000000', sales_rep: id(1), followup_type: ['appointment_booking_call'], followup_status: 'completed', call_result: 'no_answer', actual_datetime: stamp, scheduled_datetime: stamp, followup_number: 1 });
// Independent synthetic catalogue. The fixture transport below models changing
// responses for UI QA; it is not a replacement for the authenticated matcher.
row('cities', 601, { name_ar: 'الرياض', name_en: 'Riyadh', display_name: 'الرياض' });
row('districts', 602, { name_ar: 'حي الشمال · نموذج', name_en: 'North district · Sample', city_id: id(601) });
row('districts', 603, { name_ar: 'حي الشرق · نموذج', name_en: 'East district · Sample', city_id: id(601) });
row('all_projects', 401, { project_name: 'مشروع الشمال · نموذج', preview_zone: 'north', location: { city: id(601), district: id(602) }, unit_types: ['شقة'], construction_status: 'ready', inventory_counts: { total: 2, open: 2, sold: 0, reserved: 0, price_range: { min: 1200000, max: 1400000 }, area_range: { min: 160, max: 190 } } });
row('all_projects', 402, { project_name: 'مشروع الشرق · نموذج', preview_zone: 'east', location: { city: id(601), district: id(603) }, unit_types: ['شقة'], inventory_counts: { total: 2, open: 1, sold: 1, reserved: 0, price_range: { min: 1050000, max: 1100000 }, area_range: { min: 150, max: 155 } } });
row('our_projects', 411, { project: id(401) });
row('our_projects', 412, { project: id(402) });
// The real drawer accepts HTTP URLs or private file IDs, not inline data URLs.
// Serve this fixture through Vite's development source route only.
const planUrl = new URL('/src/dev/booking-unit-plan.svg', window.location.origin).href;
for (const project of records[model('all_projects').id]!) project.data.available_price_range = project.id === id(401) ? { min: 1200000, max: 1400000 } : { min: 1100000, max: 1100000 };
row('units', 501, { project_id: id(401), unit_code: 'N-101', unit_type: 'شقة', unit_status: 'available', bedrooms: 3, bathrooms: 3, floor: 'first', unit_area: 160, total_price: 1200000, unit_plan: planUrl });
row('units', 502, { project_id: id(401), unit_code: 'N-102', unit_type: 'شقة', unit_status: 'available', bedrooms: 4, bathrooms: 4, floor: 'second', unit_area: 190, total_price: 1400000, unit_plan: planUrl });
row('units', 503, { project_id: id(402), unit_code: 'E-201', unit_type: 'شقة', unit_status: 'available', bedrooms: 3, bathrooms: 3, floor: 'first', unit_area: 150, total_price: 1100000, unit_plan: planUrl });
row('units', 504, { project_id: id(402), unit_code: 'E-202', unit_type: 'شقة', unit_status: 'sold', bedrooms: 3, bathrooms: 3, floor: 'second', unit_area: 155, total_price: 1050000, unit_plan: planUrl });
const users = [{ id: id(1), email: 'preview@example.invalid', name_ar: 'معاينة', name_en: 'Preview', profile_id: id(10), role_assignments: [], is_active: true, created_at: stamp, updated_at: stamp }] as User[];
const profiles = [{ id: id(10), label_ar: 'معاينة', label_en: 'Preview', is_admin: true, is_system: false, model_permissions: [], created_at: stamp, updated_at: stamp }] as Profile[];
let lastSave = '';
let failPreferenceSave = false;
let failSuggestions = false;
let failOptionSave = false;
const previewFinder: typeof fetchProjectFinder = async (args, signal) => {
  await new Promise(resolve => setTimeout(resolve, 200));
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (failSuggestions) throw new Error('Synthetic suggestion failure');
  const projects = (records[model('all_projects').id] ?? []).filter(project => !args.requirements.zone || project.data.preview_zone === args.requirements.zone);
  const matches = projects.map((project, index): FinderMatch => ({ project_id: project.id, project_name: String(project.data.project_name), source: 'all_projects', score: 95 - index * 5, match_band: 'strong', match_type: 'exact', group: 'exact_district_matches', distance_km: null, geo_confidence: 'fixture', geo_status: 'verified_match', data_gaps: [], mismatch_warnings: [], facts: {}, score_breakdown: {}, explanation: 'Synthetic fixture match' }));
  return { requirements: args.requirements, groups: { exact_district_matches: matches, nearby_district_matches: [], same_city_matches: [], broader_fallback: [] }, metadata: { total_candidates: projects.length, missing_required_preferences: [], generated_at: stamp } } as FinderResponse;
};
useAppStore.setState({ initialized: true, currentUserId: id(1), language: 'ar', models: previewModels, records, users, profiles,
  saveRecord: async (record, opts) => {
    const st = useAppStore.getState();
    const fresh = (st.records[record.model_id] ?? []).find(r => r.id === record.id);
    if (failPreferenceSave && record.model_id === model('clients').id) {
      throw new Error('Synthetic preference save failure');
    }
    if (failOptionSave && record.model_id === model('client_property_options').id) throw new Error('Synthetic option save failure');
    if (opts?.expectedVersion != null && opts.expectedVersion !== fresh?.version) return { status: 'conflict', kind: 'hard_stop', message: 'Synthetic version conflict' };
    const saved = { ...record, version: (fresh?.version ?? 0) + 1 };
    if (record.model_id === model('clients').id) cacheBriefing(saved.updated_at);
    lastSave = record.model_id === model('clients').id ? 'Preferences saved in memory' : record.model_id === model('client_property_options').id ? 'Property option saved in memory' : record.model_id === model('appointments').id ? 'Appointment saved in memory' : record.model_id === model('visits').id ? 'Visit saved in memory' : `Call result saved in memory: ${String(record.data.call_result)}`;
    const list = st.records[record.model_id] ?? [];
    useAppStore.setState({ records: { ...st.records, [record.model_id]: fresh ? list.map(r => r.id === record.id ? saved : r) : [...list, saved] } });
    return { status: 'saved' };
  },
});
installSalesPreviewRpc(name => {
  if (name === 'alk_sales_settings') return { is_manager: true, agents: [], mappings: [], allocations: [], policy: { hot_lead_minutes: 5, whatsapp_wait_hours: 24, whatsapp_escalation_days: 5, after_visit_attempt_cap: 3, no_show_hours: 6, unknown_project: 'any_available', cancelled_tasks_count: true } };
  throw new Error('No live actions in the booking call preview.');
});
cacheBriefing(stamp);
function Workspace() {
  const { recordId } = useParams();
  return <FollowUpWorkspacePage key={recordId}/>;
}
// Keep route changes consistent with the production page's keyed mounting.
function Preview() {
  const language = useAppStore(s => s.language);
  const records = useAppStore(s => s.records);
  const [fail, setFail] = React.useState(false);
  const [failFinder, setFailFinder] = React.useState(false);
  const [failOptions, setFailOptions] = React.useState(false);
  React.useEffect(() => { document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr'; }, [language]);
  return <HashRouter><div className="flex flex-wrap items-center gap-4 bg-chocolate p-3 text-xs text-white">
    <span>LOCAL PREVIEW · SYNTHETIC DATA · SAVES IN MEMORY</span>
    <button onClick={() => useAppStore.setState({ language: language === 'ar' ? 'en' : 'ar' })}>العربية / English</button>
    <Link to={`/model/followups/${id(301)}`}>Booking call</Link>
    <Link to={`/model/followups/${id(302)}`}>Confirmation call</Link>
    <Link to={`/model/followups/${id(303)}`}>Completed call</Link>
    <label><input type="checkbox" checked={fail} onChange={e => { failPreferenceSave = e.target.checked; setFail(e.target.checked); }}/> Fail preference save</label>
    <label><input type="checkbox" checked={failFinder} onChange={e => { failSuggestions = e.target.checked; setFailFinder(e.target.checked); }}/> Fail suggestions</label>
    <label><input type="checkbox" checked={failOptions} onChange={e => { failOptionSave = e.target.checked; setFailOptions(e.target.checked); }}/> Fail option save</label>
  </div><BookingFinderContext.Provider value={previewFinder}><Routes><Route path="/model/followups/:recordId" element={<Workspace/>}/><Route path="*" element={<div className="p-6">{lastSave || 'Choose Booking call above.'}</div>}/></Routes></BookingFinderContext.Provider>
    <p className="p-4 text-xs text-charcoal/60" aria-live="polite">{lastSave} · Client version: {records[model('clients').id]?.[0]?.version}</p>
    <p className="px-4 pb-4 text-xs text-charcoal/60">Saved options: {(records[model('client_property_options').id] ?? []).map(option => `${option.data.source_type}: ${option.data.source_name}`).join(' · ') || 'none'}</p>
    <p className="px-4 pb-4 text-xs text-charcoal/60">Saved appointments: {(records[model('appointments').id] ?? []).map(appointment => `Project: ${String(appointment.data.project_id ?? 'none')} · Units: ${JSON.stringify(appointment.data.units ?? [])} · Follow-up: ${String(appointment.data.source_followup_id ?? 'none')}`).join(' | ') || 'none'}</p>
    <p className="px-4 pb-4 text-xs text-charcoal/60">Saved visits: {(records[model('visits').id] ?? []).map(visit => `Project: ${String(visit.data.project_id ?? 'none')} · Units: ${JSON.stringify(visit.data.units ?? [])}`).join(' | ') || 'none'}</p>
  </HashRouter>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><Preview/></React.StrictMode>);
