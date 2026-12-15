// A message template being written or edited: the form's state, Meta's limits on it, and the parts Meta reviews.
// Facts from Meta's developer documentation (message templates, components, buttons, authentication templates,
// supported languages), read 15 Dec 2026.
import type { CloudTemplate } from '@/lib/whatsappCloud/data';
import { BUTTON_LIMITS, type HeaderMedia } from '@/lib/whatsappCloud/templateParts';

export type TemplateKind = 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
export type HeaderKind = 'NONE' | 'TEXT' | HeaderMedia;
export type ButtonKind = 'QUICK_REPLY' | 'URL' | 'PHONE_NUMBER' | 'COPY_CODE';

export interface DraftButton { kind: ButtonKind; text: string; /** The address, the number, or the offer code's example. */ value: string; /** A link ending's example. */ example: string }

/** A file chosen in the editor; it is uploaded when the template is sent. */
export interface HeaderFileChoice { file: File; type: string; name: string; size: number }

export interface Draft {
  /** Set when editing: Meta keeps the name and language, and an approved template its kind. */
  templateId: string | null;
  status: string | null;
  wabaId: string;
  name: string;
  category: TemplateKind;
  language: string;
  header: HeaderKind;
  headerText: string;
  headerExample: string;
  /** A newly chosen header file; when editing, null keeps the one already kept. */
  headerFile: HeaderFileChoice | null;
  /** Editing or copying a template whose header file is kept: none needs choosing again while the header stays this kind. */
  headerFileKept: boolean;
  headerFileKind: HeaderKind | null;
  /** Copying: the template whose kept file the copy reuses (review BW-4). */
  copyFrom: string | null;
  /** When the editor was opened: brings it into view (the panel's effect). */
  opened?: number;
  body: string;
  examples: string[];
  footer: string;
  buttons: DraftButton[];
  securityNote: boolean;
  expiryMinutes: string;
  copyText: string;
}

/** Meta's language codes offered for a new template, with their names. */
export const LANGUAGES: Array<{ code: string; en: string; ar: string }> = [
  { code: 'ar', en: 'Arabic', ar: 'العربية' },
  { code: 'en', en: 'English', ar: 'الإنجليزية' },
  { code: 'en_US', en: 'English (US)', ar: 'الإنجليزية (أمريكية)' },
  { code: 'en_GB', en: 'English (UK)', ar: 'الإنجليزية (بريطانية)' },
  { code: 'ur', en: 'Urdu', ar: 'الأردية' },
  { code: 'hi', en: 'Hindi', ar: 'الهندية' },
  { code: 'bn', en: 'Bengali', ar: 'البنغالية' },
  { code: 'fil', en: 'Filipino', ar: 'الفلبينية' },
  { code: 'id', en: 'Indonesian', ar: 'الإندونيسية' },
  { code: 'ms', en: 'Malay', ar: 'الملايوية' },
  { code: 'fa', en: 'Persian', ar: 'الفارسية' },
  { code: 'tr', en: 'Turkish', ar: 'التركية' },
  { code: 'fr', en: 'French', ar: 'الفرنسية' },
  { code: 'es', en: 'Spanish', ar: 'الإسبانية' },
  { code: 'de', en: 'German', ar: 'الألمانية' },
  { code: 'it', en: 'Italian', ar: 'الإيطالية' },
  { code: 'pt_BR', en: 'Portuguese (Brazil)', ar: 'البرتغالية (البرازيل)' },
  { code: 'zh_CN', en: 'Chinese (simplified)', ar: 'الصينية (المبسطة)' },
];

/** Right-to-left languages, for the preview. */
export const RTL_LANGUAGES = new Set(['ar', 'ur', 'fa']);
export const isRtl = (code: string) => RTL_LANGUAGES.has(code.split('_')[0] ?? '');

export const LIMITS = { name: 512, headerText: 60, body: 1024, footer: 60, buttonText: 25, url: 2000, phone: 20, code: 15 } as const;

const VAR = /\{\{\s*(\d+)\s*\}\}/g;
/** How many {{n}} values a text takes: its highest number. */
export const variableCount = (text: string) => Math.max(0, ...[...text.matchAll(VAR)].map((m) => Number(m[1])));

