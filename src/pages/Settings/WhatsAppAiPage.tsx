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
const initial: AgentSettings = { policy: { mode: 'off', test_phones: [], schedule_mode: 'outside_hours', work_days: [7, 1, 2, 3, 4], start_hour: 9, end_hour: 18, max_turns: 20, version: 1, runtime_enabled: false }, projects: [] };
async function call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    if (!supabase)
        throw new Error('not_configured');
    const { data, error } = await supabase.rpc(name, args);
    if (error)
        throw new Error(error.message);
    return data as T;
}
export function AgentSettingsView({ settings, feed, ar, busy = false, error, notice, onSave, onReview, onControl, onRefresh, onResolve }: {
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
}) {
    const [draft, setDraft] = useState(settings);
    const [testPhoneText, setTestPhoneText] = useState(settings.policy.test_phones.join('\n'));
    const [selected, setSelected] = useState(settings.projects[0]?.id ?? '');
    const [resolutionNotes, setResolutionNotes] = useState<Record<string, string>>({});
    const reviewPage = useCollectionPagination(feed.review, String(ar));
    const conversationsPage = useCollectionPagination(feed.conversations, String(ar));
    const deliveriesPage = useCollectionPagination(feed.deliveries, String(ar));
    const jobsPage = useCollectionPagination(feed.jobs, String(ar));
    const [answers, setAnswers] = useState<Record<string, string>>({});
    useEffect(() => { setDraft(settings); setTestPhoneText(settings.policy.test_phones.join('\n')); setSelected(current => settings.projects.some(p => p.id === current) ? current : settings.projects[0]?.id ?? ''); }, [settings]);
    const t = (en: string, arabic: string) => ar ? arabic : en;
    const policy = draft.policy;
    const project = draft.projects.find(p => p.id === selected);
    const setPolicy = (patch: Partial<AgentPolicy>) => setDraft(d => ({ ...d, policy: { ...d.policy, ...patch } }));
    const changeProject = (patch: Partial<ProjectDraft>) => setDraft(d => ({ ...d, projects: d.projects.map(p => p.id === selected ? { ...p, ...patch } : p) }));
    const knowledge = (key: string, value: unknown) => project && changeProject({ knowledge: { ...project.knowledge, [key]: value } });
    const active = draft.projects.filter(p => p.enabled).length;
    const label = (en: string, arabic: string) => t(en, arabic);
    return <section dir={ar ? 'rtl' : 'ltr'} className="max-w-6xl mx-auto space-y-5" aria-label={label('Alkhoyool WhatsApp agent', 'مساعد واتساب الخيول العربية')}>
  <header className="rounded-2xl p-6 text-white" style={{ background: '#4C3C70' }}><div className="flex items-center gap-3 mb-3"><Bot size={24}/><h1 className="text-xl font-bold">{t('Project sales assistant', 'مساعد مبيعات المشاريع')}</h1><span className="ms-auto rounded-full px-3 py-1 text-xs" style={{ background: '#A9A0C5', color: '#2f2448' }}>{t('Prepared · inactive', 'جاهز محلياً · غير مفعّل')}</span></div><p className="text-sm opacity-90 max-w-3xl">{t('Answers from approved Alkhoyool projects, remembers client needs, and brings the team in when facts or decisions need a person.', 'يجيب من مشاريع الخيول العربية المعتمدة، ويتذكر احتياج العميل، ويرجع للفريق عند الحاجة إلى معلومة أو قرار.')}</p></header>
  <div role="status" className="rounded-xl border px-4 py-3 text-sm bg-white" style={{ borderColor: '#E3CCB8' }}>{t('No automated replies are active. Company number, model, connection and activation review are pending. Saving prepares a draft.', 'الردود الآلية غير مفعّلة. رقم الشركة والنموذج والاتصال ومراجعة التفعيل قيد التجهيز. الحفظ يجهز مسودة.')}</div>
  {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}{notice && <p role="status" className="text-sm text-copper">{notice}</p>}
  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
   {[{ icon: BookOpen, n: active, title: t('Approved projects', 'مشاريع معتمدة') }, { icon: MessagesSquare, n: feed.review.length, title: t('Team review', 'مراجعة الفريق') }, { icon: ShieldCheck, n: feed.deliveries.length + feed.jobs.length, title: t('Exceptions to inspect', 'استثناءات للمراجعة') }].map(card => <div key={card.title} className="card p-4 flex items-center gap-4"><card.icon className="text-copper"/><div><strong className="text-2xl">{card.n}</strong><p className="text-sm text-charcoal/70">{card.title}</p></div></div>)}
  </div>
  <div className="grid grid-cols-1 lg:grid-cols-[1fr_1.35fr] gap-5">
   <div className="card p-5 space-y-4"><h2 className="font-bold text-copper">{t('Reply policy draft', 'مسودة سياسة الرد')}</h2>
    <label className="block text-sm">{t('Planned mode', 'الوضع المخطط')}<select className="form-input mt-1 w-full" value={policy.mode} onChange={e => setPolicy({ mode: e.target.value as AgentPolicy['mode'] })}><option value="off">{t('Off', 'متوقف')}</option><option value="test">{t('Selected test numbers', 'أرقام اختبار محددة')}</option><option value="on">{t('All eligible clients after activation', 'العملاء المؤهلون بعد التفعيل')}</option></select></label>
    {policy.mode === 'test' && <label className="block text-sm">{t('Test numbers with country code · one per line', 'أرقام الاختبار بمفتاح الدولة · رقم في كل سطر')}<textarea className="form-input w-full mt-1" dir="ltr" value={testPhoneText} onChange={e => { setTestPhoneText(e.target.value); setPolicy({ test_phones: e.target.value.split(/\n/).map(v => v.trim()).filter(Boolean) }); }}/></label>}
    <label className="block text-sm">{t('When the assistant can respond', 'أوقات الرد')}<select className="form-input w-full mt-1" value={policy.schedule_mode} onChange={e => setPolicy({ schedule_mode: e.target.value as AgentPolicy['schedule_mode'] })}><option value="outside_hours">{t('Outside team hours', 'خارج ساعات الفريق')}</option><option value="inside_hours">{t('During team hours', 'داخل ساعات الفريق')}</option><option value="always">{t('Any time', 'في أي وقت')}</option></select></label>
    {policy.schedule_mode !== 'always' && <><p className="text-xs text-charcoal/60">{t('Team hours · Riyadh time', 'ساعات الفريق · بتوقيت الرياض')}</p><div className="flex flex-wrap gap-1">{[7, 1, 2, 3, 4, 5, 6].map((n, i) => <button type="button" key={n} onClick={() => setPolicy({ work_days: policy.work_days.includes(n) ? policy.work_days.filter(v => v !== n) : [...policy.work_days, n] })} className={`rounded-lg px-2 py-1 text-xs border ${policy.work_days.includes(n) ? 'bg-copper text-white' : 'bg-white'}`}>{(ar ? ['أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'] : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'])[i]}</button>)}</div><div className="grid grid-cols-2 gap-3">{(['start_hour', 'end_hour'] as const).map(key => <label className="text-sm" key={key}>{key === 'start_hour' ? t('From hour', 'من الساعة') : t('To hour', 'إلى الساعة')}<input className="form-input w-full mt-1" type="number" min={key === 'start_hour' ? 0 : 1} max={key === 'start_hour' ? 23 : 24} value={policy[key]} onChange={e => setPolicy({ [key]: Number(e.target.value) })}/></label>)}</div></>}
    <label className="block text-sm">{t('Maximum turns in a conversation', 'أقصى عدد ردود في المحادثة')}<input className="form-input w-full mt-1" type="number" min={1} max={100} value={policy.max_turns} onChange={e => setPolicy({ max_turns: Number(e.target.value) })}/></label>
    <p className="rounded-xl bg-cream p-3 text-xs leading-relaxed">{t('A rep reply pauses the assistant. A human must explicitly resume it. Opt-outs stop messages while preserving the client and sales history.', 'رد المندوب يوقف المساعد. استئنافه يتطلب اختياراً صريحاً. طلب إيقاف الرسائل يحفظ العميل وسجل المبيعات.')}</p>
   </div>
   <div className="card p-5 space-y-4"><h2 className="font-bold text-copper">{t('Project knowledge', 'معرفة المشاريع')}</h2><p className="text-sm text-charcoal/65">{t('Choose each company project explicitly. Approve only facts and files suitable for customers. Unit prices and availability come from current inventory.', 'اختر كل مشروع للشركة صراحةً. اعتمد فقط المعلومات والملفات المناسبة للعملاء. أسعار الوحدات وتوفرها من المخزون الحالي.')}</p>
    <label className="block text-sm">{t('Project', 'المشروع')}<select className="form-input w-full mt-1" value={selected} onChange={e => setSelected(e.target.value)}><option value="">{t('Select a project', 'اختر مشروعاً')}</option>{draft.projects.map(p => <option value={p.id} key={p.id}>{p.name}{p.enabled ? ' ✓' : ''}</option>)}</select></label>
    {project ? <><label className="flex gap-2 items-center text-sm"><input type="checkbox" checked={project.enabled} onChange={e => changeProject({ enabled: e.target.checked })}/>{t('Approve this project for the assistant', 'اعتماد هذا المشروع للمساعد')}</label>
     <div className="grid grid-cols-2 gap-3">{([['city', 'City', 'المدينة'], ['district', 'District', 'الحي'], ['readiness', 'Readiness', 'الجاهزية'], ['handover', 'Handover', 'التسليم']] as const).map(([key, en, arabic]) => <label className="text-sm" key={key}>{t(en, arabic)}<input className="form-input w-full mt-1" value={String(project.knowledge[key] ?? '')} onChange={e => knowledge(key, e.target.value)}/></label>)}</div>
     {([['faq', 'Reviewed answers', 'إجابات معتمدة'], ['payment_plan', 'Payment terms', 'شروط الدفع'], ['verified_plan_notes', 'Verified plan notes', 'ملاحظات مخططات موثقة']] as const).map(([key, en, arabic]) => <label className="block text-sm" key={key}>{t(en, arabic)}<textarea className="form-input w-full mt-1 min-h-20" value={String(project.knowledge[key] ?? '')} onChange={e => knowledge(key, e.target.value)}/></label>)}
     {!!project.assets?.length && <fieldset className="space-y-2"><legend className="text-sm mb-2">{t('Customer files · up to four', 'ملفات العميل · أربعة كحد أقصى')}</legend>{project.assets.map(f => <label key={f.id} className="flex gap-2 text-sm"><input type="checkbox" checked={Array.isArray(project.knowledge.customer_asset_ids) && project.knowledge.customer_asset_ids.includes(f.id)} onChange={e => { const ids = Array.isArray(project.knowledge.customer_asset_ids) ? project.knowledge.customer_asset_ids as string[] : []; knowledge('customer_asset_ids', e.target.checked ? [...ids, f.id] : ids.filter(id => id !== f.id)); }}/>{f.name}</label>)}</fieldset>}
    </> : <p className="rounded-xl bg-cream p-5 text-sm">{t('No project has been chosen. The agent never guesses its allowed portfolio.', 'لم يتم اختيار مشروع. المساعد لا يفترض المشاريع المسموح بها.')}</p>}
   </div>
  </div>
  <div className="flex gap-3"><Button disabled={busy || !!error} onClick={() => void onSave(draft)}>{t('Save draft', 'حفظ المسودة')}</Button><Button variant="secondary" disabled={busy} onClick={onRefresh}>{t('Refresh', 'تحديث')}</Button></div>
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
            setSettings(s);
            setFeed(f);
        }
        catch {
            setError(ar ? 'إعدادات المساعد غير متاحة. قد تكون الترقية المحلية لم تُطبّق بعد، أو لا توجد صلاحية مدير المبيعات.' : 'Agent settings are unavailable. The local upgrade may not be applied yet, or Sales manager access is missing.');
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
            setNotice(ar ? 'تم حفظ المراجعة. المساعد غير مفعّل.' : 'Review saved. The agent remains inactive.');
        }
        catch (e) {
            setError(e instanceof Error ? e.message : String(e));
            setBusy(false);
        }
    };
    return <AgentSettingsView settings={settings} feed={feed} ar={ar} busy={busy} error={error} notice={notice} onRefresh={() => void load()} onSave={d => act(async () => { const { version, runtime_enabled, ...policy } = d.policy; void runtime_enabled; return call('app_wa_agent_save', { p_policy: policy, p_version: version, p_projects: d.projects.map(({ id, enabled, knowledge }) => ({ id, enabled, knowledge })) }); })} onReview={(id, action, answer) => act(() => call('app_wa_agent_review', { p_id: id, p_action: action, p_answer: answer ?? null }))} onResolve={(id, note) => act(() => call('app_wa_agent_resolve', { p_id: id, p_note: note }))} onControl={(session, chat, action) => act(() => call('app_wa_agent_control', { p_session: session, p_chat: chat, p_action: action }))}/>;
}
export const agentPreparedConfig = agentConfig;
