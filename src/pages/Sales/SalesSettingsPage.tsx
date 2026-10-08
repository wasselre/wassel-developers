import { useEffect, useState } from 'react';
import { Plus, Save, Trash2, RefreshCw } from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { loadSalesSettings, salesRpc, type SalesSettings } from '@/lib/alkhoyoolSales/client';
import type { SalesAgent } from '@/lib/alkhoyoolSales/routing';
import MaqsamSettings from '@/components/MaqsamSettings';
import WorkspacesSettings from '@/pages/Settings/Workspaces/WorkspacesSettings';
export default function SalesSettingsPage() {
    const { users, models, records, language } = useAppStore();
    const isAr = language === 'ar';
    const [data, setData] = useState<SalesSettings | null>(null);
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState(false);
    const load = () => { setError(''); void loadSalesSettings().then(setData).catch(e => setError(String(e.message))); };
    useEffect(load, []);
    const projects = models.filter(m => m.name === 'all_projects').flatMap(m => records[m.id] ?? []);
    const name = (id: string) => { const r = projects.find(r => r.id === id); return String(r?.data.project_name ?? r?.data.name_ar ?? r?.data.name_en ?? id); };
    const patchAgent = (id: string, patch: Partial<SalesAgent>) => { setSaved(false); setData(d => d ? { ...d, agents: d.agents.map(a => a.user_id === id ? { ...a, ...patch } : a) } : d); };
    const save = async () => { if (!data)
        return; setSaving(true); setError(''); try {
        await salesRpc('alk_sales_settings_save', { p_config: data });
        setSaved(true);
        await loadSalesSettings().then(setData);
    }
    catch (e) {
        setError(e instanceof Error ? e.message : String(e));
    }
    finally {
        setSaving(false);
    } };
    if (!data)
        return <div className="alk-settings"><h2>{isAr ? 'إعدادات المبيعات' : 'Sales settings'}</h2><p role="status" className="alk-notice">{error || (isAr ? 'جارٍ تحميل الإعدادات…' : 'Loading settings…')}</p>{error && <button className="alk-button" onClick={load}><RefreshCw size={16}/>{isAr ? 'إعادة المحاولة' : 'Retry'}</button>}</div>;
    if (!data.is_manager)
        return <p>{isAr ? 'يلزم حساب مدير المبيعات.' : 'Sales manager access required.'}</p>;
    return <div className="alk-settings"><div className="alk-work-heading"><div><p className="alk-eyebrow">{isAr ? 'تنظيم الفريق' : 'TEAM OPERATIONS'}</p><h2>{isAr ? 'التوزيع والطاقة اليومية' : 'Routing & daily capacity'}</h2><p>{isAr ? 'المهام المكتملة تحتسب ضمن اليوم. الحد معيار للتوزيع؛ يستمر العمل عند امتلاء الجميع.' : 'Completed work still counts. Daily limits guide routing; everyone full never stops allocation.'}</p></div><button className="alk-button" disabled={saving} onClick={() => void save()}><Save size={16}/>{saving ? (isAr ? 'جارٍ الحفظ…' : 'Saving…') : (isAr ? 'حفظ الإعدادات' : 'Save settings')}</button></div>
  {error && <p role="alert" className="alk-notice">{error}</p>}{saved && <p role="status">{isAr ? 'تم حفظ الإعدادات.' : 'Settings saved.'}</p>}
  <section className="alk-panel"><h3>{isAr ? 'الفريق' : 'Sales team'}</h3>{data.agents.map(a => <div className="alk-agent-setting" key={a.user_id}><strong>{users.find(u => u.id === a.user_id)?.[isAr ? 'name_ar' : 'name_en'] ?? a.user_id}</strong><span className="alk-muted" style={{ margin: 0 }}>{isAr ? 'الأدوار من مساحة المبيعات' : 'Roles: Sales workspace'}</span><label>{isAr ? 'الحد اليومي' : 'Daily limit'}<input type="number" min="1" max="1000" value={a.daily_limit} onChange={e => patchAgent(a.user_id, { daily_limit: Number(e.target.value) })}/></label><label className="alk-check"><input type="checkbox" checked={a.available} onChange={e => patchAgent(a.user_id, { available: e.target.checked })}/>{isAr ? 'متاح' : 'Available'}</label><button aria-label="Remove membership" onClick={() => setData({ ...data, agents: data.agents.filter(x => x.user_id !== a.user_id) })}><Trash2 size={16}/></button><div className="alk-project-checks">{projects.map(p => <label key={p.id}><input type="checkbox" checked={a.project_ids.includes(p.id)} onChange={e => patchAgent(a.user_id, { project_ids: e.target.checked ? [...a.project_ids, p.id] : a.project_ids.filter(id => id !== p.id) })}/>{name(p.id)}</label>)}{!projects.length && <small>{isAr ? 'أضف مشاريع للمحفظة لتحديد فريق كل مشروع.' : 'Add portfolio projects to configure project teams.'}</small>}</div></div>)}
  <select aria-label="Add sales member" value="" onChange={e => setData({ ...data, agents: [...data.agents, { user_id: e.target.value, role: 'agent', available: true, daily_limit: 40, project_ids: [] }] })}><option value="">{isAr ? '+ إضافة عضو' : '+ Add team member'}</option>{users.filter(u => u.is_active && !data.agents.some(a => a.user_id === u.id)).map(u => <option key={u.id} value={u.id}>{isAr ? u.name_ar : u.name_en}</option>)}</select></section>
  <section className="alk-panel"><h3>{isAr ? 'تحديد اهتمام المشروع' : 'Project interest signals'}</h3><p>{isAr ? 'الاهتمام الذي يسجله العميل صراحة هو الاختيار المعتمد. تعارض إشارات الحملة والنموذج يظهر للمراجعة. تبقى بيانات الحملة الأصلية محفوظة.' : 'Explicit interest is a deliberate choice. Conflicting campaign and form signals require review. Original attribution stays in history.'}</p>{data.mappings.map((m, i) => <div className="alk-mapping" key={i}><select aria-label="Signal source" value={m.signal} onChange={e => setData({ ...data, mappings: data.mappings.map((x, j) => j === i ? { ...x, signal: e.target.value as typeof m.signal } : x) })}>{['form', 'campaign', 'ad'].map(s => <option key={s}>{s}</option>)}</select><input aria-label="Signal identifier" placeholder="Form / campaign / ad ID" value={m.value} onChange={e => setData({ ...data, mappings: data.mappings.map((x, j) => j === i ? { ...x, value: e.target.value } : x) })}/><select aria-label="Mapped project" value={m.project_id} onChange={e => setData({ ...data, mappings: data.mappings.map((x, j) => j === i ? { ...x, project_id: e.target.value } : x) })}><option value="">{isAr ? 'اختر المشروع' : 'Select project'}</option>{projects.map(p => <option key={p.id} value={p.id}>{name(p.id)}</option>)}</select><button aria-label="Remove mapping" onClick={() => setData({ ...data, mappings: data.mappings.filter((_, j) => j !== i) })}><Trash2 size={16}/></button></div>)}<button className="alk-secondary" onClick={() => setData({ ...data, mappings: [...data.mappings, { signal: 'form', value: '', project_id: '' }] })}><Plus size={16}/>{isAr ? 'إضافة قاعدة' : 'Add mapping'}</button></section>
  <section className="alk-panel"><h3>{isAr ? 'التوقيت والاستثناءات' : 'Timing & exceptions'}</h3><div className="alk-policy-grid">{([{ key: 'hot_lead_minutes', en: 'First-contact target (minutes)', ar: 'هدف التواصل الأول (دقائق)', min: 1, max: 120 }, { key: 'whatsapp_wait_hours', en: 'WhatsApp first wait (hours)', ar: 'انتظار واتساب الأول (ساعات)', min: 1, max: 168 }, { key: 'whatsapp_escalation_days', en: 'WhatsApp escalation (days)', ar: 'تصعيد واتساب (أيام)', min: 2, max: 30 }, { key: 'after_visit_attempt_cap', en: 'After-visit no-answer cap', ar: 'حد عدم الرد بعد الزيارة', min: 1, max: 20 }, { key: 'no_show_hours', en: 'No-show grace (hours)', ar: 'مهلة عدم الحضور (ساعات)', min: 1, max: 168 }] as const).map(f => <label key={f.key}>{isAr ? f.ar : f.en}<input type="number" min={f.min} max={f.max} value={data.policy[f.key]} onChange={e => setData({ ...data, policy: { ...data.policy, [f.key]: Number(e.target.value) } })}/></label>)}<label>{isAr ? 'مشروع غير معروف' : 'Unknown project'}<select value={data.policy.unknown_project} onChange={e => setData({ ...data, policy: { ...data.policy, unknown_project: e.target.value as typeof data.policy.unknown_project } })}><option value="any_available">{isAr ? 'أي وكيل متاح' : 'Any available agent'}</option><option value="manager_queue">{isAr ? 'قائمة مراجعة المدير' : 'Manager exception queue'}</option></select></label><label className="alk-check"><input type="checkbox" checked={data.policy.cancelled_tasks_count} onChange={e => setData({ ...data, policy: { ...data.policy, cancelled_tasks_count: e.target.checked } })}/>{isAr ? 'احتساب المهام الملغاة' : 'Cancelled tasks count'}</label></div><p className="alk-muted">{isAr ? 'عند غياب جميع الوكلاء تبقى المهمة بلا تعيين للمراجعة. تغيير موعد مهمة لا يعيد احتسابها؛ يبقى يوم تخصيصها الأصلي.' : 'No available agents leaves visible unassigned work. Rescheduling keeps the original allocation day; updating a task never allocates another slot.'}</p></section>
  <section className="alk-panel"><h3>{isAr ? 'الأدوار والرؤية والفرق' : 'Roles, visibility & teams'}</h3><p>{isAr ? 'من يرى ماذا (الخاص / الفريق / الكل)، والأدوار، والفرق، والطاقة اليومية تُدار في مساحة المبيعات.' : 'Who sees what (own / team / all), roles, teams and daily capacity are managed in the Sales workspace.'}</p><WorkspacesSettings initialKind="sales" /></section>
  <MaqsamSettings />
  </div>;
}
