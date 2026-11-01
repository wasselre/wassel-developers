import { useCollectionPagination } from '@/lib/records/useCollectionPagination';
import CollectionPager from '@/components/ui/CollectionPager';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '@/lib/supabase';
import { preferenceReviewLines } from '@/lib/whatsappAgent/preferenceReview';
import type { AgentPolicy } from '@/lib/whatsappAgent/types';
import Button from '@/components/ui/Button';
import agentConfig from '../../../config/whatsapp-agent.json';
import { Bot, BookOpen, MessagesSquare, PauseCircle, ShieldCheck } from 'lucide-react';
import { AssistantForm, TryPanel, draftProblem } from './AssistantForm';
import { DEFAULT_ASSISTANT_SETTINGS, readAssistantSettings } from '@/lib/whatsappAgent/settings';
import { EMPTY_COMPANY_PROFILE, companyDisplayName, type PublicCompanyProfile } from '@/lib/companyProfile/format';
import type { TryApi } from '@/lib/whatsappAgent/client';
export interface ProjectDraft {
    id: string;
    name: string;
    enabled: boolean;
    knowledge: Record<string, unknown>;
    assets?: Array<{
        id: string;
        name: string;
    }>;
}
export interface AgentSettings {
    policy: AgentPolicy;
    projects: ProjectDraft[];
    company: PublicCompanyProfile;
    people: Array<{ id: string; name_ar: string; name_en: string }>;
    line_ready: boolean;
    can_manage: boolean;
    can_try: boolean;
}
export interface AgentFeed {
    review: Array<{
        id: string;
        kind: string;
        client_id: string;
        payload: Record<string, unknown>;
        status: string;
        answer?: string;
    }>;
    conversations: Array<{
        session: string;
        chat_wid: string;
        client_id: string;
        status: string;
        turns: number;
    }>;
    deliveries: Array<{
        id: string;
        client_id: string;
        status: string;
        reconcile_error?: string;
    }>;
    jobs: Array<{
        id: string;
        client_id?: string;
        status: string;
    }>;
}
export const emptyAgentFeed: AgentFeed = { review: [], conversations: [], deliveries: [], jobs: [] };
const initial: AgentSettings = { policy: { ...DEFAULT_ASSISTANT_SETTINGS, mode: 'off', test_phones: [], schedule_mode: 'outside_hours', work_days: [7, 1, 2, 3, 4], start_hour: 9, end_hour: 18, max_turns: 20, version: 1, runtime_enabled: true }, projects: [], company: EMPTY_COMPANY_PROFILE, people: [], line_ready: false, can_manage: false, can_try: false };
async function call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    if (!supabase)
        throw new Error('not_configured');
    const { data, error } = await supabase.rpc(name, args);
    if (error)
        throw new Error(error.message);
    return data as T;
}
export function AgentSettingsView({ settings, feed, ar, busy = false, error, notice, onSave, onReview, onControl, onRefresh, onResolve, tryRunner }: {
    settings: AgentSettings;
    feed: AgentFeed;
    ar: boolean;
    busy?: boolean;
    error?: string;
    notice?: string;
    onSave: (value: AgentSettings) => Promise<void>;
    onReview: (id: string, action: string, answer?: string) => Promise<void>;
    onControl: (session: string, chat: string, action: string) => Promise<void>;
    onRefresh: () => void;
    onResolve?: (id: string, note: string) => Promise<void>;
    tryRunner?: TryApi;
}) {
    const [draft, setDraft] = useState(settings);
    const [selected, setSelected] = useState(settings.projects[0]?.id ?? '');
    const [resolutionNotes, setResolutionNotes] = useState<Record<string, string>>({});
    const reviewPage = useCollectionPagination(feed.review, String(ar));
    const conversationsPage = useCollectionPagination(feed.conversations, String(ar));
    const deliveriesPage = useCollectionPagination(feed.deliveries, String(ar));
    const jobsPage = useCollectionPagination(feed.jobs, String(ar));
    const [answers, setAnswers] = useState<Record<string, string>>({});
    useEffect(() => { setDraft(settings); setSelected(current => settings.projects.some(p => p.id === current) ? current : settings.projects[0]?.id ?? ''); }, [settings]);
    const t = (en: string, arabic: string) => ar ? arabic : en;
    const policy = draft.policy;
    const project = draft.projects.find(p => p.id === selected);
    const setPolicy = (patch: Partial<AgentPolicy>) => setDraft(d => ({ ...d, policy: { ...d.policy, ...patch } }));
    const canManage = settings.can_manage;
    const changeProject = (patch: Partial<ProjectDraft>) => setDraft(d => ({ ...d, projects: d.projects.map(p => p.id === selected ? { ...p, ...patch } : p) }));
    const knowledge = (key: string, value: unknown) => project && changeProject({ knowledge: { ...project.knowledge, [key]: value } });
    const active = draft.projects.filter(p => p.enabled).length;
    const label = (en: string, arabic: string) => t(en, arabic);
    const activated = agentConfig.enabled && agentConfig.sendingEnabled;
    const problem = draftProblem(policy, t);
    const dirty = JSON.stringify(draft) !== JSON.stringify(settings);
    return <section dir={ar ? 'rtl' : 'ltr'} className="max-w-6xl mx-auto space-y-5" aria-label={label('WhatsApp agent', 'مساعد واتساب')}>
  <header className="rounded-2xl p-6 text-white" style={{ background: '#6B4226' }}><div className="flex items-center gap-3 mb-3"><Bot size={24}/><h1 className="text-xl font-bold">{t('WhatsApp assistant', 'مساعد واتساب')}</h1><span className="ms-auto rounded-full px-3 py-1 text-xs" style={{ background: '#A9A0C5', color: '#2f2448' }}>{activated ? t('Activated', 'مفعّل') : t('Not activated', 'غير مفعّل')}</span></div><p className="text-sm opacity-90 max-w-3xl">{t('Answers from approved company projects, remembers client needs, and brings the team in when facts or decisions need a person.', 'يجيب من مشاريع الشركة المعتمدة، ويتذكر احتياج العميل، ويرجع للفريق عند الحاجة إلى معلومة أو قرار.')}</p></header>
  <div role="status" className="rounded-xl border px-4 py-3 text-sm bg-white space-y-1" style={{ borderColor: '#E8D9C0' }}><p>{t('What must be true before a customer gets a reply:', 'ما يلزم قبل أن يصل رد لعميل:')}</p><ul className="list-disc ps-5 text-xs space-y-0.5"><li>{t(`Mode: ${policy.mode === 'off' ? 'off' : policy.mode === 'test' ? 'test numbers only' : 'on'}`, `الوضع: ${policy.mode === 'off' ? 'متوقف' : policy.mode === 'test' ? 'أرقام الاختبار فقط' : 'يعمل'}`)}</li><li>{settings.line_ready ? t('A paired sales line: ready', 'خط مبيعات مربوط: جاهز') : t('A paired sales line: not ready', 'خط مبيعات مربوط: غير جاهز')}</li><li>{active ? t('An approved project: ready', 'مشروع معتمد: جاهز') : t('An approved project: none yet', 'مشروع معتمد: لا يوجد بعد')}</li><li>{agentConfig.providerEnabled ? t('The AI model: connected', 'نموذج الذكاء الاصطناعي: موصول') : t('The AI model: not connected for this company', 'نموذج الذكاء الاصطناعي: غير موصول لهذه الشركة')}</li><li>{activated ? t('Replies and sending: activated', 'الردود والإرسال: مفعّلة') : t('Replies and sending: awaiting activation. Saving here sends nothing.', 'الردود والإرسال: بانتظار التفعيل. الحفظ هنا لا يرسل شيئاً.')}</li></ul></div>
  {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}{notice && <p role="status" className="text-sm text-copper">{notice}</p>}
  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
   {[{ icon: BookOpen, n: active, title: t('Approved projects', 'مشاريع معتمدة') }, { icon: MessagesSquare, n: feed.review.length, title: t('Team review', 'مراجعة الفريق') }, { icon: ShieldCheck, n: feed.deliveries.length + feed.jobs.length, title: t('Exceptions to inspect', 'استثناءات للمراجعة') }].map(card => <div key={card.title} className="card p-4 flex items-center gap-4"><card.icon className="text-copper"/><div><strong className="text-2xl">{card.n}</strong><p className="text-sm text-charcoal/70">{card.title}</p></div></div>)}
  </div>
  <AssistantForm policy={policy} setPolicy={setPolicy} t={t} ar={ar} disabled={!settings.can_manage} companyName={companyDisplayName(settings.company, ar ? 'ar' : 'en')} people={settings.people}/>
   <div className="card p-5 space-y-4"><h2 className="font-bold text-copper">{t('Project knowledge', 'معرفة المشاريع')}</h2><p className="text-sm text-charcoal/65">{t('Choose each company project explicitly. Approve only facts and files suitable for customers. Unit prices and availability come from current inventory.', 'اختر كل مشروع للشركة صراحةً. اعتمد فقط المعلومات والملفات المناسبة للعملاء. أسعار الوحدات وتوفرها من المخزون الحالي.')}</p>
    <label className="block text-sm">{t('Project', 'المشروع')}<select className="form-input w-full mt-1" value={selected} onChange={e => setSelected(e.target.value)}><option value="">{t('Select a project', 'اختر مشروعاً')}</option>{draft.projects.map(p => <option value={p.id} key={p.id}>{p.name}{p.enabled ? ' ✓' : ''}</option>)}</select></label>
    {project ? <><label className="flex gap-2 items-center text-sm"><input type="checkbox" disabled={!canManage} checked={project.enabled} onChange={e => changeProject({ enabled: e.target.checked })}/>{t('Approve this project for the assistant', 'اعتماد هذا المشروع للمساعد')}</label>
     <div className="grid grid-cols-2 gap-3">{([['city', 'City', 'المدينة'], ['district', 'District', 'الحي'], ['readiness', 'Readiness', 'الجاهزية'], ['handover', 'Handover', 'التسليم']] as const).map(([key, en, arabic]) => <label className="text-sm" key={key}>{t(en, arabic)}<input className="form-input w-full mt-1" value={String(project.knowledge[key] ?? '')} onChange={e => knowledge(key, e.target.value)}/></label>)}</div>
     {([['faq', 'Reviewed answers', 'إجابات معتمدة'], ['payment_plan', 'Payment terms', 'شروط الدفع'], ['verified_plan_notes', 'Verified plan notes', 'ملاحظات مخططات موثقة']] as const).map(([key, en, arabic]) => <label className="block text-sm" key={key}>{t(en, arabic)}<textarea className="form-input w-full mt-1 min-h-20" value={String(project.knowledge[key] ?? '')} onChange={e => knowledge(key, e.target.value)}/></label>)}
     {!!project.assets?.length && <fieldset className="space-y-2"><legend className="text-sm mb-2">{t('Customer files · up to four', 'ملفات العميل · أربعة كحد أقصى')}</legend>{project.assets.map(f => <label key={f.id} className="flex gap-2 text-sm"><input type="checkbox" checked={Array.isArray(project.knowledge.customer_asset_ids) && project.knowledge.customer_asset_ids.includes(f.id)} onChange={e => { const ids = Array.isArray(project.knowledge.customer_asset_ids) ? project.knowledge.customer_asset_ids as string[] : []; knowledge('customer_asset_ids', e.target.checked ? [...ids, f.id] : ids.filter(id => id !== f.id)); }}/>{f.name}</label>)}</fieldset>}
    </> : <p className="rounded-xl bg-cream p-5 text-sm">{t('No project has been chosen. The agent never guesses its allowed portfolio.', 'لم يتم اختيار مشروع. المساعد لا يفترض المشاريع المسموح بها.')}</p>}
   </div>
  {settings.can_manage && problem && <p role="alert" className="text-sm text-red-700">{problem}</p>}<div className="flex gap-3">{settings.can_manage && <Button disabled={busy || !!problem || !dirty} onClick={() => void onSave(draft)}>{t('Save', 'حفظ')}</Button>}<Button variant="secondary" disabled={busy} onClick={onRefresh}>{t('Refresh', 'تحديث')}</Button></div>
  {settings.can_try && <TryPanel t={t} dirty={dirty} api={tryRunner}/>}
  <div className="card p-5 space-y-4"><h2 className="font-bold text-copper">{t('Team review & handoffs', 'مراجعة الفريق والتسليم')}</h2><p className="text-xs text-charcoal/60">{t('Visit requests and preference changes require the normal client workflow. Marking a review handled does not book a visit or change client data.', 'طلبات الزيارة وتغييرات التفضيلات تُنفذ في مسار العميل المعتاد. إغلاق المراجعة لا يحجز زيارة ولا يغير بيانات العميل.')}</p>
   {!feed.review.length && <p className="text-sm py-4 text-charcoal/50">{t('No review items. Activity appears after the connection and agent are activated.', 'لا توجد عناصر مراجعة. يظهر النشاط بعد تفعيل الاتصال والمساعد.')}</p>}
   <CollectionPager pagination={reviewPage} isAr={ar} />{reviewPage.items.map(r => <article className="rounded-xl border border-sand p-4 space-y-2" key={r.id}><div className="flex flex-wrap gap-2 items-center"><strong className="text-sm">{({ question: t('Question for the team', 'سؤال للفريق'), handoff: t('Human follow-up', 'متابعة بشرية'), visit_request: t('Visit request', 'طلب زيارة'), visit_report: t('Reported visit', 'زيارة مبلّغ عنها'), preferences: t('Preference review', 'مراجعة التفضيلات') } as Record<string, string>)[r.kind]}</strong><a className="ms-auto text-sm text-copper underline" href={`/model/clients/${r.client_id}`}>{t('Open client', 'فتح العميل')}</a></div><p className="text-sm whitespace-pre-wrap">{String(r.payload.question ?? r.payload.note ?? r.payload.customer_evidence ?? '')}</p>{!!r.payload.at && <p className="text-xs" dir="ltr">{String(r.payload.at)}</p>}{r.kind === 'preferences' && <dl className="text-xs space-y-1">{preferenceReviewLines((r.payload.changes ?? {}) as Record<string, unknown>, ar).map(line => <div key={line}>{line}</div>)}</dl>}
    {r.status === 'answered' ? <p className="text-xs text-copper">{t('Answer saved · awaiting delivery', 'تم حفظ الإجابة · بانتظار التسليم')}</p> : <div className="flex flex-wrap gap-2">{r.kind === 'question' && <><textarea aria-label={t('Factual answer', 'الإجابة الموثقة')} className="form-input flex-1 min-w-48" value={answers[r.id] ?? ''} onChange={e => setAnswers(a => ({ ...a, [r.id]: e.target.value }))}/><Button disabled={busy || !answers[r.id]?.trim()} onClick={() => void onReview(r.id, 'answer', answers[r.id])}>{t('Save answer', 'حفظ الإجابة')}</Button></>}<Button variant="secondary" disabled={busy} onClick={() => void onReview(r.id, 'handled')}>{t('Mark reviewed', 'تمت المراجعة')}</Button></div>}
   </article>)}
  </div>
  {!!feed.conversations.length && <div className="card p-5 space-y-3"><h2 className="font-bold text-copper">{t('Conversation control', 'إدارة المحادثات')}</h2><CollectionPager pagination={conversationsPage} isAr={ar} />{conversationsPage.items.map(c => <div className="flex flex-wrap items-center gap-3 text-sm border-b border-sand pb-3" key={c.session + c.chat_wid}><PauseCircle size={16}/><a className="text-copper underline" href={`/model/clients/${c.client_id}`}>{t('Client record', 'سجل العميل')}</a><span>{c.status} · {c.turns} {t('turns', 'ردود')}</span><Button disabled={busy} variant="secondary" className="ms-auto" onClick={() => void onControl(c.session, c.chat_wid, c.status === 'active' ? 'pause' : 'resume')}>{c.status === 'active' ? t('Pause', 'إيقاف') : t('Resume for future messages', 'استئناف للرسائل القادمة')}</Button></div>)}</div>}
  {(feed.deliveries.length > 0 || feed.jobs.length > 0) && <div className="card p-5 space-y-2"><h2 className="font-bold text-copper">{t('Delivery exceptions', 'استثناءات التسليم')}</h2><p className="text-sm">{t('Check the original conversation before retrying uncertain delivery. The assistant never automatically resends an uncertain message.', 'راجع المحادثة الأصلية قبل إعادة إرسال رسالة غير مؤكدة. المساعد لا يعيد إرسالها تلقائياً.')}</p><CollectionPager pagination={deliveriesPage} isAr={ar} />{deliveriesPage.items.map(d => <div className="border border-sand rounded-xl p-3 space-y-2" key={d.id}><a className="block text-sm text-copper underline" href={`/model/clients/${d.client_id}`}>{t('Inspect client', 'مراجعة العميل')} · {d.status}{d.reconcile_error ? ' · ' + t('History reconciliation needed', 'تحتاج مطابقة السجل') : ''}</a>{onResolve && <><textarea className="form-input w-full" aria-label={t('Delivery review note', 'ملاحظة مراجعة التسليم')} value={resolutionNotes[d.id] ?? ''} onChange={e => setResolutionNotes(n => ({ ...n, [d.id]: e.target.value }))}/><Button variant="secondary" disabled={busy || !resolutionNotes[d.id]?.trim()} onClick={() => void onResolve(d.id, resolutionNotes[d.id]!)}>{t('Stop package & pause assistant', 'إيقاف الحزمة والمساعد')}</Button></>}</div>)}{feed.jobs.length > 0 && <CollectionPager pagination={jobsPage} isAr={ar} />}{feed.jobs.length > 0 && <p className="text-sm">{feed.jobs.length} {t('generation jobs need operational review', 'مهام إنشاء ردود تحتاج مراجعة تشغيلية')}{jobsPage.items.map(j => j.client_id ? <a key={j.id} className="block text-copper underline mt-2" href={`/model/clients/${j.client_id}`}>{t('Inspect client', 'مراجعة العميل')}</a> : null)}</p>}</div>}
 </section>;
}
export default function WhatsAppAiPage() {
    const { i18n } = useTranslation();
    const ar = i18n.language.startsWith('ar');
    const [settings, setSettings] = useState(initial), [feed, setFeed] = useState(emptyAgentFeed), [busy, setBusy] = useState(true), [error, setError] = useState(''), [notice, setNotice] = useState('');
    const load = async () => {
        setBusy(true);
        setError('');
        try {
            const [s, f] = await Promise.all([call<AgentSettings>('app_wa_agent_settings'), call<AgentFeed>('app_wa_agent_feed')]);
            setSettings({ ...s, policy: { ...s.policy, ...readAssistantSettings(s.policy) } });
            setFeed(f);
        }
        catch {
            setError(ar ? 'إعدادات المساعد غير متاحة، أو لا تملك صلاحية الاطلاع عليها.' : 'The assistant settings are unavailable, or you do not have access to them.');
        }
        finally {
            setBusy(false);
        }
    };
    useEffect(() => { void load(); }, []);
    const act = async (fn: () => Promise<unknown>) => {
        setBusy(true);
        setNotice('');
        try {
            await fn();
            await load();
            setNotice(ar ? 'تم الحفظ.' : 'Saved.');
        }
        catch (e) {
            setError(e instanceof Error ? e.message : String(e));
            setBusy(false);
        }
    };
    return <AgentSettingsView settings={settings} feed={feed} ar={ar} busy={busy} error={error} notice={notice} onRefresh={() => void load()} onSave={d => act(async () => { const { version, runtime_enabled, ...policy } = d.policy; void runtime_enabled; return call('app_wa_agent_save', { p_policy: policy, p_version: version, p_projects: d.projects.map(({ id, enabled, knowledge }) => ({ id, enabled, knowledge })) }); })} onReview={(id, action, answer) => act(() => call('app_wa_agent_review', { p_id: id, p_action: action, p_answer: answer ?? null }))} onResolve={(id, note) => act(() => call('app_wa_agent_resolve', { p_id: id, p_note: note }))} onControl={(session, chat, action) => act(() => call('app_wa_agent_control', { p_session: session, p_chat: chat, p_action: action }))}/>;
}
export const agentPreparedConfig = agentConfig;
