// Meta's codes on the official-line screens, in the screen's language with Latin digits.

/** A whole number, such as a count of customers. */
export function count(n: number, _ar: boolean): string {
  return n.toLocaleString('en-GB', { maximumFractionDigits: 0 });
}

const NAME_STATUS: Record<string, [string, string]> = {
  APPROVED: ['Approved', 'معتمد'],
  AVAILABLE_WITHOUT_REVIEW: ['Usable while in review', 'يعمل أثناء المراجعة'],
  PENDING_REVIEW: ['In review', 'قيد المراجعة'],
  DECLINED: ['Declined', 'مرفوض'],
  EXPIRED: ['Expired', 'منتهٍ'],
  NONE: ['Not submitted', 'لم يُرسل'],
};

const QUALITY: Record<string, [string, string]> = {
  GREEN: ['Good', 'جيدة'],
  YELLOW: ['Medium: customers are blocking or reporting', 'متوسطة: عملاء يحظرون أو يبلّغون'],
  RED: ['Low: Meta may lower the limit', 'منخفضة: قد تخفض ميتا الحد'],
  UNKNOWN: ['Not rated yet', 'لم تُقيّم بعد'],
};

/** Meta's review of the line's display name. */
export function nameStatusLabel(code: string | null, ar: boolean): string {
  if (!code) return '—';
  const words = NAME_STATUS[code];
  return words ? (ar ? words[1] : words[0]) : code;
}

/** Meta's quality rating of the line, from how customers react to its messages. */
export function qualityLabel(code: string | null, ar: boolean): string {
  if (!code) return '—';
  const words = QUALITY[code];
  return words ? (ar ? words[1] : words[0]) : code;
}

/** How many customers the line may start conversations with in 24 hours (`TIER_1K` and so on). */
export function messagingLimitLabel(code: string | null, ar: boolean): string {
  if (!code) return '—';
  if (code === 'TIER_UNLIMITED') return ar ? 'بلا حد' : 'Unlimited';
  const match = code.match(/^TIER_(\d+)(K?)$/);
  if (!match) return code;
  const customers = Number(match[1]) * (match[2] ? 1000 : 1);
  return ar ? `${count(customers, true)} عميل في اليوم` : `${count(customers, false)} customers a day`;
}

const REJECTED: Record<string, [string, string]> = {
  ABUSIVE_CONTENT: ['Meta found the wording abusive.', 'رأت ميتا أن الصياغة مسيئة.'],
  INCORRECT_CATEGORY: ['The type does not fit the content: try the other type.', 'النوع لا يناسب المحتوى: جرّب النوع الآخر.'],
  INVALID_FORMAT: ['The format breaks Meta\'s rules: check the values, symbols and length.', 'التنسيق يخالف قواعد ميتا: راجع القيم والرموز والطول.'],
  PROMOTIONAL: ['Promotional wording in a service template: choose Marketing.', 'صياغة ترويجية في قالب خدمي: اختر نوع التسويق.'],
  SCAM: ['Meta suspected fraud in the content.', 'اشتبهت ميتا في احتيال بالمحتوى.'],
  TAG_CONTENT_MISMATCH: ['The content does not match the chosen type.', 'المحتوى لا يطابق النوع المختار.'],
  NONE: ['Meta did not say why.', 'لم تذكر ميتا السبب.'],
};

/** Why Meta rejected a template, in plain words only (W5: no codes on screen); a code this app
 *  does not know yet reads as «Meta did not say why». */
export function rejectionLabel(code: string, ar: boolean): string {
  const words = REJECTED[code] ?? REJECTED.NONE!;
  return ar ? words[1] : words[0];
}

