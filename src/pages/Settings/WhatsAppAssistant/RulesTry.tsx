/**
 * «جرّبه»: type a customer's message and see, at once and in this browser, which rule before the AI
 * it meets with the settings on screen (saved or not), and the fixed line it would send. It calls
 * no model and no server: it runs firstPreRule, the same order the turn runs. With assistant.try,
 * the full reply on the saved settings can still be tried through the server.
 */
import { useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { TextField } from '@/components/ui/standard/Field';
import { DevicePreview } from '@/components/ui/standard/DevicePreview';
import { WhatsAppPreview } from '@/components/ui/standard/WhatsAppPreview';
import { StatusChip } from '@/components/ui/standard/Chips';
import type { PublicCompanyProfile } from '@/lib/companyProfile/format';
import type { TryApi } from '@/lib/whatsappAgent/client';
import { HANDOVER_TRIGGERS, REFUSED_TOPICS, replyLanguage, openingLine, textLanguage, type AssistantSettings } from '@/lib/whatsappAgent/settings';
import { STOP_CONFIRMATION_TEXT } from '@/lib/whatsappAgent/builtInWords';
import { firstPreRule, fixedLine, greetingReply, type AssistantRules, type PreRule } from '@/lib/whatsappAgent/rules';
import { SettingsCard, type T } from './parts';

// The plain count: this screen has no catalogue, so a project's name counts like the customer's own words
// (the assistant itself leaves the names out: chatLanguage in api/_lib/appAgent/brain.ts).
const languageOf = textLanguage;

/** What the rule means and what goes to the customer, in the manager's words. */
export function describeRule(rule: PreRule, t: T, ar: boolean, settings: AssistantSettings, rules: AssistantRules, company: PublicCompanyProfile, text: string, wroteBefore: boolean):
  { title: string; detail: string; reply: string | null; model: boolean; word: string | null } {
  const word = 'word' in rule ? rule.word : rule.kind === 'refused' ? rule.words[0] ?? null : null;
  const done = (x: { title: string; detail: string; reply: string | null; model: boolean }) => ({ ...x, word });
  const lang = replyLanguage(settings.languages, languageOf(text));
  const label = (key: string) => { const row = HANDOVER_TRIGGERS.find((h) => h.key === key); return row ? (ar ? row.label_ar : row.label_en) : key; };
  switch (rule.kind) {
    case 'opt_out': return done({ title: t('Opt-out', 'طلب إيقاف الرسائل'), detail: t('No automatic messages to this customer, on any line, until they reply START.', 'لا رسائل تلقائية لهذا العميل على أي خط حتى يكتب: اشتراك.'), reply: STOP_CONFIRMATION_TEXT, model: false });
    case 'opt_back': return done({
      title: t('Back after a stop', 'عودة بعد الإيقاف'),
      detail: rule.greeting ? t('Clears a stop, if there is one, and answers with your greeting.', 'يلغي الإيقاف إن وُجد، ويرد بالترحيب.') : t('Clears a stop, if there is one. Greetings are off, so the AI answers.', 'يلغي الإيقاف إن وُجد. الترحيب متوقف، فيجيب الذكاء الاصطناعي.'),
      reply: rule.greeting ? greetingReply(rules, settings, company, lang, true) : null, model: !rule.greeting });
    case 'media': return done({ title: t('Media nobody has read', 'ملف لم يُقرأ'), detail: t('A person takes over: the assistant never pretends to have heard or seen it.', 'يتولى موظف: المساعد لا يدّعي أنه سمع الملف أو رآه.'), reply: null, model: false });
    case 'broker': return done({
      title: t('Outside broker', 'وسيط خارجي'),
      detail: rule.policy === 'decline' ? t('One polite line, and the assistant stops in this chat.', 'جملة اعتذار واحدة، ويتوقف المساعد في المحادثة.') : t('The team gets the broker, and the assistant stops in this chat.', 'يصل الوسيط إلى الفريق، ويتوقف المساعد في المحادثة.'),
      reply: fixedLine(rules, rule.policy === 'decline' ? 'broker' : 'handover', lang, company, settings), model: false });
    case 'handover': return done({ title: t(`Hand-over: ${label(rule.trigger)}`, `تحويل لموظف: ${label(rule.trigger)}`), detail: t('A person gets the chat with a sales task, and the assistant stops in it.', 'يستلم موظف المحادثة بمهمة مبيعات، ويتوقف المساعد فيها.'), reply: fixedLine(rules, 'handover', lang, company, settings), model: false });
    case 'greeting': return done({ title: t('Bare greeting', 'تحية فقط'), detail: t('The fixed greeting, with no AI cost. Once a day.', 'الترحيب الثابت بلا تكلفة ذكاء اصطناعي، مرة في اليوم.'), reply: greetingReply(rules, settings, company, lang, true), model: false });
    case 'greeting_again': return done({ title: t('Greeting again today', 'تحية ثانية في اليوم نفسه'), detail: t('It already wrote today, so it does not repeat the greeting: the AI carries the chat on.', 'كتب المساعد اليوم من قبل، فلا يكرر الترحيب: يكمل الذكاء الاصطناعي المحادثة.'), reply: null, model: true });
    case 'refused': return done({
      title: t('Refused topic', 'موضوع يعتذر عنه'),
      detail: t(`Declined in a fixed line (${rule.topics.map((k) => REFUSED_TOPICS.find((x) => x.key === k)?.label_en).join(', ')}); the AI answers the rest, if anything is left.`, `يعتذر بجملة ثابتة (${rule.topics.map((k) => REFUSED_TOPICS.find((x) => x.key === k)?.label_ar).join('، ')})، ويجيب الذكاء الاصطناعي عن البقية إن بقي شيء.`),
      reply: fixedLine(rules, 'refusal', lang, company, settings), model: true });
    default: return done({
      title: t('No rule: the AI answers', 'لا قاعدة: يجيب الذكاء الاصطناعي'),
      detail: t('No rule before the AI matched, so the AI writes the reply, and the checks run before it is sent.', 'لم تنطبق أي قاعدة، فيكتب الذكاء الاصطناعي الرد، وتمر عليه الفحوص قبل الإرسال.'),
      reply: wroteBefore ? null : openingLine(settings, company, lang, true), model: true });
  }
}

type Bubble = { from: 'customer' | 'assistant' | 'ai'; text: string };

/**
 * v2 (owner review, 9 Dec 2026), as the approved mockup: the model on top, a WhatsApp-style chat (the customer's
 * messages on one side, the assistant's replies in green on the other), the rule that answered under it, and a
 * type-and-send row. The chat itself says whether the assistant already wrote today: no tick boxes.
 */
export function RulesTry({ t, ar, model, settings, rules, company, canTry, tryRunner, dirty, silent = false }: {
  t: T; ar: boolean; model?: string; settings: AssistantSettings; rules: AssistantRules; company: PublicCompanyProfile; canTry: boolean; tryRunner?: TryApi; dirty: boolean;
  /** The assistant would not answer now (mode off, stopped, or replies not switched on). */
  silent?: boolean;
}) {
  const [text, setText] = useState('');
  const [chat, setChat] = useState<Bubble[]>([]);
  const [last, setLast] = useState<{ kind: string; shown: ReturnType<typeof describeRule> } | null>(null);
  const [fullError, setFullError] = useState('');
  const wroteToday = chat.some((b) => b.from !== 'customer');
  const typed = text.trim();
  const ruleFor = (msg: string) => firstPreRule({ text: msg, settings, rules, handsOver: (trigger) => settings.handover.triggers.includes(trigger), greetedToday: wroteToday });
  // While typing, the rule shows at once; after sending, the last message's rule stays.
  const liveRule = typed ? ruleFor(typed) : null;
  const live = liveRule ? { kind: liveRule.kind, shown: describeRule(liveRule, t, ar, settings, rules, company, typed, wroteToday) } : last;
  const send = () => {
    if (!typed || !liveRule || !live) return;
    const next: Bubble[] = [...chat, { from: 'customer', text: typed }];
    if (live.shown.reply) next.push({ from: 'assistant', text: live.shown.reply });
    if (live.shown.model) next.push({ from: 'ai', text: t('The AI writes the rest of the reply here.', 'يكمل الذكاء الاصطناعي الرد هنا.') });
    setChat(next); setLast(live); setText(''); setFullError('');
  };
  const runFull = async () => {
    if (!tryRunner) return;
    setFullError('');
    const said = chat.filter((b) => b.from === 'customer').map((b) => ({ role: 'customer' as const, text: b.text }));
    try {
      const full = await tryRunner.run(said);
      const lines = full.model_off ? [t('This needs the AI, which is not connected for this company yet.', 'هذه تحتاج الذكاء الاصطناعي، وهو غير موصول لهذه الشركة بعد.')]
        : [full.opening, full.reply].filter((x): x is string => !!x);
      setChat((c) => [...c.filter((b) => b.from !== 'ai'), ...(lines.length ? lines : [t('The assistant would send nothing.', 'لن يرسل المساعد شيئاً.')]).map((line) => ({ from: 'assistant' as const, text: line }))]);
    } catch { setFullError(t('The full try did not finish. Nothing was sent. Try again.', 'لم تكتمل التجربة الكاملة، ولم يُرسل شيء. حاول مرة أخرى.')); throw new Error('try_failed'); }
  };
  const fullReason = !chat.length ? t('Send a message first.', 'أرسل رسالة أولاً.') : dirty ? t('Save first: the full reply uses the saved settings.', 'احفظ أولاً: الرد الكامل يستخدم الإعدادات المحفوظة.') : undefined;
  return <SettingsCard id="wa-try" title={t('Try it', 'جرّبه')} help={<p>{t('Write as a customer. You see the reply and the rule that answered, with the settings on screen, saved or not. Nothing is sent to anyone.', 'اكتب كأنك عميل لترى الرد والقاعدة التي ردت، بالإعدادات المعروضة محفوظة أو لا. لا يُرسل شيء لأحد.')}</p>}>
    {model && <div className="wa-try__model"><span className="wa-try__dot" aria-hidden="true" /><span><strong dir="ltr">{model}</strong><span className="wa-note">{t('The model in use · sends nothing here', 'النموذج المستخدم · لا يرسل شيئاً هنا')}</span></span></div>}
    {/* The box and the rule come before the phone, so a person types and sees the answer without scrolling. */}
    <form className="wa-try__input" onSubmit={(e) => { e.preventDefault(); send(); }}>
      <TextField label={t('Message as a customer', 'رسالة كعميل')} value={text} maxLength={2000} onChange={setText} />
      <Button type="submit" tone="secondary">{t('Send', 'إرسال')}</Button>
    </form>
    <div aria-live="polite">
      {live && <div className="wa-try__result" data-rule={live.kind}>
        {silent && <p className="wa-problem">{t('The assistant is not answering now, so it would not reply. If it were on:', 'المساعد متوقف الآن فلن يرد. لو كان يعمل:')}</p>}
        <div className="wa-try__fired"><span className="wa-note">{t('Rule:', 'القاعدة:')}</span><StatusChip tone={live.shown.model ? 'quiet' : 'sand'}>{live.shown.title}</StatusChip>
          <span className="wa-note">{live.shown.model ? t('needs the AI', 'يحتاج الذكاء الاصطناعي') : t('no AI cost', 'بلا تكلفة ذكاء اصطناعي')}</span></div>
        {live.shown.word && <p className="wa-note">{t(`Matched your word «${live.shown.word}».`, `طابقت كلمتك «${live.shown.word}».`)}</p>}
        <p className="wa-note">{live.shown.detail}</p>
      </div>}
    </div>
    <div className="wa-try__actions">
      {canTry && tryRunner && <Button tone="secondary" disabledReason={fullReason} onClick={runFull}>{t('Full reply from the AI', 'الرد الكامل من الذكاء الاصطناعي')}</Button>}
      <Button tone="quiet" disabledReason={chat.length || text ? undefined : t('The chat is already empty.', 'المحادثة فارغة.')} onClick={() => { setChat([]); setLast(null); setText(''); setFullError(''); }}>{t('New chat', 'محادثة جديدة')}</Button>
    </div>
    {/* On the shared phone (Saad, 13 Dec 2026): the customer's messages on one side, the assistant's in green on the other. */}
    <DevicePreview className="wa-try__chat" label={t('Test chat', 'محادثة التجربة')} caption={null}>
      <WhatsAppPreview readable language={ar ? 'ar' : 'en'} log={t('Test chat', 'محادثة التجربة')} business={{ name: (ar ? company.display_name_ar : company.display_name_en) || t('Your company', 'شركتك') }}
        emptyText={t('Write a message above, as a customer would.', 'اكتب رسالة بالأعلى كما يكتبها العميل.')}
        lines={chat.map((b, i) => ({ key: String(i), side: b.from === 'customer' ? 'in' as const : 'out' as const, note: b.from === 'ai', content: b.text }))} />
    </DevicePreview>
    {fullError && <p role="alert" className="wa-problem">{fullError}</p>}
  </SettingsCard>;
}
