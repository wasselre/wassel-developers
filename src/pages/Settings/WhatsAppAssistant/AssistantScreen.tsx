/**
 * The WhatsApp assistant's settings (Settings → WhatsApp → «مساعد واتساب»), one card per step of the
 * assistant, top to bottom: when it answers, what it knows, the rules before the AI, how it talks,
 * when it hands over, follow-ups. A "try it" panel sits beside the cards on a computer and under them
 * on a phone. Model, history and caching are shown, never edited. The browser only hides what someone
 * cannot use: the database enforces assistant.view, assistant.manage, assistant.rules, assistant.stop
 * and assistant.try.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';
import { FilterChip } from '@/components/ui/standard/Chips';
import { Switch, TextField } from '@/components/ui/standard/Field';
import { useDraft } from '@/components/ui/standard/useDraft';
import { SearchPicker } from '@/components/ui/standard/SearchPicker';
import { HelpButton } from '@/components/ui/standard/HelpButton';
import { KeyFigures } from '@/components/ui/standard/KeyFigure';
import { ActionsMenu } from '@/components/ui/standard/ActionsMenu';
import { EmptyLine } from '@/components/ui/standard/EmptyLine';
import type { PublicCompanyProfile } from '@/lib/companyProfile/format';
import { companyDisplayName } from '@/lib/companyProfile/format';
import type { TryApi } from '@/lib/whatsappAgent/client';
import type { AgentPolicy } from '@/lib/whatsappAgent/types';
import { preferenceReviewLines } from '@/lib/whatsappAgent/preferenceReview';
import { reviewKindLine } from '@/lib/whatsappAgent/reviewKinds';
import {
  ASSISTANT_TONES, BROKER_POLICIES, DEFAULT_ASSISTANT_SETTINGS, HANDOVER_TRIGGERS, LOCKED_TRIGGERS, MAX_FOLLOWUP_ROUNDS, QUALIFYING_QUESTIONS, REFUSED_TOPICS,
  assistantNameOk, openingLineProblem, type HandoverTrigger, type RefusedTopic,
} from '@/lib/whatsappAgent/settings';
import {
  BUILT_IN_COUNTS, DEFAULT_OPT_OUT_EXACT, DEFAULT_OPT_OUT_PHRASES, SIGNAL_TRIGGERS, VISIT_TIMEZONES, WAIT_SECONDS, defaultFixedLine, followupWordingProblem,
  rulesProblem, type AssistantRules, type FixedLineKey, type FollowupWording, type VisitTimezone,
} from '@/lib/whatsappAgent/rules';
import { More, NumberField, SettingRow, SettingsCard, WordList, type T } from './parts';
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

/** Bidi isolates (B6.6): a Latin code inside Arabic keeps its own order. */
const LRI = '\u2066';
const PDI = '\u2069';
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
  // B6.6: the Latin offset is isolated so its brackets never turn round inside Arabic.
  const zoneLabel = (key: VisitTimezone) => key === 'Asia/Dubai' ? t('UTC+4 (Dubai and Muscat)', `دبي ومسقط (${LRI}UTC+4${PDI})`) : `${label(VISIT_TIMEZONES.find((z) => z.key === key)!)} (${LRI}UTC+${VISIT_TIMEZONES.find((z) => z.key === key)!.offset_minutes / 60}${PDI})`;
  const people = settings.people.map((x) => ({ value: x.id, label: ar ? x.name_ar || x.name_en : x.name_en || x.name_ar }));
  const asked = p.qualifying_questions;
  const gaps = p.followups.gaps_days;
  const label = (row: { label_ar: string; label_en: string }) => (ar ? row.label_ar : row.label_en);
  const lineField = (key: FixedLineKey, labelText: string) => <TextField key={key} label={labelText} value={r.lines[key]} textarea rows={2} maxLength={300} dir={key.endsWith('_ar') ? 'rtl' : 'ltr'} disabled={!canRules}
    hint={t(`Empty: «${defaultFixedLine(key)}»`, `فارغة: «${defaultFixedLine(key)}»`)} onChange={(v) => setLine(key, v)} />;

  const nothingWaiting = !feed.review.length && !feed.conversations.length && !feed.deliveries.length && !feed.jobs.length;
  const activeChats = feed.conversations.filter((c) => c.status === 'active').length;
  const waiting = feed.review.length + feed.deliveries.length + (feed.jobs.length ? 1 : 0);
  const onOff = (on: boolean) => (on ? t('On', 'يعمل') : t('Off', 'متوقف'));
  const knowsAll = p.knows_all_projects === true;
  const topicOn = (key: string) => p.refused_topics.includes(key as RefusedTopic);

  // v2 (9 Dec 2026, owner review): compact cards in two columns (P13.K5), one row per setting, explanations behind ⓘ,
  // word lists and texts folded in place (P13.S8.1: nothing dropped). The built-in lists come from real chats.
  return <div className="wa-assistant" dir={ar ? 'rtl' : 'ltr'} aria-label={t('WhatsApp assistant', 'مساعد واتساب')}>
    {(readOnly || stopNote || stopError || wroteWhileStopped > 0) && <div className="wa-assistant__notes">
      {readOnly && <p className="wa-reason" data-read-only="">{t('View only: your role can see these settings but not change them.', 'للاطلاع فقط: دورك يتيح رؤية هذه الإعدادات دون تعديلها.')}</p>}
      {wroteWhileStopped > 0 && <p className="wa-note">{t(`${wroteWhileStopped} customer(s) wrote while it was stopped; their chats went to their sales owners.`, `كتب ${arabicCount(wroteWhileStopped, ['عميل واحد', 'عميلان', 'عملاء', 'عميلاً'])} أثناء الإيقاف، فذهبت محادثاتهم إلى مسؤوليهم.`)}</p>}
      {stopNote && <p role="status" className="wa-done">{stopNote}</p>}
      {stopError && <p role="alert" className="wa-problem">{stopError}</p>}
    </div>}

    <KeyFigures label={t('Assistant figures', 'أرقام المساعد')} items={[
      { key: 'chats', label: t('Active chats', 'محادثات نشطة'), value: activeChats },
      { key: 'waiting', label: t('Waiting for the team', 'بانتظار الفريق'), value: waiting },
      { key: 'projects', label: t('Projects it knows', 'مشاريع يعرفها'), value: approved, hint: knowsAll ? t('All, with inventory', 'كلها مع المخزون') : undefined },
      // v3 (P13.S1.3, P13.F1): the status tags live in this box, so no row of tags sits above the figures.
      { key: 'status', label: t('Status', 'الحالة'), kind: 'text', value: running ? modeLabel : t('Emergency stop on', 'الإيقاف الطارئ مفعّل'),
        hint: `${settings.line_ready ? t('Sales line ready', 'خط المبيعات جاهز') : t('No sales line paired', 'لا يوجد خط مبيعات مربوط')} · ${ai.activated ? t('Replies switched on', 'الردود مفعّلة') : t('Replies not switched on yet', 'الردود غير مفعّلة بعد')}` },
    ]} />
    <div className="wa-assistant__layout">
      <div className="wa-assistant__cards">
        <div className="wa-assistant__col">
          <SettingsCard id="wa-when" title={t('When it answers', 'متى يرد')} help={<p>{t('Nothing goes out outside these, follow-ups included.', 'لا يخرج شيء خارج هذه الحدود، حتى المتابعات.')}</p>}>
            <SettingRow label={t('Mode', 'الوضع')}>
              <ChoiceButtons label={t('Mode', 'الوضع')} value={p.mode} onChange={(v) => setPolicy({ mode: v as AgentPolicy['mode'] })}
                options={[{ value: 'off', label: t('Off', 'متوقف'), disabled: !canManage }, { value: 'test', label: t('Test', 'تجربة'), disabled: !canManage }, { value: 'on', label: t('On', 'يعمل'), disabled: !canManage }]} />
            </SettingRow>
            {p.mode === 'test' && <TextField label={t('Test numbers, one per line', 'أرقام التجربة، رقم في كل سطر')} value={phones} textarea rows={2} dir="ltr" disabled={!canManage}
              onChange={(v) => { setPhones(v); setPolicy({ test_phones: v.split(/\n/).map((x) => x.trim()).filter(Boolean) }); }} />}
            <SettingRow label={t('Reply hours', 'أوقات الرد')}>
              <ChoiceButtons label={t('Reply hours', 'أوقات الرد')} value={p.schedule_mode} onChange={(v) => setPolicy({ schedule_mode: v as AgentPolicy['schedule_mode'] })}
                options={[{ value: 'always', label: t('Always', 'دائماً'), disabled: !canManage }, { value: 'inside_hours', label: t('Team hours', 'وقت الدوام'), disabled: !canManage }, { value: 'outside_hours', label: t('After hours', 'خارج الدوام'), disabled: !canManage }]} />
            </SettingRow>
            {p.schedule_mode !== 'always' && <div className="wa-row">
              <div className="wa-words__chips" role="group" aria-label={t('Team days', 'أيام الفريق')}>
                {DAYS.map((n, i) => <FilterChip key={n} pressed={p.work_days.includes(n)} disabled={!canManage} onChange={(on) => setPolicy({ work_days: on ? [...p.work_days, n] : p.work_days.filter((v) => v !== n) })}>{DAY_NAMES[lang][i]}</FilterChip>)}
              </div>
              <div className="wa-row wa-row--two">
                <SearchPicker label={t('From', 'من')} noRecent disabled={!canManage} value={String(p.start_hour)} valueLabel={hourLabel(p.start_hour)}
                  options={Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: hourLabel(h) }))} onChange={(v) => setPolicy({ start_hour: Number(v) })} />
                <SearchPicker label={t('To', 'إلى')} noRecent disabled={!canManage} value={String(p.end_hour)} valueLabel={hourLabel(p.end_hour)}
                  options={Array.from({ length: 24 }, (_, i) => i + 1).filter((h) => h > p.start_hour).map((h) => ({ value: String(h), label: hourLabel(h) }))} onChange={(v) => setPolicy({ end_hour: Number(v) })} />
              </div>
            </div>}
            <div className="wa-row wa-row--two">
              <NumberField t={t} label={t('Replies per customer', 'حد الردود لكل عميل')} value={p.max_turns} min={1} max={100} disabled={!canManage} onChange={(n) => setPolicy({ max_turns: n })} />
              <NumberField t={t} label={t('Wait before replying', 'الانتظار قبل الرد')} suffix={t('sec', 'ث')} value={r.wait_seconds} min={WAIT_SECONDS.min} max={WAIT_SECONDS.max} disabled={!canRules} onChange={(n) => setRules({ wait_seconds: n })} />
            </div>
            <SettingRow label={t('Visit times in', 'مواعيد الزيارة بتوقيت')}>
              <SearchPicker label={t('Time zone', 'المنطقة الزمنية')} noRecent disabled={!canRules} value={r.visit_timezone} valueLabel={zoneLabel(r.visit_timezone)}
                options={VISIT_TIMEZONES.map((z) => ({ value: z.key, label: zoneLabel(z.key) }))} onChange={(v) => setRules({ visit_timezone: v as VisitTimezone })} />
            </SettingRow>
            {noManage && <p className="wa-reason">{noManage}</p>}
          </SettingsCard>

          <SettingsCard id="wa-handover" title={t('Hands over to a person when', 'يحوّل لموظف عندما')} help={<p>{t('A person gets the chat with a sales task, and the assistant stops in it. The words come built in from real customer chats: nothing to type.', 'يستلم موظف المحادثة بمهمة مبيعات ويتوقف المساعد فيها. الكلمات جاهزة من محادثات عملاء حقيقية، لا تحتاج كتابة شيء.')}</p>}>
            {HANDOVER_TRIGGERS.map((row) => { const key = row.key as HandoverTrigger; const locked = LOCKED_TRIGGERS.includes(key); const on = locked || p.handover.triggers.includes(key);
              return <div key={key} className="wa-setting-switch">
                <Switch label={label(row)} description={locked ? t('Always', 'دائماً') : onOff(on)} checked={on} disabled={!canManage || locked}
                  onChange={(v) => setHandover({ triggers: v ? [...p.handover.triggers, key] : p.handover.triggers.filter((k) => k !== key) })} />
                {on && key === 'high_budget' && <NumberField t={t} label={t('From a budget of', 'من ميزانية')} value={p.handover.budget_line} min={0} max={999999999} disabled={!canManage} suffix={t('SAR', 'ريال')} onChange={(n) => setHandover({ budget_line: n })} />}
              </div>; })}
            <SettingRow label={t('Who receives it', 'من يستلم')}>
              <ChoiceButtons label={t('Who receives it', 'من يستلم')} value={p.handover.recipient} onChange={(v) => setHandover({ recipient: v as AgentPolicy['handover']['recipient'] })}
                options={[{ value: 'owner', label: t('Client owner', 'مسؤول العميل'), disabled: !canManage }, { value: 'person', label: t('A person', 'شخص محدد'), disabled: !canManage }]} />
            </SettingRow>
            {p.handover.recipient === 'person' && <SearchPicker label={t('Person', 'الشخص')} options={people} value={p.handover.recipient_user_id ?? ''} disabled={!canManage} noRecent onChange={(v) => setHandover({ recipient_user_id: v || null })} />}
            <More label={t('Extra words (optional)', 'كلمات إضافية (اختياري)')} openLabel={t('Close extra words', 'إغلاق الكلمات الإضافية')}>
              {noRules && <p className="wa-reason">{noRules}</p>}
              {SIGNAL_TRIGGERS.filter((s) => LOCKED_TRIGGERS.includes(s as HandoverTrigger) || p.handover.triggers.includes(s as HandoverTrigger)).map((s) => <WordList key={s} t={t} anywhere
                heading={label(HANDOVER_TRIGGERS.find((h) => h.key === s)!)} label={t('Add a word', 'أضف كلمة')} words={r.signals[s]} disabled={!canRules} disabledReason={noRules} onChange={(w) => setRules({ signals: { ...r.signals, [s]: w } })} />)}
            </More>
          </SettingsCard>

          <SettingsCard id="wa-followups" title={t('Follow-ups', 'المتابعات')} help={<p>{t('A reply from the customer stops them. Each one obeys the mode, hours and reply limit.', 'رد العميل يوقفها، وكل متابعة تلتزم بالوضع والأوقات وحد الردود.')}</p>}>
            <Switch label={t('When a customer goes quiet', 'عند توقف العميل عن الرد')} description={p.followups.enabled ? t(`After ${gaps.join(', ')} days`, `بعد ${gaps.join('، ')} أيام`) : onOff(false)} checked={p.followups.enabled} disabled={!canManage} onChange={(on) => setPolicy({ followups: { ...p.followups, enabled: on } })} />
            <Switch label={t('Reminder before a visit', 'تذكير قبل الزيارة')} description={onOff(p.followups.appointment_reminders === true)} checked={p.followups.appointment_reminders === true} disabled={!canManage} onChange={(on) => setPolicy({ followups: { ...p.followups, appointment_reminders: on } })} />
            <Switch label={t('Thank-you after a visit', 'شكر بعد الزيارة')} description={onOff(p.followups.after_visit === true)} checked={p.followups.after_visit === true} disabled={!canManage} onChange={(on) => setPolicy({ followups: { ...p.followups, after_visit: on } })} />
            <More label={t('Edit rounds and messages', 'تعديل الجولات والرسائل')} openLabel={t('Close', 'إغلاق')}>
              <ChoiceButtons label={t('Rounds', 'الجولات')} value={String(gaps.length)} onChange={(v) => { const n = Number(v); setPolicy({ followups: { ...p.followups, gaps_days: Array.from({ length: n }, (_, i) => gaps[i] ?? DEFAULT_ASSISTANT_SETTINGS.followups.gaps_days[i] ?? 7) } }); }}
                options={Array.from({ length: MAX_FOLLOWUP_ROUNDS }, (_, i) => ({ value: String(i + 1), label: String(i + 1), disabled: !canManage }))} />
              <div className="wa-row wa-row--two">{gaps.map((gap, i) => <NumberField key={i} t={t} label={i === 0 ? t('Round 1: days after the last message', 'الجولة 1: أيام بعد آخر رسالة') : t(`Round ${i + 1}: days after round ${i}`, `الجولة ${i + 1}: أيام بعد الجولة ${i}`)} value={gap} min={1} max={60} disabled={!canManage}
                onChange={(n) => setPolicy({ followups: { ...p.followups, gaps_days: gaps.map((g, at) => (at === i ? n : g)) } })} />)}</div>
              <div className="wa-row wa-row--two">{([['check_in_ar', 'Check-in in Arabic', 'رسالة المتابعة بالعربية', 'rtl'], ['check_in_en', 'Check-in in English', 'رسالة المتابعة بالإنجليزية', 'ltr'], ['last_ar', 'Last message in Arabic', 'الرسالة الأخيرة بالعربية', 'rtl'], ['last_en', 'Last message in English', 'الرسالة الأخيرة بالإنجليزية', 'ltr']] as const)
                .map(([key, en, arabic, dir]) => <TextField key={key} label={t(en, arabic)} value={draft.wording[key]} textarea rows={2} maxLength={300} dir={dir} disabled={!canRules} onChange={(v) => setWording({ [key]: v })} />)}</div>
            </More>
          </SettingsCard>
        </div>

        <div className="wa-assistant__col">
          <SettingsCard id="wa-rules" title={t('Automatic rules', 'قواعد تلقائية')} help={<p>{t('Checked before the AI, at no AI cost. The word lists are built in from real customer chats; adding words is optional.', 'تُفحص قبل الذكاء الاصطناعي وبلا تكلفة. القوائم جاهزة من محادثات عملاء حقيقية، وإضافة كلمات اختيارية.')}</p>}>
            <div className="wa-setting-switch"><Switch label={t('Stop messages when the customer asks', 'إيقاف الرسائل إذا طلب العميل')} description={t(`Always · ${BUILT_IN_COUNTS.opt_out} phrases`, `دائماً · ${BUILT_IN_COUNTS.opt_out} عبارة`)} checked disabled onChange={() => undefined} /></div>
            <div className="wa-setting-switch"><Switch label={t('Short reply to a greeting alone', 'رد قصير على التحية وحدها')} description={t(`${BUILT_IN_COUNTS.greetings} greetings, once a day`, `${BUILT_IN_COUNTS.greetings} تحية، مرة في اليوم`)} checked={r.greeting.enabled} disabled={!canRules} onChange={(on) => setRules({ greeting: { ...r.greeting, enabled: on } })} /></div>
            <SettingRow label={t('Real estate brokers', 'الوسطاء العقاريون')}>
              <ChoiceButtons label={t('Brokers', 'الوسطاء')} value={p.broker_policy} onChange={(v) => setPolicy({ broker_policy: v as AgentPolicy['broker_policy'] })}
                options={BROKER_POLICIES.map((b) => ({ value: b.key, label: label(b), disabled: !canManage }))} />
            </SettingRow>
            <div className="wa-setting-stack">
              <span className="wa-setting__label">{t('Topics it politely declines', 'مواضيع يعتذر عنها')}</span>
              <div className="wa-words__chips" role="group" aria-label={t('Topics it declines', 'مواضيع يعتذر عنها')}>
                {REFUSED_TOPICS.map((topic) => <FilterChip key={topic.key} pressed={topicOn(topic.key)} disabled={!canManage}
                  onChange={(v) => setPolicy({ refused_topics: v ? [...p.refused_topics, topic.key] : p.refused_topics.filter((k) => k !== topic.key) })}>{label(topic)}</FilterChip>)}
              </div>
            </div>
            <More label={t('Words and fixed lines (optional)', 'الكلمات والجمل الثابتة (اختياري)')} openLabel={t('Close', 'إغلاق')}>
              {noRules && <p className="wa-reason">{noRules}</p>}
              <WordList t={t} anywhere heading={t('Extra stop words', 'كلمات إيقاف إضافية')} label={t('Add a word', 'أضف كلمة')} words={r.opt_out_phrases} locked={DEFAULT_OPT_OUT_PHRASES} disabled={!canRules} disabledReason={noRules} onChange={(w) => setRules({ opt_out_phrases: w })} />
              <WordList t={t} heading={t('Stop when the whole message is', 'إيقاف إذا كانت الرسالة كلها')} label={t('Add a word', 'أضف كلمة')} words={r.opt_out_exact} locked={DEFAULT_OPT_OUT_EXACT} disabled={!canRules} disabledReason={noRules} onChange={(w) => setRules({ opt_out_exact: w })} />
              <WordList t={t} heading={t('Extra greetings', 'تحيات إضافية')} label={t('Add a greeting', 'أضف تحية')} words={r.greeting.words} disabled={!canRules} disabledReason={noRules} onChange={(w) => setRules({ greeting: { ...r.greeting, words: w } })} />
              <div className="wa-row wa-row--two">
                <TextField label={t('Greeting reply in Arabic', 'رد التحية بالعربية')} value={r.greeting.reply_ar} textarea rows={2} maxLength={300} dir="rtl" disabled={!canRules} onChange={(v) => setRules({ greeting: { ...r.greeting, reply_ar: v } })} />
                <TextField label={t('Greeting reply in English', 'رد التحية بالإنجليزية')} value={r.greeting.reply_en} textarea rows={2} maxLength={300} dir="ltr" disabled={!canRules} onChange={(v) => setRules({ greeting: { ...r.greeting, reply_en: v } })} />
              </div>
              {p.broker_policy !== 'answer' && <WordList t={t} anywhere heading={t('Extra broker words', 'كلمات وسطاء إضافية')} label={t('Add a word', 'أضف كلمة')} words={r.broker.words} disabled={!canRules} disabledReason={noRules} onChange={(w) => setRules({ broker: { ...r.broker, enabled: true, words: w } })} />}
              {p.broker_policy === 'decline' && <div className="wa-row wa-row--two">{lineField('broker_ar', t('Broker line in Arabic', 'جملة الوسيط بالعربية'))}{lineField('broker_en', t('Broker line in English', 'جملة الوسيط بالإنجليزية'))}</div>}
              {REFUSED_TOPICS.filter((x) => topicOn(x.key)).map((topic) => <WordList key={topic.key} t={t} anywhere heading={label(topic)} label={t('Add a word', 'أضف كلمة')} words={r.topics[topic.key as RefusedTopic]} disabled={!canRules} disabledReason={noRules}
                onChange={(w) => setRules({ topics: { ...r.topics, [topic.key]: w } })} />)}
              <div className="wa-row wa-row--two">{lineField('refusal_ar', t('Decline line in Arabic', 'جملة الاعتذار بالعربية'))}{lineField('refusal_en', t('Decline line in English', 'جملة الاعتذار بالإنجليزية'))}</div>
            </More>
          </SettingsCard>

          <SettingsCard id="wa-talks" title={t('How it talks', 'كيف يتكلم')} help={<p>{t(`It speaks for ${companyDisplayName(settings.company, lang) || 'your company'}, and says it is an assistant when asked.`, `يتكلم باسم ${companyDisplayName(settings.company, lang) || 'شركتك'}، ويقول إنه مساعد آلي إذا سُئل.`)}</p>}>
            <div className="wa-row wa-row--two">
              <TextField label={t('Name in Arabic', 'الاسم بالعربية')} value={p.assistant_name_ar} maxLength={40} dir="rtl" disabled={!canManage} onChange={(v) => setPolicy({ assistant_name_ar: v })} />
              <TextField label={t('Name in English', 'الاسم بالإنجليزية')} value={p.assistant_name_en} maxLength={40} dir="ltr" disabled={!canManage} onChange={(v) => setPolicy({ assistant_name_en: v })} />
            </div>
            <div className="wa-setting-stack">
              <span className="wa-setting__label">{t('Personality', 'الشخصية')}</span>
              <ChoiceButtons label={t('Personality', 'الشخصية')} value={p.tone} onChange={(v) => setPolicy({ tone: v as AgentPolicy['tone'] })} options={ASSISTANT_TONES.map((x) => ({ value: x.key, label: label(x), disabled: !canManage }))} />
            </div>
            <SettingRow label={t('Language', 'اللغة')}>
              <ChoiceButtons label={t('Language', 'اللغة')} value={p.languages} onChange={(v) => setPolicy({ languages: v as AgentPolicy['languages'] })}
                options={[{ value: 'both', label: t('Customer\'s', 'لغة العميل'), disabled: !canManage }, { value: 'ar', label: t('Arabic', 'عربي'), disabled: !canManage }, { value: 'en', label: 'English', disabled: !canManage }]} />
            </SettingRow>
            <More label={t('Fixed messages', 'الرسائل الثابتة')} openLabel={t('Close', 'إغلاق')}>
              <p className="wa-note">{t('Sent word for word. You may use {{company}} and {{assistant}}. No links or numbers.', 'تُرسل كما هي. يمكنك استخدام {{company}} و{{assistant}}. بلا روابط أو أرقام.')}</p>
              <div className="wa-row wa-row--two">{([['greeting_ar', 'Welcome in Arabic', 'الترحيب بالعربية', 'rtl'], ['greeting_en', 'Welcome in English', 'الترحيب بالإنجليزية', 'ltr'], ['after_hours_ar', 'After hours in Arabic', 'خارج الدوام بالعربية', 'rtl'], ['after_hours_en', 'After hours in English', 'خارج الدوام بالإنجليزية', 'ltr']] as const)
                .map(([key, en, arabic, dir]) => <TextField key={key} label={t(en, arabic)} value={p[key]} textarea rows={2} maxLength={300} dir={dir} disabled={!canManage} onChange={(v) => setPolicy({ [key]: v })} />)}</div>
              <div className="wa-row wa-row--two">{lineField('handover_ar', t('Hand-over line in Arabic', 'جملة التحويل بالعربية'))}{lineField('handover_en', t('Hand-over line in English', 'جملة التحويل بالإنجليزية'))}</div>
            </More>
          </SettingsCard>

          <SettingsCard id="wa-asks" title={t('Asks the customer about', 'يسأل العميل عن')} help={<p>{t('To find the right unit, it asks one of these at a time, in the order you pick them, and skips what the customer already said.', 'ليجد الوحدة المناسبة، يسأل واحداً منها في كل مرة بالترتيب الذي تختاره، ويتجاوز ما قاله العميل.')}</p>}>
            <div className="wa-words__chips" role="group" aria-label={t('Questions it asks', 'الأسئلة التي يسألها')}>
              {[...asked, ...QUALIFYING_QUESTIONS.map((x) => x.key).filter((k) => !asked.includes(k))].map((key) => { const row = QUALIFYING_QUESTIONS.find((x) => x.key === key)!; const at = asked.indexOf(key);
                return <FilterChip key={key} pressed={at >= 0} disabled={!canManage} onChange={(on) => setPolicy({ qualifying_questions: on ? [...asked, key] : asked.filter((k) => k !== key) })}>{at >= 0 ? `${at + 1}. ` : ''}{label(row)}</FilterChip>; })}
            </div>
          </SettingsCard>

          <SettingsCard id="wa-knows" title={t('What it knows', 'ما يعرفه')} help={<p>{t('Prices and availability always come from inventory. Off: only the projects you approve one by one.', 'الأسعار والتوفر من المخزون دائماً. عند الإيقاف: المشاريع التي تعتمدها واحداً واحداً فقط.')}</p>}>
            <div className="wa-setting-switch"><Switch label={t('All projects and their inventory', 'كل المشاريع ومخزونها')} description={knowsAll ? t(`${draft.projects.length} projects, new ones too`, `${draft.projects.length} مشروعاً، والجديدة تلقائياً`) : t(`${approved} of ${draft.projects.length} approved`, `${approved} من ${draft.projects.length} معتمدة`)}
              checked={knowsAll} disabled={!canManage} onChange={(on) => setDraft((d) => ({ ...d, policy: { ...d.policy, knows_all_projects: on }, projects: on ? d.projects.map((x) => ({ ...x, enabled: true })) : d.projects }))} /></div>
            <div className="wa-setting-switch"><Switch label={t('Monthly instalment estimates', 'تقدير القسط الشهري')} description={t('From the financing calculator, always called an estimate; the bank sets the final terms.', 'من حاسبة التمويل، ويقول دائماً إنه تقدير وإن الشروط النهائية للبنك.')}
              checked={p.financing_estimates === true} disabled={!canManage} onChange={(on) => setPolicy({ financing_estimates: on })} /></div>
            {!draft.projects.length ? <EmptyLine message={t('No projects yet: they appear here once they are in the Projects workspace.', 'لا توجد مشاريع بعد: تظهر هنا بعد إضافتها في مساحة المشاريع.')} />
              : <More label={t('Projects and their facts', 'المشاريع ومعلوماتها')} openLabel={t('Close', 'إغلاق')}>
                <ul className="wa-list">{draft.projects.map((x) => <li key={x.id} className="wa-list__item">
                  <Switch label={x.name} description={x.enabled ? t('Known', 'يعرفه') : t('Not known', 'لا يعرفه')} checked={x.enabled} disabled={!canManage || knowsAll} onChange={(on) => changeProject(x.id, { enabled: on })} />
                  <Button tone="quiet" aria-expanded={openProject === x.id} onClick={() => setOpenProject(openProject === x.id ? '' : x.id)}>{openProject === x.id ? t('Close', 'إغلاق') : t('Facts', 'المعلومات')}</Button>
                  {openProject === x.id && <div className="wa-row" data-wide="">
                    <div className="wa-row wa-row--two">{KNOWLEDGE_SHORT.map(([key, en, arabic]) => <TextField key={key} label={t(en, arabic)} value={String(x.knowledge[key] ?? '')} disabled={!canManage} onChange={(v) => changeProject(x.id, { knowledge: { ...x.knowledge, [key]: v } })} />)}</div>
                    {KNOWLEDGE_LONG.map(([key, en, arabic]) => <TextField key={key} label={t(en, arabic)} value={String(x.knowledge[key] ?? '')} textarea rows={3} disabled={!canManage} onChange={(v) => changeProject(x.id, { knowledge: { ...x.knowledge, [key]: v } })} />)}
                    {!!x.assets?.length && <div className="wa-words__chips" role="group" aria-label={t('Files it may send, up to four', 'ملفات يرسلها، أربعة كحد أقصى')}>{x.assets.map((f) => { const ids = Array.isArray(x.knowledge.customer_asset_ids) ? x.knowledge.customer_asset_ids as string[] : []; const on = ids.includes(f.id);
                      return <FilterChip key={f.id} pressed={on} disabled={!canManage || (!on && ids.length >= 4)} onChange={(v) => changeProject(x.id, { knowledge: { ...x.knowledge, customer_asset_ids: v ? [...ids, f.id] : ids.filter((i) => i !== f.id) } })}>{f.name}</FilterChip>; })}</div>}
                  </div>}
                </li>)}</ul>
              </More>}
          </SettingsCard>
        </div>

        {/* P13.S4.5: nothing waiting is one quiet line, not a card. */}
        {nothingWaiting
          ? <div className="wa-card--wide" id="wa-review"><EmptyLine message={t('Nothing waiting for the team. Questions, visit requests and hand-overs appear here.', 'لا شيء بانتظار الفريق. تظهر هنا الأسئلة وطلبات الزيارة والتحويلات.')} /></div>
          : <section className="wa-card wa-card--compact wa-card--wide" aria-labelledby="wa-review-title" id="wa-review">
          <div className="wa-card__head"><h2 id="wa-review-title">{t('Waiting for the team', 'بانتظار الفريق')}</h2>
            <HelpButton topic={t('Waiting for the team', 'بانتظار الفريق')}><p>{t('What the assistant left for a person. Marking an item reviewed books nothing and changes no client data.', 'ما تركه المساعد لموظف. إغلاق المراجعة لا يحجز شيئاً ولا يغير بيانات العميل.')}</p></HelpButton></div>
          <ul className="wa-list">
              {feed.review.map((x) => <li key={x.id} className="wa-list__item">
                <span className="wa-list__name">{x.payload.change === 'cancel' ? t('Cancel a booked visit', 'إلغاء زيارة محجوزة') : x.payload.change === 'reschedule' ? t('Move a booked visit', 'تغيير موعد زيارة محجوزة') : ({ question: t('Question for the team', 'سؤال للفريق'), handoff: t('Human follow-up', 'متابعة بشرية'), visit_request: t('Visit request', 'طلب زيارة'), visit_report: t('Reported visit', 'زيارة مبلّغ عنها'), preferences: t('Preference review', 'مراجعة التفضيلات'), reserve_request: t('Reservation request', 'طلب حجز'), callback_request: t('Call back at a time', 'معاودة اتصال في وقت محدد'), lead_status: t('Lead status', 'حالة العميل المحتمل') } as Record<string, string>)[x.kind] ?? x.kind}</span>
                <a className="wa-reason" href={`/model/clients/${x.client_id}`}>{t('Open the client', 'فتح العميل')}</a>
                <p data-wide="" dir="auto">{String(x.payload.question ?? x.payload.note ?? x.payload.customer_evidence ?? '')}</p>
                {x.kind === 'preferences' && <ul data-wide="" className="wa-note">{preferenceReviewLines((x.payload.changes ?? {}) as Record<string, unknown>, ar).map((line) => <li key={line}>{line}</li>)}</ul>}
                {reviewKindLine(x.kind, x.payload, ar) && <p data-wide="" className="wa-note">{reviewKindLine(x.kind, x.payload, ar)}</p>}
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
            </ul>
        </section>}
      </div>

      <aside className="wa-assistant__aside" aria-label={t('Try it', 'جرّبه')}>
        <RulesTry t={t} ar={ar} model={ai.model} settings={draft.policy} rules={draft.rules} company={settings.company} canTry={settings.can_try} tryRunner={tryRunner} dirty={dirty}
          silent={p.mode === 'off' || !running || !ai.activated} />
      </aside>
    </div>

    {/* The page's action bar, fixed at the bottom on a computer and on a phone (P13.S9.2, P13.S1.2): the save (main),
        the emergency stop (secondary) and how the assistant works (ⓘ). A role that only sees gets no save. */}
    <div className="wa-save">
      <div className="wa-save__text">
        {!(canManage || canRules) ? <p className="wa-note">{t('View only.', 'للاطلاع فقط.')}</p>
          : saveError
            ? <p role="alert" className="wa-problem">{saveError}</p>
            : <p className={problem && dirty ? 'wa-problem' : 'wa-note'} role={problem && dirty ? 'alert' : undefined}>{dirty ? problem ?? t('Unsaved changes, kept on this device until you save.', 'تغييرات لم تُحفظ، محفوظة على هذا الجهاز حتى تحفظها.') : t('Everything is saved.', 'كل شيء محفوظ.')}</p>}
      </div>
      <div className="wa-save__actions">
          <HelpButton topic={t('How the assistant works', 'كيف يعمل المساعد')}>
            <ol className="wa-steps">
              <li>{t('When it answers: mode, hours, reply limit, and a short wait so a burst of messages gets one reply.', 'متى يرد: الوضع والأوقات وحد الردود، وانتظار قصير لتُجمع الرسائل المتتالية في رد واحد.')}</li>
              <li>{t('Rules before the AI, at no AI cost: opt-out, brokers, hand-over words, a bare greeting, refused topics.', 'قواعد قبل الذكاء الاصطناعي بلا تكلفة: الإيقاف والوسطاء وكلمات التحويل والتحية وحدها والمواضيع المرفوضة.')}</li>
              <li>{t('The AI writes the reply from your projects and inventory; every number must come from your data or the customer.', 'يكتب الذكاء الاصطناعي الرد من مشاريعك ومخزونك، وكل رقم من بياناتك أو من كلام العميل.')}</li>
              <li>{t('A person takes over when needed; follow-ups run on the days you choose.', 'يتولى موظف عند الحاجة، والمتابعات في الأيام التي تحددها.')}</li>
            </ol>
            <p className="wa-note">{t('Always on: the number checks; no distances or "booked/sent" claims; it stops when a person replies; opt-out, a request for a person and a complaint always work.', 'ثابت دائماً: فحص الأرقام، ولا مسافات ولا «تم الحجز/الإرسال»، ويتوقف إذا رد موظف، والإيقاف وطلب موظف والشكوى تعمل دائماً.')}</p>
            <dl className="wa-facts">
              <div><dt>{t('Model', 'النموذج')}</dt><dd dir="ltr">{ai.model}</dd></div>
              <div><dt>{t('Conversation it reads', 'ما يقرؤه من المحادثة')}</dt><dd>{t(`The last ${ai.history} messages`, `آخر ${ai.history} رسالة`)}</dd></div>
              <div><dt>{t('AI connection', 'اتصال الذكاء الاصطناعي')}</dt><dd>{ai.providerConnected ? t('Connected', 'موصول') : t('Not connected yet', 'غير موصول بعد')}</dd></div>
              <div><dt>{t('Look-ups before a reply', 'عمليات البحث قبل الرد')}</dt><dd>{ai.rounds}</dd></div>
            </dl>
          </HelpButton>
          {running
            ? <Button tone="secondary" busy={busy} disabledReason={settings.can_stop ? undefined : t('The emergency stop needs its own permission.', 'الإيقاف الطارئ يحتاج صلاحية خاصة به.')} onClick={() => emergency(true)}>{t('Emergency stop', 'إيقاف طارئ')}</Button>
            : late > 0
              ? <ActionsMenu label={t('Start again', 'إعادة التشغيل')} items={[
                { key: 'send', label: t(`Start and send ${late} late follow-up${late === 1 ? '' : 's'}`, `تشغيل وإرسال ${arabicCount(late, ['متابعة متأخرة واحدة', 'متابعتين متأخرتين', 'متابعات متأخرة', 'متابعة متأخرة'])}`), disabledReason: settings.can_stop ? undefined : t('Needs the emergency stop permission.', 'يحتاج صلاحية الإيقاف الطارئ.'), onClick: () => emergency(false, 'send') },
                { key: 'drop', label: t('Start without them', 'تشغيل دون المتأخرة'), disabledReason: settings.can_stop ? undefined : t('Needs the emergency stop permission.', 'يحتاج صلاحية الإيقاف الطارئ.'), onClick: () => emergency(false, 'drop') },
              ]} />
              : <Button tone="secondary" busy={busy} disabledReason={settings.can_stop ? undefined : t('Starting it again needs the emergency stop permission.', 'إعادة التشغيل تحتاج صلاحية الإيقاف الطارئ.')} onClick={() => emergency(false)}>{t('Start the assistant again', 'إعادة تشغيل المساعد')}</Button>}
        {/* One main action: after a failure the same button says «إعادة المحاولة». */}
        {(canManage || canRules) && <Button tone="main" savable disabledReason={saveError ? undefined : saveReason} busy={busy} onClick={save}>{saveError ? t('Try again', 'إعادة المحاولة') : t('Save changes', 'حفظ التغييرات')}</Button>}
      </div>
    </div>
  </div>;
}
