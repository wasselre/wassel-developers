/**
 * The choices a sales manager makes for the WhatsApp assistant, and the Try it panel.
 * Every list comes from src/lib/whatsappAgent/settings.ts. There is no prompt box: the
 * only free texts are the opening lines, which go to customers word for word and never
 * to the model. The browser only hides what someone cannot use; the database enforces
 * assistant.view, assistant.manage and assistant.try.
 */
import { useState, type FormEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Lock, MessageCircleQuestion, Send, UserRound } from 'lucide-react';
import Button from '@/components/ui/Button';
import { tryApi, type TryApi, type TryMessage, type TryResult } from '@/lib/whatsappAgent/client';
import type { AgentPolicy } from '@/lib/whatsappAgent/types';
import {
  ASSISTANT_TONES, BROKER_POLICIES, DEFAULT_ASSISTANT_SETTINGS, HANDOVER_TRIGGERS, LOCKED_TRIGGERS, MAX_FOLLOWUP_ROUNDS, QUALIFYING_QUESTIONS, REFUSED_TOPICS,
  assistantNameOk, openingLineProblem, type HandoverTrigger, type LanguageChoice, type QualifyingQuestion, type RefusedTopic,
} from '@/lib/whatsappAgent/settings';

type T = (en: string, ar: string) => string;
const label = (t: T, row: { label_ar: string; label_en: string }) => t(row.label_en, row.label_ar);
const OPENING_KEYS = ['greeting_ar', 'greeting_en', 'after_hours_ar', 'after_hours_en'] as const;

export function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return <section className="card p-5 space-y-3">
    <div><h2 className="font-bold text-copper">{title}</h2>{hint && <p className="text-xs text-charcoal/60 mt-1 leading-relaxed">{hint}</p>}</div>
    {children}
  </section>;
}

/** What stops a save, in the manager's words. Null when the draft can be sent. */
export function draftProblem(policy: AgentPolicy, t: T): string | null {
  if (!assistantNameOk(policy.assistant_name_ar) || !assistantNameOk(policy.assistant_name_en)) return t('The assistant\'s name takes letters and spaces only.', 'اسم المساعد حروف ومسافات فقط.');
  for (const key of OPENING_KEYS) {
    const problem = openingLineProblem(policy[key]);
    if (problem === 'too_long') return t('An opening line is at most 300 characters.', 'جملة الافتتاح 300 حرف كحد أقصى.');
    if (problem === 'link') return t('An opening line cannot hold a link.', 'جملة الافتتاح لا تقبل رابطاً.');
    if (problem === 'number') return t('An opening line cannot hold a number, because numbers must come from verified facts.', 'جملة الافتتاح لا تقبل أرقاماً، لأن الأرقام تأتي من المعلومات الموثقة فقط.');
    if (problem === 'placeholder') return t('An opening line can only use {{company}} and {{assistant}}.', 'جملة الافتتاح تقبل {{company}} و{{assistant}} فقط.');
  }
  if (policy.handover.recipient === 'person' && !policy.handover.recipient_user_id) return t('Choose who receives handed-over customers.', 'اختر من يستلم العملاء المحوَّلين.');
  if (policy.mode === 'test' && !policy.test_phones.length) return t('Add a test number, or the assistant answers nobody in test mode.', 'أضف رقم اختبار، وإلا فلن يرد المساعد على أحد في وضع الاختبار.');
  return null;
}

