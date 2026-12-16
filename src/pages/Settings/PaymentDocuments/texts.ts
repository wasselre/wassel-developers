/**
 * The words of the payment account documents page, Arabic first. No provider name, no fee and no price: the account is
 * «حساب الدفع» and the company that reviews it «مزود الدفع» (docs/payments-documents.md).
 */
import type { PageModel, PaperStatus, ProviderStatus, StepBlock } from '@/lib/payments/status';

export type Lang = 'ar' | 'en';

const ar = {
  title: 'مستندات حساب الدفع', crumbSettings: 'الإعدادات', crumbPayments: 'الدفع الإلكتروني',
  help: 'ليستقبل الدفع الإلكتروني من عملائكم، يراجع مزود الدفع أوراق الشركة. المطلوب يحدده مزود الدفع لكل شركة، ويظهر هنا مع حالته. بعد رفعها أرسلها للمراجعة، ثم يوقّع المالك العقد عبر نفاذ فيُفعَّل الحساب.',
  helpPrivacy: 'أرقام الهوية والآيبان وتواريخ الميلاد والجوالات تُحفظ لترسل إلى مزود الدفع فقط، ولا تظهر كاملة لأحد هنا.',
  status: {
    not_opened: 'لم يُفتح بعد', pending: 'قيد الإعداد', missing_docs: 'تنقصه مستندات', under_review: 'قيد المراجعة',
    semi_active: 'مفعّل جزئياً', active: 'مفعّل', hold: 'موقوف مؤقتاً', rejected: 'مرفوض', disabled: 'معطّل',
  } as Record<ProviderStatus, string>,
  paper: { missing: 'ناقص', needs_new: 'يحتاج ملفاً جديداً', uploaded: 'تم الرفع', accepted: 'مقبول', not_needed: 'لم يعد مطلوباً' } as Record<PaperStatus, string>,
  keptNotNeeded: 'محفوظ، ولم يعد مطلوباً', saved: 'تم الحفظ',
  lockLine: 'تذهب الملفات إلى مزود الدفع فقط للمراجعة.',
  profileChanged: 'تغيّر الرقم في ملف الشركة بعد الإرسال؛ أرسله مرة أخرى.', useNewNumber: 'استخدم الرقم الجديد',
  fromProfile: 'من ملف الشركة', changeInProfile: 'غيّرها من ملف الشركة', changeInWebsite: 'عدّلها من إعدادات الموقع',
  profileMissing: (label: string) => `لا يوجد ${label} في ملف الشركة.`, profileInvalid: (label: string) => `${label} في ملف الشركة غير صحيح.`,
  signatory: {
    question: 'من يوقّع عن الشركة؟', count: 'عدد المفوّضين', failed: 'لم يُحفظ الاختيار. اختيارك السابق باقٍ.',
    beforeOpening: 'يُرسل اختيارك مع حساب الدفع حين تفتحه وصل لدى مزود الدفع.',
    signedBy: (who: string, n: number) => `يوقّع: ${who}${n > 1 ? ` (${n})` : ''}.`,
    fixed: 'حُدّد عند فتح الحساب؛ لتغييره تواصل مع دعم وصل.',
    owner: 'المالك نفسه', ownerHint: 'يوقّع المالك عبر نفاذ',
    commercial_contract: 'مفوّض بعقد التأسيس', commercial_contractHint: 'تُضاف هوية المفوّض وعنوانه',
    power_of_attorney: 'وكيل بصك وكالة', power_of_attorneyHint: 'يُضاف صك الوكالة وهوية الوكيل وعنوانه',
  },
  missingOf: (n: number, total: number) => `ناقص ${n} من ${total}`,
  figuresLabel: 'أرقام المستندات',
  figures: {
    uploaded: 'تم الرفع', needsNew: 'يحتاج ملفاً جديداً', missing: 'ناقص', accepted: 'مقبول',
    ofTotal: (n: number) => `من ${n} يطلبها مزود الدفع`, acceptedHint: 'تُقبل كلها عند تفعيل الحساب',
  },
  papers: 'المستندات', papersHelp: 'يطلب مزود الدفع هذه المستندات لشركتكم. لكل مستند بيانات تُكتب وملف يُرفع. إن طلب ملفاً جديداً يظهر السبب تحت المستند.',
  formats: 'PDF أو PNG أو JPEG أو WEBP',
  cols: { paper: 'المستند', details: 'البيانات والملف', status: 'الحالة', action: 'الإجراء' },
  required: 'مطلوب', requiredEach: 'مطلوب لكل واحد', optional: 'إضافي', nothingYet: 'لم يُرفع بعد', noDetails: 'بلا بيانات مكتوبة',
  upload: 'ارفع', replace: 'ارفع بديلاً', view: 'عرض', change: 'تغيير', needEdit: 'الرفع يحتاج صلاحية «رفع مستندات حساب الدفع».',
  reasonFrom: 'السبب من مزود الدفع:', publicPage: 'الصفحة العامة',
  stepsTitle: 'الخطوات',
  steps: { documents: 'المستندات', review: 'أرسل للمراجعة', sign: 'وقّع عبر نفاذ', active: 'الحساب مفعّل' },
  docsLine: (m: PageModel) => `${m.counts.uploaded + (m.counts.accepted ?? 0)} من ${m.counts.total} جاهزة`
    + (m.counts.needsNew ? ` · ${m.counts.needsNew} يحتاج ملفاً جديداً` : '') + (m.counts.missing ? ` · ${m.counts.missing} ناقص` : ''),
  reviewHint: 'ترسل المستندات كلها معاً لمزود الدفع', sentOn: (d: string) => `أُرسلت ${d}`,
  signHint: 'حين يصل رابط التوقيع يُفتح الزر، ويصل طلب نفاذ إلى جوال المالك المرتبط بهويته', signed: 'وُقّع العقد؛ ننتظر تفعيل الحساب',
  activeHint: 'تُقبل المستندات كلها عند التفعيل', activeNow: 'يستقبل الحساب الدفع الإلكتروني',
  send: 'أرسل للمراجعة', sign: 'وقّع عبر نفاذ', refresh: 'تحديث الحالة', working: 'انتظر حتى ينتهي الإجراء الجاري.',
  block: {
    not_opened: () => 'حساب الدفع لم يُفتح بعد.',
    no_edit: () => 'الإرسال يحتاج صلاحية «رفع مستندات حساب الدفع».',
    missing: (m: PageModel) => `بعد رفع ${m.counts.missing} ${m.counts.missing === 1 ? 'مستند ناقص' : 'مستندات ناقصة'}`
      + (m.counts.needsNew ? ` و${m.counts.needsNew === 1 ? 'الملف الجديد المطلوب' : `${m.counts.needsNew} ملفات جديدة مطلوبة`}` : '') + '.',
    needs_new: (m: PageModel) => `بعد رفع ${m.counts.needsNew === 1 ? 'الملف الجديد المطلوب' : `${m.counts.needsNew} ملفات جديدة مطلوبة`}.`,
    waiting_review: () => 'أُرسلت للمراجعة؛ ننتظر رد مزود الدفع.',
    nothing_new: () => 'لا جديد لإرساله الآن.',
    closed: () => 'لا إرسال الآن: انظر حالة الحساب أعلاه.',
    after_review: () => 'يُفتح حين يصل رابط التوقيع من مزود الدفع.',
    signed: () => 'وُقّع العقد.',
    profile: () => 'بعد إضافة رقم السجل أو الرقم الضريبي في ملف الشركة.',
    after_signing: () => 'بعد التوقيع.',
  } as Record<StepBlock, (m: PageModel) => string>,
  blocked: {
    hold: 'أوقف مزود الدفع التحويلات مؤقتاً. لمعرفة السبب تواصل مع دعم وصل.',
    rejected: 'رفض مزود الدفع الحساب. تواصل مع وصل لنراجع الأسباب معك.',
    disabled: 'عُطّل حساب الدفع. تواصل مع وصل لنعرف السبب.',
  },
  viewOnly: 'للعرض فقط: الرفع والإرسال يحتاجان صلاحية «رفع مستندات حساب الدفع».',
  review: 'مراجعة مزود الدفع', reviewHelp: 'يراجع مزود الدفع المستندات والصفحة العامة للشركة معاً، ويرد بحالة الحساب وملاحظاته. اضغط «تحديث» لقراءة آخر رد.',
  reviewNotes: 'ملاحظات المستندات', none: 'لا شيء', notes: (n: number) => (n === 1 ? 'ملاحظة واحدة' : `${n} ملاحظات`), noNotes: 'لا ملاحظات',
  lastRead: 'آخر قراءة', never: 'لم تُقرأ بعد',
  empty: 'لم يُفتح حساب الدفع بعد. تفتحه وصل لدى مزود الدفع، ثم تظهر هنا المستندات التي يطلبها.',
  emptyOpened: 'فُتح حساب الدفع. اضغط «تحديث الحالة» لتظهر المستندات التي يطلبها مزود الدفع.',
  noAccess: 'هذه الصفحة لمن يملك صلاحية مستندات حساب الدفع.', grantedBy: 'مدير الإعدادات التقنية',
  loadFailed: 'تعذّر تحميل مستندات حساب الدفع. لم يتغير شيء.', failed: 'لم يكتمل الطلب. لم يتغير شيء؛ أعد المحاولة.',
};

