/**
 * The WhatsApp assistant's settings (Settings → WhatsApp → «مساعد واتساب»), one card per step of the
 * assistant, top to bottom: when it answers, what it knows, the rules before the AI, how it talks,
 * when it hands over, follow-ups. A "try it" panel sits beside the cards on a computer and under them
 * on a phone. Model, history and caching are shown, never edited. The browser only hides what someone
 * cannot use: the database enforces assistant.view, assistant.manage, assistant.rules, assistant.stop
 * and assistant.try.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, IconButton } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { FilterChip, StatusChip } from '@/components/ui/standard/Chips';
import { Switch, TextField } from '@/components/ui/standard/Field';
import { useDraft } from '@/components/ui/standard/useDraft';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { EmptyState } from '@/components/ui/standard/States';
import { icons } from '@/components/ui/standard/icons';
import type { PublicCompanyProfile } from '@/lib/companyProfile/format';
import { companyDisplayName } from '@/lib/companyProfile/format';
import type { TryApi } from '@/lib/whatsappAgent/client';
import type { AgentPolicy } from '@/lib/whatsappAgent/types';
import { preferenceReviewLines } from '@/lib/whatsappAgent/preferenceReview';
import {
  ASSISTANT_TONES, BROKER_POLICIES, DEFAULT_ASSISTANT_SETTINGS, HANDOVER_TRIGGERS, LOCKED_TRIGGERS, MAX_FOLLOWUP_ROUNDS, QUALIFYING_QUESTIONS, REFUSED_TOPICS,
  assistantNameOk, openingLineProblem, type HandoverTrigger, type QualifyingQuestion, type RefusedTopic,
} from '@/lib/whatsappAgent/settings';
import {
  BUILT_IN_EXAMPLES, DEFAULT_OPT_OUT_EXACT, DEFAULT_OPT_OUT_PHRASES, DEFAULT_VISIT_TIMEZONE, SIGNAL_TRIGGERS, VISIT_TIMEZONES, WAIT_SECONDS, defaultFixedLine, followupWordingProblem,
  rulesProblem, type AssistantRules, type FixedLineKey, type FollowupWording, type SignalTrigger, type VisitTimezone,
} from '@/lib/whatsappAgent/rules';
import { Group, NumberField, StepCard, WordList, type T } from './parts';
import { RulesTry } from './RulesTry';
import './assistant.css';

export interface ProjectDraft { id: string; name: string; enabled: boolean; knowledge: Record<string, unknown>; assets?: Array<{ id: string; name: string }> }
export interface AgentSettings {
  policy: AgentPolicy;
  projects: ProjectDraft[];
  company: PublicCompanyProfile;
  people: Array<{ id: string; name_ar: string; name_en: string }>;
  line_ready: boolean;
  can_manage: boolean;
  can_try: boolean;
  rules: AssistantRules;
  followup_wording: FollowupWording;
  can_rules: boolean;
  can_stop: boolean;
}
export interface AgentFeed {
  review: Array<{ id: string; kind: string; client_id: string; payload: Record<string, unknown>; status: string; answer?: string }>;
  conversations: Array<{ session: string; chat_wid: string; client_id: string; status: string; turns: number }>;
  deliveries: Array<{ id: string; client_id: string; status: string; reconcile_error?: string }>;
  jobs: Array<{ id: string; client_id?: string; status: string }>;
}
export const emptyAgentFeed: AgentFeed = { review: [], conversations: [], deliveries: [], jobs: [] };
/** What the AI step is: shown, never edited (owner decision, Sales V1). */
export interface AiFacts { model: string; history: number; caching: boolean; rounds: number; providerConnected: boolean; activated: boolean }

export interface Draft { policy: AgentPolicy; projects: ProjectDraft[]; rules: AssistantRules; wording: FollowupWording }
export interface Changes { policy: boolean; rules: boolean; wording: boolean }

