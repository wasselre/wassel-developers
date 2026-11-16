/**
 * «جرّبه»: type a customer's message and see, at once and in this browser, which rule before the AI
 * it meets with the settings on screen (saved or not), and the fixed line it would send. It calls
 * no model and no server: it runs firstPreRule, the same order the turn runs. With assistant.try,
 * the full reply on the saved settings can still be tried through the server.
 */
import { useState } from 'react';
import { Button } from '@/components/ui/standard/Button';
import { TextField, Tick } from '@/components/ui/standard/Field';
import { StatusChip } from '@/components/ui/standard/Chips';
import type { PublicCompanyProfile } from '@/lib/companyProfile/format';
import type { TryApi, TryResult } from '@/lib/whatsappAgent/client';
import { HANDOVER_TRIGGERS, REFUSED_TOPICS, replyLanguage, openingLine, type AssistantSettings } from '@/lib/whatsappAgent/settings';
import { firstPreRule, fixedLine, greetingReply, type AssistantRules, type PreRule } from '@/lib/whatsappAgent/rules';
import { StepCard, type T } from './parts';

const languageOf = (text: string): 'ar' | 'en' => (/[ء-ي]/.test(text) ? 'ar' : /[A-Za-z]{2,}/.test(text) ? 'en' : 'ar');

/** What the rule means and what goes to the customer, in the manager's words. */
export function describeRule(rule: PreRule, t: T, ar: boolean, settings: AssistantSettings, rules: AssistantRules, company: PublicCompanyProfile, text: string, wroteToday: boolean):
  { title: string; detail: string; reply: string | null; model: boolean } {
  const lang = replyLanguage(settings.languages, languageOf(text));
  const label = (key: string) => { const row = HANDOVER_TRIGGERS.find((h) => h.key === key); return row ? (ar ? row.label_ar : row.label_en) : key; };
  switch (rule.kind) {
    case 'opt_out': return { title: t('1 · Opt-out', '1 · طلب إيقاف الرسائل'), detail: t('The assistant stops in this chat and never writes to this customer again, on any line.', 'يتوقف المساعد في المحادثة ولا يراسل هذا العميل مرة أخرى على أي خط.'), reply: null, model: false };
    case 'media': return { title: t('Media nobody has read', 'ملف لم يُقرأ'), detail: t('A person takes over: the assistant never pretends to have heard or seen it.', 'يتولى موظف: المساعد لا يدّعي أنه سمع الملف أو رآه.'), reply: null, model: false };
    case 'broker': return {
      title: t('2 · Outside broker', '2 · وسيط خارجي'),
      detail: rule.policy === 'decline' ? t('One polite line, and the assistant stops in this chat.', 'جملة اعتذار واحدة، ويتوقف المساعد في المحادثة.') : t('The team gets the broker, and the assistant stops in this chat.', 'يصل الوسيط إلى الفريق، ويتوقف المساعد في المحادثة.'),
      reply: fixedLine(rules, rule.policy === 'decline' ? 'broker' : 'handover', lang, company, settings), model: false };
    case 'handover': return { title: t(`3 · Hand-over: ${label(rule.trigger)}`, `3 · تحويل لموظف: ${label(rule.trigger)}`), detail: t('A person gets the chat with a sales task, and the assistant stops in it.', 'يستلم موظف المحادثة بمهمة مبيعات، ويتوقف المساعد فيها.'), reply: fixedLine(rules, 'handover', lang, company, settings), model: false };
    case 'greeting': return { title: t('4 · Bare greeting', '4 · تحية فقط'), detail: t('The fixed greeting, with no AI cost. Once a day.', 'الترحيب الثابت بلا تكلفة ذكاء اصطناعي، مرة في اليوم.'), reply: greetingReply(rules, settings, company, lang, true), model: false };
    case 'greeting_again': return { title: t('4 · Greeting again today', '4 · تحية ثانية في اليوم نفسه'), detail: t('It already wrote today, so it does not repeat the greeting: the AI carries the chat on.', 'كتب المساعد اليوم من قبل، فلا يكرر الترحيب: يكمل الذكاء الاصطناعي المحادثة.'), reply: null, model: true };
    case 'refused': return {
      title: t('5 · Refused topic', '5 · موضوع يعتذر عنه'),
      detail: t(`Declined in a fixed line (${rule.topics.map((k) => REFUSED_TOPICS.find((x) => x.key === k)?.label_en).join(', ')}); the AI answers the rest, if anything is left.`, `يعتذر بجملة ثابتة (${rule.topics.map((k) => REFUSED_TOPICS.find((x) => x.key === k)?.label_ar).join('، ')})، ويجيب الذكاء الاصطناعي عن البقية إن بقي شيء.`),
      reply: fixedLine(rules, 'refusal', lang, company, settings), model: true };
    default: return {
      title: t('No rule: the AI answers', 'لا قاعدة: يجيب الذكاء الاصطناعي'),
      detail: t('No rule before the AI matched, so the AI writes the reply, and the checks run before it is sent.', 'لم تنطبق أي قاعدة، فيكتب الذكاء الاصطناعي الرد، وتمر عليه الفحوص قبل الإرسال.'),
      reply: wroteToday ? null : openingLine(settings, company, lang, true), model: true };
  }
}