type Texts0 = typeof ar;

const en: Texts0 = {
  title: 'Payment account documents', crumbSettings: 'Settings', crumbPayments: 'Online payments',
  help: "To take online payments from your customers, the payment provider reviews the company's papers. The provider decides what each company needs; it shows here with its state. Once uploaded, send them for review; then the owner signs the contract through Nafath and the account is activated.",
  helpPrivacy: 'ID numbers, IBANs, dates of birth and mobiles are kept only to be sent to the payment provider, and no one sees them whole here.',
  status: {
    not_opened: 'Not opened yet', pending: 'Being set up', missing_docs: 'Papers needed', under_review: 'Under review',
    semi_active: 'Partly active', active: 'Active', hold: 'On hold', rejected: 'Refused', disabled: 'Disabled',
  },
  paper: { missing: 'Missing', needs_new: 'Needs a new file', uploaded: 'Uploaded', accepted: 'Accepted', not_needed: 'No longer needed' },
  keptNotNeeded: 'Kept, no longer needed', saved: 'Saved',
  lockLine: 'Files go only to the payment provider for review.',
  profileChanged: 'The number changed in the Company profile after it was sent; send it again.', useNewNumber: 'Use the new number',
  fromProfile: 'from the Company profile', changeInProfile: 'Change in Company profile', changeInWebsite: 'Edit in Website settings',
  profileMissing: (label) => `No ${label} in the Company profile.`, profileInvalid: (label) => `The ${label} in the Company profile is not valid.`,
  signatory: {
    question: 'Who signs for the company?', count: 'Number of signatories', failed: 'The choice was not saved. Your earlier choice stays.',
    beforeOpening: 'Your choice goes to the payment provider with the account when Wassel opens it.',
    signedBy: (who, n) => `Signs: ${who}${n > 1 ? ` (${n})` : ''}.`,
    fixed: "Set when the account was opened; to change it, contact Wassel's support.",
    owner: 'The owner', ownerHint: 'The owner signs through Nafath',
    commercial_contract: 'A signatory under the articles', commercial_contractHint: "Adds the signatory's ID and address",
    power_of_attorney: 'A power of attorney', power_of_attorneyHint: "Adds the power of attorney and the attorney's ID and address",
  },
  missingOf: (n, total) => `${n} of ${total} missing`,
  figuresLabel: 'Document figures',
  figures: {
    uploaded: 'Uploaded', needsNew: 'Needs a new file', missing: 'Missing', accepted: 'Accepted',
    ofTotal: (n) => `of ${n} the provider asks for`, acceptedHint: 'All accepted once the account is active',
  },
  papers: 'Documents', papersHelp: 'The payment provider asks for these papers for your company. Each has details to type and a file to upload. If it asks for a new file, the reason shows under the paper.',
  formats: 'PDF, PNG, JPEG or WEBP',
  cols: { paper: 'Document', details: 'Details and file', status: 'State', action: 'Action' },
  required: 'Required', requiredEach: 'Required for each', optional: 'Extra', nothingYet: 'Not uploaded yet', noDetails: 'No typed details',
  upload: 'Upload', replace: 'Upload new', view: 'View', change: 'Change', needEdit: 'Uploading needs the permission "Upload the payment account\'s documents".',
  reasonFrom: 'The payment provider says:', publicPage: 'Public page',
  stepsTitle: 'Steps',
  steps: { documents: 'Documents', review: 'Send for review', sign: 'Sign with Nafath', active: 'Account active' },
  docsLine: (m) => `${m.counts.uploaded + (m.counts.accepted ?? 0)} of ${m.counts.total} ready`
    + (m.counts.needsNew ? ` · ${m.counts.needsNew} ${m.counts.needsNew === 1 ? 'needs' : 'need'} a new file` : '') + (m.counts.missing ? ` · ${m.counts.missing} missing` : ''),
  reviewHint: 'All papers go to the payment provider together', sentOn: (d) => `Sent ${d}`,
  signHint: "When the signing link arrives the button opens, and the Nafath request reaches the owner's mobile linked to their ID", signed: 'Contract signed; waiting for activation',
  activeHint: 'All papers are accepted on activation', activeNow: 'The account takes online payments',
  send: 'Send for review', sign: 'Sign with Nafath', refresh: 'Check the status', working: 'Wait for the current action to finish.',
  block: {
    not_opened: () => 'The payment account is not opened yet.',
    no_edit: () => 'Sending needs the permission "Upload the payment account\'s documents".',
    missing: (m) => `After uploading ${m.counts.missing} missing ${m.counts.missing === 1 ? 'paper' : 'papers'}`
      + (m.counts.needsNew ? ` and ${m.counts.needsNew === 1 ? 'the new file asked for' : `${m.counts.needsNew} new files asked for`}` : '') + '.',
    needs_new: (m) => `After uploading ${m.counts.needsNew === 1 ? 'the new file asked for' : `${m.counts.needsNew} new files asked for`}.`,
    waiting_review: () => 'Sent for review; waiting for the payment provider.',
    nothing_new: () => 'Nothing new to send now.',
    closed: () => 'Nothing can be sent now: see the account state above.',
    after_review: () => 'Opens when the signing link arrives from the payment provider.',
    signed: () => 'The contract is signed.',
    profile: () => 'After adding the CR or VAT number in the Company profile.',
    after_signing: () => 'After signing.',
  },
  blocked: {
    hold: "The payment provider has paused transfers. To find out why, contact Wassel's support.",
    rejected: 'The payment provider refused the account. Contact Wassel and we will go through the reasons with you.',
    disabled: 'The payment account is disabled. Contact Wassel to find out why.',
  },
  viewOnly: 'View only: uploading and sending need the permission "Upload the payment account\'s documents".',
  review: 'Payment provider review', reviewHelp: "The payment provider reviews the papers and the company's public page together, and answers with the account's state and its notes. Press Refresh to read its latest answer.",
  reviewNotes: 'Notes on papers', none: 'None', notes: (n) => (n === 1 ? 'One note' : `${n} notes`), noNotes: 'No notes',
  lastRead: 'Last read', never: 'Not read yet',
  empty: 'The payment account is not opened yet. Wassel opens it with the payment provider; then the papers it asks for show here.',
  emptyOpened: 'The payment account is opened. Press "Check the status" to see the papers the payment provider asks for.',
  noAccess: 'This page is for people with the payment account documents permission.', grantedBy: 'the technical settings admin',
  loadFailed: 'The payment account documents could not be loaded. Nothing changed.', failed: 'The request did not complete. Nothing changed; try again.',
};

