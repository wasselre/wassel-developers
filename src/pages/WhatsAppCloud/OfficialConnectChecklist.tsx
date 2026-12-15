// WhatsApp workspace → Lines → «ربط خط رسمي»: what Meta asks for before a number is connected, as a plain list the
// person answers item by item, with what to do for each one not ready (docs/whatsapp/workspace.md "Add-a-line
// checklist"). Facts from Meta's developer documentation, read 15 Dec 2026: Embedded Signup, phone numbers, display
// names, messaging limits and pricing. Wassel cannot see the person's Meta account before sign-up, so the list is
// answered by the person; the connect button waits for the three items Meta's window itself needs.
import { useEffect, useState } from 'react';
import { ChoiceButtons } from '@/components/ui/standard/ChoiceButtons';

export type ChecklistAnswer = '' | 'ready' | 'not_yet';
type ItemKey = 'account' | 'number' | 'name' | 'card';

interface Item {
  key: ItemKey;
  /** Meta's window needs it; the others are needed before the first message. */
  beforeConnect: boolean;
  title: [string, string];
  /** The item's name in the button's reason. */
  short: [string, string];
  detail: [string, string];
  todo: [string, string];
}

/** Keeps an address left to right inside Arabic (B6.6). */
const ltr = (text: string) => `\u2066${text}\u2069`;

/** [English, Arabic] for each line. */
export const CHECKLIST: Item[] = [
  { key: 'account', beforeConnect: true,
    title: ['A personal Facebook account of someone who runs the business', 'حساب فيسبوك شخصي لمن يدير النشاط'], short: ['the Facebook account', 'حساب فيسبوك'],
    detail: ["You sign in with it in Meta's window and choose your business portfolio there, or create one.", 'تدخل به في نافذة ميتا، وتختار فيها ملف النشاط التجاري أو تنشئه.'],
    todo: ['Use the personal Facebook account of someone who runs the business; a new business portfolio can be created in the window itself.', 'استخدم حساب فيسبوك الشخصي لمن يدير النشاط، ويمكن إنشاء ملف النشاط التجاري من النافذة نفسها.'] },
  { key: 'number', beforeConnect: true,
    title: ['A number you own, free of WhatsApp', 'رقم تملكه وغير مستخدم في واتساب'], short: ['the number', 'الرقم'],
    detail: ['With its country code, able to receive a text message or a call for the code. Not in the WhatsApp or WhatsApp Business app.', 'مع مفتاح الدولة، ويستقبل رسالة نصية أو مكالمة لاستلام رمز التحقق، وليس مسجلاً في تطبيق واتساب أو واتساب للأعمال.'],
    todo: ['If the number is in a WhatsApp app, delete the account from the app first (Settings → Account → Delete account). A landline works if it takes calls from abroad, without forwarding or a voice menu.', 'إن كان الرقم في أحد تطبيقات واتساب فاحذف الحساب من التطبيق أولاً (الإعدادات ← الحساب ← حذف الحساب). ويصلح الهاتف الثابت إن كان يستقبل المكالمات الدولية دون تحويل أو قائمة صوتية.'] },
  { key: 'name', beforeConnect: true,
    title: ['The name customers will see', 'الاسم الذي سيراه العملاء'], short: ['the name', 'الاسم'],
    detail: ["Your business name as it appears on your website or sign, following Meta's display name guidelines.", 'اسم نشاطك كما يظهر في موقعك أو لافتة محلك، وفق إرشادات ميتا لأسماء العرض.'],
    todo: ['Choose the name before you start: it must match your business, and Meta lets you change it only 10 times in 30 days.', 'اختر الاسم قبل البدء: يجب أن يطابق نشاطك، ولا تسمح ميتا بتغييره أكثر من 10 مرات خلال 30 يوماً.'] },
  { key: 'card', beforeConnect: false,
    title: ['A payment card at Meta', 'بطاقة دفع لدى ميتا'], short: ['the card', 'البطاقة'],
    detail: ['Meta charges your card for messages; it must be in place before the line sends any.', 'تخصم ميتا تكلفة الرسائل من بطاقتك، ويجب أن تكون مضافة قبل أن يرسل الخط أي رسالة.'],
    todo: ["After connecting, add the card in Meta's Billing Hub (business.facebook.com → Billing). Until then the line receives messages but cannot send.", `بعد الربط أضف البطاقة في مركز الفوترة لدى ميتا (${ltr('business.facebook.com')} ثم الفوترة). وإلى أن تضيفها يستقبل الخط الرسائل ولا يرسل.`] },
];