/** «1 conversation», «3 conversations»; in Arabic «محادثة واحدة», «محادثتان», «3 محادثات», «11 محادثة». */
export function conversationCount(n: number, ar: boolean): string {
  if (!ar) return n === 1 ? '1 conversation' : `${count(n, false)} conversations`;
  if (n === 0) return 'لا محادثات';
  if (n === 1) return 'محادثة واحدة';
  if (n === 2) return 'محادثتان';
  if (n >= 3 && n <= 10) return `${count(n, true)} محادثات`;
  return `${count(n, true)} محادثة`;
}

/** An official line's health in one verdict and one sentence, from Meta's last facts (lines and health, step 3). */
export interface LineHealth { tone: 'success' | 'sand' | 'danger'; label: string; reason: string | null }
interface HealthFacts {
  name_status: string | null; quality_rating: string | null; checked_at: string | null;
  meta_status?: string | null; health_error?: string | null;
}
/** Meta's number states that stop or limit the line (review BW-3). */
const STOPPED_STATUS: Record<string, [string, string]> = {
  RESTRICTED: ['Meta has restricted this number: it cannot start new conversations for now.', 'قيّدت ميتا هذا الرقم، فلا يستطيع بدء محادثات جديدة حالياً.'],
  BANNED: ['Meta has banned this number: it can no longer send. Contact Wassel support.', 'حظرت ميتا هذا الرقم، فلم يعد يرسل. تواصل مع دعم وصل.'],
  DISCONNECTED: ['Meta reports this number as disconnected: check it again with Meta.', 'تقول ميتا إن هذا الرقم غير متصل، فأعد التحقق منه.'],
  FLAGGED: ['Meta has flagged this number for low quality: send fewer marketing messages, or its limit will drop.', 'نبّهت ميتا على هذا الرقم لانخفاض جودته: قلّل رسائل التسويق، وإلا انخفض حدّه.'],
  DELETED: ['Meta reports this number as deleted.', 'تقول ميتا إن هذا الرقم محذوف.'],
};
/** A refused read, by its reason code: a refusal of the line needs a person, anything else is passing. */
const LINE_REFUSALS = new Set(['LINE_REFUSED', 'NO_TOKEN', 'REQUEST_REFUSED', 'META_ERROR']);

export function lineHealth(facts: HealthFacts | null | undefined, ar: boolean, now = Date.now(), reading = false): LineHealth | null {
  if (!facts?.checked_at) return null;
  const t = (en: string, arText: string) => (ar ? arText : en);
  const reasons: Array<[LineHealth['tone'], string]> = [];
  if (facts.health_error && LINE_REFUSALS.has(facts.health_error))
    reasons.push(['danger', t('Meta refused to read this line: its access may have been removed. Check it again with Meta, or reconnect it.', 'رفضت ميتا قراءة هذا الخط، وقد تكون صلاحيته أُزيلت. أعد التحقق منه مع ميتا أو اربطه من جديد.')]);
  else if (facts.health_error)
    reasons.push(['sand', t('Meta did not answer the last read. These facts may be out of date.', 'لم تُجب ميتا في آخر قراءة، وقد لا تكون هذه البيانات محدّثة.')]);
  const stopped = facts.meta_status ? STOPPED_STATUS[facts.meta_status] : undefined;
  if (stopped) reasons.push(['danger', ar ? stopped[1] : stopped[0]]);
  if (facts.name_status === 'DECLINED' || facts.name_status === 'EXPIRED')
    reasons.push(['danger', t('Meta did not approve the display name, so customers see the number only. Change the name in your WhatsApp Business account at Meta, then check again.', 'لم تعتمد ميتا اسم العرض، فيرى العملاء الرقم وحده. عدّل الاسم في حساب واتساب للأعمال لدى ميتا، ثم أعد التحقق.')]);
  if (facts.quality_rating === 'RED')
    reasons.push(['danger', t('Send fewer marketing messages from this number, or Meta may lower its daily limit.', 'قلّل رسائل التسويق من هذا الرقم، وإلا فقد تخفّض ميتا حدّه اليومي.')]);
  else if (facts.quality_rating === 'YELLOW')
    reasons.push(['sand', t('Send fewer marketing messages from this number until its quality improves.', 'قلّل رسائل التسويق من هذا الرقم حتى تتحسن جودته.')]);
  if (facts.name_status === 'PENDING_REVIEW')
    reasons.push(['sand', t('Meta is still reviewing the display name.', 'ما زالت ميتا تراجع اسم العرض.')]);
  // Old facts only matter when no refusal explains them, and not while they are being read again (review UI-7, BW-4).
  if (!reading && !facts.health_error && now - new Date(facts.checked_at).getTime() > 24 * 60 * 60 * 1000)
    reasons.push(['sand', t('Press «Check again with Meta» to bring these facts up to date.', 'اضغط «إعادة التحقق مع ميتا» لتحديث هذه البيانات.')]);
  const worst = reasons.find(([tone]) => tone === 'danger') ?? reasons[0];
  // Nothing is claimed healthy before Meta has rated the line (review UI optional).
  if (!worst) return facts.quality_rating && facts.quality_rating !== 'UNKNOWN' ? { tone: 'success', label: t('Healthy', 'سليم'), reason: null } : null;
  return { tone: worst[0], label: worst[0] === 'danger' ? t('Needs action', 'يحتاج إجراء') : t('Needs attention', 'يحتاج انتباهاً'), reason: reasons.map(([, text]) => text).join(' ') };
}