export function RulesTry({ t, ar, settings, rules, company, canTry, tryRunner, dirty }: {
  t: T; ar: boolean; settings: AssistantSettings; rules: AssistantRules; company: PublicCompanyProfile; canTry: boolean; tryRunner?: TryApi; dirty: boolean;
}) {
  const [text, setText] = useState('');
  const [wroteToday, setWroteToday] = useState(false);
  const [full, setFull] = useState<TryResult | null>(null);
  const [fullError, setFullError] = useState('');
  const typed = text.trim();
  const rule = typed ? firstPreRule({ text: typed, settings, rules, handsOver: (trigger) => settings.handover.triggers.includes(trigger), greetedToday: wroteToday }) : null;
  const shown = rule ? describeRule(rule, t, ar, settings, rules, company, typed, wroteToday) : null;
  const runFull = async () => {
    if (!tryRunner) return;
    setFull(null); setFullError('');
    try { setFull(await tryRunner.run([{ role: 'customer', text: typed }])); }
    catch { setFullError(t('The full try did not finish. Nothing was sent. Try again.', 'لم تكتمل التجربة الكاملة، ولم يُرسل شيء. حاول مرة أخرى.')); throw new Error('try_failed'); }
  };
  const fullReason = !typed ? t('Type a message first.', 'اكتب رسالة أولاً.') : dirty ? t('Save first: the full try uses the saved settings.', 'احفظ أولاً: التجربة الكاملة تستخدم الإعدادات المحفوظة.') : undefined;
  return <StepCard id="wa-try" title={t('Try it', 'جرّبه')} hint={t('Type as a customer. It shows which rule fires, with the settings on screen, saved or not. It calls no AI and sends nothing.', 'اكتب كأنك عميل لترى أي قاعدة تنطبق بالإعدادات المعروضة، محفوظة أو لا. لا يستدعي الذكاء الاصطناعي ولا يرسل شيئاً.')}>
    <TextField label={t('Message as a customer', 'رسالة كعميل')} value={text} maxLength={2000} textarea rows={2} onChange={(v) => { setText(v); setFull(null); setFullError(''); }} />
    <Tick label={t('The assistant already wrote in this chat today', 'كتب المساعد في هذه المحادثة اليوم')} checked={wroteToday} onChange={setWroteToday} />
    <div aria-live="polite">
      {shown ? <div className="wa-try__result" data-rule={rule?.kind}>
        <StatusChip tone={shown.model ? 'quiet' : 'sand'}>{shown.title}</StatusChip>
        <p>{shown.detail}</p>
        {shown.reply && <><p className="wa-note">{t('It would send first:', 'سيرسل أولاً:')}</p><p className="wa-try__reply" dir="auto">{shown.reply}</p></>}
        <p className="wa-note">{shown.model ? t('The AI is needed for the rest of this message.', 'يحتاج باقي الرسالة إلى الذكاء الاصطناعي.') : t('Decided by the rules: no AI cost.', 'حسمتها القواعد: بلا تكلفة ذكاء اصطناعي.')}</p>
      </div> : <p className="wa-note">{t('The rule that fires appears here as you type.', 'تظهر هنا القاعدة التي تنطبق وأنت تكتب.')}</p>}
    </div>
    {canTry && tryRunner && <div className="wa-row">
      <Button tone="secondary" disabledReason={fullReason} onClick={runFull}>{t('Try the full reply', 'تجربة الرد الكامل')}</Button>
      {full && <div className="wa-try__result">
        {full.model_off ? <p>{t('This message needs the AI, which is not connected for this company yet.', 'هذه الرسالة تحتاج الذكاء الاصطناعي، وهو غير موصول لهذه الشركة بعد.')}</p>
          : [full.opening, full.reply].filter(Boolean).map((line, i) => <p key={i} className="wa-try__reply" dir="auto">{line}</p>)}
        {!full.model_off && !full.reply && !full.opening && <p>{t('The assistant would send nothing.', 'لن يرسل المساعد شيئاً.')}</p>}
      </div>}
      {fullError && <p role="alert" className="wa-problem">{fullError}</p>}
    </div>}
  </StepCard>;
}