export const T = { ar, en };
export type Texts = Texts0;

/** The upload pop-up's words. */
export const U = {
  ar: {
    title: (name: string) => `ارفع: ${name}`, save: 'حفظ ورفع', saveOnly: 'حفظ', cancel: 'إلغاء', cancelUpload: 'إلغاء الرفع', file: 'الملف',
    hint: 'PDF أو PNG أو JPEG أو WEBP · حتى 3 ميجابايت', current: (name: string) => `الملف الحالي: ${name}. يبقى إن لم تختر ملفاً جديداً.`,
    chosen: 'الملف المختار', another: 'اختر ملفاً آخر', needFile: 'اختر الملف أولاً.', uploading: (p: number) => `يُرفع ${p}%`,
    keep: (masked: string) => `محفوظ: ${masked}. اتركه فارغاً للإبقاء عليه.`, saved: 'تم الحفظ', wait: 'انتظر حتى ينتهي الرفع.',
    notSaved: 'لم يُحفظ. بياناتك ما زالت هنا.', reason: 'المطلوب:', example: 'مثال:',
  },
  en: {
    title: (name: string) => `Upload: ${name}`, save: 'Save and upload', saveOnly: 'Save', cancel: 'Cancel', cancelUpload: 'Cancel the upload', file: 'File',
    hint: 'PDF, PNG, JPEG or WEBP · up to 3 MB', current: (name: string) => `Current file: ${name}. It stays unless you choose a new one.`,
    chosen: 'Chosen file', another: 'Choose another file', needFile: 'Choose the file first.', uploading: (p: number) => `Uploading ${p}%`,
    keep: (masked: string) => `Saved: ${masked}. Leave empty to keep it.`, saved: 'Saved', wait: 'Wait for the upload to finish.',
    notSaved: 'Not saved. Your details are still here.', reason: 'Asked for:', example: 'For example:',
  },
};