// ---------------------------------------------------------------- the business profile (BusinessProfileCard)
export const PROFILE_PICTURE_MAX_BYTES = 3 * 1024 * 1024;
/** Meta asks for a square picture at least this wide. */
export const PROFILE_PICTURE_MIN_PX = 640;
/** Keeps a web address left to right inside an Arabic sentence that is plain text (B6.6). */
const ltr = (text: string) => `⁦${text}⁩`;

/** Meta's categories a company may choose (api/_lib/whatsappCloud/graph.ts PROFILE_VERTICALS). The alcohol, gambling
 *  and medicine ones are not offered (coordinator decision, owner may reverse); one already set shows by its name. */
const VERTICALS: [string, string, string][] = [
  ['PROF_SERVICES', 'Professional services', 'خدمات مهنية'], ['FINANCE', 'Finance', 'خدمات مالية'], ['RETAIL', 'Retail', 'تجزئة'],
  ['HOTEL', 'Hotels and stays', 'فنادق وإقامة'], ['TRAVEL', 'Travel', 'سفر وسياحة'], ['EVENT_PLAN', 'Event planning', 'تنظيم فعاليات'],
  ['AUTO', 'Automotive', 'سيارات'], ['BEAUTY', 'Beauty and care', 'تجميل وعناية'], ['APPAREL', 'Clothing', 'أزياء وملابس'],
  ['EDU', 'Education', 'تعليم'], ['ENTERTAIN', 'Entertainment', 'ترفيه'], ['GROCERY', 'Groceries', 'بقالة'], ['HEALTH', 'Health', 'صحة'],
  ['RESTAURANT', 'Restaurants', 'مطاعم'], ['GOVT', 'Government', 'جهة حكومية'], ['NONPROFIT', 'Non-profit', 'جهة غير ربحية'], ['OTHER', 'Other', 'أخرى'],
];
const NOT_OFFERED: [string, string, string][] = [
  ['ALCOHOL', 'Alcohol', 'مشروبات كحولية'], ['ONLINE_GAMBLING', 'Online gambling', 'مراهنات عبر الإنترنت'],
  ['PHYSICAL_GAMBLING', 'Gambling venues', 'صالات مراهنات'], ['OTC_DRUGS', 'Non-prescription medicine', 'أدوية دون وصفة'],
];

