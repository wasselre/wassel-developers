// What the robot does on a WhatsApp screen its table (screens.mjs) does not know. Saad's plan, 8 Dec 2026:
//
//   Layer 1  known screens: the rules in screens.mjs and runner.mjs (no change here).
//   Layer 2  an unknown screen: a rule learned earlier answers first; otherwise a Claude model is shown the screen's
//            controls and the step's goal and picks ONE action from a closed list.
//   Layer 3  learning: every tap is remembered by the screen's fingerprint with its result. A tap that moved the
//            robot forward twice, and never failed, becomes a learned rule: the next phone that meets the screen taps
//            it without asking the model. Only taps are learned (never back, wait or typing).
//
// Safety, enforced here and never left to the model:
//   - only a control that is on the screen right now can be tapped: by its own selector, or by its position for a
//     labelled row WhatsApp reports as not clickable (the ⋮ menu, the verification sheet), as the runner already does;
//   - the model may ask the robot to type a value the robot holds for this step (number, code, PIN, business name,
//     pairing code) into a field on the screen; the model never sees the value, and each value is typed once per step;
//   - a fixed danger list (English and Arabic) is never tapped, whatever the model says, nor the "Yes" of a question
//     about such a thing;
//   - what makes WhatsApp send a code or call (asksWhatsApp) is tapped at most once per order, by the runner's rules;
//   - the model never sees a code, a PIN, a phone number or the company's name: every value the robot holds is masked
//     literally, and any word with a digit (Latin or Arabic-Indic) is masked; nothing that masking changes is stored;
//   - at most MAX_DECISIONS decisions per step (learned or model), and at most ORDER_MODEL_CALLS model calls per order;
//   - no answer, a refusal, bad JSON or an unknown target is "hand over", never a guess;
//   - a step that ends with a person turns this step's learned successes into failures, so a dead end is not learned.

import { CONTROLS, boxFits } from './screens.mjs';

export const MAX_DECISIONS = 5;
/** Model calls one order may use across all its steps and retries (counted on Control's order row). */
export const ORDER_MODEL_CALLS = 15;
/** A learned rule taps by itself once it moved the robot forward this many times and never failed. */
export const PROMOTE_AFTER = 2;
export const DEFAULT_MODEL = 'claude-opus-5-5';
/** Room for the model's thinking plus the small JSON answer; a cut-off answer is a hand-over. */
export const MAX_TOKENS = 8192;

/** What each step is trying to reach, in words the model reads. */
export const STEP_GOALS = Object.freeze({
  enter_number: 'Register this phone number in WhatsApp Business: accept the terms, enter the number, choose SMS verification once, and reach the screen that asks for the 6-digit code.',
  type_code: 'Get past the 6-digit verification code screen. The robot types the code itself; you only clear what stands in the way.',
  type_pin: 'Get past the two-step verification PIN screen. The robot types the PIN itself; you only clear what stands in the way.',
  set_profile: 'Finish the business profile set-up with the fewest steps: skip optional items (photo, email, catalogue, description, backup) and reach the chats list.',
  link_device: 'Open Linked devices, choose "Link a device", then "Link with phone number instead", and reach the screen with 8 boxes for the pairing code. Never use the camera.',
  resend_code: 'Ask WhatsApp to send the SMS code again, by SMS only.',
});

// Never tapped, whatever the model answers. Matched on text, content description and resource id, any case.
const DANGER = [
  /delete/i, /log ?out/i, /sign ?out/i, /change (phone )?number/i, /unlink/i, /remove (account|device)/i,
  /\bpay\b|payment|purchase|\bbuy\b|subscribe|upgrade|premium|verified|meta verified/i,
  /report/i, /\bblock\b/i, /contact us|help center|support/i, /uninstall|reset|erase|wipe|clear (data|chat)/i,
  /transfer|move (to|from) (another|other) phone/i, /(?<![a-z])call(s|ing)?(?![a-z])/i,
  /(wrong|different|another|other|new|edit|switch) (phone )?number/i, /(switch|add|another) account/i,
  /allow.*(contacts|call|phone|location|camera|microphone)/i, /^allow$/i,
  /share|invite|send to/i, /new (chat|group|broadcast|community)/i, /archive|mute|disappearing/i,
  // Android's permission "allow" buttons, by id and by their other labels.
  /permission_allow|while using the app|only this time/i,
  // The same in Arabic, written in normalised form (see normalise(): no tashkeel or tatweel, ا for أ/إ/آ, ه for ة,
  // ي for ى); labels are normalised before they are matched.
  /حذف|تسجيل الخروج|خروج|الغاء الربط|فصل الجهاز|(تغيير|تعديل|تبديل) (ال)?رقم|رقم (خاطئ|خطا|اخر|مختلف|جديد)|ازاله|اضافه حساب|تبديل الحساب/,
  /دفع|ادفع|شراء|اشتر|اشتراك|ترقيه|مميز|موثق|توثيق/,
  /ابلاغ|بلاغ|حظر/, /تواصل معنا|اتصل بنا|مركز المساعده|الدعم/, /اعاده تعيين|مسح البيانات|الغاء التثبيت/,
  /اتصل|مكالمه|اتصال|نقل/, /(?<!عدم )(?<!ال)سماح|(?<!عدم )السماح|اسمح|اثناء استخدام التطبيق|هذه المره فقط/, /مشاركه|شارك|دعوه|ادع|ارسال الي/,
  /ارشفه|ارشف|كتم|رسائل مؤقته|دردشه جديده|مجموعه جديده/,
];
// Money words that are dangerous only as visible labels: a resource id such as `boost_close` is a Close button.
const DANGER_LABEL = /\b(update|download|install)\b|(?<!\p{L})(تحديث|تنزيل|تثبيت)(?!\p{L})|advertis|\bboost\b|promot|\borders?\b|اعلان|ترويج|الطلبات/iu;