const OPENING_KEYS = ['greeting_ar', 'greeting_en', 'after_hours_ar', 'after_hours_en'] as const;
const DAYS = [7, 1, 2, 3, 4, 5, 6];
const DAY_NAMES = { ar: ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'], en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] };
const KNOWLEDGE_SHORT = [['city', 'City', 'المدينة'], ['district', 'District', 'الحي'], ['readiness', 'Readiness', 'الجاهزية'], ['handover', 'Handover date', 'موعد التسليم']] as const;
const KNOWLEDGE_LONG = [['faq', 'Reviewed answers', 'إجابات معتمدة'], ['payment_plan', 'Payment terms', 'شروط الدفع'], ['verified_plan_notes', 'Verified plan notes', 'ملاحظات مخططات موثقة']] as const;

const lineWords = (problem: string | null, t: T) => problem === 'too_long' ? t('at most 300 characters', '300 حرف كحد أقصى')
  : problem === 'link' ? t('no links', 'بلا روابط') : problem === 'number' ? t('no numbers: numbers come from verified facts only', 'بلا أرقام: الأرقام من المعلومات الموثقة فقط')
    : problem === 'placeholder' ? t('only {{company}} and {{assistant}}', 'فقط {{company}} و{{assistant}}') : problem === 'empty' ? t('it cannot be empty', 'لا يمكن أن تكون فارغة') : '';

/** What stops the save, in the manager's words; null when it can be saved. */
export function saveProblem(d: Draft, t: T, changes: Changes): string | null {
  const p = d.policy;
  if (changes.policy) {
    if (!assistantNameOk(p.assistant_name_ar) || !assistantNameOk(p.assistant_name_en)) return t('The assistant\'s name takes letters and spaces only.', 'اسم المساعد حروف ومسافات فقط.');
    for (const key of OPENING_KEYS) { const problem = openingLineProblem(p[key]); if (problem) return t(`An opening line: ${lineWords(problem, t)}.`, `جملة الافتتاح: ${lineWords(problem, t)}.`); }
    if (p.handover.recipient === 'person' && !p.handover.recipient_user_id) return t('Choose who receives handed-over customers.', 'اختر من يستلم العملاء المحوَّلين.');
    if (p.mode === 'test' && !p.test_phones.length) return t('Add a test number, or the assistant answers nobody in test mode.', 'أضف رقم اختبار، وإلا فلن يرد المساعد على أحد في وضع الاختبار.');
    if (p.test_phones.some((n) => !/^\+[1-9]\d{7,14}$/.test(n))) return t('Write each test number with its country code, like +966500000000.', 'اكتب كل رقم اختبار بمفتاح الدولة، مثل ‎+966500000000.');
    if (!(p.start_hour >= 0 && p.start_hour <= 23 && p.end_hour >= 1 && p.end_hour <= 24 && p.end_hour > p.start_hour)) return t('Reply hours: the end comes after the start, from 0 to 24.', 'أوقات الرد: النهاية بعد البداية، من 0 إلى 24.');
    if (!(p.max_turns >= 1 && p.max_turns <= 100)) return t('Most replies in a conversation: 1 to 100.', 'أقصى عدد ردود في المحادثة: من 1 إلى 100.');
    if (p.followups.gaps_days.some((g) => !(g >= 1 && g <= 60))) return t('A follow-up comes 1 to 60 days after the one before.', 'المتابعة بعد 1 إلى 60 يوماً من التي قبلها.');
  }
  if (changes.rules) {
    const r = rulesProblem(d.rules);
    if (r?.kind === 'line') return t(`A fixed line: ${lineWords(r.problem, t)}.`, `جملة ثابتة: ${lineWords(r.problem, t)}.`);
    if (r?.kind === 'opt_out_removed') return t('The built-in opt-out words cannot be removed.', 'كلمات الإيقاف المدمجة لا تُحذف.');
    if (r?.kind === 'short_word') return t(`«${r.word}» is too short: a word you add needs at least three letters, or two words.`, `«${r.word}» قصيرة: الكلمة المضافة تحتاج ثلاثة أحرف على الأقل أو كلمتين.`);
    if (r?.kind === 'wait') return t(`The waiting time is ${WAIT_SECONDS.min} to ${WAIT_SECONDS.max} seconds.`, `وقت الانتظار من ${WAIT_SECONDS.min} إلى ${WAIT_SECONDS.max} ثانية.`);
    if (r) return t('Check the rules before the AI.', 'راجع القواعد قبل الذكاء الاصطناعي.');
  }
  if (changes.wording) {
    for (const key of ['check_in_ar', 'check_in_en', 'last_ar', 'last_en'] as const) {
      const problem = followupWordingProblem(d.wording[key]);
      if (problem) return t(`A follow-up message: ${lineWords(problem, t)}.`, `رسالة المتابعة: ${lineWords(problem, t)}.`);
    }
  }
  return null;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** An Arabic count with its noun: [one, two, three to ten, eleven and more]. */
export function arabicCount(n: number, [one, two, few, many]: [string, string, string, string]): string {
  if (n === 1) return one;
  if (n === 2) return two;
  return n >= 3 && n <= 10 ? `${n} ${few}` : `${n} ${many}`;
}

/** What the emergency stop did, for the line under it. */
export interface EmergencyResult { cancelled_replies?: number; dropped_followups?: number }

export function AssistantSettingsScreen({ settings, feed, ai, ar, busy = false, onSave, onEmergency, onReview, onControl, onResolve, tryRunner }: {
  settings: AgentSettings;
  feed: AgentFeed;
  ai: AiFacts;
  ar: boolean;
  busy?: boolean;
  /** Rejects with an Error whose message is already in the person's words. */
  onSave: (draft: Draft, changes: Changes) => Promise<void>;
  /** Rejects with an Error whose message is already in the person's words. */
  onEmergency: (stop: boolean, lateFollowups?: 'send' | 'drop') => Promise<EmergencyResult | void>;
  onReview: (id: string, action: string, answer?: string) => Promise<void>;
  onControl: (session: string, chat: string, action: string) => Promise<void>;
  onResolve?: (id: string, note: string) => Promise<void>;
  tryRunner?: TryApi;
}) {
  const t: T = (en, arabic) => (ar ? arabic : en);
  const lang = ar ? 'ar' : 'en';
  const initial = useMemo<Draft>(() => ({ policy: settings.policy, projects: settings.projects, rules: settings.rules, wording: settings.followup_wording }), [settings]);
  // L4.4: unsaved changes stay on this device as a draft; one written against older settings is dropped.
  const [draft, setDraft, clearDraft] = useDraft<Draft>('wa-assistant-settings', initial, { baseVersion: `${settings.policy.version}:${settings.rules.version}` });
  const [phones, setPhones] = useState(draft.policy.test_phones.join('\n'));
  const [saveError, setSaveError] = useState('');
  const [stopNote, setStopNote] = useState('');
  const [stopError, setStopError] = useState('');
  const [openProject, setOpenProject] = useState('');
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  // New settings from the server (after a save or a reload) replace the draft; the first render keeps a restored one.
  const firstLoad = useRef(true);
  useEffect(() => {
    if (firstLoad.current) { firstLoad.current = false; return; }
    clearDraft();
    setPhones(initial.policy.test_phones.join('\n'));
  }, [initial, clearDraft]);

  const p = draft.policy;
  const r = draft.rules;
  const canManage = settings.can_manage;
  const canRules = settings.can_rules;
  const noManage = canManage ? undefined : t('Your role can see these settings but not change them.', 'دورك يتيح الاطلاع على هذه الإعدادات دون تعديلها.');
  const noRules = canRules ? undefined : t('Changing the rules before the AI needs its own permission.', 'تعديل القواعد قبل الذكاء الاصطناعي يحتاج صلاحية خاصة به.');
  const setPolicy = (patch: Partial<AgentPolicy>) => setDraft((d) => ({ ...d, policy: { ...d.policy, ...patch } }));
  const setHandover = (patch: Partial<AgentPolicy['handover']>) => setPolicy({ handover: { ...p.handover, ...patch } });
  const setRules = (patch: Partial<AssistantRules>) => setDraft((d) => ({ ...d, rules: { ...d.rules, ...patch } }));
  const setLine = (key: FixedLineKey, value: string) => setRules({ lines: { ...r.lines, [key]: value } });
  const setWording = (patch: Partial<FollowupWording>) => setDraft((d) => ({ ...d, wording: { ...d.wording, ...patch } }));
  const changeProject = (id: string, patch: Partial<ProjectDraft>) => setDraft((d) => ({ ...d, projects: d.projects.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));

  const changes: Changes = {
    policy: !same(draft.policy, initial.policy) || !same(draft.projects, initial.projects),
    rules: !same(draft.rules, initial.rules),
    wording: !same(draft.wording, initial.wording),
  };
  const dirty = changes.policy || changes.rules || changes.wording;
  const problem = saveProblem(draft, t, changes);
  const saveReason = !dirty ? t('Nothing has changed yet.', 'لم يتغير شيء بعد.') : problem ?? undefined;
  // Leaving the browser tab with unsaved changes asks first; the draft stays on the device either way.
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const save = async () => {
    setSaveError('');
    // A failure is said in the save bar and rethrown, so the button never shows «تم الحفظ» for it.
    try { await onSave(draft, changes); }
    catch (e) { setSaveError(e instanceof Error ? e.message : String(e)); throw e; }
  };
  /** A review-list action: its failure is said next to its own row, never silently (BW-8). */
  const rowAct = async (key: string, fn: () => Promise<void>) => {
    setRowErrors((e) => ({ ...e, [key]: '' }));
    try { await fn(); } catch (e) { setRowErrors((x) => ({ ...x, [key]: e instanceof Error ? e.message : String(e) })); }
  };
  const rowError = (key: string) => rowErrors[key] ? <p role="alert" className="wa-problem" data-wide="">{rowErrors[key]}</p> : null;
  const emergency = async (stop: boolean, late?: 'send' | 'drop') => {
    setStopError(''); setStopNote('');
    try {
      const result = await onEmergency(stop, late);
      const n = result?.cancelled_replies ?? 0;
      setStopNote(stop
        ? t(`We stopped the assistant. We cancelled ${n} prepared ${n === 1 ? 'reply' : 'replies'}.`, n === 0 ? 'أوقفنا المساعد. لم يكن هناك ردود مجهزة.' : `أوقفنا المساعد. ألغينا ${arabicCount(n, ['رداً مجهزاً واحداً', 'ردّين مجهزين', 'ردود مجهزة', 'رداً مجهزاً'])}.`)
        : late === 'drop' ? t('We started the assistant again and dropped the late follow-ups.', 'أعدنا تشغيل المساعد وألغينا المتابعات المتأخرة.')
          : t('We started the assistant again.', 'أعدنا تشغيل المساعد.'));
    } catch (e) {
      setStopError(e instanceof Error ? e.message : String(e));
    }
  };

  const modeLabel = p.mode === 'off' ? t('Off', 'متوقف') : p.mode === 'test' ? t('Test numbers only', 'أرقام الاختبار فقط') : t('On', 'يعمل');
  const running = settings.policy.runtime_enabled !== false;
  const approved = draft.projects.filter((x) => x.enabled).length;
  const late = settings.policy.late_followups ?? 0;
  const wroteWhileStopped = settings.policy.stop_handovers ?? 0;
  const readOnly = !canManage && !canRules;
  const hourLabel = (h: number) => {
    const at = h % 24;
    const twelve = at % 12 === 0 ? 12 : at % 12;
    return ar ? `${twelve}:00 ${at < 12 ? 'ص' : 'م'}${h === 24 ? ' (منتصف الليل)' : ''}` : `${twelve}:00 ${at < 12 ? 'AM' : 'PM'}${h === 24 ? ' (midnight)' : ''}`;
  };
  const zones = VISIT_TIMEZONES.filter((z) => z.key === DEFAULT_VISIT_TIMEZONE || z.key === 'Asia/Dubai' || z.key === r.visit_timezone);
  const zoneLabel = (key: VisitTimezone) => key === 'Asia/Dubai' ? t('UTC+4 (Dubai and Muscat)', 'UTC+4 (دبي ومسقط)') : `${label(VISIT_TIMEZONES.find((z) => z.key === key)!)} (UTC+${VISIT_TIMEZONES.find((z) => z.key === key)!.offset_minutes / 60})`;
  const people = settings.people.map((x) => ({ value: x.id, label: ar ? x.name_ar || x.name_en : x.name_en || x.name_ar }));
  const asked = p.qualifying_questions;
  const move = (key: QualifyingQuestion, by: number) => { const next = [...asked]; const at = next.indexOf(key); next.splice(at, 1); next.splice(at + by, 0, key); setPolicy({ qualifying_questions: next }); };
  const gaps = p.followups.gaps_days;
  const label = (row: { label_ar: string; label_en: string }) => (ar ? row.label_ar : row.label_en);
  const lineField = (key: FixedLineKey, labelText: string) => <TextField key={key} label={labelText} value={r.lines[key]} textarea rows={2} maxLength={300} dir={key.endsWith('_ar') ? 'rtl' : 'ltr'} disabled={!canRules}
    hint={t(`Empty: «${defaultFixedLine(key)}»`, `فارغة: «${defaultFixedLine(key)}»`)} onChange={(v) => setLine(key, v)} />;
  const examples = (key: SignalTrigger | 'broker') => t(`Already recognised, always: ${BUILT_IN_EXAMPLES[key].en.join(', ')}…`, `يتعرف عليها دائماً، مثل: ${BUILT_IN_EXAMPLES[key].ar.join('، ')}…`);
  const LOCKED_LINES: Record<string, [string, string]> = {
    person_ask: ['Always on: a customer who asks for a person always reaches one.', 'يعمل دائماً: العميل الذي يطلب موظفاً يصل إليه دائماً.'],
    complaint: ['Always on: a complaint always reaches a person.', 'يعمل دائماً: الشكوى تصل إلى موظف دائماً.'],
  };

  return <div className="wa-assistant" dir={ar ? 'rtl' : 'ltr'} aria-label={t('WhatsApp assistant', 'مساعد واتساب')}>
    <header className="wa-assistant__top">
      <p className="wa-assistant__lead">{t('It answers buyers on your sales line from approved projects, and brings in your team when a person is needed.', 'يرد على المشترين في خط المبيعات من المشاريع المعتمدة، ويحوّل لفريقك حين يلزم موظف.')}</p>
      {readOnly && <p className="wa-reason" data-read-only="">{t('View only: your role can see these settings but not change them.', 'للاطلاع فقط: دورك يتيح رؤية هذه الإعدادات دون تعديلها.')}</p>}
      <div className="wa-assistant__chips">
        <StatusChip tone={p.mode === 'on' && running ? 'success' : 'quiet'}>{t('Mode', 'الوضع')}: {modeLabel}</StatusChip>
        <StatusChip tone={settings.line_ready ? 'success' : 'quiet'}>{settings.line_ready ? t('Sales line ready', 'خط المبيعات جاهز') : t('No sales line paired', 'لا يوجد خط مبيعات مربوط')}</StatusChip>
        <StatusChip tone={approved ? 'success' : 'quiet'}>{approved === 0 ? t('No approved project', 'لا يوجد مشروع معتمد') : approved === 1 ? t('One approved project', 'مشروع معتمد واحد') : approved === 2 ? t('Two approved projects', 'مشروعان معتمدان') : t(`${approved} approved projects`, `${approved} مشاريع معتمدة`)}</StatusChip>
        <StatusChip tone={ai.activated ? 'success' : 'quiet'}>{ai.activated ? t('Replies switched on', 'الردود مفعّلة') : readOnly ? t('Replies not switched on yet', 'الردود غير مفعّلة بعد') : t('Replies not switched on yet: saving sends nothing', 'الردود غير مفعّلة بعد: الحفظ لا يرسل شيئاً')}</StatusChip>
      </div>
      {/* The emergency stop sits at the top: no question first, because speed matters; it says at once what it did. */}
      <div className="wa-stop" role="group" aria-label={t('Emergency stop', 'الإيقاف الطارئ')}>
        <StatusChip tone={running ? 'success' : 'danger'}>{running ? t('Assistant running', 'المساعد يعمل') : t('Emergency stop on', 'الإيقاف الطارئ مفعّل')}</StatusChip>
        {running
          ? <Button tone="secondary" busy={busy} disabledReason={settings.can_stop ? undefined : t('The emergency stop needs its own permission.', 'الإيقاف الطارئ يحتاج صلاحية خاصة به.')} onClick={() => emergency(true)}>{t('Stop the assistant now', 'إيقاف المساعد الآن')}</Button>
          : late > 0
            ? <>
              <Button tone="secondary" busy={busy} disabledReason={settings.can_stop ? undefined : t('Starting it again needs the emergency stop permission.', 'إعادة التشغيل تحتاج صلاحية الإيقاف الطارئ.')} onClick={() => emergency(false, 'send')}>{t(`Start again and send ${late} late follow-up${late === 1 ? '' : 's'}`, `إعادة التشغيل وإرسال ${arabicCount(late, ['متابعة متأخرة واحدة', 'متابعتين متأخرتين', 'متابعات متأخرة', 'متابعة متأخرة'])}`)}</Button>
              <Button tone="quiet" busy={busy} disabledReason={settings.can_stop ? undefined : t('Starting it again needs the emergency stop permission.', 'إعادة التشغيل تحتاج صلاحية الإيقاف الطارئ.')} onClick={() => emergency(false, 'drop')}>{t('Start again without them', 'إعادة التشغيل دون المتأخرة')}</Button>
            </>
            : <Button tone="secondary" busy={busy} disabledReason={settings.can_stop ? undefined : t('Starting it again needs the emergency stop permission.', 'إعادة التشغيل تحتاج صلاحية الإيقاف الطارئ.')} onClick={() => emergency(false)}>{t('Start the assistant again', 'إعادة تشغيل المساعد')}</Button>}
        <p className="wa-note">{running
          ? t('Stops every reply and follow-up at once and cancels replies already prepared. A customer the assistant would have answered meanwhile goes to their sales owner.', 'يوقف كل الردود والمتابعات فوراً ويلغي الردود المجهزة. ومن يكتب أثناء الإيقاف وكان المساعد سيرد عليه تذهب محادثته إلى مسؤول المبيعات.')
          : t('A customer the assistant would have answered goes to their sales owner with a task now; the assistant does not answer them later.', 'من يكتب الآن وكان المساعد سيرد عليه تذهب محادثته إلى مسؤول المبيعات بمهمة، ولا يرد عليه المساعد لاحقاً.')}</p>
        {wroteWhileStopped > 0 && <p className="wa-note">{t(wroteWhileStopped === 1 ? '1 customer wrote while it was stopped; their chat went to their sales owner.' : `${wroteWhileStopped} customers wrote while it was stopped; their chats went to their sales owners.`, wroteWhileStopped === 1 ? 'كتب عميل واحد أثناء الإيقاف، فذهبت محادثته إلى مسؤوله.' : `كتب ${arabicCount(wroteWhileStopped, ['عميل واحد', 'عميلان', 'عملاء', 'عميلاً'])} أثناء الإيقاف، فذهبت محادثاتهم إلى مسؤوليهم.`)}</p>}
        {stopNote && <p role="status" className="wa-done">{stopNote}</p>}
        {stopError && <p role="alert" className="wa-problem">{stopError}</p>}
      </div>
    </header>

    <div className="wa-assistant__layout">
      <div className="wa-assistant__cards">
        <StepCard id="wa-how" title={t('How the assistant works', 'كيف يعمل المساعد')} hint={t('Every customer message goes through these steps, in this order. The cards below follow them.', 'تمر كل رسالة من العميل بهذه الخطوات بهذا الترتيب، والبطاقات أدناه تتبعها.')}>
          <ol className="wa-steps">
            <li>{t('When it answers: the mode, reply hours, the reply limit and a short wait so a burst of messages gets one reply.', 'متى يرد: الوضع وأوقات الرد وحد الردود، وانتظار قصير حتى تُجمع رسائل العميل المتتالية في رد واحد.')}</li>
            <li>{t('What it knows: only the projects you approve, with their reviewed facts. Prices and availability come from inventory.', 'ما يعرفه: المشاريع التي تعتمدها فقط بمعلوماتها الموثقة، والأسعار والتوفر من المخزون.')}</li>
            <li>{t('Rules before the AI: opt-out, brokers, hand-over words, a bare greeting and refused topics are decided by fixed rules, at no AI cost.', 'قواعد قبل الذكاء الاصطناعي: طلب الإيقاف والوسطاء وكلمات التحويل والتحية وحدها والمواضيع المرفوضة تحسمها قواعد ثابتة بلا تكلفة.')}</li>
            <li>{t('How it talks: the AI writes the reply in your tone and language, and checks run on it before it goes: every number must come from your data or the customer\'s words.', 'كيف يتكلم: يكتب الذكاء الاصطناعي الرد بأسلوبك ولغتك، وتمر عليه فحوص قبل الإرسال: كل رقم من بياناتك أو من كلام العميل.')}</li>
            <li>{t('When it hands over: a person gets the chat with a sales task, and the assistant stops in it.', 'متى يحوّل: يستلم موظف المحادثة بمهمة مبيعات، ويتوقف المساعد فيها.')}</li>
            <li>{t('Follow-ups: if the customer goes quiet, it follows up on the days you choose.', 'المتابعات: إذا توقف العميل عن الرد، يتابعه في الأيام التي تحددها.')}</li>
          </ol>
          <Group label={t('The AI step (fixed)', 'خطوة الذكاء الاصطناعي (ثابتة)')} hint={t('These are set by Wassel and are not changed here.', 'تحددها وصل ولا تتغير من هنا.')}>
            <dl className="wa-facts">
              <div><dt>{t('Model', 'النموذج')}</dt><dd dir="ltr">{ai.model}</dd></div>
              <div><dt>{t('Conversation it reads', 'ما يقرؤه من المحادثة')}</dt><dd>{t(`The last ${ai.history} messages`, `آخر ${ai.history} رسالة`)}</dd></div>
              <div><dt>{t('AI connection', 'اتصال الذكاء الاصطناعي')}</dt><dd>{ai.providerConnected ? t('Connected', 'موصول') : t('Not connected for this company yet', 'غير موصول لهذه الشركة بعد')}</dd></div>
            </dl>
            <details className="wa-details">
              <summary>{t('Technical details', 'تفاصيل تقنية')}</summary>
              <dl className="wa-facts">
                <div><dt>{t('Reusing its instructions', 'إعادة استخدام التعليمات')}</dt><dd>{ai.caching ? t('On: the assistant\'s fixed instructions are reused between replies, so a reply is faster and cheaper', 'يعمل: تُعاد تعليمات المساعد الثابتة بين الردود، فيكون الرد أسرع وأقل تكلفة') : t('Off', 'متوقف')}</dd></div>
                <div><dt>{t('Look-ups before a reply', 'عمليات البحث قبل الرد')}</dt><dd>{t(`Up to ${ai.rounds} look-ups in your projects before it writes`, `حتى ${ai.rounds} عمليات بحث في مشاريعك قبل أن يكتب`)}</dd></div>
              </dl>
            </details>
          </Group>
        </StepCard>

        <StepCard step={1} id="wa-when" title={t('When it answers', 'متى يرد')} hint={t('Nothing goes out outside these, follow-ups included.', 'لا يخرج شيء خارج هذه الحدود، حتى المتابعات.')}>
          <Group label={t('Mode', 'الوضع')} hint={t('Test answers only the numbers listed below.', 'وضع الاختبار يرد على الأرقام المذكورة فقط.')}>
            <ChoiceButtons label={t('Mode', 'الوضع')} value={p.mode} onChange={(v) => setPolicy({ mode: v as AgentPolicy['mode'] })}
              options={[{ value: 'off', label: t('Off', 'متوقف'), disabled: !canManage }, { value: 'test', label: t('Test numbers only', 'أرقام الاختبار فقط'), disabled: !canManage }, { value: 'on', label: t('On', 'يعمل'), disabled: !canManage }]} />
            {p.mode === 'test' && <TextField label={t('Test numbers with country code, one per line', 'أرقام الاختبار بمفتاح الدولة، رقم في كل سطر')} value={phones} textarea rows={3} dir="ltr" disabled={!canManage}
              onChange={(v) => { setPhones(v); setPolicy({ test_phones: v.split(/\n/).map((x) => x.trim()).filter(Boolean) }); }} />}
            {noManage && <p className="wa-reason">{noManage}</p>}
          </Group>
          <Group label={t('Reply hours', 'أوقات الرد')} hint={t('Team hours follow the Sales workspace\'s time zone.', 'ساعات الفريق بتوقيت مساحة المبيعات.')}>
            <ChoiceButtons label={t('It may answer', 'يرد')} value={p.schedule_mode} onChange={(v) => setPolicy({ schedule_mode: v as AgentPolicy['schedule_mode'] })}
              options={[{ value: 'outside_hours', label: t('Outside team hours', 'خارج ساعات الفريق'), disabled: !canManage }, { value: 'inside_hours', label: t('During team hours', 'داخل ساعات الفريق'), disabled: !canManage }, { value: 'always', label: t('Any time', 'في أي وقت'), disabled: !canManage }]} />
            {p.schedule_mode !== 'always' && <>
              <div className="wa-words__chips" role="group" aria-label={t('Team days', 'أيام الفريق')}>
                {DAYS.map((n, i) => <FilterChip key={n} pressed={p.work_days.includes(n)} disabled={!canManage} onChange={(on) => setPolicy({ work_days: on ? [...p.work_days, n] : p.work_days.filter((v) => v !== n) })}>{DAY_NAMES[lang][i]}</FilterChip>)}
              </div>
              <div className="wa-row wa-row--two">
                <SearchPicker label={t('Team hours start', 'تبدأ ساعات الفريق')} noRecent disabled={!canManage} value={String(p.start_hour)} valueLabel={hourLabel(p.start_hour)}
                  options={Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: hourLabel(h) }))} onChange={(v) => setPolicy({ start_hour: Number(v) })} />
                <SearchPicker label={t('Team hours end', 'تنتهي ساعات الفريق')} noRecent disabled={!canManage} value={String(p.end_hour)} valueLabel={hourLabel(p.end_hour)}
                  options={Array.from({ length: 24 }, (_, i) => i + 1).filter((h) => h > p.start_hour).map((h) => ({ value: String(h), label: hourLabel(h) }))} onChange={(v) => setPolicy({ end_hour: Number(v) })} />
              </div>
            </>}
          </Group>
          <Group label={t('Limits and waiting', 'الحدود والانتظار')}>
            <div className="wa-row wa-row--two">
              <NumberField t={t} label={t('Most replies in one conversation', 'أقصى عدد ردود في المحادثة')} value={p.max_turns} min={1} max={100} disabled={!canManage} hint={t('At the limit a person gets the chat.', 'عند الحد تنتقل المحادثة إلى موظف.')} onChange={(n) => setPolicy({ max_turns: n })} />
              <NumberField t={t} label={t('Wait before replying, in seconds', 'الانتظار قبل الرد بالثواني')} value={r.wait_seconds} min={WAIT_SECONDS.min} max={WAIT_SECONDS.max} disabled={!canRules}
                hint={t('So messages sent in a row get one reply; never more than 60 seconds from the first.', 'حتى تُجمع الرسائل المتتالية في رد واحد، وبحد أقصى 60 ثانية من أولها.')} onChange={(n) => setRules({ wait_seconds: n })} />
            </div>
          </Group>
          <Group label={t('Time zone for visit times', 'المنطقة الزمنية لمواعيد الزيارة')} hint={t('Visit times customers agree are in this time zone, and "today" for the greeting follows it.', 'مواعيد الزيارة التي يتفق عليها العميل بهذا التوقيت، و«اليوم» في التحية يتبعه.')}>
            <ChoiceButtons label={t('Time zone for visit times', 'المنطقة الزمنية لمواعيد الزيارة')} value={r.visit_timezone} onChange={(v) => setRules({ visit_timezone: v as VisitTimezone })}
              options={zones.map((z) => ({ value: z.key, label: zoneLabel(z.key), disabled: !canRules }))} />
          </Group>
        </StepCard>

        <StepCard step={2} id="wa-knows" title={t('What it knows', 'ما يعرفه')} hint={t('Approve each project it may talk about. It never guesses which projects are allowed.', 'اعتمد كل مشروع يتكلم عنه. لا يفترض المشاريع المسموح بها.')}>
          {!draft.projects.length ? <EmptyState message={t('Your projects appear here once they exist in the projects list.', 'تظهر مشاريعك هنا بعد إضافتها إلى قائمة المشاريع.')} /> : <ul className="wa-list">
            {draft.projects.map((x) => <li key={x.id} className="wa-list__item">
              <Switch label={x.name} description={x.enabled ? t('Approved for the assistant', 'معتمد للمساعد') : t('Not approved', 'غير معتمد')} checked={x.enabled} disabled={!canManage} onChange={(on) => changeProject(x.id, { enabled: on })} />
              <Button tone="quiet" aria-expanded={openProject === x.id} onClick={() => setOpenProject(openProject === x.id ? '' : x.id)}>{openProject === x.id ? t('Close the facts', 'إغلاق المعلومات') : t('Edit its facts', 'تعديل المعلومات')}</Button>
              {openProject === x.id && <div className="wa-row" data-wide="">
                <div className="wa-row wa-row--two">{KNOWLEDGE_SHORT.map(([key, en, arabic]) => <TextField key={key} label={t(en, arabic)} value={String(x.knowledge[key] ?? '')} disabled={!canManage} onChange={(v) => changeProject(x.id, { knowledge: { ...x.knowledge, [key]: v } })} />)}</div>
                {KNOWLEDGE_LONG.map(([key, en, arabic]) => <TextField key={key} label={t(en, arabic)} value={String(x.knowledge[key] ?? '')} textarea rows={3} disabled={!canManage} onChange={(v) => changeProject(x.id, { knowledge: { ...x.knowledge, [key]: v } })} />)}
                {!!x.assets?.length && <Group label={t('Files it may send, up to four', 'ملفات يرسلها، أربعة كحد أقصى')}>
                  <div className="wa-words__chips">{x.assets.map((f) => { const ids = Array.isArray(x.knowledge.customer_asset_ids) ? x.knowledge.customer_asset_ids as string[] : []; const on = ids.includes(f.id);
                    return <FilterChip key={f.id} pressed={on} disabled={!canManage || (!on && ids.length >= 4)} onChange={(v) => changeProject(x.id, { knowledge: { ...x.knowledge, customer_asset_ids: v ? [...ids, f.id] : ids.filter((i) => i !== f.id) } })}>{f.name}</FilterChip>; })}</div>
                </Group>}
              </div>}
            </li>)}
          </ul>}
        </StepCard>

        <StepCard step={3} id="wa-rules" title={t('Rules before the AI', 'قواعد قبل الذكاء الاصطناعي')} hint={t('Checked in this order before any AI, at no AI cost. Built-in words always apply; you add your own.', 'تُفحص بهذا الترتيب قبل الذكاء الاصطناعي وبلا تكلفة. الكلمات المدمجة تعمل دائماً، وتضيف كلماتك.')}>
          {noRules && <p className="wa-reason">{noRules}</p>}
          <Group label={t('Opt-out words', 'كلمات إيقاف الرسائل')} hint={t('A customer who writes one is never messaged again, on any line. You can add words; the built-in ones always stay.', 'العميل الذي يكتب إحداها لا يُراسل مرة أخرى على أي خط. تضيف كلمات، والمدمجة تبقى دائماً.')}>
            <WordList t={t} anywhere heading={t('Anywhere in a message', 'أينما وردت في الرسالة')} label={t('Add a word that stops messages', 'أضف كلمة توقف الرسائل')} words={r.opt_out_phrases} locked={DEFAULT_OPT_OUT_PHRASES} disabled={!canRules} disabledReason={noRules} onChange={(w) => setRules({ opt_out_phrases: w })} />
            <WordList t={t} heading={t('When it is the whole message', 'حين تكون الرسالة كلها هذه الكلمة')} label={t('Add a word that stops messages on its own', 'أضف كلمة توقفها وحدها')} words={r.opt_out_exact} locked={DEFAULT_OPT_OUT_EXACT} disabled={!canRules} disabledReason={noRules} onChange={(w) => setRules({ opt_out_exact: w })} />
          </Group>
          <Group label={t('Outside brokers', 'الوسطاء الخارجيون')} hint={t('When a broker or marketer writes about their own buyers.', 'حين يكتب وسيط أو مسوق عن عملائه.')}>
            <ChoiceButtons label={t('What it does with them', 'ماذا يفعل معهم')} value={p.broker_policy} onChange={(v) => setPolicy({ broker_policy: v as AgentPolicy['broker_policy'] })}
              options={BROKER_POLICIES.map((b) => ({ value: b.key, label: label(b), disabled: !canManage }))} />
            <p className="wa-note">{t(BROKER_POLICIES.find((b) => b.key === p.broker_policy)!.hint_en, BROKER_POLICIES.find((b) => b.key === p.broker_policy)!.hint_ar)}</p>
            {p.broker_policy !== 'answer' && <>
              <p className="wa-note">{examples('broker')}</p>
              <WordList t={t} anywhere label={t('Add a word that means a broker', 'أضف كلمة تدل على وسيط')} words={r.broker.words} disabled={!canRules} disabledReason={noRules} onChange={(w) => setRules({ broker: { ...r.broker, enabled: true, words: w } })} />
            </>}
            {p.broker_policy === 'decline' && <div className="wa-row wa-row--two">{lineField('broker_ar', t('Decline line in Arabic', 'جملة الاعتذار بالعربية'))}{lineField('broker_en', t('Decline line in English', 'جملة الاعتذار بالإنجليزية'))}</div>}
          </Group>
          <Group label={t('A bare greeting', 'التحية وحدها')} hint={t('A message that is only a greeting gets the fixed greeting, once a day; later the same day the AI carries on instead.', 'رسالة فيها تحية فقط يُرد عليها بالترحيب الثابت مرة في اليوم، وبعدها في اليوم نفسه يكمل الذكاء الاصطناعي.')}>
            <Switch label={t('Answer a bare greeting with the fixed greeting', 'الرد على التحية وحدها بالترحيب الثابت')} description={r.greeting.enabled ? t('On', 'يعمل') : t('Off: the AI answers greetings.', 'متوقف: يرد الذكاء الاصطناعي على التحية.')} checked={r.greeting.enabled} disabled={!canRules} onChange={(on) => setRules({ greeting: { ...r.greeting, enabled: on } })} />
            {r.greeting.enabled && <>
              <WordList t={t} label={t('Add a greeting', 'أضف تحية')} words={r.greeting.words} disabled={!canRules} disabledReason={noRules} onChange={(w) => setRules({ greeting: { ...r.greeting, words: w } })} />
              <div className="wa-row wa-row--two">
                <TextField label={t('Its reply in Arabic', 'الرد بالعربية')} value={r.greeting.reply_ar} textarea rows={2} maxLength={300} dir="rtl" disabled={!canRules} hint={t('Empty: the greeting from «How it talks».', 'فارغ: الترحيب من «كيف يتكلم».')} onChange={(v) => setRules({ greeting: { ...r.greeting, reply_ar: v } })} />
                <TextField label={t('Its reply in English', 'الرد بالإنجليزية')} value={r.greeting.reply_en} textarea rows={2} maxLength={300} dir="ltr" disabled={!canRules} hint={t('Empty: the greeting from «How it talks».', 'فارغ: الترحيب من «كيف يتكلم».')} onChange={(v) => setRules({ greeting: { ...r.greeting, reply_en: v } })} />
              </div>
            </>}
          </Group>
          <Group label={t('Topics it refuses', 'مواضيع يعتذر عنها')} hint={t('It declines these in one fixed line and answers the rest. Whatever is ticked, it never states a fact that is not verified.', 'يعتذر عنها بجملة ثابتة ويكمل البقية. وفي كل حال لا يذكر معلومة غير موثقة.')}>
            <ul className="wa-list">{REFUSED_TOPICS.map((topic) => { const on = p.refused_topics.includes(topic.key as RefusedTopic); return <li key={topic.key} className="wa-list__item">
              <Switch label={label(topic)} description={on ? t('Refused', 'يعتذر عنه') : t('Not refused', 'لا يعتذر عنه')} checked={on} disabled={!canManage}
                onChange={(v) => setPolicy({ refused_topics: v ? [...p.refused_topics, topic.key] : p.refused_topics.filter((k) => k !== topic.key) })} />
              {on && <div data-wide=""><WordList t={t} anywhere label={t('Add a word for this topic', 'أضف كلمة لهذا الموضوع')} words={r.topics[topic.key as RefusedTopic]} disabled={!canRules} disabledReason={noRules}
                onChange={(w) => setRules({ topics: { ...r.topics, [topic.key]: w } })} /></div>}
            </li>; })}</ul>
            <div className="wa-row wa-row--two">{lineField('refusal_ar', t('Refusal line in Arabic', 'جملة الاعتذار عن الموضوع بالعربية'))}{lineField('refusal_en', t('Refusal line in English', 'جملة الاعتذار عن الموضوع بالإنجليزية'))}</div>
          </Group>
        </StepCard>

        <StepCard step={4} id="wa-talks" title={t('How it talks', 'كيف يتكلم')} hint={t(`It speaks for ${companyDisplayName(settings.company, lang) || t('your company', 'شركتك')}, from the company profile.`, `يتكلم باسم ${companyDisplayName(settings.company, lang) || 'شركتك'}، من ملف الشركة.`)}>
          <Group label={t('Name', 'الاسم')} hint={t('Leave empty for no name. It always says it is an assistant when asked.', 'اتركه فارغاً بلا اسم. وفي كل حال يقول إنه مساعد آلي إذا سُئل.')}>
            <div className="wa-row wa-row--two">
              <TextField label={t('Name in Arabic', 'الاسم بالعربية')} value={p.assistant_name_ar} maxLength={40} dir="rtl" disabled={!canManage} onChange={(v) => setPolicy({ assistant_name_ar: v })} />
              <TextField label={t('Name in English', 'الاسم بالإنجليزية')} value={p.assistant_name_en} maxLength={40} dir="ltr" disabled={!canManage} onChange={(v) => setPolicy({ assistant_name_en: v })} />
            </div>
          </Group>
          <Group label={t('Tone and language', 'الأسلوب واللغة')}>
            <ChoiceButtons label={t('Tone', 'الأسلوب')} value={p.tone} onChange={(v) => setPolicy({ tone: v as AgentPolicy['tone'] })} options={ASSISTANT_TONES.map((x) => ({ value: x.key, label: label(x), disabled: !canManage }))} />
            <ChoiceButtons label={t('Language', 'اللغة')} value={p.languages} onChange={(v) => setPolicy({ languages: v as AgentPolicy['languages'] })}
              options={[{ value: 'ar', label: t('Arabic', 'العربية'), disabled: !canManage }, { value: 'en', label: t('English', 'الإنجليزية'), disabled: !canManage }, { value: 'both', label: t('The customer\'s language', 'لغة العميل'), disabled: !canManage }]} />
          </Group>
          <Group label={t('Greeting and after-hours line', 'الترحيب وجملة خارج الدوام')} hint={t('Sent word for word as the first line of a conversation. You may use {{company}} and {{assistant}}. No links or numbers.', 'تُرسل كما هي في أول المحادثة. يمكنك استخدام {{company}} و{{assistant}}. بلا روابط أو أرقام.')}>
            <div className="wa-row wa-row--two">{([['greeting_ar', 'Greeting in Arabic', 'الترحيب بالعربية', 'rtl'], ['greeting_en', 'Greeting in English', 'الترحيب بالإنجليزية', 'ltr'], ['after_hours_ar', 'After hours in Arabic', 'خارج الدوام بالعربية', 'rtl'], ['after_hours_en', 'After hours in English', 'خارج الدوام بالإنجليزية', 'ltr']] as const)
              .map(([key, en, arabic, dir]) => <TextField key={key} label={t(en, arabic)} value={p[key]} textarea rows={2} maxLength={300} dir={dir} disabled={!canManage} onChange={(v) => setPolicy({ [key]: v })} />)}</div>
          </Group>
          <Group label={t('Questions it asks', 'الأسئلة التي يسألها')} hint={t('One at a time, in this order, skipping what the customer already said.', 'سؤال واحد كل مرة بهذا الترتيب، ويتجاوز ما قاله العميل.')}>
            <ol className="wa-list">{asked.map((key, i) => { const row = QUALIFYING_QUESTIONS.find((x) => x.key === key)!; return <li key={key} className="wa-list__item"><span className="wa-list__name">{i + 1}. {label(row)}</span><span className="wa-list__actions">
              <IconButton label={t(`Move ${row.label_en} up`, `نقل ${row.label_ar} لأعلى`)} icon={icons.arrowRight({ size: 20, style: { transform: 'rotate(-90deg)' } })} disabled={!canManage || i === 0} onClick={() => move(key, -1)} />
              <IconButton label={t(`Move ${row.label_en} down`, `نقل ${row.label_ar} لأسفل`)} icon={icons.arrowRight({ size: 20, style: { transform: 'rotate(90deg)' } })} disabled={!canManage || i === asked.length - 1} onClick={() => move(key, 1)} />
              <IconButton label={t(`Remove ${row.label_en}`, `إزالة ${row.label_ar}`)} icon={icons.close({ size: 20 })} disabled={!canManage} onClick={() => setPolicy({ qualifying_questions: asked.filter((k) => k !== key) })} />
            </span></li>; })}</ol>
            <div className="wa-words__chips" role="group" aria-label={t('Add a question', 'إضافة سؤال')}>{QUALIFYING_QUESTIONS.filter((x) => !asked.includes(x.key)).map((x) => <FilterChip key={x.key} pressed={false} disabled={!canManage} onChange={() => setPolicy({ qualifying_questions: [...asked, x.key] })}>+ {label(x)}</FilterChip>)}</div>
          </Group>
        </StepCard>

        <StepCard step={5} id="wa-handover" title={t('When it hands over', 'متى يحوّل لموظف')} hint={t('A person gets the chat with a sales task and a notice; the assistant stops in it until someone resumes it.', 'يستلم موظف المحادثة بمهمة مبيعات وتنبيه، ويتوقف المساعد فيها حتى يستأنفه أحد.')}>
          <ul className="wa-list">{HANDOVER_TRIGGERS.map((row) => { const key = row.key as HandoverTrigger; const locked = LOCKED_TRIGGERS.includes(key); const on = locked || p.handover.triggers.includes(key); const signal = (SIGNAL_TRIGGERS as readonly string[]).includes(key) ? key as SignalTrigger : null;
            return <li key={key} className="wa-list__item">
              <Switch label={label(row)} description={locked ? t(LOCKED_LINES[key]![0], LOCKED_LINES[key]![1]) : on ? t('Hands over', 'يحوّل') : t('Stays with the assistant', 'يبقى مع المساعد')}
                checked={on} disabled={!canManage || locked} onChange={(v) => setHandover({ triggers: v ? [...p.handover.triggers, key] : p.handover.triggers.filter((k) => k !== key) })} />
              {on && signal && <div data-wide="" className="wa-words"><p className="wa-note">{examples(signal)}</p>
                <WordList t={t} anywhere label={t('Add a word for this', 'أضف كلمة لهذا')} words={r.signals[signal]} disabled={!canRules} disabledReason={noRules} onChange={(w) => setRules({ signals: { ...r.signals, [signal]: w } })} /></div>}
              {on && key === 'high_budget' && <div data-wide=""><NumberField t={t} label={t('Budget line in riyals', 'حد الميزانية بالريال')} value={p.handover.budget_line} min={0} max={999999999} disabled={!canManage} suffix={t('SAR', 'ريال')}
                hint={t('A budget at or above it hands over: a saved one once, on the first reply; a new one whenever it is stated.', 'الميزانية عند الحد أو فوقه تحوّل: المحفوظة مرة عند أول رد، والجديدة كلما ذُكرت.')} onChange={(n) => setHandover({ budget_line: n })} /></div>}
            </li>; })}</ul>
          <Group label={t('Who receives it', 'من يستلم')}>
            <ChoiceButtons label={t('Who receives it', 'من يستلم')} value={p.handover.recipient} onChange={(v) => setHandover({ recipient: v as AgentPolicy['handover']['recipient'] })}
              options={[{ value: 'owner', label: t('The client\'s sales owner', 'مسؤول المبيعات للعميل'), disabled: !canManage }, { value: 'person', label: t('A person I choose', 'شخص أحدده'), disabled: !canManage }]} />
            {p.handover.recipient === 'person' && <SearchPicker label={t('Person', 'الشخص')} options={people} value={p.handover.recipient_user_id ?? ''} disabled={!canManage} noRecent onChange={(v) => setHandover({ recipient_user_id: v || null })} />}
            <p className="wa-note">{t('The client\'s owner does not change.', 'لا يتغير مسؤول العميل.')}</p>
          </Group>
          <Group label={t('Hand-over line', 'جملة التحويل')} hint={t('Sent to the customer when a person takes over.', 'تُرسل للعميل حين يتولى موظف.')}>
            <div className="wa-row wa-row--two">{lineField('handover_ar', t('In Arabic', 'بالعربية'))}{lineField('handover_en', t('In English', 'بالإنجليزية'))}</div>
          </Group>
        </StepCard>

        <StepCard step={6} id="wa-followups" title={t('Follow-ups', 'المتابعات')} hint={t('If a customer goes quiet. A reply stops them, and every round obeys the mode, reply hours and reply limit.', 'إذا توقف العميل عن الرد. رده يوقفها، وكل جولة تلتزم بالوضع وأوقات الرد وحد الردود.')}>
          <Switch label={t('Follow up when a customer goes quiet', 'المتابعة عند توقف العميل عن الرد')} description={p.followups.enabled ? t('On', 'يعمل') : t('Off', 'متوقف')} checked={p.followups.enabled} disabled={!canManage} onChange={(on) => setPolicy({ followups: { ...p.followups, enabled: on } })} />
          <Group label={t('Rounds', 'الجولات')}>
            <ChoiceButtons label={t('Rounds', 'الجولات')} value={String(gaps.length)} onChange={(v) => { const n = Number(v); setPolicy({ followups: { ...p.followups, gaps_days: Array.from({ length: n }, (_, i) => gaps[i] ?? DEFAULT_ASSISTANT_SETTINGS.followups.gaps_days[i] ?? 7) } }); }}
              options={Array.from({ length: MAX_FOLLOWUP_ROUNDS }, (_, i) => ({ value: String(i + 1), label: String(i + 1), disabled: !canManage }))} />
            <div className="wa-row wa-row--two">{gaps.map((gap, i) => <NumberField key={i} t={t} label={i === 0 ? t('Round 1: how many days after the last message', 'الجولة 1: بعد كم يوم من آخر رسالة') : t(`Round ${i + 1}: how many days after round ${i}`, `الجولة ${i + 1}: بعد كم يوم من الجولة ${i}`)} value={gap} min={1} max={60} disabled={!canManage}
              onChange={(n) => setPolicy({ followups: { ...p.followups, gaps_days: gaps.map((g, at) => (at === i ? n : g)) } })} />)}</div>
          </Group>
          <Group label={t('What it sends', 'ما يرسله')} hint={t('Word for word. You may use {{company}}. No links or numbers. The last message is the last round\'s. A change applies to follow-ups scheduled from now on. The same wording is the «The assistant follows up» sequence in Sales settings.', 'كما هي. يمكنك استخدام {{company}}. بلا روابط أو أرقام. الرسالة الأخيرة للجولة الأخيرة. التغيير ينطبق على المتابعات المجدولة من الآن. هذه النصوص نفسها هي تسلسل «متابعة المساعد» في إعدادات المبيعات.')}>
            <div className="wa-row wa-row--two">{([['check_in_ar', 'Check-in in Arabic', 'رسالة المتابعة بالعربية', 'rtl'], ['check_in_en', 'Check-in in English', 'رسالة المتابعة بالإنجليزية', 'ltr'], ['last_ar', 'Last message in Arabic', 'الرسالة الأخيرة بالعربية', 'rtl'], ['last_en', 'Last message in English', 'الرسالة الأخيرة بالإنجليزية', 'ltr']] as const)
              .map(([key, en, arabic, dir]) => <TextField key={key} label={t(en, arabic)} value={draft.wording[key]} textarea rows={2} maxLength={300} dir={dir} disabled={!canRules} onChange={(v) => setWording({ [key]: v })} />)}</div>
            {noRules && <p className="wa-reason">{noRules}</p>}
          </Group>
        </StepCard>

        <StepCard id="wa-locked" title={t('Locked', 'ثابت لا يتغير')} hint={t('These protect customers and the company, whatever is chosen above.', 'تحمي العملاء والشركة مهما كانت الاختيارات أعلاه.')}>
          <ul className="wa-steps">
            <li>{t('The number checks: every number comes from verified facts or the customer\'s own words.', 'فحص الأرقام: كل رقم من معلومة موثقة أو من كلام العميل.')}</li>
            <li>{t('It never states distances or travel times, and never says something was booked or sent.', 'لا يذكر مسافات أو أوقات وصول، ولا يقول «تم الحجز» أو «تم الإرسال».')}</li>
            <li>{t('The pause: when a person replies or takes over, the assistant stops.', 'الإيقاف عند تدخل موظف: إذا رد موظف أو تولى المحادثة يتوقف المساعد.')}</li>
            <li>{t('The built-in opt-out words, and asking for a person or complaining always reaching a person.', 'كلمات الإيقاف المدمجة، ووصول من يطلب موظفاً أو يشتكي إلى موظف دائماً.')}</li>
          </ul>
        </StepCard>

        <StepCard id="wa-review" title={t('Team review', 'مراجعة الفريق')} hint={t('What the assistant left for a person. Marking an item reviewed books nothing and changes no client data.', 'ما تركه المساعد لموظف. إغلاق المراجعة لا يحجز شيئاً ولا يغير بيانات العميل.')}>
          {!feed.review.length && !feed.conversations.length && !feed.deliveries.length && !feed.jobs.length
            ? <EmptyState message={t('Questions, visit requests and hand-overs appear here once the assistant is answering.', 'تظهر هنا الأسئلة وطلبات الزيارة والتحويلات بعد أن يبدأ المساعد بالرد.')} />
            : <ul className="wa-list">
              {feed.review.map((x) => <li key={x.id} className="wa-list__item">
                <span className="wa-list__name">{({ question: t('Question for the team', 'سؤال للفريق'), handoff: t('Human follow-up', 'متابعة بشرية'), visit_request: t('Visit request', 'طلب زيارة'), visit_report: t('Reported visit', 'زيارة مبلّغ عنها'), preferences: t('Preference review', 'مراجعة التفضيلات') } as Record<string, string>)[x.kind] ?? x.kind}</span>
                <a className="wa-reason" href={`/model/clients/${x.client_id}`}>{t('Open the client', 'فتح العميل')}</a>
                <p data-wide="" dir="auto">{String(x.payload.question ?? x.payload.note ?? x.payload.customer_evidence ?? '')}</p>
                {x.kind === 'preferences' && <ul data-wide="" className="wa-note">{preferenceReviewLines((x.payload.changes ?? {}) as Record<string, unknown>, ar).map((line) => <li key={line}>{line}</li>)}</ul>}
                {x.status === 'answered' ? <p className="wa-note">{t('Answer saved, waiting to be sent', 'تم حفظ الإجابة، بانتظار الإرسال')}</p> : <div className="wa-row" data-wide="">
                  {x.kind === 'question' && <><TextField label={t('Verified answer', 'الإجابة الموثقة')} value={answers[x.id] ?? ''} textarea rows={2} onChange={(v) => setAnswers((a) => ({ ...a, [x.id]: v }))} />
                    <Button tone="secondary" disabledReason={answers[x.id]?.trim() ? undefined : t('Write the answer first.', 'اكتب الإجابة أولاً.')} onClick={() => rowAct(x.id, () => onReview(x.id, 'answer', answers[x.id]))}>{t('Save the answer', 'حفظ الإجابة')}</Button></>}
                  <Button tone="quiet" onClick={() => rowAct(x.id, () => onReview(x.id, 'handled'))}>{t('Mark reviewed', 'تمت المراجعة')}</Button>
                </div>}
                {rowError(x.id)}
              </li>)}
              {feed.conversations.map((c) => <li key={c.session + c.chat_wid} className="wa-list__item">
                <a className="wa-reason" href={`/model/clients/${c.client_id}`}>{t('Client record', 'سجل العميل')}</a>
                <span>{t(`${c.turns} replies`, `${c.turns} ردود`)}</span>
                <Button tone="secondary" onClick={() => rowAct(c.session + c.chat_wid, () => onControl(c.session, c.chat_wid, c.status === 'active' ? 'pause' : 'resume'))}>{c.status === 'active' ? t('Pause in this chat', 'إيقاف في هذه المحادثة') : t('Resume for future messages', 'استئناف للرسائل القادمة')}</Button>
                {rowError(c.session + c.chat_wid)}
              </li>)}
              {feed.deliveries.map((d) => <li key={d.id} className="wa-list__item">
                <a className="wa-reason" href={`/model/clients/${d.client_id}`}>{d.reconcile_error ? t('Check the chat history', 'راجع سجل المحادثة') : t('A reply may not have arrived: check the chat before anything else', 'قد لا يكون الرد وصل: راجع المحادثة قبل أي شيء')}</a>
                {onResolve && <div className="wa-row" data-wide="">
                  <TextField label={t('Review note', 'ملاحظة المراجعة')} value={notes[d.id] ?? ''} onChange={(v) => setNotes((n) => ({ ...n, [d.id]: v }))} />
                  <Button tone="secondary" disabledReason={notes[d.id]?.trim() ? undefined : t('Write a note first.', 'اكتب ملاحظة أولاً.')} onClick={() => rowAct(d.id, () => onResolve(d.id, notes[d.id]!))}>{t('Stop it and pause the assistant here', 'إيقافها وإيقاف المساعد هنا')}</Button>
                </div>}
                {rowError(d.id)}
              </li>)}
              {feed.jobs.length > 0 && <li className="wa-list__item"><span>{t(`${feed.jobs.length} replies could not be prepared and need a look`, `${feed.jobs.length} ردود تعذر تجهيزها وتحتاج مراجعة`)}</span></li>}
            </ul>}
        </StepCard>
      </div>

      <aside className="wa-assistant__aside" aria-label={t('Try it', 'جرّبه')}>
        <RulesTry t={t} ar={ar} settings={draft.policy} rules={draft.rules} company={settings.company} canTry={settings.can_try} tryRunner={tryRunner} dirty={dirty}
          silent={p.mode === 'off' || !running || !ai.activated} />
      </aside>
    </div>

    {(canManage || canRules) && <div className="wa-save">
      <div className="wa-save__text">
        {saveError
          ? <p role="alert" className="wa-problem">{saveError}</p>
          : <p className={problem && dirty ? 'wa-problem' : 'wa-note'} role={problem && dirty ? 'alert' : undefined}>{dirty ? problem ?? t('Unsaved changes, kept on this device until you save.', 'تغييرات لم تُحفظ، محفوظة على هذا الجهاز حتى تحفظها.') : t('Everything is saved.', 'كل شيء محفوظ.')}</p>}
      </div>
      <div className="wa-save__actions">
        {/* One action: after a failure the same button says «إعادة المحاولة». */}
        <Button tone="main" savable disabledReason={saveError ? undefined : saveReason} busy={busy} onClick={save}>{saveError ? t('Try again', 'إعادة المحاولة') : t('Save changes', 'حفظ التغييرات')}</Button>
      </div>
    </div>}
  </div>;
}