export function AssistantForm({ policy, setPolicy, t, ar, disabled, companyName, people }: {
  policy: AgentPolicy;
  setPolicy: (patch: Partial<AgentPolicy>) => void;
  t: T;
  ar: boolean;
  disabled: boolean;
  companyName: string;
  people: Array<{ id: string; name_ar: string; name_en: string }>;
}) {
  const [phones, setPhones] = useState(policy.test_phones.join('\n'));
  const asked = policy.qualifying_questions;
  const move = (key: QualifyingQuestion, by: number) => {
    const next = [...asked];
    const at = next.indexOf(key);
    next.splice(at, 1);
    next.splice(at + by, 0, key);
    setPolicy({ qualifying_questions: next });
  };
  const tickQuestion = (key: QualifyingQuestion, on: boolean) => setPolicy({ qualifying_questions: on ? [...asked, key] : asked.filter((k) => k !== key) });
  const tickTopic = (key: RefusedTopic, on: boolean) => setPolicy({ refused_topics: on ? [...policy.refused_topics, key] : policy.refused_topics.filter((k) => k !== key) });
  const handover = (patch: Partial<AgentPolicy['handover']>) => setPolicy({ handover: { ...policy.handover, ...patch } });
  const tickTrigger = (key: HandoverTrigger, on: boolean) => handover({ triggers: on ? [...policy.handover.triggers, key] : policy.handover.triggers.filter((k) => k !== key) });
  const gaps = policy.followups.gaps_days;
  const setGaps = (next: number[]) => setPolicy({ followups: { ...policy.followups, gaps_days: next } });
  const days = ar ? ['أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'] : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
    <Section title={t('Mode', 'الوضع')} hint={t('Test mode answers only the numbers listed here.', 'وضع الاختبار يرد على الأرقام المذكورة هنا فقط.')}>
      <label className="block text-sm">{t('The assistant is', 'المساعد')}<select className="form-input mt-1 w-full" disabled={disabled} value={policy.mode} onChange={(e) => setPolicy({ mode: e.target.value as AgentPolicy['mode'] })}>
        <option value="off">{t('Off', 'متوقف')}</option><option value="test">{t('Test numbers only', 'أرقام الاختبار فقط')}</option><option value="on">{t('On', 'يعمل')}</option>
      </select></label>
      {policy.mode === 'test' && <label className="block text-sm">{t('Test numbers with country code, one per line', 'أرقام الاختبار بمفتاح الدولة، رقم في كل سطر')}<textarea className="form-input w-full mt-1" dir="ltr" disabled={disabled} value={phones} onChange={(e) => { setPhones(e.target.value); setPolicy({ test_phones: e.target.value.split(/\n/).map((v) => v.trim()).filter(Boolean) }); }} /></label>}
    </Section>

    <Section title={t('Reply hours', 'أوقات الرد')} hint={t('Nothing goes out outside these hours, follow-ups included. Hours follow the company\'s time zone.', 'لا يخرج شيء خارج هذه الأوقات، حتى المتابعات. الأوقات بتوقيت الشركة.')}>
      <label className="block text-sm">{t('It may answer', 'يرد')}<select className="form-input w-full mt-1" disabled={disabled} value={policy.schedule_mode} onChange={(e) => setPolicy({ schedule_mode: e.target.value as AgentPolicy['schedule_mode'] })}>
        <option value="outside_hours">{t('Outside team hours', 'خارج ساعات الفريق')}</option><option value="inside_hours">{t('During team hours', 'داخل ساعات الفريق')}</option><option value="always">{t('Any time', 'في أي وقت')}</option>
      </select></label>
      {policy.schedule_mode !== 'always' && <>
        <div className="flex flex-wrap gap-1">{[7, 1, 2, 3, 4, 5, 6].map((n, i) => <button type="button" key={n} disabled={disabled} aria-pressed={policy.work_days.includes(n)} onClick={() => setPolicy({ work_days: policy.work_days.includes(n) ? policy.work_days.filter((v) => v !== n) : [...policy.work_days, n] })} className={`rounded-lg px-2 py-1 text-xs border ${policy.work_days.includes(n) ? 'bg-copper text-white' : 'bg-white'}`}>{days[i]}</button>)}</div>
        <div className="grid grid-cols-2 gap-3">{(['start_hour', 'end_hour'] as const).map((key) => <label className="text-sm" key={key}>{key === 'start_hour' ? t('From hour', 'من الساعة') : t('To hour', 'إلى الساعة')}<input className="form-input w-full mt-1" type="number" disabled={disabled} min={key === 'start_hour' ? 0 : 1} max={key === 'start_hour' ? 23 : 24} value={policy[key]} onChange={(e) => setPolicy({ [key]: Number(e.target.value) })} /></label>)}</div>
      </>}
      <label className="block text-sm">{t('Most replies in one conversation', 'أقصى عدد ردود في المحادثة')}<input className="form-input w-full mt-1" type="number" disabled={disabled} min={1} max={100} value={policy.max_turns} onChange={(e) => setPolicy({ max_turns: Number(e.target.value) })} /></label>
      <p className="text-xs text-charcoal/60">{t('At the limit a person gets the conversation.', 'عند الوصول للحد تنتقل المحادثة إلى موظف.')}</p>
    </Section>

    <Section title={t('Identity', 'الهوية')} hint={t('The company name comes from the company profile.', 'اسم الشركة من ملف الشركة.')}>
      <p className="text-sm"><span className="text-charcoal/60">{t('Company', 'الشركة')}: </span><strong>{companyName || t('Not set yet', 'لم يُحدد بعد')}</strong></p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="text-sm">{t('Assistant name in Arabic', 'اسم المساعد بالعربية')}<input className="form-input w-full mt-1" dir="rtl" disabled={disabled} maxLength={40} value={policy.assistant_name_ar} onChange={(e) => setPolicy({ assistant_name_ar: e.target.value })} /></label>
        <label className="text-sm">{t('Assistant name in English', 'اسم المساعد بالإنجليزية')}<input className="form-input w-full mt-1" dir="ltr" disabled={disabled} maxLength={40} value={policy.assistant_name_en} onChange={(e) => setPolicy({ assistant_name_en: e.target.value })} /></label>
      </div>
      <p className="text-xs text-charcoal/60">{t('Leave empty for no name. It still says it is an assistant when asked.', 'اتركه فارغاً بلا اسم. وفي كل حال يقول إنه مساعد آلي إذا سُئل.')}</p>
    </Section>

    <Section title={t('Tone and languages', 'الأسلوب واللغات')}>
      <label className="block text-sm">{t('Tone', 'الأسلوب')}<select className="form-input w-full mt-1" disabled={disabled} value={policy.tone} onChange={(e) => setPolicy({ tone: e.target.value as AgentPolicy['tone'] })}>{ASSISTANT_TONES.map((row) => <option key={row.key} value={row.key}>{label(t, row)}</option>)}</select></label>
      <fieldset className="text-sm"><legend className="mb-1">{t('Languages', 'اللغات')}</legend><div className="flex flex-wrap gap-3">{([['ar', 'Arabic', 'العربية'], ['en', 'English', 'الإنجليزية'], ['both', 'Both, following the customer', 'الاثنتان، بلغة العميل']] as Array<[LanguageChoice, string, string]>).map(([key, en, arabic]) => <label key={key} className="flex items-center gap-2"><input type="radio" name="assistant-languages" disabled={disabled} checked={policy.languages === key} onChange={() => setPolicy({ languages: key })} />{t(en, arabic)}</label>)}</div></fieldset>
    </Section>

    <Section title={t('Greeting and after-hours line', 'الترحيب وجملة خارج الدوام')} hint={t('Sent word for word as the first line of a conversation. You may use {{company}} and {{assistant}}. No links or numbers. The after-hours line is used when the assistant answers outside team hours, so it does nothing if it answers only during them.', 'تُرسل كما هي في أول المحادثة. يمكنك استخدام {{company}} و{{assistant}}. بلا روابط أو أرقام. جملة خارج الدوام تُستخدم حين يرد المساعد خارج ساعات الفريق، فلا أثر لها إذا كان يرد داخلها فقط.')}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">{([['greeting_ar', 'Greeting in Arabic', 'الترحيب بالعربية', 'rtl'], ['greeting_en', 'Greeting in English', 'الترحيب بالإنجليزية', 'ltr'], ['after_hours_ar', 'After hours in Arabic', 'خارج الدوام بالعربية', 'rtl'], ['after_hours_en', 'After hours in English', 'خارج الدوام بالإنجليزية', 'ltr']] as const).map(([key, en, arabic, dir]) => <label key={key} className="text-sm">{t(en, arabic)}<textarea className="form-input w-full mt-1 min-h-20" dir={dir} disabled={disabled} maxLength={300} value={policy[key]} onChange={(e) => setPolicy({ [key]: e.target.value })} /></label>)}</div>
    </Section>

    <Section title={t('Qualifying questions', 'أسئلة التأهيل')} hint={t('It asks one at a time, in this order, and skips what the customer already said.', 'يسأل سؤالاً واحداً كل مرة بهذا الترتيب، ويتجاوز ما قاله العميل.')}>
      <ol className="space-y-1">{asked.map((key, i) => { const row = QUALIFYING_QUESTIONS.find((q) => q.key === key)!; return <li key={key} className="flex items-center gap-2 text-sm"><span className="w-5 text-charcoal/50">{i + 1}</span><span className="flex-1">{label(t, row)}</span>
        <button type="button" disabled={disabled || i === 0} aria-label={t('Move up', 'نقل لأعلى')} onClick={() => move(key, -1)}><ArrowUp size={15} /></button>
        <button type="button" disabled={disabled || i === asked.length - 1} aria-label={t('Move down', 'نقل لأسفل')} onClick={() => move(key, 1)}><ArrowDown size={15} /></button>
        <button type="button" disabled={disabled} className="text-xs text-copper underline" onClick={() => tickQuestion(key, false)}>{t('Remove', 'إزالة')}</button></li>; })}</ol>
      <div className="flex flex-wrap gap-2">{QUALIFYING_QUESTIONS.filter((q) => !asked.includes(q.key)).map((q) => <button key={q.key} type="button" disabled={disabled} className="rounded-lg border px-2 py-1 text-xs" onClick={() => tickQuestion(q.key, true)}>+ {label(t, q)}</button>)}</div>
    </Section>

    <Section title={t('Topics it refuses', 'مواضيع يعتذر عنها')} hint={t('It declines these in a fixed line and carries on with the rest. Whatever is ticked, it never states a fact that is not verified.', 'يعتذر عنها بجملة ثابتة ويكمل بقية الحديث. وفي كل حال لا يذكر معلومة غير موثقة.')}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">{REFUSED_TOPICS.map((topic) => <label key={topic.key} className="flex gap-2 text-sm"><input type="checkbox" disabled={disabled} checked={policy.refused_topics.includes(topic.key)} onChange={(e) => tickTopic(topic.key, e.target.checked)} />{label(t, topic)}</label>)}</div>
    </Section>

    <Section title={t('Outside brokers', 'الوسطاء الخارجيون')} hint={t('When a broker or marketer writes about their own buyers.', 'حين يكتب وسيط أو مسوق عن عملائه.')}>
      {BROKER_POLICIES.map((row) => <label key={row.key} className="flex gap-2 text-sm"><input type="radio" name="assistant-brokers" className="mt-1" disabled={disabled} checked={policy.broker_policy === row.key} onChange={() => setPolicy({ broker_policy: row.key })} /><span><strong>{label(t, row)}</strong><span className="block text-xs text-charcoal/60">{t(row.hint_en, row.hint_ar)}</span></span></label>)}
    </Section>

    <Section title={t('Handover', 'التحويل لموظف')} hint={t('When a person takes over, the assistant stops in that chat until someone resumes it.', 'حين يتولى موظف، يتوقف المساعد في تلك المحادثة حتى يستأنفه أحد.')}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">{HANDOVER_TRIGGERS.map((row) => { const locked = LOCKED_TRIGGERS.includes(row.key); return <label key={row.key} className="flex gap-2 text-sm"><input type="checkbox" disabled={disabled || locked} checked={locked || policy.handover.triggers.includes(row.key)} onChange={(e) => tickTrigger(row.key, e.target.checked)} />{label(t, row)}</label>; })}</div>
      {policy.handover.triggers.includes('high_budget') && <label className="block text-sm">{t('Budget line', 'حد الميزانية')}<input className="form-input w-full mt-1" dir="ltr" type="number" min={0} disabled={disabled} value={policy.handover.budget_line} onChange={(e) => handover({ budget_line: Number(e.target.value) })} /></label>}
      <label className="block text-sm">{t('Who receives it', 'من يستلم')}<select className="form-input w-full mt-1" disabled={disabled} value={policy.handover.recipient} onChange={(e) => handover({ recipient: e.target.value as AgentPolicy['handover']['recipient'] })}><option value="owner">{t('The client\'s sales owner', 'مسؤول المبيعات للعميل')}</option><option value="person">{t('A person I choose', 'شخص أحدده')}</option></select></label>
      {policy.handover.recipient === 'person' && <label className="block text-sm">{t('Person', 'الشخص')}<select className="form-input w-full mt-1" disabled={disabled} value={policy.handover.recipient_user_id ?? ''} onChange={(e) => handover({ recipient_user_id: e.target.value || null })}><option value="">{t('Choose someone', 'اختر شخصاً')}</option>{people.map((p) => <option key={p.id} value={p.id}>{(ar ? p.name_ar || p.name_en : p.name_en || p.name_ar)}</option>)}</select></label>}
      <p className="text-xs text-charcoal/60">{t('They get a sales task and a notification. The client\'s owner does not change.', 'يصله طلب مبيعات وتنبيه، ولا يتغير مسؤول العميل.')}</p>
    </Section>

    <Section title={t('Follow-ups', 'المتابعات')} hint={t('If a customer stops answering, the assistant follows up through the sales catalogue\'s sequence. A reply stops it, and every round obeys the mode, reply hours and reply limit.', 'إذا توقف العميل عن الرد، يتابع المساعد عبر تسلسل كتالوج المبيعات. رد العميل يوقفها، وكل جولة تلتزم بالوضع وأوقات الرد وحد الردود.')}>
      <label className="flex gap-2 text-sm"><input type="checkbox" disabled={disabled} checked={policy.followups.enabled} onChange={(e) => setPolicy({ followups: { ...policy.followups, enabled: e.target.checked } })} />{t('Follow up when a customer goes quiet', 'المتابعة عند توقف العميل عن الرد')}</label>
      <label className="block text-sm">{t('Rounds', 'الجولات')}<select className="form-input w-full mt-1" disabled={disabled} value={gaps.length} onChange={(e) => { const n = Number(e.target.value); setGaps(Array.from({ length: n }, (_, i) => gaps[i] ?? DEFAULT_ASSISTANT_SETTINGS.followups.gaps_days[i] ?? 7)); }}>{Array.from({ length: MAX_FOLLOWUP_ROUNDS }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}</select></label>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">{gaps.map((gap, i) => <label key={i} className="text-sm">{t(`Round ${i + 1}: days after`, `الجولة ${i + 1}: بعد أيام`)}<input className="form-input w-full mt-1" type="number" min={1} max={60} disabled={disabled} value={gap} onChange={(e) => setGaps(gaps.map((g, at) => (at === i ? Number(e.target.value) : g)))} /></label>)}</div>
    </Section>

    <section className="card p-5 space-y-2 lg:col-span-2">
      <h2 className="font-bold text-copper flex items-center gap-2"><Lock size={16} />{t('Locked', 'ثابت لا يتغير')}</h2>
      <ul className="text-sm space-y-1 list-disc ps-5">
        <li>{t('The AI model.', 'نموذج الذكاء الاصطناعي.')}</li>
        <li>{t('The number checks: every number must come from verified facts or the customer\'s own words.', 'فحص الأرقام: كل رقم يأتي من معلومة موثقة أو من كلام العميل.')}</li>
        <li>{t('The customer\'s opt-out: a stop request ends messages on every line.', 'طلب العميل التوقف: ينهي الرسائل على كل الخطوط.')}</li>
        <li>{t('The pause: when a person replies or takes over, the assistant stops.', 'الإيقاف عند تدخل موظف: إذا رد موظف أو تولى المحادثة يتوقف المساعد.')}</li>
      </ul>
    </section>
  </div>;
}

const ACTION_LABELS: Record<string, [string, string]> = {
  project: ['Would stage a project package', 'سيجهّز حزمة مشروع'],
  question: ['Would ask the team a question', 'سيسأل الفريق'],
  handoff: ['Would hand over to a person', 'سيحوّل لموظف'],
  visit_request: ['Would request a visit for the team to confirm', 'سيطلب زيارة ليؤكدها الفريق'],
  visit_report: ['Would report a visit for review', 'سيبلّغ عن زيارة للمراجعة'],
  preferences: ['Would propose preference changes', 'سيقترح تعديل التفضيلات'],
  stop: ['Would stop messaging this customer', 'سيتوقف عن مراسلة هذا العميل'],
};

/** Types as a customer and shows the reply. It uses the saved settings and sends nothing. */
export function TryPanel({ t, dirty, api = tryApi }: { t: T; dirty: boolean; api?: TryApi }) {
  const [history, setHistory] = useState<TryMessage[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<TryResult | null>(null);
  const [error, setError] = useState('');
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const line = text.trim();
    if (!line || busy) return;
    const next: TryMessage[] = [...history, { role: 'customer', text: line }];
    setHistory(next); setText(''); setBusy(true); setError(''); setResult(null);
    try {
      const answer = await api.run(next);
      setResult(answer);
      setHistory([...next, ...[answer.opening, answer.reply].filter((m): m is string => !!m).map((m) => ({ role: 'agent' as const, text: m }))]);
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      setError(/too many/i.test(reason) ? t('Too many tries. Wait a few minutes.', 'محاولات كثيرة. انتظر بضع دقائق.') : t('The try did not finish. Try again.', 'لم تكتمل التجربة. حاول مرة أخرى.'));
      console.error('[assistant] try failed:', reason);
    } finally { setBusy(false); }
  };
  return <Section title={t('Try it', 'جرّبه')} hint={t('Type as a customer to see what the assistant would say. It uses the saved settings and sends nothing on WhatsApp.', 'اكتب كأنك عميل لترى ما سيقوله المساعد. يستخدم الإعدادات المحفوظة ولا يرسل شيئاً على واتساب.')}>
    {dirty && <p role="status" className="text-xs text-amber-700">{t('Save your changes first: this uses the saved settings.', 'احفظ تعديلاتك أولاً: التجربة تستخدم الإعدادات المحفوظة.')}</p>}
    <div className="space-y-2 max-h-80 overflow-y-auto" aria-live="polite">
      {history.map((m, i) => <p key={i} className={`rounded-xl px-3 py-2 text-sm w-fit max-w-[85%] whitespace-pre-wrap ${m.role === 'customer' ? 'bg-sand/30' : 'bg-copper/10 ms-auto'}`}>{m.role === 'customer' ? <UserRound size={13} className="inline me-1" /> : <MessageCircleQuestion size={13} className="inline me-1" />}{m.text}</p>)}
      {busy && <p role="status" className="text-xs text-charcoal/60">{t('The assistant is thinking…', 'المساعد يفكر…')}</p>}
    </div>
    {result?.model_off && <p role="status" className="text-sm text-amber-700">{t('This turn needs the AI model, which is not connected for this company yet, so no reply can be shown.', 'هذا الرد يحتاج نموذج الذكاء الاصطناعي، وهو غير موصول لهذه الشركة بعد، فلا يمكن عرض رد.')}</p>}
    {result && !result.model_off && !result.reply && !result.opening && <p className="text-sm text-charcoal/60">{t('The assistant would send nothing.', 'لن يرسل المساعد شيئاً.')}</p>}
    {result && result.actions.length > 0 && <ul className="text-xs list-disc ps-5 space-y-1">{result.actions.map((a, i) => { const pair = ACTION_LABELS[a.kind]; return <li key={i}>{pair ? t(pair[0], pair[1]) : a.kind}</li>; })}</ul>}
    {result && result.guard_problems.length > 0 && <p className="text-xs text-amber-700">{t('The checks stopped a reply, so a person would take over.', 'أوقفت الفحوصات الرد، فسيتولى موظف.')}</p>}
    {result && <p className="text-xs text-charcoal/60">{result.mode === 'off' ? t('Mode is off, so a real customer would get no reply now.', 'الوضع متوقف، فلن يصل رد لعميل حقيقي الآن.') : result.reply_hours_open ? t('Inside the reply hours now.', 'نحن داخل أوقات الرد الآن.') : t('Outside the reply hours, so a real customer would get no reply now.', 'نحن خارج أوقات الرد، فلن يصل رد لعميل حقيقي الآن.')}</p>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <form className="flex flex-wrap gap-2" onSubmit={(e) => void submit(e)}>
      <input className="form-input w-full sm:w-auto sm:flex-1 min-w-0" value={text} maxLength={2000} aria-label={t('Message as a customer', 'رسالة كعميل')} placeholder={t('Type as a customer', 'اكتب كأنك عميل')} onChange={(e) => setText(e.target.value)} />
      <Button type="submit" disabled={busy || !text.trim()}><Send size={15} className="inline me-1" />{t('Send to the test', 'إرسال للتجربة')}</Button>
      {history.length > 0 && <Button type="button" variant="secondary" disabled={busy} onClick={() => { setHistory([]); setResult(null); setError(''); }}>{t('Start over', 'البدء من جديد')}</Button>}
    </form>
  </Section>;
}