/** Why the connect button waits, or null once every item Meta's window needs is ready. */
export function checklistBlock(answers: Partial<Record<ItemKey, ChecklistAnswer>>, ar: boolean): string | null {
  const missing = CHECKLIST.filter((item) => item.beforeConnect && answers[item.key] !== 'ready');
  if (missing.length === 0) return null;
  const names = missing.map((item) => (ar ? item.short[1] : item.short[0])).join(ar ? '، ' : ', ');
  return ar ? `أكمل قائمة «قبل الربط» أولاً. بقي: ${names}.` : `Complete the "Before connecting" list first. Still open: ${names}.`;
}

export default function OfficialConnectChecklist({ ar, onBlockChange }: { ar: boolean; onBlockChange: (reason: string | null) => void }) {
  const t = (pair: [string, string]) => ar ? pair[1] : pair[0];
  const [answers, setAnswers] = useState<Partial<Record<ItemKey, ChecklistAnswer>>>({});
  useEffect(() => { onBlockChange(checklistBlock(answers, ar)); }, [answers, ar]); // eslint-disable-line react-hooks/exhaustive-deps

  const group = (beforeConnect: boolean) => CHECKLIST.filter((item) => item.beforeConnect === beforeConnect).map((item) => {
    const answer = answers[item.key] ?? '';
    return <li key={item.key} className="wa-checklist__item" data-answer={answer || 'none'}>
      <div className="wa-checklist__text">
        <p className="wa-checklist__title">{t(item.title)}</p>
        <p className="wa-card__line">{t(item.detail)}</p>
        {/* Always present, so the advice is announced when «not yet» is chosen. */}
        <div aria-live="polite">{answer === 'not_yet' && <p className="wa-checklist__todo" role="note">{t(item.todo)}</p>}</div>
      </div>
      <ChoiceButtons label={t(item.title)} value={answer}
        options={[{ value: 'ready', label: ar ? 'جاهز' : 'Ready' }, { value: 'not_yet', label: ar ? 'ليس بعد' : 'Not yet' }]}
        onChange={(value) => setAnswers((current) => ({ ...current, [item.key]: value as ChecklistAnswer }))} />
    </li>;
  });

  return <section className="wa-checklist" aria-labelledby="wa-checklist-before">
    <h4 id="wa-checklist-before" className="wa-checklist__head">{ar ? 'قبل الربط' : 'Before connecting'}</h4>
    <ul className="wa-checklist__list">{group(true)}</ul>
    <h4 className="wa-checklist__head">{ar ? 'قبل أول رسالة' : 'Before the first message'}</h4>
    <ul className="wa-checklist__list">{group(false)}</ul>
    <p className="wa-card__line">{ar
      ? 'توثيق النشاط لدى ميتا غير مطلوب للبدء، لكن دونه تبدأ ميتا كل خط بـ 250 عميلاً جديداً كل 24 ساعة، ولا تسمح بأكثر من رقمين للنشاط. وثّق نشاطك في إعدادات حسابك لدى ميتا لرفع الحد.'
      : 'Meta does not require business verification to start. Without it, Meta starts each line at 250 new customers every 24 hours and allows the business two numbers at most. Verify your business in your Meta settings to raise the limit.'}</p>
  </section>;
}