export function emptyDraft(wabaId: string): Draft {
  return {
    templateId: null, status: null, wabaId, name: '', category: 'UTILITY', language: 'ar',
    header: 'NONE', headerText: '', headerExample: '', headerFile: null, headerFileKept: false, headerFileKind: null, copyFrom: null,
    body: '', examples: [], footer: '', buttons: [], securityNote: true, expiryMinutes: '', copyText: '',
  };
}

type Part = CloudTemplate['components'][number] & {
  url?: string; phone_number?: string; example?: unknown; add_security_recommendation?: boolean; code_expiration_minutes?: number;
  buttons?: Array<{ type?: string; text?: string; url?: string; phone_number?: string; example?: unknown; otp_type?: string }>;
};

/** A template back into the form: to edit it (same id) or to copy it (`copy`, a new name to give). */
export function draftFrom(template: CloudTemplate & { header_file?: string | null }, copy: boolean): Draft {
  const parts = template.components as Part[];
  const part = (type: string) => parts.find((p) => (p.type ?? '').toUpperCase() === type);
  const header = part('HEADER'), body = part('BODY'), footer = part('FOOTER');
  const format = (header?.format ?? (header?.text ? 'TEXT' : '')).toUpperCase();
  const headerKind: HeaderKind = format === 'TEXT' || format === 'IMAGE' || format === 'VIDEO' || format === 'DOCUMENT' ? format : 'NONE';
  const bodyExamples = (body?.example as { body_text?: string[][] } | undefined)?.body_text?.[0] ?? [];
  const headerExamples = (header?.example as { header_text?: string[] } | undefined)?.header_text ?? [];
  const buttons = part('BUTTONS')?.buttons ?? [];
  const otp = buttons.find((b) => (b.type ?? '').toUpperCase() === 'OTP' || Boolean(b.otp_type) || /^https:\/\/www\.whatsapp\.com\/otp\//.test(b.url ?? ''));
  const kind = template.category === 'AUTHENTICATION' || template.category === 'MARKETING' ? template.category : 'UTILITY';
  return {
    templateId: copy ? null : template.template_id,
    status: copy ? null : template.status,
    wabaId: template.waba_id,
    name: copy ? `${template.name}_copy`.slice(0, LIMITS.name) : template.name,
    category: kind,
    language: template.language,
    header: kind === 'AUTHENTICATION' ? 'NONE' : headerKind,
    headerText: headerKind === 'TEXT' ? header?.text ?? '' : '',
    headerExample: headerExamples[0] ?? '',
    headerFile: null,
    headerFileKept: Boolean(template.header_file) && headerKind !== 'NONE' && headerKind !== 'TEXT',
    headerFileKind: headerKind,
    copyFrom: copy ? template.template_id : null,
    body: kind === 'AUTHENTICATION' ? '' : body?.text ?? '',
    examples: bodyExamples,
    footer: kind === 'AUTHENTICATION' ? '' : footer?.text ?? '',
    buttons: kind === 'AUTHENTICATION' ? [] : buttons.flatMap((b): DraftButton[] => {
      const type = (b.type ?? '').toUpperCase();
      if (type === 'QUICK_REPLY') return [{ kind: 'QUICK_REPLY', text: b.text ?? '', value: '', example: '' }];
      if (type === 'URL') return [{ kind: 'URL', text: b.text ?? '', value: b.url ?? '', example: urlEnding(b.url ?? '', (b.example as string[] | undefined)?.[0] ?? '') }];
      if (type === 'PHONE_NUMBER') return [{ kind: 'PHONE_NUMBER', text: b.text ?? '', value: b.phone_number ?? '', example: '' }];
      if (type === 'COPY_CODE') return [{ kind: 'COPY_CODE', text: b.text ?? '', value: typeof b.example === 'string' ? b.example : '', example: '' }];
      return [];
    }),
    securityNote: body?.add_security_recommendation !== false,
    expiryMinutes: footer?.code_expiration_minutes ? String(footer.code_expiration_minutes) : '',
    copyText: otp?.text ?? '',
  };
}

/** Meta keeps a link example whole; the form asks only for the part that replaces {{1}}. */
function urlEnding(url: string, example: string): string {
  const base = url.replace(/\{\{\s*1\s*\}\}\s*$/, '');
  return base && example.startsWith(base) ? example.slice(base.length) : example;
}

const hasEndingVariable = (url: string) => /\{\{\s*1\s*\}\}\s*$/.test(url);

/** The parts Meta reviews. A media header's sample handle is added by the server from the file. */
export function draftComponents(draft: Draft): unknown[] {
  if (draft.category === 'AUTHENTICATION') {
    const minutes = Number(draft.expiryMinutes);
    return [
      { type: 'BODY', add_security_recommendation: draft.securityNote },
      ...(Number.isInteger(minutes) && minutes >= 1 ? [{ type: 'FOOTER', code_expiration_minutes: minutes }] : []),
      { type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE', ...(draft.copyText.trim() ? { text: draft.copyText.trim() } : {}) }] },
    ];
  }
  const components: unknown[] = [];
  if (draft.header === 'TEXT' && draft.headerText.trim()) {
    const text = draft.headerText.trim();
    components.push({ type: 'HEADER', format: 'TEXT', text, ...(variableCount(text) > 0 ? { example: { header_text: [draft.headerExample.trim()] } } : {}) });
  } else if (draft.header === 'IMAGE' || draft.header === 'VIDEO' || draft.header === 'DOCUMENT') {
    components.push({ type: 'HEADER', format: draft.header });
  }
  const params = variableCount(draft.body);
  components.push({ type: 'BODY', text: draft.body.trim(), ...(params > 0 ? { example: { body_text: [draft.examples.slice(0, params).map((e) => e.trim())] } } : {}) });
  if (draft.footer.trim()) components.push({ type: 'FOOTER', text: draft.footer.trim() });
  // Quick replies first, then the others: Meta wants each group together.
  const ordered = [...draft.buttons.filter((b) => b.kind === 'QUICK_REPLY'), ...draft.buttons.filter((b) => b.kind !== 'QUICK_REPLY')];
  const buttons = ordered.map((b) => {
    if (b.kind === 'QUICK_REPLY') return { type: 'QUICK_REPLY', text: b.text.trim() };
    if (b.kind === 'URL') {
      const url = b.value.trim();
      return { type: 'URL', text: b.text.trim(), url, ...(hasEndingVariable(url) ? { example: [url.replace(/\{\{\s*1\s*\}\}\s*$/, '') + b.example.trim()] } : {}) };
    }
    if (b.kind === 'PHONE_NUMBER') return { type: 'PHONE_NUMBER', text: b.text.trim(), phone_number: b.value.replace(/[^\d+]/g, '') };
    return { type: 'COPY_CODE', example: b.value.trim() };
  });
  if (buttons.length > 0) components.push({ type: 'BUTTONS', buttons });
  return components;
}

/** The kept file counts only while the header is still the kind it was made for (review M1 / BW-5). */
export const keptFileFits = (draft: Draft) => draft.headerFileKept && draft.header === draft.headerFileKind;

/** What may still be added, by Meta's limits. */
export function buttonRoom(draft: Draft): Record<ButtonKind, boolean> {
  const count = (kind: ButtonKind) => draft.buttons.filter((b) => b.kind === kind).length;
  const room = draft.buttons.length < BUTTON_LIMITS.total;
  return {
    QUICK_REPLY: room,
    URL: room && count('URL') < BUTTON_LIMITS.url,
    PHONE_NUMBER: room && count('PHONE_NUMBER') < BUTTON_LIMITS.phone,
    COPY_CODE: room && count('COPY_CODE') < BUTTON_LIMITS.coupon && draft.category === 'MARKETING',
  };
}

/** The first thing Meta would refuse, in plain words, or null. */
export function draftProblem(draft: Draft, ar: boolean): string | null {
  const t = (en: string, arText: string) => (ar ? arText : en);
  if (!draft.wabaId) return t('Choose the account.', 'اختر الحساب.');
  if (!draft.name) return t('Write the name for Meta.', 'اكتب الاسم لدى ميتا.');
  if (!/^[a-z0-9_]{1,512}$/.test(draft.name)) return t('The name takes small English letters, digits and underscores.', 'الاسم من حروف إنجليزية صغيرة وأرقام وشرطة سفلية.');
  if (!LANGUAGES.some((l) => l.code === draft.language) && !draft.templateId) return t('Choose the language.', 'اختر اللغة.');
  if (draft.category === 'AUTHENTICATION') {
    if (draft.expiryMinutes.trim() && !/^([1-9]|[1-8][0-9]|90)$/.test(draft.expiryMinutes.trim())) return t('The code lasts 1 to 90 minutes.', 'مدة الرمز من دقيقة إلى 90 دقيقة.');
    return null;
  }
  if (draft.header === 'TEXT') {
    if (!draft.headerText.trim()) return t('Write the header, or choose no header.', 'اكتب العنوان، أو اختر بلا عنوان.');
    if (variableCount(draft.headerText) > 1) return t('The header takes one value at most, {{1}}.', 'يقبل العنوان قيمة واحدة فقط، {{1}}.');
    if (variableCount(draft.headerText) === 1 && !draft.headerExample.trim()) return t('Give an example for the header value; Meta reviews with it.', 'اكتب مثالاً لقيمة العنوان؛ تراجع ميتا القالب به.');
  }
  if ((draft.header === 'IMAGE' || draft.header === 'VIDEO' || draft.header === 'DOCUMENT') && !draft.headerFile && !keptFileFits(draft)) {
    return t('Choose the header file; Meta reviews it, and it goes with every message.', 'اختر ملف العنوان؛ تراجعه ميتا، ويُرسل مع كل رسالة.');
  }
  const body = draft.body.trim();
  if (!body) return t('Write the message.', 'اكتب نص الرسالة.');
  if (body.length > LIMITS.body) return t('The message takes up to 1,024 characters.', 'نص الرسالة حتى 1,024 حرفاً.');
  const numbers = [...body.matchAll(VAR)].map((m) => Number(m[1]));
  const params = variableCount(body);
  if (numbers.length > 0 && new Set(numbers).size !== params) return t('Number the values in order: {{1}}, {{2}}, {{3}}…', 'رقّم القيم بالترتيب: {{1}} ثم {{2}} ثم {{3}}…');
  if (/^\{\{\s*\d+\s*\}\}/.test(body) || /\{\{\s*\d+\s*\}\}[.!؟?،,]?$/.test(body)) return t('Meta refuses a message that starts or ends with a value; add words around it.', 'ترفض ميتا رسالة تبدأ بقيمة أو تنتهي بها؛ أضف كلمات قبلها أو بعدها.');
  if (draft.examples.slice(0, params).length < params || draft.examples.slice(0, params).some((e) => !e?.trim())) return t('Give an example for each {{n}} value; Meta reviews with them.', 'اكتب مثالاً لكل قيمة {{n}}؛ تراجع ميتا القالب بها.');
  if (/\{\{/.test(draft.footer)) return t('The footer takes no values.', 'لا يقبل التذييل قيماً متغيرة.');
  for (const b of draft.buttons) {
    if (b.kind !== 'COPY_CODE' && !b.text.trim()) return t("Write each button's words.", 'اكتب نص كل زر.');
    if (b.kind === 'URL') {
      if (!/^https:\/\/[^\s{}]+(\{\{\s*1\s*\}\})?$/.test(b.value.trim())) return t('A link starts with https://, and may end in {{1}} only.', 'يبدأ الرابط بـ https://، ويجوز أن ينتهي بـ {{1}} فقط.');
      if (hasEndingVariable(b.value) && !b.example.trim()) return t("Give an example for the link's ending.", 'اكتب مثالاً لنهاية الرابط.');
    }
    if (b.kind === 'PHONE_NUMBER' && !/^\+?[1-9]\d{7,18}$/.test(b.value.replace(/[\s-]/g, ''))) return t('Write the number with its country code, such as +966…', 'اكتب الرقم مع مفتاح الدولة، مثل ‎+966…');
    if (b.kind === 'COPY_CODE' && !/^[A-Za-z0-9]{1,15}$/.test(b.value.trim())) return t('An offer code example takes up to 15 English letters or digits.', 'مثال رمز العرض حتى 15 حرفاً إنجليزياً أو رقماً.');
  }
  return null;
}