export function profileVerticals(ar: boolean, current = ''): { value: string; label: string; disabled?: boolean }[] {
  const kept = NOT_OFFERED.find(([value]) => value === current);
  return [
    { value: '', label: ar ? 'بلا تصنيف' : 'No category' },
    ...VERTICALS.map(([value, en, arText]) => ({ value, label: ar ? arText : en })),
    ...(kept ? [{ value: kept[0], label: ar ? kept[2] : kept[1], disabled: true }] : []),
  ];
}

/** Why the profile cannot be saved yet, in the words the card shows; null when Meta's limits are met. */
export function profileProblem(profile: { about: string; email: string; websites: string[] }, ar: boolean): string | null {
  if (!profile.about.trim()) return ar ? 'اكتب النبذة أولاً.' : 'Write the about line first.';
  if (profile.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email.trim())) return ar ? 'البريد الإلكتروني غير صحيح.' : 'The email is not valid.';
  if (profile.websites.some((w) => w.trim() && !/^https?:\/\/\S+$/i.test(w.trim()))) return ar ? `اكتب عنوان الموقع كاملاً، بدءاً بـ ${ltr('https://')}` : 'Write the website in full, starting with https://';
  return null;
}

export interface ProfileFailure {
  text: string;
  /** Trying again may work. */
  retry: boolean;
  /** About the picture: shown under it. */
  picture: boolean;
}

/** What a refused read or save means, by the server's code, and what to do (W4, P5.3). Entries are always kept. */
export function profileFailure(code: string | null, ar: boolean, phase: 'read' | 'save', withPicture = false): ProfileFailure {
  const t = (en: string, arText: string) => ar ? arText : en;
  switch (code) {
    case 'META_UNAVAILABLE':
    case 'RATE_LIMITED':
      return { retry: true, picture: false, text: phase === 'read'
        ? t('Meta did not answer. Try again in a moment.', 'لم تُجب ميتا. أعد المحاولة بعد قليل.')
        : t('Meta did not answer, so nothing was saved. Your entries are kept; try again in a moment.', 'لم تُجب ميتا فلم يُحفظ شيء. ما كتبته باقٍ، فأعد المحاولة بعد قليل.') };
    case 'NO_TOKEN':
    case 'LINE_REFUSED':
      return { retry: false, picture: false, text: t("Meta no longer accepts this number's connection. Connect the number again, then come back to its profile.",
        'لم تعد ميتا تقبل ربط هذا الرقم. أعد ربطه، ثم عد إلى ملفه.') };
    case 'NO_APP_ID':
      return { retry: false, picture: true, text: t('Pictures cannot be uploaded for your company yet; ask Wassel support. The other details can be saved without a new picture.',
        'رفع الصور غير مهيأ لشركتك بعد، فتواصل مع دعم وصل. ويمكن حفظ بقية البيانات دون صورة جديدة.') };
    case 'PICTURE_REFUSED':
    case 'PROFILE_INVALID':
      if (withPicture || code === 'PICTURE_REFUSED') return { retry: false, picture: true, text: t('Meta did not accept the picture. Choose a square JPG or PNG at least 640 px wide. Your other entries are kept.',
        'لم تقبل ميتا الصورة. اختر صورة مربعة JPG أو PNG لا يقل عرضها عن 640 بكسل. وما كتبته باقٍ.') };
      break;
    default:
      if (phase === 'save' && withPicture && code === 'REQUEST_REFUSED') return profileFailure('PICTURE_REFUSED', ar, phase, true);
  }
  return { retry: true, picture: false, text: phase === 'read'
    ? t("Meta's profile could not be read. Try again; if it keeps failing, check the number with Meta.", 'تعذّرت قراءة الملف من ميتا. أعد المحاولة، وإن تكرر الخطأ فتحقق من الرقم مع ميتا.')
    : t('Meta did not save the profile. Your entries are kept; check them against what Meta allows and try again.', 'لم تحفظ ميتا الملف. ما كتبته باقٍ، فراجع البيانات وأعد المحاولة.') };
}