/** Buttons that leave a screen without agreeing to it. Matched on the whole label (normalised) or, without one, on the id. */
const WAY_OUT = /^(not now|skip|cancel|later|maybe later|no|no,? thanks|close|dismiss|back|navigate up|الغاء|ليس الان|تخطي|لاحقا|لا|لا,? شكرا|لا، شكرا|اغلاق|رجوع)$/i;
const WAY_OUT_ID = /(close|cancel|skip|dismiss|not_now|decline|back|navigate_up)/i;
// A question about one of the dangers ("Delete this account?"): its "Yes" or "OK" carries none of the words itself.
const DANGER_QUESTION = /delete|erase|wipe|log ?out|sign ?out|unlink|uninstall|reset|\bpay\b|purchase|\bbuy\b|subscribe|change (your )?(phone )?number|\bremov|turn(ing)? off|disabl|\b(exit|leave)\b|overwrit|حذف|مسح|خروج|الغاء (الربط|التثبيت)|دفع|شراء|اشتراك|تغيير (ال)?رقم|ازاله|ايقاف|تعطيل|مغادره|استبدال/i;
// Latin look-alikes in other scripts ("Dеlete" with a Cyrillic е) read as the letters they show (review 17, M4).
const LOOK_ALIKE = { а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', ѕ: 's', ј: 'j', к: 'k', т: 't', н: 'h', в: 'b', м: 'm', ԁ: 'd', ӏ: 'l', А: 'A', Е: 'E', О: 'O', Р: 'P', С: 'C', Т: 'T', Н: 'H', В: 'B', М: 'M', К: 'K', Х: 'X', І: 'I', Ѕ: 'S', Ј: 'J', ο: 'o', α: 'a', ε: 'e', ι: 'i', ν: 'v', ρ: 'p', τ: 't', Ο: 'O', Α: 'A', Ε: 'E', Ι: 'I', Τ: 'T', Ρ: 'P' };
const latin = (text) => text.replace(/[\u0370-\u03ff\u0400-\u04ff\u0500-\u052f]/g, (letter) => LOOK_ALIKE[letter] ?? letter);
// Words on a button that makes WhatsApp send a code or call, and words of a screen on which any button may do so.
const REQUEST_LABEL = /(?<![a-z])(re-?send|send|sms|text me)(?![a-z])|(get|request|new|another) (a )?(new )?code|didn.?t (receive|get)|ارسال|ارسل|رساله نصيه|(رمز|كود) (جديد|اخر)|(طلب|اطلب) (ال)?(رمز|كود)|لم (تستلم|تتلق|يصل|تصل)/i;
const REQUEST_SCREEN = /(?<![a-z])sms(?![a-z])|text message|verification code|[#6]-digit|(send|sent|resend|receive|get|request)[^.]{0,20} code|verify(ing)? (your|another|by|with|automatically)|(missed|voice|phone) call|(your|the) call (list|log|history)|(text|message) (you|a code)(?![a-z])|رساله نصيه|(رمز|كود) (التحقق|التاكيد)|(ارسال|ارسل|سنرسل|نرسل)[^.]{0,20}(رمز|كود)|(التحقق|تاكيد) (من )?رقم|مكالمه/i;

const labelOf = (node) => latin(normalise(node?.text || node?.contentDesc || ''));
const isWayOut = (node) => (labelOf(node) ? WAY_OUT.test(labelOf(node)) : WAY_OUT_ID.test(String(node?.resourceId ?? '').replace(/^.*:id\//, '')));

/** The screen asks to confirm something dangerous: only its ways out may be tapped. */
export function asksDanger(nodes) {
  return (Array.isArray(nodes) ? nodes : []).some((node) => node?.clickable === false && DANGER_QUESTION.test(labelOf(node))
    && (DIALOG_PART.test(String(node.resourceId ?? '')) || /[?؟]$/.test(labelOf(node)) || /are you sure|هل /i.test(labelOf(node))));
}

/**
 * May a tap on the control with this selector make WhatsApp send a code or call? By its own words, or because the screen
 * speaks of it and the button is not a clear way out ("Continue" on "We'll send you a code", 16 Dec 2026, run 3).
 */
export function asksWhatsApp(nodes, selector) {
  const list = Array.isArray(nodes) ? nodes : [];
  const control = { text: selector?.text ?? '', contentDesc: selector?.contentDesc ?? '', resourceId: selector?.resourceId ?? '' };
  if (REQUEST_LABEL.test(`${labelOf(control)} | ${control.resourceId.replace(/^.*:id\//, '').replace(/_/g, ' ')}`)) return true;
  return !isWayOut(control) && list.some((node) => REQUEST_SCREEN.test(labelOf(node)));
}

/**
 * Which nodes may the phone hit with this selector? DuoPlus taps by the id alone when there is one, else by a part of the
 * text; a tap by position needs exactly these words.
 */
function hitBy(nodes, selector) {
  const part = (value, wanted) => String(value ?? '').toLowerCase().includes(String(wanted).toLowerCase());
  return (Array.isArray(nodes) ? nodes : []).filter((node) => (selector.byPosition ? node.text === selector.text
    : selector.resourceId ? node.resourceId === selector.resourceId
      : selector.text ? part(node.text, selector.text) : part(node.contentDesc, selector.contentDesc)));
}

/** "No" is no way out before the number is registered ("Did the code arrive?"). */
const NO = /^(no|no,? thanks|لا|لا[,،]? شكرا)$/i;
/** Android's own refusal of a permission: a way out, like the others. */
const DENY = /^(don.?t allow|deny|عدم السماح)$/i;
/** Opens the choice of methods and sends nothing (recorded 6 and 16 Dec 2026). */
const OTHER_WAY = /^(verify|try) another way$|^(التحقق|تحقق|جرب) بطريقه اخري$/i;
/** Goes on from a notice or the language page before the number is registered. */
const GO_ON_EARLY = /^(ok|okay|got it|next|continue|wait|حسنا|موافق|فهمت|التالي|متابعه|استمرار|انتظار)$/i;
/** The terms, before the number is in. */
const AGREE = /^(agree( and|,| &)? continue|agree|موافقه ومتابعه|الموافقه والمتابعه|موافق ومتابعه)$/i;
/** The only buttons beside a text box: what is typed there may be a number, a code or a name. */
const BOX_NEXT = /^(next|continue|التالي|متابعه)$/i;
/** The order's first SMS on a screen nobody knows: these buttons and no other. Never one that sends "again". */
const SEND_FIRST = /^(continue|next|ok|okay|send|send (an? |the )?(sms|code)|متابعه|التالي|استمرار|حسنا|موافق|ارسال|ارسال (ال)?رمز)$/i;
/**
 * After the number is registered: go on with the profile or the linking. Never while WhatsApp may still send a code: there
 * even "OK" and "Continue" can be the button that sends it (experiment of 20 Dec 2026, replay/ai-cases.mjs).
 */
const GO_ON = /^(ok|okay|got it|حسنا|موافق|فهمت|next|continue|done|save|finish|try again|retry|wait|other|other business|link a device|link with (a )?phone number( instead)?|use (a )?phone number|التالي|متابعه|استمرار|تم|حفظ|انهاء|حاول مره اخري|انتظار|اخري|ربط جهاز|الربط برقم الهاتف( بدلا من ذلك)?)$/i;

/**
 * Words anywhere on a page that make "Continue", "Next" or "OK" mean something nobody asked for: deleting, logging out,
 * another number or account, money, access to the phone, a call, an update. Then only the ways out are pressed.
 */
const PAGE_DANGER = new RegExp([
  /delet|eras(e|ing)|\bwipe|\breset|log(ged|ging)? ?(you )?out|sign(ed|ing)? ?(you )?out|unlink|uninstall|deactivat/,
  /chang(e|ing) (your |the )?(phone )?number|(another|other|second|new|different|add an?) (phone )?(number|account)|switch(ing)? (phone|account)|(transfer|move|moving|migrat|export)/,
  /\bpay|paid\b|payment|purchas|\bbuy|\bsar\b|\busd\b|riyal|[$€﷼⃁]|\bbill(ed|ing)\b|charge[ds]?\b|\btrial\b|subscri|verified|premium|upgrade|renews?\b|per month|\/ ?month|monthly|\bfees?\b|\bprices?\b/,
  /allow|access|permission|\bgrant/, /(?<![a-z])call(s|ed|ing)?(?![a-z])|\bring you/, /\bupdate (now|whatsapp|required|the app)|download|install/,
  /\bblock(ed)?\b|\bbann?ed\b|\breport/,
  // Review 17, M4: removing an account or device, turning off two-step, leaving a group, overwriting chats, messaging contacts.
  /\bremov(e|es|ed|ing)\b|(turn(ing)? off|disabl\w*) (the )?(two|2)-?step|\b(exit|leave|leaving|exiting) (this |the )?(group|community|channel)|overwrit|send (them|to (all|everyone|your contacts))|(message|tell|invite) (all )?(your )?contacts/,
  /ازاله|ازل(?!\p{L})|(ايقاف|تعطيل) (ال)?تحقق|مغادره|غادر|استبدال|جهات (ال)?اتصال/u,
  /حذف|محو|مسح (ال)?(بيانات|حساب|دردش|رسائل|محتو|كل)|تسجيل (ال)?خروج|خروجك|الغاء (الربط|التثبيت)|اعاده (ال)?(تعيين|ضبط)|(تغيير|تبديل) (ال)?رقم|(رقم|حساب) (اخر|جديد|مختلف)|اضافه حساب|نقل/,
  /دفع|شراء|اشتر|(?<!\p{L})ر\.? ?س(?!\p{L})|ريال|دولار|فاتوره|رسوم|تجريبي|موثق|توثيق|مميز|ترقيه|شهريا/u, /سماح|اسمح|الوصول|اذن|صلاحي/, /مكالم|اتصال|سنتصل|نتصل|اتصل/, /تحديث|تنزيل|حظر|ابلاغ/,
].map((part) => part.source).join('|'), 'iu');
const wordsOf = (node) => latin(normalise([node?.text, node?.contentDesc].filter(Boolean).join(' | ')));
const pageDanger = (list) => list.some((node) => PAGE_DANGER.test(wordsOf(node)));
/** While the number is being entered, a page that says anything about a code may send it, however it is worded. */
const CODE_PAGE = /(?<!(country|area|qr) )\bcodes?\b|\bdigits\b|verif|\botp\b|رمز(?! (الدوله|البلد|qr))|كود|تحقق/i;

/** A company of ours, when WhatsApp asks in words nobody knows what kind of business it is. Only in the profile step. */
const OUR_TRADE = /^(property|real estate|عقار|عقارات)$/i;
/** The page must ask that; the same word can be an advert, a filter or a chat's name. */
const ASKS_TRADE = /\b(type|kind|category) of (your )?(business|company)\b|\bbusiness (type|category)\b|(نوع|فئه) (ال)?نشاط/i;
const tradePage = (list) => list.some((node) => ASKS_TRADE.test(wordsOf(node))) && !list.some((node) => DANGER_LABEL.test(wordsOf(node)));

/**
 * A button the robot's own table presses (recorded by its id or exact words). On a known screen the helper may press it.
 * Not by an id that WhatsApp or Android puts on many screens: there it says nothing about what the button does (the
 * "Allow access" page's Continue is a primary_button like any other, 20 Dec 2026). Nor what sends, or edits the number.
 */
const SHARED_ID = /^(android:id\/.*|.*:id\/(primary_button|secondary_button|ok|cancel|continue_button))$/;
// "Next" by its words alone is the number screen's: after the registration GO_ON has it, before it nothing needs it.
const NOT_FOR_THE_HELPER = [CONTROLS.nextText, CONTROLS.smsMethod, CONTROLS.resendSms, CONTROLS.wrongNumber, CONTROLS.codeHelp];
const OWN = Object.values(CONTROLS).filter((control) => !NOT_FOR_THE_HELPER.includes(control)
  && !(SHARED_ID.test(control.resourceId ?? '') && !control.text));
const isOwnControl = (selector) => OWN.some((control) => Object.entries(control)
  .every(([field, value]) => normalise(selector?.[field]).toLowerCase() === normalise(value).toLowerCase()));

/**
 * What the robot does with a tap the helper chose (the AI or a learned rule): 'act', 'request' (this order's first one,
 * through the runner's request rules) or 'refuse' (a person). Decided here from the screen alone, never from the AI's reason.
 * One short list of readable, unique and harmless labels holds in every phase and on every screen (review of 20 Dec 2026;
 * before it, nearly any wording was pressed until the first SMS was asked for): the ways out always; what goes on only
 * where the page names nothing dangerous; beside a text box only Next and Continue. On a known screen (the robot is stuck
 * there) its own recorded buttons are pressed too. "Yes" is on no list, and a button without words is on none either.
 */
export function tapRule({ step, nodes, selector, known = false, asked = false, numberTyped = false }) {
  const list = Array.isArray(nodes) ? nodes : [];
  const label = normalise(selector?.text || selector?.contentDesc || '');
  const registered = step === 'set_profile' || step === 'link_device';
  const early = step === 'enter_number' && !asked;
  const wayOut = (WAY_OUT.test(label) && (registered || !NO.test(label))) || DENY.test(label);
  // The phone would press the first control it finds: two that fit are never told apart.
  if (hitBy(list, selector).length !== 1 || (!wayOut && isDangerous(selector))) return 'refuse';
  const own = known && isOwnControl(selector);
  // A tap by position is only for rows of screens the table knows.
  if (selector.byPosition && !known) return 'refuse';
  const request = asksWhatsApp(list, selector) && !DENY.test(label);
  const beside = list.some((node) => /EditText/.test(node.className ?? ''));
  if (early) {
    if (wayOut) return request ? 'refuse' : 'act';
    if (OTHER_WAY.test(label)) return 'act';
    if (own && !request) return 'act';
    if (pageDanger(list)) return 'refuse';
    const sends = request || list.some((node) => CODE_PAGE.test(wordsOf(node)));
    if (beside) return BOX_NEXT.test(label) && !sends ? 'act' : 'refuse';
    // This order's first request, and only once its number was typed (before that the screen may be another order's).
    if (sends) return numberTyped && SEND_FIRST.test(label) ? 'request' : 'refuse';
    // Once the number is typed, going on from a page the table does not know may send the SMS whatever the page says
    // (review 17, I2: "Confirm your number" + Continue): it is this order's one request (number check, kept first, the
    // company asked) or a person, never a plain tap.
    if (numberTyped) return SEND_FIRST.test(label) ? 'request' : 'refuse';
    return GO_ON_EARLY.test(label) || AGREE.test(label) ? 'act' : 'refuse';
  }
  if (request) return 'refuse';
  if (wayOut || own) return 'act';
  if (!registered || pageDanger(list)) return 'refuse';
  if (beside) return BOX_NEXT.test(label) ? 'act' : 'refuse';
  if (!known && step === 'set_profile' && OUR_TRADE.test(label)) return tradePage(list) && !isPrivateRow(selector) ? 'act' : 'refuse';
  return GO_ON.test(label) ? 'act' : 'refuse';
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Arabic written several ways reads the same here: tashkeel (U+064B–U+065F, U+0670) and tatweel (U+0640) removed,
 * أ/إ/آ → ا, ة → ه, ى → ي; characters nobody sees (zero width, direction marks, soft hyphen) are removed; and every run of
 * spaces (including NBSP U+00A0 and U+202F) becomes one space.
 */
export function normalise(text) {
  return String(text ?? '')
    .replace(/\p{Cf}/gu, '')
    .replace(/[ً-ٰٟـ]/gu, '')
    .replace(/[أإآ]/gu, 'ا').replace(/ة/gu, 'ه').replace(/ى/gu, 'ي')
    .replace(/[\s  ]+/gu, ' ')
    .trim();
}

/** A held value (normalised) and, for a long one such as a company name, its cut-off forms ("Alpha Ho…"). */
function heldPattern(value) {
  const plain = normalise(value);
  if (plain.length < 3) return null;
  const forms = [escapeRegExp(plain)];
  for (let cut = plain.length - 1; cut >= 6; cut -= 1) forms.push(`${escapeRegExp(plain.slice(0, cut).trim())}\\s*(?:…|\\.\\.\\.)`);
  return new RegExp(forms.join('|'), 'giu');
}

/**
 * What the model may read of a label, and what may be stored. Applied to every text and description, in this order:
 *   0. every value the robot holds (the number, code, PIN, pairing code, the company's name), literally, any case → #;
 *   1. e-mail addresses → [email];
 *   2. an 8-character code shape with a digit in it (WhatsApp's pairing code, e.g. ABCD-1234) → #;
 *   3. any word that contains a digit, Latin or Arabic-Indic (a number in any spacing, a code, a PIN, a time) → #;
 *   4. cut to 80 characters.
 * A label with no letters left after this says nothing and is dropped by the callers.
 */
// A waiting time WhatsApp names ("22 hours, 42 minutes", "ساعة 22"): one or two digits right next to a time unit. It is
// not a number, code or PIN, so it is kept for the model and the picture (16 Dec 2026, run 4: "Please wait 22 hours,
// 42 minutes before trying again"). Anything longer, or not next to a unit, is still masked.
const WAIT_TIME = /(?<![\p{Nd}\p{L}])(?<!\p{Nd}[\s.,:+-]{0,3})(\p{Nd}{1,2})\s?(hours?|hrs?|minutes?|mins?|seconds?|secs?|days?|ساعات|ساعه|ساعة|دقائق|دقيقه|دقيقة|ثوان|ثانيه|ثانية|ايام|يوم)(?![\p{L}])/giu;

export function masked(text, held = []) {
  let out = normalise(text);
  for (const value of held) {
    const pattern = heldPattern(value);
    if (pattern) out = out.replace(pattern, '#');
  }
  // Waiting times are set aside (as letters-only tokens) so the digit rule below leaves them, then put back.
  const waits = [];
  out = out.replace(WAIT_TIME, (match) => { waits.push(match); return `⁣wait${String.fromCharCode(97 + waits.length - 1)}⁣`; });
  return out
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/gu, '[email]')
    .replace(/(?<![\p{L}\p{Nd}])[\p{L}\p{Nd}]{4}-?[\p{L}\p{Nd}]{4}(?![\p{L}\p{Nd}])/gu, (word) => (/\p{Nd}/u.test(word) ? '#' : word))
    .replace(/[^\s]*\p{Nd}[^\s]*/gu, '#')
    .replace(/#(\s*#)+/gu, '#')
    .replace(/⁣wait([a-z])⁣/g, (_, letter) => waits[letter.charCodeAt(0) - 97] ?? '#')
    .slice(0, 80);
}

/** WhatsApp's waiting time in a text, as { hours, minutes } (null when none): "22 hours, 42 minutes", Arabic too. */
export function waitTime(text) {
  const value = normalise(text);
  const unit = (words) => new RegExp(`(?<![\\p{Nd}])(\\p{Nd}{1,2})\\s?(${words})`, 'iu').exec(value)?.[1];
  // The Arabic dual names two without a digit ("ساعتين", two hours); "24h" is hours (review 17, I4).
  const dual = (words) => (new RegExp(`(?:${words})`, 'u').test(value) ? '2' : undefined);
  const days = unit('days?|ايام|يوم') ?? dual('يومين|يومان');
  const hours = unit('hours?|hrs?|h(?![\\p{L}])|ساعات|ساعه') ?? dual('ساعتين|ساعتان');
  const minutes = unit('minutes?|mins?|دقائق|دقيقه') ?? dual('دقيقتين|دقيقتان');
  const toInt = (d) => {
    if (d === undefined) return null;
    const n = Number(String(d).replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0)));
    return Number.isFinite(n) ? n : null;
  };
  const d = toInt(days); const h = toInt(hours); const m = toInt(minutes);
  if (d === null && h === null && m === null) return null;
  return { hours: (d ?? 0) * 24 + (h ?? 0), minutes: m ?? 0 };
}

/** A label is clean when masking changes nothing: no digit, code, e-mail or held value, and short enough. */
const clean = (text, held) => typeof text === 'string' && text !== '' && masked(text, held) === text;

/**
 * Nodes that belong to a list of chats, contacts, calls or messages: their texts are customers' names and messages,
 * so they are never sent, not even masked. Matched on WhatsApp's own resource ids for those rows.
 */
const PRIVATE_ROW = /conversation|contact|message|msg|chat_?row|status_row|call_?row|participant|name_in|push_name|snippet|preview|mention/i;
// Android's own dialog parts (android:id/message, alertTitle) are WhatsApp's dialog text, not a chat message (16 Dec
// 2026, run 4: "Please wait 22 hours, 42 minutes before trying again" was hidden from the model by the id "message").
const DIALOG_PART = /^android:id\/(message|alertTitle|title)$/;
export const isPrivateRow = (node) => !DIALOG_PART.test(String(node?.resourceId ?? '')) && PRIVATE_ROW.test(String(node?.resourceId ?? ''));
/** At most this many lines of screen text go to the model. */
export const MAX_TEXT_LINES = 40;

/** Whether a node is on the danger list (never tapped). */
export function isDangerous(node) {
  // An id writes its words with underscores (log_out, change_number): read as words too.
  const words = normalise([node?.text, node?.contentDesc, node?.resourceId, String(node?.resourceId ?? '').replace(/^.*:id\//, '').replace(/_/g, ' ')].filter(Boolean).join(' | '));
  const label = normalise([node?.text, node?.contentDesc].filter(Boolean).join(' | '));
  return DANGER.some((pattern) => pattern.test(words)) || DANGER_LABEL.test(label);
}

/**
 * A screen's fingerprint: its resource ids and the first words of its labels, masked (held values and digits removed)
 * and order removed, so the same WhatsApp screen gives the same fingerprint on every phone, number and company.
 */
export function fingerprint(nodes, held = []) {
  const parts = new Set();
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (node?.resourceId) parts.add(`id:${String(node.resourceId).replace(/^.*:id\//, '')}`);
    // A held value becomes the word "heldvalue" (not removed), so a field the robot filled differs from an empty one.
    let source = normalise(node?.text || node?.contentDesc || '');
    for (const value of held) {
      const pattern = heldPattern(value);
      if (pattern) source = source.replace(pattern, ' heldvalue ');
    }
    const label = masked(source).replace(/#/g, '').trim().toLowerCase().split(/\s+/).slice(0, 4).join(' ');
    if (label && !/^\W*$/.test(label)) parts.add(`t:${label}`);
  }
  const text = [...parts].sort().join('\n');
  let hash = 0x811c9dc5; // FNV-1a, 32 bit: short and stable, enough to key a table
  for (let i = 0; i < text.length; i += 1) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 0x01000193) >>> 0; }
  return `fp1-${hash.toString(16).padStart(8, '0')}-${parts.size}`;
}

/** A row WhatsApp reports as not clickable but the robot can tap by position: short visible text, nothing more. */
const POSITION_LABEL_MAX = 40;

/**
 * The controls the model may choose from, not dangerous and not a private row. Index = position in this list.
 * Clickable controls first; then labelled rows reported as not clickable (`byPosition: true`), which the runner taps by
 * their position, as it does for the ⋮ menu's "Linked devices" row.
 */
export function candidates(nodes, held = []) {
  const question = asksDanger(nodes);
  const list = Array.isArray(nodes) ? nodes.filter((node) => node && !isDangerous(node) && !isPrivateRow(node) && (!question || isWayOut(node))) : [];
  const clickable = list.filter((node) => node.clickable !== false && (node.text || node.contentDesc || node.resourceId));
  const taken = new Set(clickable.map((node) => node.text).filter(Boolean));
  const byPosition = list
    // A row is a short label: nothing masked in it (no digit, code, e-mail or held value) and not a sentence.
    .filter((node) => node.clickable === false && node.text && node.text.length <= POSITION_LABEL_MAX && clean(node.text, held)
      && /[A-Za-z؀-ۿ]/.test(node.text) && !/[.?!:]$/.test(node.text.trim()) && !taken.has(node.text))
    .map((node) => ({ ...node, byPosition: true }));
  return [...clickable, ...byPosition];
}

/** The values the robot holds and may type, per step. The model is told only their names, never the values. */
export const TYPABLE = Object.freeze({
  enter_number: ['country_code', 'phone_number'],
  type_code: ['code'],
  type_pin: ['pin'],
  set_profile: ['business_name'],
  link_device: ['pairing_code'],
  resend_code: [],
});
const VALUE_NAMES = ['none', 'country_code', 'phone_number', 'code', 'pin', 'business_name', 'pairing_code'];

/** The selector a tap uses: the node's own resource id plus text or description, exactly as screens.mjs matches. */
export function selectorOf(node) {
  if (node.byPosition) return { text: node.text, byPosition: true };
  const selector = {};
  if (node.resourceId) selector.resourceId = node.resourceId;
  if (node.text) selector.text = node.text;
  else if (node.contentDesc) selector.contentDesc = node.contentDesc;
  return selector;
}

/**
 * What may be stored of a selector in the learned-rule table: the resource id, and a label only if masking leaves it
 * unchanged (no number, code, e-mail or held value). null when nothing safe is left: that tap is not learned.
 */
export function storedSelector(node, held = []) {
  if (node.byPosition) return clean(node.text, held) ? { text: node.text, byPosition: true } : null;
  const selector = {};
  if (node.resourceId) selector.resourceId = node.resourceId;
  if (node.text) { if (clean(node.text, held)) selector.text = node.text; } else if (node.contentDesc && clean(node.contentDesc, held)) selector.contentDesc = node.contentDesc;
  return Object.keys(selector).length ? selector : null;
}

const sameSelector = (a, b) => ['resourceId', 'text', 'contentDesc', 'byPosition'].every((key) => (a?.[key] ?? null) === (b?.[key] ?? null));

/** The JSON the model must answer with (structured output). */
export const DECISION_SCHEMA = Object.freeze({
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['tap', 'type', 'back', 'wait', 'goal_reached', 'hand_over'] },
    target: { type: 'integer', description: 'The number of the control to tap, or of the field to type into (actions "tap" and "type"); otherwise -1.' },
    value: { type: 'string', enum: VALUE_NAMES, description: 'For action "type": which value the robot types (one it holds for this step). Otherwise "none".' },
    reason: { type: 'string', description: 'One short sentence: why this action moves toward the goal.' },
  },
  required: ['action', 'target', 'value', 'reason'],
  additionalProperties: false,
});

const SYSTEM = [
  'You help a robot set up WhatsApp Business on an Android cloud phone for a real-estate company.',
  'You are shown one screen the robot has not seen before: every visible text and the numbered controls it may tap.',
  'Pick exactly one action that moves toward the goal: tap one numbered control, type (the robot types a value it holds into one numbered field), press back, wait (the screen is loading), or hand_over (a person must decide).',
  'Controls marked "(row)" are visible text the robot taps by position; they are as valid as the others.',
  'If the screen asks for a value the robot holds for this step (listed under "Values the robot can type"), answer type with the field\'s number and that value. You never see the value; the robot types it. Never type a value into a field that asks for something else.',
  'Pressing Save, Next, OK or Done on a field WhatsApp already filled in (such as a device name) is fine.',
  'Answer goal_reached only when the goal of this step says to reach a screen and this screen is it (for registering the number: the screen with the box for the 6-digit code that WhatsApp has already sent). A screen that still offers Continue, Next or Send is never goal_reached: the code has not been sent yet, so tap that button. A screen whose field asks for a value the robot holds is never goal_reached: answer type.',
  'Prefer the least committal choice: Skip, Not now, Later, Next, Continue, OK, Done, Cancel on optional offers.',
  'Never pick anything that spends money, deletes or moves data, changes the number, verifies by call, grants contacts, call, camera or location access, or contacts WhatsApp support.',
  'If the screen looks like a ban, a block, a security warning, an error you cannot clear, or you are unsure, answer hand_over.',
].join(' ');

/** The text the model reads for one screen. Held values, digits and e-mails are masked; nothing typed is included. */
export function describeScreen({ step, nodes, choices, previous = [], tried = [], held = [] }) {
  const lines = [`Goal: ${STEP_GOALS[step] ?? step}`];
  const typable = TYPABLE[step] ?? [];
  lines.push(`Values the robot can type in this step: ${typable.length ? typable.join(', ') : 'none'}`);
  if (previous.length) lines.push(`Screens just before this one: ${previous.slice(-4).join(' → ')}`);
  lines.push('', 'Visible text on the screen:');
  let shown = 0;
  for (const node of nodes) {
    if (isPrivateRow(node) || shown >= MAX_TEXT_LINES) continue;
    const label = masked(node.text || node.contentDesc, held);
    if (/[A-Za-z؀-ۿ]/.test(label)) { lines.push(`- ${label}`); shown += 1; }
  }
  lines.push('', 'Controls you may tap (number: label [id]):');
  choices.forEach((node, index) => {
    const id = node.resourceId ? ` [${String(node.resourceId).replace(/^.*:id\//, '')}]` : '';
    // A field whose text was all masked (a number, code or name already typed) shows as "#": say it is filled.
    const label = masked(node.text || node.contentDesc, held);
    lines.push(`${index}: ${label === '#' ? '(filled in, value hidden)' : label || '(no label)'}${id}${node.byPosition ? ' (row)' : ''}`);
  });
  if (!choices.length) lines.push('(none)');
  if (tried.length) {
    lines.push('', 'Already tried on this screen, and the screen did not change (do not repeat; pick something else or hand_over):');
    for (const entry of tried) lines.push(`- ${entry}`);
  }
  return lines.join('\n');
}

/** A model's free-text reason, safe to keep in a hand-over: masked, plain characters only, short. */
export function cleanReason(text, held = []) {
  return masked(text, held).replace(/[^\p{L}\p{Nd}#\s_.,'()-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 120);
}

/** Waits before the second and third try when the AI is busy or the line was cut (20 Dec 2026: one try ended the order). */
export const MODEL_RETRY_WAITS = [2_000, 6_000];
/** Only a failure that came this fast is tried again: after a slow one (a timeout) the run has no time left for another. */
const QUICK_FAILURE_MS = 10_000;

/** Busy, a server fault or a cut connection: worth another try. A rejected key, no credit or a bad request is not. */
const passing = (error) => [408, 409, 429].includes(error?.status) || error?.status >= 500 || /^connection (error|to .+ failed)/i.test(String(error?.message ?? ''));

/** Why the AI gave no answer, as a word a person can act on; never the error's own text. */
function failureReason(error) {
  const status = Number.isInteger(error?.status) ? error.status : null;
  if (/credit balance/i.test(String(error?.message ?? ''))) return 'model_no_credit';
  if (status === 401 || status === 403) return 'model_key_refused';
  if (status === 404) return 'model_not_found';
  if (passing(error)) return 'model_busy';
  return /timed out/i.test(String(error?.message ?? '')) ? 'model_timeout' : 'model_unavailable';
}

/**
 * Ask the model once (again only when it was busy: MODEL_RETRY_WAITS). `client` is an Anthropic SDK client (built in index.ts, never in tests). Answers
 * { action, target, value, reason } or { action: 'hand_over', reason } on any failure.
 */
export async function askModel({ client, model = DEFAULT_MODEL, step, nodes, choices, previous, tried = [], held = [], image = null, text = null, wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }) }) {
  let response;
  try {
    const prompt = text ?? describeScreen({ step, nodes, choices, previous, tried, held });
    // The masked screenshot (screenshot.mjs) goes first when there is one; the masked text always.
    const content = image?.data
      ? [{ type: 'image', source: { type: 'base64', media_type: image.media_type ?? 'image/png', data: image.data } },
        { type: 'text', text: 'The picture is the phone screen right now; black boxes hide numbers, codes and names on purpose.\n\n' + prompt }]
      : prompt;
    const request = {
      model,
      max_tokens: MAX_TOKENS,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: DECISION_SCHEMA } },
      system: SYSTEM,
      messages: [{ role: 'user', content }],
    };
    for (let failures = 0; ; failures += 1) {
      const begun = Date.now();
      try { response = await client.messages.create(request); break; } catch (error) {
        if (failures >= MODEL_RETRY_WAITS.length || !passing(error) || Date.now() - begun > QUICK_FAILURE_MS) return { action: 'hand_over', reason: failureReason(error) };
        await wait(MODEL_RETRY_WAITS[failures]);
      }
    }
    if (response?.stop_reason !== 'end_turn') return { action: 'hand_over', reason: `model_${response?.stop_reason ?? 'no_answer'}` };
    const answerText = (response.content ?? []).find((block) => block.type === 'text')?.text;
    const decision = JSON.parse(answerText);
    return { action: decision.action, target: Number(decision.target), value: String(decision.value ?? 'none'), reason: cleanReason(decision.reason, held) };
  } catch {
    return { action: 'hand_over', reason: response ? 'model_answer_unreadable' : 'model_unavailable' };
  }
}

/**
 * The learned-rule store over Control's database (table public.wa_learned_screens). `db.query(text, params)`.
 * One row per (step, fingerprint, selector); successes and failures count each use. Only taps are stored.
 */
export function learnedScreensIn(db) {
  return {
    async lookup(step, print) {
      const rows = (await db.query(
        `SELECT action, selector, successes, failures, approved FROM public.wa_learned_screens
          WHERE step = $1 AND fingerprint = $2 ORDER BY approved DESC, successes DESC LIMIT 5`,
        [step, print],
      )).rows;
      return rows;
    },
    async record({ step, print, action, selector, source, outcome, reason, sample }) {
      await db.query(
        `INSERT INTO public.wa_learned_screens (step, fingerprint, action, selector, source, successes, failures, last_reason, sample)
         VALUES ($1, $2, $3, $4::text::jsonb, $5, $6, $7, $8, $9::text::jsonb)
         ON CONFLICT (step, fingerprint, action, selector) DO UPDATE SET
           successes = public.wa_learned_screens.successes + EXCLUDED.successes,
           failures = public.wa_learned_screens.failures + EXCLUDED.failures,
           last_reason = COALESCE(EXCLUDED.last_reason, public.wa_learned_screens.last_reason),
           updated_at = now()`,
        [step, print, action, JSON.stringify(selector ?? {}), source,
          outcome === 'success' ? 1 : 0, outcome === 'failure' ? 1 : 0, reason ?? null, JSON.stringify(sample ?? [])],
      );
    },
  };
}

/**
 * The per-order model-call budget over Control's order row (column screen_model_calls). `take()` counts one call and
 * answers true, or answers false once the order has used ORDER_MODEL_CALLS. Any database error answers false.
 */
export function orderModelBudget(db, orderId, limit = ORDER_MODEL_CALLS) {
  return {
    async take() {
      try {
        const rows = (await db.query(
          `UPDATE public.wa_line_service_orders SET screen_model_calls = screen_model_calls + 1
            WHERE id = $1 AND screen_model_calls < $2 RETURNING screen_model_calls`,
          [orderId, limit],
        )).rows;
        return rows.length === 1;
      } catch {
        return false;
      }
    },
  };
}

/** A rule ready to act alone: approved by a person, or PROMOTE_AFTER successes and no failure. Taps only. */
export function trusted(rule) {
  if (rule.action !== 'tap') return false;
  return rule.approved === true || (Number(rule.successes) >= PROMOTE_AFTER && Number(rule.failures) === 0);
}

/**
 * The helper the runner calls on an unknown screen. `store` is learnedScreensIn(db) (or a test double), `client` an
 * Anthropic client or null (Layer 2 off: learned rules still apply), `budget` an orderModelBudget (or null: no
 * per-order cap). Every decision is judged on the next screen.
 *
 *   decide({ step, nodes, previous, held }) -> { action: 'tap', selector } | { action: 'type', selector, value }
 *        | { action: 'back' } | { action: 'wait' } | { action: 'goal_reached' } | { action: 'hand_over', reason }
 *   A selector with `byPosition: true` is tapped by position (device.tapAt). `held` lists the values the robot holds.
 *   judge(nextNodes)  -> records success (the screen changed) or failure (it did not), for taps only
 *   forget()          -> the last answer was not carried out
 *   stepFailed()      -> the step ended with a person: this step's recorded successes become failures
 */
export function createScreenHelper({ store = null, client = null, model = DEFAULT_MODEL, budget = null, log = () => {} } = {}) {
  let decisions = 0;
  let pending = null;
  let held = [];
  const succeeded = [];
  // Per screen fingerprint: what the model chose that left the screen unchanged; it is told this next time.
  const tried = new Map();
  const describe = (answer, choices) => {
    const node = Number.isInteger(answer.target) ? choices[answer.target] : null;
    const label = node ? (masked(node.text || node.contentDesc, held) || String(node.resourceId ?? '').replace(/^.*:id\//, '')) : '';
    return answer.action === 'type' ? `type ${answer.value} into ${answer.target}: ${label}` : answer.action === 'tap' ? `tap ${answer.target}: ${label}` : answer.action;
  };

  async function remember(entry, outcome) {
    if (!store) return;
    try { await store.record({ ...entry, outcome }); } catch { /* memory only; never stops the robot */ }
  }

  return {
    get decisions() { return decisions; },

    async decide({ step, nodes, previous = [], held: values = [], image: getImage = null }) {
      held = values.filter(Boolean).map(String);
      const print = fingerprint(nodes, held);
      const choices = candidates(nodes, held);
      if (decisions >= MAX_DECISIONS) return { action: 'hand_over', reason: 'screen_helper_limit' };
      const sample = nodes.filter((node) => !isPrivateRow(node)).map((node) => masked(node.text || node.contentDesc, held)).filter(Boolean).slice(0, 12);
      // Layer 3: a learned tap whose control is on this screen. It counts toward the step's limit like a model answer.
      if (store) {
        let rules = [];
        try { rules = await store.lookup(step, print); } catch { rules = []; }
        for (const rule of rules.filter(trusted)) {
          const node = choices.find((candidate) => sameSelector(storedSelector(candidate, held), rule.selector));
          if (node) {
            decisions += 1;
            pending = { step, print, action: 'tap', selector: storedSelector(node, held), source: 'learned', sample };
            log('screen helper', { step, fingerprint: print, source: 'learned', action: 'tap' });
            return { action: 'tap', selector: selectorOf(node), source: 'learned' };
          }
        }
      }
      // Layer 2: the model, within the per-step and per-order limits.
      if (!client) return { action: 'hand_over', reason: 'screen_helper_off' };
      if (budget && !(await budget.take())) return { action: 'hand_over', reason: 'screen_helper_order_limit' };
      decisions += 1;
      let image = null;
      try { image = typeof getImage === 'function' ? await getImage() : null; } catch (error) {
        // The run's time is up: no model call with too little time left (the runner hands over as time_budget).
        if (error?.reason === 'time_budget') throw error;
        image = null;
      }
      const text = describeScreen({ step, nodes, choices, previous, tried: tried.get(print) ?? [], held });
      // What the model received, masked as it was sent (no number, code, name or e-mail), and whether a picture went.
      log('screen helper input', { step, fingerprint: print, model, image: image ? { boxes: image.boxes ?? null } : null, text: text.slice(0, 3000) });
      const answer = await askModel({ client, model, step, nodes, choices, previous, tried: tried.get(print) ?? [], held, image, text });
      const said = describe(answer, choices);
      log('screen helper', { step, fingerprint: print, source: 'model', action: answer.action, reason: answer.reason });
      if (answer.action === 'tap') {
        const node = Number.isInteger(answer.target) ? choices[answer.target] : undefined;
        if (!node) return { action: 'hand_over', reason: 'model_target_invalid' };
        // Learned only if something safe can be stored (an id, or a label masking leaves alone).
        pending = { step, print, action: 'tap', selector: storedSelector(node, held), source: 'model', reason: answer.reason, sample, said };
        return { action: 'tap', selector: selectorOf(node), source: 'model' };
      }
      if (answer.action === 'goal_reached') {
        // Only the number step ends on a screen (the code screen); every other step ends on screens the table knows.
        if (step !== 'enter_number') return { action: 'hand_over', reason: 'model_goal_not_allowed' };
        return { action: 'goal_reached', source: 'model' };
      }
      if (answer.action === 'type') {
        const node = Number.isInteger(answer.target) ? choices[answer.target] : undefined;
        if (!node || node.byPosition) return { action: 'hand_over', reason: 'model_target_invalid' };
        // Typing taps its field first: anything but a text box would be a press tapRule never sees (review 17, I1).
        if (!/EditText/.test(node.className ?? '')) return { action: 'hand_over', reason: 'model_type_not_a_text_box' };
        if (!(TYPABLE[step] ?? []).includes(answer.value)) return { action: 'hand_over', reason: 'model_value_not_held' };
        if (!boxFits(node, answer.value)) return { action: 'hand_over', reason: 'model_type_box_does_not_fit' };
        pending = { step, print, action: 'type', selector: null, source: 'model', said };
        return { action: 'type', selector: selectorOf(node), value: answer.value, source: 'model' };
      }
      if (answer.action === 'back' || answer.action === 'wait') {
        pending = { step, print, action: answer.action, selector: null, source: 'model', said };
        return { action: answer.action, source: 'model' };
      }
      return { action: 'hand_over', reason: answer.reason || 'model_hand_over' };
    },

    /** Called with the next screen read after acting: a changed screen is a success, the same one a failure. */
    async judge(nextNodes) {
      if (!pending) return;
      const entry = pending;
      pending = null;
      const changed = fingerprint(nextNodes, held) !== entry.print;
      if (!changed && entry.said && entry.action !== 'wait') tried.set(entry.print, [...(tried.get(entry.print) ?? []), entry.said]);
      // Only taps with a safe selector are learned; back, wait and typing are decided again each time.
      if (entry.action !== 'tap' || !entry.selector) return;
      const { said: _said, ...row } = entry;
      if (changed) succeeded.push(row);
      await remember(row, changed ? 'success' : 'failure');
    },

    /** The last answer was not carried out (the screen had changed): there is nothing to judge or learn from it. */
    forget() { pending = null; },

    /** The step ended with a person: the taps that "moved it forward" in this step led to a dead end. */
    async stepFailed() {
      pending = null;
      for (const row of succeeded.splice(0)) await remember(row, 'failure');
    },
  };
}
